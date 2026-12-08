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

/// "Brew Shot" on the title screen (M2-T55, reworked in M2-T60 and M14-T34): take a picture of the brews just made,
/// with the camera flow of M2-T42b. A brew photo always belongs to a saved brew:
///
/// - the candidates are the brews brewed in the last 20 minutes (`recentWindow`; exactly 20 minutes
///   counts as in, a brew in the future does not), newest first, a pure function of the brew time
///   and the injected clock (`recentIDs`);
/// - with no candidate the Brew Shot is not offered: the home screen does not show its pill at all (M14-T3,
///   `showsBrewShot`), and no camera opens;
/// - with one candidate the camera opens at once and the photo goes to that brew (no extra step);
/// - with several (M14-T34: three brews for the table, one picture of them all) a short checklist comes first
///   (`isSelecting`, `options`): every brew is ticked, the person can untick some (`toggle`), and "Take photo"
///   (`confirmSelection`) opens the camera once the list has closed (`selectionClosed`). Closing the list any
///   other way opens no camera and saves nothing;
/// - the brews the photo is for (`targets`) are fixed when the camera opens: a brew that turns 21 minutes old
///   while the camera is up still gets its photo;
/// - the picture is encoded once and stored once: one file, and one photo record per chosen brew that names it
///   (`AccountStore.addBrewPhoto(toBrewsWithLocalIDs:)`, no change to the store's schema). Deleting one of the
///   brews, or the photo on one of them, keeps the file for the others; the last record takes the file with it.
///
/// The photo goes through the encoder, the 6-photo limit, the metadata stripping and the device-only store of
/// M2-T42b. Nothing is typed (invariant 1) and nothing is sent.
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
    /// The checklist of the brews is shown (several brews in the last 20 minutes). The screen's sheet is bound
    /// to it; `selectionClosed()` is called when the sheet has gone.
    var isSelecting = false
    /// The brews of the checklist: the candidates at the moment the pill was tapped, newest first. The list keeps
    /// them while it is open, also when one ages out of the 20 minutes.
    private(set) var options: [CupShotBrew] = []
    /// The ticked brews of the checklist.
    private(set) var selection: Set<UUID> = []
    /// "Take photo" was tapped: the camera opens when the checklist has closed.
    private var opensCameraAfterSelection = false
    /// The brews the next photo is for, fixed when the camera opens.
    private(set) var targets: [UUID] = []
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

    /// The Brew Shot can start: a brew of the last 20 minutes, a camera (access not denied), no photo
    /// being saved and no checklist open.
    var canTakePhoto: Bool {
        hasRecentBrew && cameraAvailability == .available && !isSaving && !isSelecting
    }

    /// Whether `id` is ticked in the checklist.
    func isSelected(_ id: UUID) -> Bool {
        selection.contains(id)
    }

    /// "Take photo" needs at least one ticked brew.
    var canConfirmSelection: Bool {
        isSelecting && !selection.isEmpty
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

    // MARK: - Choosing and shooting

    /// The pill was tapped. One brew of the last 20 minutes: the camera opens. Several: the checklist, every
    /// brew ticked. None (or no camera): nothing.
    func start() {
        outcome = nil
        refreshCandidates()
        guard canTakePhoto, let first = candidates.first else {
            return
        }
        if candidates.count == 1 {
            targets = [first.id]
            isCapturing = true
        } else {
            options = candidates
            selection = Set(candidates.map(\.id))
            opensCameraAfterSelection = false
            isSelecting = true
        }
    }

    /// Ticks or unticks a brew of the checklist. A brew that is not on the list changes nothing.
    func toggle(_ id: UUID) {
        guard isSelecting, options.contains(where: { $0.id == id }) else {
            return
        }
        if selection.contains(id) {
            selection.remove(id)
        } else {
            selection.insert(id)
        }
    }

    /// "Take photo": the ticked brews, in the list's order, are what the photo is for. Closes the checklist; the
    /// camera opens in `selectionClosed()`, once the sheet has gone (a cover presented while a sheet is still
    /// leaving is dropped). Nothing without a ticked brew.
    func confirmSelection() {
        guard canConfirmSelection else {
            return
        }
        targets = options.map(\.id).filter { selection.contains($0) }
        opensCameraAfterSelection = true
        isSelecting = false
    }

    /// Closes the checklist without a photo.
    func cancelSelection() {
        opensCameraAfterSelection = false
        isSelecting = false
    }

    /// The checklist has gone from the screen: the camera opens after "Take photo", and nothing happens after a
    /// cancel or a swipe down.
    func selectionClosed() {
        isSelecting = false
        options = []
        selection = []
        guard opensCameraAfterSelection else {
            targets = []
            return
        }
        opensCameraAfterSelection = false
        isCapturing = true
    }

    /// The camera was dismissed without a photo.
    func cancel() {
        isCapturing = false
        targets = []
    }

    /// The photo was taken: it is stored once and linked to each of the brews it was taken for. Without a start
    /// before it, it is for every brew of the last 20 minutes; with none, nothing is saved.
    func add(_ capture: LabelPhotoCapture) async {
        isCapturing = false
        outcome = nil
        var brews = targets
        targets = []
        if brews.isEmpty {
            refreshCandidates()
            brews = candidates.map(\.id)
        }
        guard !brews.isEmpty else {
            outcome = .failed(.brewNotFound)
            return
        }
        await save(capture, to: brews)
    }

    /// Encodes the picture once and links it to the brews. A brew that is gone or already holds the most photos
    /// is left out; when that leaves none, the failure says why and nothing is stored.
    private func save(_ capture: LabelPhotoCapture, to brews: [UUID]) async {
        isSaving = true
        defer { isSaving = false }
        do {
            let jpeg = try await encodeCapture(capture)
            try store.addBrewPhoto(toBrewsWithLocalIDs: brews, jpeg: jpeg, createdAt: now())
            outcome = .saved
        } catch {
            outcome = .failed(BrewPhotosModel.failure(for: error))
        }
    }

    func clearOutcome() {
        outcome = nil
    }
}
