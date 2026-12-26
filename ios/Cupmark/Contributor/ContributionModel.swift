import CoreGraphics
import Foundation
import Observation

/// The coffee a submission is about (ADR 0069 point 4): a bean the catalogue has, or a barcode it does not know.
enum ContributionTarget: Hashable, Sendable {
    /// `title` is shown only.
    case bean(ResourceID, title: String?)
    case barcode(CanonicalBarcode)
}

/// The calls of a submission. `APIClient` is the live one.
protocol ContributionAPI: Sendable {
    func createContribution(_ submission: API.ContributionInput) async throws -> API.Contribution
}

extension APIClient: ContributionAPI {}

/// The two calls of a contribution photo, in the shape `LabelPhotoUploader` runs: the job's `beanID` is the
/// submission's id. A 403 without the consent's body means the role or the publication consent is gone, which ends this
/// photo as a 409 does.
struct ContributionPhotoAPI: LabelPhotoAPI {
    let client: APIClient

    func createLabelPhotoUpload(beanID: ResourceID) async throws -> API.LabelPhotoUpload {
        do {
            return try await client.createContributionPhotoUpload(contributionID: beanID)
        } catch APIError.entitlementRequired {
            throw APIError.conflict
        }
    }

    func completeLabelPhoto(photoID: ResourceID) async throws {
        do {
            try await client.completeLabelPhoto(photoID: photoID)
        } catch APIError.entitlementRequired {
            throw APIError.conflict
        }
    }
}

/// One submission of a trusted contributor (ADR 0060, ADR 0069 point 4): what was picked, typed and photographed, held
/// in memory. It is sent online only: nothing of it goes into the store or the outbox, and the typed text goes into the
/// body of `POST /contributions` and nowhere else. A sent submission is never sent again; only its photos are retried.
@MainActor
@Observable
final class ContributionModel {
    /// ADR 0069 point 4.
    static let maxPhotos = 3

    enum PhotoStatus: Equatable, Sendable {
        /// Not uploaded yet.
        case waiting
        case uploading
        case uploaded
        /// No network or a server error: "Try Again".
        case failed
        /// 403 `consent_required`: the three sharing answers are missing (ADR 0120). "Try Again" once they are given.
        case needsSharingAnswers
        /// 429.
        case dailyLimit
        case signInRequired
        /// The server takes it no more (refused, the cap, or the role or consent is gone). Not retried.
        case refused
    }

    struct Photo: Identifiable, Equatable {
        let id: UUID
        let prepared: PreparedLabelPhoto
        var status: PhotoStatus = .waiting
    }

    enum Failure: Equatable, Sendable {
        /// 400. The same body is not sent again.
        case rejected
        /// 403: no role or no consent any more.
        case roleGone
        /// 404.
        case notFound
        /// 409: the bean comes from coffeeDB, or the barcode belongs to a bean by now.
        case conflict
        /// 429.
        case tryTomorrow
        /// The request did not complete; it may or may not have arrived.
        case offline
        case signInRequired
        case failed
    }

    enum State: Equatable, Sendable {
        case editing
        case sending
        case sent
        case failed(Failure)
    }

    let target: ContributionTarget
    var name = ""
    var maker = ""
    /// A maker of the curated list, instead of a typed one.
    var pickedMaker: API.CuratedMaker?
    var picks = API.BeanAttributes()
    private(set) var photos: [Photo] = []
    private(set) var state: State = .editing
    private var rejected: API.ContributionInput?
    private var contributionID: ResourceID?
    /// The upload as far as it got, per photo, so a retry resumes there.
    private var jobs: [UUID: LabelPhotoUploadJob] = [:]

    private let api: any ContributionAPI
    private let account: AccountID
    private let uploader: any LabelPhotoUploading
    private let files: LabelPhotoFileStore
    private let onConsentRefused: @MainActor () -> Void

    init(
        target: ContributionTarget,
        api: any ContributionAPI,
        account: AccountID,
        uploader: any LabelPhotoUploading,
        files: LabelPhotoFileStore,
        onConsentRefused: @escaping @MainActor () -> Void = {}
    ) {
        self.target = target
        self.api = api
        self.account = account
        self.uploader = uploader
        self.files = files
        self.onConsentRefused = onConsentRefused
    }

    /// The body of `POST /contributions`: ids, a barcode, vocabulary ids and the two typed texts.
    var request: API.ContributionInput {
        var beanID: String?
        var barcode: String?
        switch target {
        case .bean(let id, _): beanID = id.rawValue
        case .barcode(let code): barcode = code.digits
        }
        return API.ContributionInput(
            vocabularyVersion: Vocabulary.version,
            beanId: beanID,
            barcode: barcode,
            name: ContributorTextRules.value(name, limit: ContributorTextRules.maxName),
            maker: pickedMaker == nil ? ContributorTextRules.value(maker, limit: ContributorTextRules.maxMaker) : nil,
            makerId: pickedMaker?.makerId,
            attributes: picks
        )
    }

