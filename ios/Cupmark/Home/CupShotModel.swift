import Foundation
import Observation

/// One brew the Cup Shot can be for: its local id, a one-line description and when it was brewed.
struct CupShotBrew: Identifiable, Equatable, Sendable {
    /// The brew's `localID`.
    let id: UUID
    /// "Espresso, Ethiopia washed bag, 12 Nov 2026" (`BrewPhotoTexts.photoLabel`, as in the gallery).
    let title: String
    /// The time of day it was brewed, "14:32", for telling two brews of one day apart.
    let time: String

    /// The line of the choice: the time and the gallery's label of the brew.
    var choiceLabel: String { "\(time) \u{00B7} \(title)" }
}

/// "Cup Shot" on the title screen (M2-T55, reworked in M2-T60): take a picture of a brew with the
/// camera flow of M2-T42b. A brew photo always belongs to a saved brew, so the model asks for the
/// brew after the picture, not before:
///
/// - the candidates are the brews brewed in the last 20 minutes (`recentWindow`; exactly 20 minutes
///   counts as in, a brew in the future does not), newest first, a pure function of the brew time
///   and the injected clock (`recentIDs`);
/// - with no candidate the Cup Shot is not offered: the home screen does not show its pill at all (M14-T3,
///   `showsBrewShot`; until then it was dimmed with a note), and no camera opens;
/// - the camera opens first. After "Use Photo" one candidate gets the photo at once; several
///   candidates make the model hold the photo (`isChoosing`) until the user picks one of them
///   (`choose`) or cancels (`cancelChoice`, nothing is saved);
/// - the candidates are read again when the camera opens and when the photo comes back, so the 20
///   minutes are counted from that moment.
///
/// The photo goes through `BrewPhotosModel`, so the encoder, the 6-photo limit, the metadata
/// stripping and the device-only store are the ones of M2-T42b. Nothing is typed (invariant 1)
/// and nothing is sent.
@MainActor
@Observable
final class CupShotModel {
    /// How far back a brew may be and still be photographed: 20 minutes.
    static let recentWindow: TimeInterval = 20 * 60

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

    /// The brews of the last 20 minutes, newest first.
    private(set) var candidates: [CupShotBrew] = []
    private(set) var cameraAvailability: LabelPhotoCameraAvailability = .unavailable
    private(set) var outcome: Outcome?
    private(set) var isSaving = false
    /// The photo that was taken while several brews were candidates, until one is chosen.
    /// It keeps the brews that were candidates when the photo came back, so a brew that ages out
    /// of the 20 minutes while the dialog is open can still be chosen.
    private var pending: PendingCapture?
    private struct PendingCapture {
        let capture: LabelPhotoCapture
        let choices: [CupShotBrew]
    }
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

    // MARK: - The 20-minute rule

    /// Whether a brew brewed at `brewedAt` is a candidate at `now`: at most 20 minutes ago, exactly
    /// 20 minutes included, and not in the future.
    static func isRecent(_ brewedAt: Date, now: Date) -> Bool {
        let age = now.timeIntervalSince(brewedAt)
        return age >= 0 && age <= recentWindow
    }

    /// The ids of the brews that are candidates at `now`, newest first; brews with the same time
    /// keep their order.
    static func recentIDs(_ brews: [(id: UUID, brewedAt: Date)], now: Date) -> [UUID] {
        let recent = brews.enumerated().filter { isRecent($0.element.brewedAt, now: now) }
        let ordered = recent.sorted { left, right in
            if left.element.brewedAt != right.element.brewedAt {
                return left.element.brewedAt > right.element.brewedAt
            }
            return left.offset < right.offset
        }
        return ordered.map { $0.element.id }
    }

    /// Whether the home screen shows the Brew Shot pill at `now` (M14-T3, ADR 0074 b): only while a brew of the last
    /// 20 minutes exists (`isRecent`: exactly 20 minutes still counts, a brew in the future does not). Without one the
    /// pill and its note are not in the layout at all, and Add Brew takes the full width.
    static func showsBrewShot(brewedAt brewTimes: [Date], now: Date) -> Bool {
        brewTimes.contains { brewedAt in isRecent(brewedAt, now: now) }
    }

