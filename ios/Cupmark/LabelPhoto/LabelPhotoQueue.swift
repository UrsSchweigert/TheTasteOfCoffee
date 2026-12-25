import Foundation

// The label photo queue (M2-T25, ADR 0016): label photos taken while the bean could not be
// saved on the server (offline) wait in the account's store (`QueuedLabelPhoto`) and its queue
// folder, and upload once the bean has a server id.

extension ResourceID: Codable {
    init(from decoder: any Decoder) throws {
        let container = try decoder.singleValueContainer()
        let text = try container.decode(String.self)
        guard let id = ResourceID(text) else {
            throw DecodingError.dataCorruptedError(in: container, debugDescription: "Not an id of the contract.")
        }
        self = id
    }

    func encode(to encoder: any Encoder) throws {
        var container = encoder.singleValueContainer()
        try container.encode(rawValue)
    }
}

/// Runs the queued label photos of one account (M2-T25). `SyncHost` runs it in the sync
/// engine's idle slot, so it never overlaps a drain, and a bean created by the drain has its
/// server id by then.
///
/// - A photo waits while its bean has no server id. A bean that is gone (discarded) or
///   verified (it takes no photos, ADR 0016) drops its photos and their files.
/// - One run per photo of `LabelPhotoUploader`, which checks the account before every step.
///   The job is stored after each run, so the next one resumes where it stopped.
/// - Outcomes: completed, rejected and "no more photos" end the photo (the file goes); the
///   daily cap waits `limitWait`; any other failure backs off (`SyncBackoff`); sign-in
///   required stops the run and is passed on; a 403 `consent_required` keeps the photo as it
///   was and stops the run, and the store holds uploads (ADR 0120).
@MainActor
final class LabelPhotoQueue {
    /// How long a photo waits after the daily upload cap answered 429.
    nonisolated static let limitWait: TimeInterval = 6 * 60 * 60

    let store: AccountStore
    let account: AccountID
    /// The account's queue folder (`LabelPhotoFolders.queue(for:)`).
    let files: LabelPhotoFileStore
    private let uploader: any LabelPhotoUploading
    private let backoff: SyncBackoff
    private let now: @Sendable () -> Date
    private let jitter: @Sendable () -> Double
    private var isRunning = false

    init(
        store: AccountStore,
        account: AccountID,
        files: LabelPhotoFileStore,
        uploader: any LabelPhotoUploading,
        backoff: SyncBackoff = SyncBackoff(),
        now: @escaping @Sendable () -> Date = { Date() },
        jitter: @escaping @Sendable () -> Double = { Double.random(in: 0...1) }
    ) {
        self.store = store
        self.account = account
        self.files = files
        self.uploader = uploader
        self.backoff = backoff
        self.now = now
        self.jitter = jitter
    }

