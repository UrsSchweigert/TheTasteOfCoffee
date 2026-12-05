import Foundation
import Observation

/// The own photo of one stored bag, taken, replaced or removed on the bag's screen (M2-T166).
///
/// A change applies at once, like "Finished" and the own name, not with "Save": the draft of the screen and its
/// unsaved changes are not touched. The photo is only the device's own copy (`BagLabelPhotoStore`): this model has no
/// API client and queues nothing, so it is never uploaded, synced or exported, and the coffee does not change.
@MainActor
@Observable
final class BagOwnPhotoModel {
    enum Activity: Equatable, Sendable {
        case idle
        /// A capture is being encoded and written.
        case preparing
        /// The last capture could not be kept. The photo the bag had before, if any, is still there.
        case failed
    }

    let entryLocalID: UUID
    /// Unavailable until `refresh` has asked the device.
    private(set) var availability: LabelPhotoCameraAvailability = .unavailable
    /// Whether the bag has an own photo.
    private(set) var hasPhoto = false
    private(set) var activity: Activity = .idle
    /// True when no shelf label can be made from the photo just taken here (`BagLabelCheck`). The photo is kept.
    private(set) var hasNoLabel = false
    /// The camera is open.
    var isCapturing = false
    /// The question before the photo is removed is up.
    var isConfirmingRemoval = false

    @ObservationIgnored private let store: AccountStore
    @ObservationIgnored private let prepare: LabelPhotoDraft.Prepare
    /// Raised by every capture and removal, so a check that finishes later says nothing about another photo.
    @ObservationIgnored private var generation = 0

    init(
        entryLocalID: UUID,
        store: AccountStore,
        prepare: @escaping LabelPhotoDraft.Prepare = { try await PreparedLabelPhoto.prepare($0) }
    ) {
        self.entryLocalID = entryLocalID
        self.store = store
        self.prepare = prepare
        reload()
    }

    /// Asks the device about the camera again, and reads whether there is a photo.
    func refresh(camera: any LabelPhotoCameraEnvironment) {
        availability = camera.availability()
        reload()
    }

    /// Reads whether there is a photo (after a save, or a photo written or removed).
    func reload() {
        hasPhoto = store.bagLabelPhotoFile(ofShelfEntry: entryLocalID) != nil
        if !hasPhoto, hasNoLabel {
            hasNoLabel = false
        }
    }

    /// Keeps `capture` as the bag's own photo, replacing one it had.
    func attach(_ capture: LabelPhotoCapture) async {
        guard activity != .preparing else {
            return
        }
        generation += 1
        let current = generation
        activity = .preparing
        hasNoLabel = false
        let jpeg: Data
        do {
            jpeg = try await prepare(capture).photo.data
        } catch {
            activity = .failed
            reload()
            return
        }
        let kept = await BagLabelPhotoKeeper.keep(jpeg, forShelfEntries: [entryLocalID], in: store)
        activity = kept.contains(entryLocalID) ? .idle : .failed
        reload()
        guard activity == .idle else {
            return
        }
        // After the photo is kept: nothing waits for the answer.
        let result = await BagLabelCheck.run(jpeg, vision: store.packageVision)
        guard current == generation else {
            return
        }
        hasNoLabel = result == .noLabel && hasPhoto
    }

    /// Removes the bag's own photo; the bag falls back to the catalogue picture or none.
    func remove() {
        guard activity != .preparing else {
            return
        }
        generation += 1
        activity = .idle
        hasNoLabel = false
        BagLabelPhotoKeeper.remove(forShelfEntry: entryLocalID, in: store)
        reload()
    }
}