    // MARK: - State

    /// A brew of the last 20 minutes exists: the home screen shows the Brew Shot pill (`showsBrewShot`).
    private(set) var hasRecentBrew = false

    /// The photo waits for the user to pick the brew it belongs to.
    var isChoosing: Bool { pending != nil }

    /// The brews the held photo can go to: the candidates at the moment the photo came back.
    var choices: [CupShotBrew] { pending?.choices ?? [] }

    /// The Cup Shot can start: a brew of the last 20 minutes, a camera (access not denied), no photo
    /// being saved and no choice open.
    var canTakePhoto: Bool {
        hasRecentBrew && cameraAvailability == .available && !isSaving && !isChoosing
    }

    // MARK: - Reading

    /// Reads the brews and the camera's availability again. Called when the title screen appears,
    /// after every save of the store and now and then while it stays open.
    func reload() {
        cameraAvailability = camera.availability()
        refreshCandidates()
    }

    private func refreshCandidates() {
        var fresh: [CupShotBrew] = []
        do {
            let brews = try store.brewsNewestFirst()
            let moment = now()
            let shows = Self.showsBrewShot(brewedAt: brews.map { brew in brew.brewedAt }, now: moment)
            if shows != hasRecentBrew {
                hasRecentBrew = shows
            }
            let ids = Self.recentIDs(brews.map { (id: $0.localID, brewedAt: $0.brewedAt) }, now: moment)
            let texts = BrewPhotoTexts(vocabulary: vocabulary, language: language, locale: locale, calendar: calendar, bundle: bundle)
            let clock = DateFormatter()
            clock.locale = locale
            clock.calendar = calendar
            clock.timeZone = calendar.timeZone
            clock.dateStyle = .none
            clock.timeStyle = .short
            for id in ids {
                guard let brew = brews.first(where: { $0.localID == id }) else {
                    continue
                }
                fresh.append(CupShotBrew(
                    id: brew.localID,
                    title: texts.photoLabel(method: brew.method, bag: brew.shelfEntry, date: brew.brewedAt),
                    time: clock.string(from: brew.brewedAt)
                ))
            }
        } catch {
            fresh = []
            if hasRecentBrew {
                hasRecentBrew = false
            }
        }
        // Assigned only when it changed, so a periodic reload does not redraw the screen.
        if fresh != candidates {
            candidates = fresh
        }
    }

    // MARK: - Shooting and choosing

    /// Opens the camera, if a brew of the last 20 minutes still exists.
    func start() {
        outcome = nil
        refreshCandidates()
        guard canTakePhoto else {
            return
        }
        isCapturing = true
    }

    /// The camera was dismissed without a photo.
    func cancel() {
        isCapturing = false
    }

    /// The photo was taken. One candidate gets it at once; several make the model hold it until
    /// `choose`; none (the 20 minutes ran out while the camera was up) saves nothing.
    func add(_ capture: LabelPhotoCapture) async {
        isCapturing = false
        outcome = nil
        refreshCandidates()
        guard let first = candidates.first else {
            outcome = .failed(.brewNotFound)
            return
        }
        if candidates.count == 1 {
            await save(capture, to: first.id)
        } else {
            pending = PendingCapture(capture: capture, choices: candidates)
        }
    }

    /// Takes the held photo at once (so a cancel that follows finds nothing to drop) and saves it on
    /// the chosen brew in the returned task. A brew that was not offered, or no held photo, changes
    /// nothing and returns nil.
    @discardableResult
    func choose(_ id: UUID) -> Task<Void, Never>? {
        guard let held = pending, held.choices.contains(where: { $0.id == id }) else {
            return nil
        }
        pending = nil
        return Task { [self] in
            await save(held.capture, to: id)
        }
    }

    /// Drops the held photo: nothing is saved.
    func cancelChoice() {
        pending = nil
    }

    private func save(_ capture: LabelPhotoCapture, to brewID: UUID) async {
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
