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

/// "Brew Shot" on the title screen (M2-T55, reworked in M2-T60, M14-T34 and M14-T37): take a picture of the brew just
/// made, with the camera flow of M2-T42b. A brew photo always belongs to a saved brew:
///
/// - the candidates are the brews brewed in the last 20 minutes (`recentWindow`; exactly 20 minutes
///   counts as in, a brew in the future does not), newest first, a pure function of the brew time
///   and the injected clock (`recentIDs`);
/// - with no candidate the Brew Shot is not offered: the home screen does not show its pill at all (M14-T3,
///   `showsBrewShot`), and no camera opens;
/// - with one candidate the camera opens at once and the photo goes to that brew (no extra step);
/// - with several a short single choice comes first (`isSelecting`, `options`; M14-T37, owner 2026-12-08: "please
///   make the shot selection a single selection"): the newest brew is chosen, the person can choose another
///   (`select`), and "Take photo" (`confirmSelection`) opens the camera once the list has closed
///   (`selectionClosed`). Closing the list any other way opens no camera and saves nothing;
/// - the brew the photo is for (`target`) is fixed when the camera opens: a brew that turns 21 minutes old
///   while the camera is up still gets its photo;
/// - one picture goes to exactly that one brew. M14-T34 linked one picture to several brews (one file, one photo
///   record per brew); pictures taken then are still on the phone, so the store keeps that way of writing
///   (`AccountStore.addBrewPhoto(toBrewsWithLocalIDs:)`, called here with one brew), the delete path that keeps a
///   file another record names, and the lists that show such a picture once.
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
    /// The choice of the brew is shown (several brews in the last 20 minutes). The screen's sheet is bound
    /// to it; `selectionClosed()` is called when the sheet has gone.
    var isSelecting = false
    /// The brews of the choice: the candidates at the moment the pill was tapped, newest first. The list keeps
    /// them while it is open, also when one ages out of the 20 minutes.
    private(set) var options: [CupShotBrew] = []
    /// The one chosen brew of the choice (M14-T37): the newest at first; nil while no choice is open.
    private(set) var selection: UUID?
    /// "Take photo" was tapped: the camera opens when the choice has closed.
    private var opensCameraAfterSelection = false
    /// The brew the next photo is for, fixed when the camera opens.
    private(set) var target: UUID?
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
    /// being saved and no choice open.
    var canTakePhoto: Bool {
        hasRecentBrew && cameraAvailability == .available && !isSaving && !isSelecting
    }

    /// Whether `id` is the chosen brew of the choice.
    func isSelected(_ id: UUID) -> Bool {
        selection == id
    }

    /// "Take photo" needs the choice to be open; one brew is always chosen while it is.
    var canConfirmSelection: Bool {
        isSelecting && selection != nil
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

    /// The pill was tapped. One brew of the last 20 minutes: the camera opens. Several: the single choice, the
    /// newest brew chosen. None (or no camera): nothing.
    func start() {
        outcome = nil
        refreshCandidates()
        guard canTakePhoto, let first = candidates.first else {
            return
        }
        if candidates.count == 1 {
            target = first.id
            isCapturing = true
        } else {
            options = candidates
            selection = first.id
            opensCameraAfterSelection = false
            isSelecting = true
        }
    }

    /// Chooses a brew of the choice; the one chosen before is no longer chosen. A brew that is not on the list
    /// changes nothing, and tapping the chosen brew keeps it (one brew is always chosen).
    func select(_ id: UUID) {
        guard isSelecting, options.contains(where: { $0.id == id }) else {
            return
        }
        selection = id
    }

    /// "Take photo": the chosen brew is what the photo is for. Closes the choice; the camera opens in
    /// `selectionClosed()`, once the sheet has gone (a cover presented while a sheet is still leaving is dropped).
    func confirmSelection() {
        guard canConfirmSelection, let chosen = selection else {
            return
        }
        target = chosen
        opensCameraAfterSelection = true
        isSelecting = false
    }

    /// Closes the choice without a photo.
    func cancelSelection() {
        opensCameraAfterSelection = false
        isSelecting = false
    }

    /// The choice has gone from the screen: the camera opens after "Take photo", and nothing happens after a
    /// cancel or a swipe down.
    func selectionClosed() {
        isSelecting = false
        options = []
        selection = nil
        guard opensCameraAfterSelection else {
            target = nil
            return
        }
        opensCameraAfterSelection = false
        isCapturing = true
    }

    /// The camera was dismissed without a photo.
    func cancel() {
        isCapturing = false
        target = nil
    }

    /// The photo was taken: it is stored and linked to the one brew it was taken for. Without a start before it,
    /// it is for the newest brew of the last 20 minutes; with none, nothing is saved.
    func add(_ capture: LabelPhotoCapture) async {
        isCapturing = false
        outcome = nil
        var brew = target
        target = nil
        if brew == nil {
            refreshCandidates()
            brew = candidates.first?.id
        }
        guard let brew else {
            outcome = .failed(.brewNotFound)
            return
        }
        await save(capture, to: brew)
    }

    /// Encodes the picture and links it to the brew. A brew that is gone or already holds the most photos gets
    /// none: the failure says why and nothing is stored.
    private func save(_ capture: LabelPhotoCapture, to brew: UUID) async {
        isSaving = true
        defer { isSaving = false }
        do {
            let jpeg = try await encodeCapture(capture)
            try store.addBrewPhoto(toBrewsWithLocalIDs: [brew], jpeg: jpeg, createdAt: now())
            outcome = .saved
        } catch {
            outcome = .failed(BrewPhotosModel.failure(for: error))
        }
    }

    func clearOutcome() {
        outcome = nil
    }
}