    /// Uploads every queued photo that is due and whose bean has a server id, one at a time.
    func run() async -> SyncEngine.IdleOutcome {
        guard !isRunning else {
            return .done
        }
        isRunning = true
        defer { isRunning = false }
        let ids = ((try? store.queuedLabelPhotos()) ?? []).map(\.localID)
        for id in ids {
            if Task.isCancelled {
                return .done
            }
            guard let photo = try? store.queuedLabelPhoto(localID: id), photo.nextAttemptAt <= now() else {
                continue
            }
            let file = files.directory.appending(path: photo.fileName, directoryHint: .notDirectory)
            let found: StoredBean?
            do {
                found = try store.bean(localID: photo.beanLocalID)
            } catch {
                // The store could not be read: nothing is dropped; the next run tries again.
                continue
            }
            guard let bean = found, !bean.verified else {
                // Gone (discarded) or verified (it takes no photos): the photo ends here.
                finish(id, deleting: file)
                continue
            }
            guard let serverID = bean.serverID, let beanID = ResourceID(serverID) else {
                // Waits for the bean's create.
                continue
            }
            let stored = photo.jobData.flatMap { data in try? JSONDecoder().decode(LabelPhotoUploadJob.self, from: data) }
            let job = LabelPhotoUploadJob(
                account: account,
                beanID: beanID,
                file: file,
                // A stage of another bean (the bean was replaced) starts over.
                stage: stored?.beanID == beanID ? (stored?.stage ?? .notStarted) : .notStarted
            )
            // Each write below is a write apart on the photo found again by its local id
            // (`AccountStore.editQueuedLabelPhoto`): when its save fails, nothing of it is kept and
            // the photo stays as it is on disk.
            _ = try? store.editQueuedLabelPhoto(localID: id) { queued in
                queued.attemptCount += 1
            }

            let result = await uploader.run(job)

            // The job's new stage is only kept once a write below stores it. When that write
            // fails, the photo keeps what is on disk: the stage from before this run,
            // `notStarted` for a photo that never ran. The next run then repeats the S3 POST that
            // already succeeded, and from `notStarted` asks for a new presigned POST first. That
            // is safe:
            // - A presigned POST names one exact key, `uploads/<photo_id>.jpg` (ADR 0016). The
            //   same POST again writes the same bytes to the same key; a new one writes a new
            //   key. Nothing reads a raw upload but its completion call, and a lifecycle rule
            //   deletes every raw upload (and its old version) a day later, so an upload that is
            //   never completed leaves nothing behind.
            // - A photo is only stored by `POST /label_photos/{photo_id}/complete`, once per
            //   photo id: completing the same id again answers 409 and stores nothing.
            // - A new presigned POST counts against the daily cap of 20, and a run asks for at
            //   most `LabelPhotoUploader.maxUploadsPerRun`, so a write that keeps failing costs
            //   uploads of the day, never an unbounded number of requests.
            // After a 204 of completion the uploader has already deleted the file. If removing
            // the photo from the queue then fails, the next run sends no bytes: it finds no file,
            // S3 is never posted to (`refused`), and the photo ends as rejected. One presigned
            // POST of the day is the cost (none if the saved stage was `issued`), and the photo
            // stored by the 204 stays stored.
            guard (try? store.queuedLabelPhoto(localID: id)) != nil else {
                // Removed meanwhile (the bean was discarded): its file goes too.
                files.delete(file)
                continue
            }
            let jobData = try? JSONEncoder().encode(result.job)
            switch result.outcome {
            case .completed, .rejected, .noMorePhotos:
                finish(id, deleting: file)
            case .dailyLimitReached:
                let next = now().addingTimeInterval(LabelPhotoQueue.limitWait)
                _ = try? store.editQueuedLabelPhoto(localID: id) { queued in
                    queued.jobData = jobData
                    queued.nextAttemptAt = next
                }
            case .failed:
                let current = now()
                let jitterValue = jitter()
                _ = try? store.editQueuedLabelPhoto(localID: id) { queued in
                    queued.jobData = jobData
                    let wait = backoff.delay(afterAttempt: max(1, queued.attemptCount), jitter: jitterValue)
                    queued.nextAttemptAt = current.addingTimeInterval(wait)
                }
            case .signInRequired:
                _ = try? store.editQueuedLabelPhoto(localID: id) { queued in
                    queued.jobData = jobData
                    // Not counted: nothing was refused.
                    queued.attemptCount = max(0, queued.attemptCount - 1)
                }
                return .signInRequired
            case .consentRequired:
                // Refused for missing sharing answers (ADR 0120): the photo stays queued, not counted, and the rest
                // waits with it. The store holds uploads now, so the queue does not run again until the answers are
                // given.
                _ = try? store.editQueuedLabelPhoto(localID: id) { queued in
                    queued.jobData = jobData
                    queued.attemptCount = max(0, queued.attemptCount - 1)
                }
                store.noteConsentRefusal()
                return .done
            }
        }
        return .done
    }

    /// The earliest moment a photo whose bean has a server id may run again, nil for none.
    func nextAttempt() -> Date? {
        let current = now()
        let photos = (try? store.queuedLabelPhotos()) ?? []
        return photos
            .filter { photo in photo.nextAttemptAt > current }
            .filter { photo in (try? store.bean(localID: photo.beanLocalID))?.serverID != nil }
            .map(\.nextAttemptAt)
            .min()
    }

    /// Removes the photo from the queue and deletes its file.
    private func finish(_ id: UUID, deleting file: URL) {
        _ = try? store.dropQueuedLabelPhoto(localID: id)
        files.delete(file)
    }
}
