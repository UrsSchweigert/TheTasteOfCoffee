import Foundation
import Observation

/// One brew the Cup Shot can be for: its local id and a one-line description.
struct CupShotBrew: Identifiable, Equatable, Sendable {
    /// The brew's `localID`.
    let id: UUID
    /// "Espresso, Ethiopia washed bag, 12 Nov 2026" (`BrewPhotoTexts.photoLabel`).
    let title: String
}

/// "Cup Shot" on the title screen (M2-T55): take a picture of a brew with the camera flow of
/// M2-T42b. A brew photo always belongs to a saved brew, so the model names the brew first:
///
/// - the default is the newest brew brewed today (the brew just added), else the newest brew
///   (`brewsNewestFirst()`, by `brewed_at`);
/// - the user can choose another of the newest `candidateLimit` brews (a menu, no typing); the
///   choice holds until that brew is gone, and a newer brew brewed today replaces a choice that
///   was never made, not one that was;
/// - with no brew the Cup Shot is not offered, and the screen says why.
///
/// The photo goes through `BrewPhotosModel`, so the encoder, the 6-photo limit, the metadata
/// stripping and the device-only store are the ones of M2-T42b. Nothing is typed (invariant 1)
/// and nothing is sent.
@MainActor
@Observable
final class CupShotModel {
    /// How many brews the menu offers.
    static let candidateLimit = 8

    /// What the last Cup Shot ended in.
    enum Outcome: Equatable, Sendable {
        case saved
        case failed(BrewPhotosModel.Failure)
    }

    let store: AccountStore
    private let vocabulary: VocabularyStore
    private let language: VocabularyLanguage
    private let locale: Locale
    private let calendar: Calendar
    private let bundle: Bundle
    private let camera: any LabelPhotoCameraEnvironment
    private let now: () -> Date
    private let encodeCapture: BrewPhotosModel.EncodeCapture

    private(set) var candidates: [CupShotBrew] = []
    private(set) var cameraAvailability: LabelPhotoCameraAvailability = .unavailable
    private(set) var outcome: Outcome?
    private(set) var isSaving = false
    /// The brew the user chose, nil while the default stands.
    private var chosenID: UUID?
    private var defaultID: UUID?
    /// The camera is up (set by the screen).
    var isCapturing = false

    init(
        store: AccountStore,
        vocabulary: VocabularyStore,
        language: VocabularyLanguage,
        camera: any LabelPhotoCameraEnvironment = LiveLabelPhotoCameraEnvironment(),
        locale: Locale = .current,
        calendar: Calendar = .current,
        bundle: Bundle = .main,
        now: @escaping () -> Date = { Date() },
        encodeCapture: @escaping BrewPhotosModel.EncodeCapture = { try await BrewPhotoEncoder.encodeInBackground($0) }
    ) {
        self.store = store
        self.vocabulary = vocabulary
        self.language = language
        self.camera = camera
        self.locale = locale
        self.calendar = calendar
        self.bundle = bundle
        self.now = now
        self.encodeCapture = encodeCapture
    }

    // MARK: - State

    /// The brew the photo will belong to: the user's choice while that brew is still offered,
    /// else the default.
    var targetID: UUID? {
        if let chosenID, candidates.contains(where: { $0.id == chosenID }) {
            return chosenID
        }
        return defaultID
    }

    var target: CupShotBrew? {
        candidates.first { $0.id == targetID }
    }

    /// The user chose a brew other than the default.
    var hasChosen: Bool {
        guard let chosenID else {
            return false
        }
        return candidates.contains { $0.id == chosenID }
    }

    /// A choice is possible: more than one brew is offered.
    var canChoose: Bool { candidates.count > 1 }

    /// The Cup Shot can start: a brew, a camera (access not denied) and no photo being saved.
    var canTakePhoto: Bool {
        target != nil && cameraAvailability == .available && !isSaving
    }

    // MARK: - Reading

    /// Reads the brews and the camera's availability again. Called when the title screen appears
    /// and after every save of the store.
    func reload() {
        cameraAvailability = camera.availability()
        do {
            let brews = try store.brewsNewestFirst()
            let texts = BrewPhotoTexts(vocabulary: vocabulary, language: language, locale: locale, calendar: calendar, bundle: bundle)
            let offered = brews.prefix(Self.candidateLimit)
            candidates = offered.map { brew in
                CupShotBrew(id: brew.localID, title: texts.photoLabel(method: brew.method, bag: brew.shelfEntry, date: brew.brewedAt))
            }
            defaultID = Self.defaultBrew(in: Array(offered), today: now(), calendar: calendar)?.localID
        } catch {
            candidates = []
            defaultID = nil
        }
    }

    /// The newest brew brewed on `today`'s day, else the newest brew; `brews` newest first.
    static func defaultBrew(in brews: [StoredBrew], today: Date, calendar: Calendar) -> StoredBrew? {
        brews.first { calendar.isDate($0.brewedAt, inSameDayAs: today) } ?? brews.first
    }

    // MARK: - Choosing and shooting

    /// Chooses the brew the photo is for. A brew that is not offered changes nothing.
    func choose(_ id: UUID) {
        guard candidates.contains(where: { $0.id == id }) else {
            return
        }
        chosenID = id == defaultID ? nil : id
        outcome = nil
    }

    /// Opens the camera for the target brew.
    func start() {
        outcome = nil
        guard canTakePhoto else {
            return
        }
        isCapturing = true
    }

    /// The camera was dismissed without a photo.
    func cancel() {
        isCapturing = false
    }

    /// Saves the capture as a photo of the brew that was the target when it was taken.
    func add(_ capture: LabelPhotoCapture) async {
        isCapturing = false
        guard let brewID = targetID else {
            outcome = .failed(.brewNotFound)
            return
        }
        isSaving = true
        defer { isSaving = false }
        let photos = BrewPhotosModel(brew: brewID, store: store, camera: camera, encodeCapture: encodeCapture, now: now)
        await photos.add(capture)
        outcome = photos.failure.map { Outcome.failed($0) } ?? .saved
    }

    func clearOutcome() {
        outcome = nil
    }
}