    /// The server wants at least a name, a maker or a pick; photos alone are no submission.
    var hasContent: Bool {
        let body = request
        return body.name != nil || body.maker != nil || body.makerId != nil || picks != API.BeanAttributes()
    }

    private var hasTextProblem: Bool {
        ContributorTextRules.problem(name, limit: ContributorTextRules.maxName) != nil
            || (pickedMaker == nil && ContributorTextRules.problem(maker, limit: ContributorTextRules.maxMaker) != nil)
    }

    var isEditable: Bool {
        switch state {
        case .editing: true
        case .failed(let failure): failure != .roleGone
        case .sending, .sent: false
        }
    }

    var canSend: Bool {
        isEditable && hasContent && !hasTextProblem && request != rejected && state != .failed(.signInRequired)
    }

    var canAddPhoto: Bool {
        isEditable && photos.count < ContributionModel.maxPhotos
    }

    func add(_ prepared: PreparedLabelPhoto) {
        guard canAddPhoto else {
            return
        }
        photos.append(Photo(id: UUID(), prepared: prepared))
    }

    func removePhoto(_ id: UUID) {
        guard isEditable else {
            return
        }
        photos.removeAll { $0.id == id }
    }

    /// Sends the submission, then its photos.
    func send() async {
        guard canSend else {
            return
        }
        let body = request
        state = .sending
        do {
            let created = try await api.createContribution(body)
            contributionID = ResourceID(created.contributionId)
            state = .sent
        } catch {
            let failure = ContributionModel.failure(after: error)
            if failure == .rejected {
                rejected = body
            }
            state = failure.map { .failed($0) } ?? .editing
            return
        }
        await uploadPhotos()
    }

    private static func failure(after error: any Error) -> Failure? {
        if error is CancellationError {
            return nil
        }
        switch error as? APIError {
        case .badRequest?: return .rejected
        case .entitlementRequired?: return .roleGone
        case .notFound?: return .notFound
        case .conflict?: return .conflict
        case .tooManyRequests?: return .tryTomorrow
        case .transport?: return .offline
        case .unauthorized?: return .signInRequired
        default: return .failed
        }
    }

    /// Whether a photo waits for "Try Again".
    var hasPhotosToRetry: Bool {
        photos.contains { ContributionModel.isRetryable($0.status) }
    }

    private static func isRetryable(_ status: PhotoStatus) -> Bool {
        switch status {
        case .failed, .needsSharingAnswers, .dailyLimit, .signInRequired: true
        case .waiting, .uploading, .uploaded, .refused: false
        }
    }

    /// Uploads every photo that is not stored yet; also "Try Again".
    func uploadPhotos() async {
        guard state == .sent, let contributionID, !photos.contains(where: { $0.status == .uploading }) else {
            return
        }
        let ids = photos.filter { $0.status == .waiting || ContributionModel.isRetryable($0.status) }.map(\.id)
        for id in ids {
            await upload(id, to: contributionID)
        }
    }

    private func upload(_ id: UUID, to contributionID: ResourceID) async {
        guard let photo = photos.first(where: { $0.id == id }) else {
            return
        }
        setStatus(.uploading, of: id)
        let job: LabelPhotoUploadJob
        if let held = jobs[id] {
            job = held
        } else if let file = try? files.write(photo.prepared.photo.data) {
            job = LabelPhotoUploadJob(account: account, beanID: contributionID, file: file)
        } else {
            setStatus(.failed, of: id)
            return
        }
        let result = await uploader.run(job)
        jobs[id] = result.job
        switch result.outcome {
        case .completed:
            setStatus(.uploaded, of: id)
        case .rejected, .noMorePhotos:
            files.delete(result.job.file)
            setStatus(.refused, of: id)
        case .dailyLimitReached:
            setStatus(.dailyLimit, of: id)
        case .signInRequired:
            setStatus(.signInRequired, of: id)
        case .consentRequired:
            onConsentRefused()
            setStatus(.needsSharingAnswers, of: id)
        case .failed:
            setStatus(.failed, of: id)
        }
    }

    /// The screen is left after sending: a photo that was not stored keeps no file. A running upload keeps its own.
    func releaseFiles() {
        guard !photos.contains(where: { $0.status == .uploading }) else {
            return
        }
        for job in jobs.values {
            files.delete(job.file)
        }
        jobs = [:]
    }

    private func setStatus(_ status: PhotoStatus, of id: UUID) {
        if let index = photos.firstIndex(where: { $0.id == id }) {
            photos[index].status = status
        }
    }
}
