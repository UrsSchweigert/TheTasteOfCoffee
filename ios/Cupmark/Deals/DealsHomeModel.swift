import Foundation
import Observation

// The "Deals" row and list (ADR 0121 point 6) and the shelf of bags in its place (ADR 0122 point 7). Both exist only
// behind the lawyer preview's build switch, for a signed-in person, and only while the server says there are deals.
// Nothing about a deal is kept on the phone, only a yes or no "there were bags" per shelf.

/// What stands where the Deals row is. The shelves that have room are decided with the screen's appearance.
enum DealsSlot: Equatable {
    case nothing
    case row
    /// The shelves' room, reserved while the first read is out.
    case loading(DealShelves)
    /// A shelf with room and no bags stays empty.
    case shelf(DealShelves)
    /// Room was reserved and no bags came: the row at its top until the next appearance.
    case rowInShelfSpace(DealShelves)
}

/// The two reads of the deals; a fake in the tests.
protocol DealsReading: Sendable {
    func getOffersStatus() async throws -> API.OffersStatus
    func listDeals() async throws -> API.Deals
}

extension APIClient: DealsReading {}

/// What the title screen keeps for the deals: whether the row shows, and the counter of shown and tapped deals.
///
/// `GET /offers/status` is asked at most once a UTC day; the day and the yes or no of the answer are kept in the app's
/// defaults (nothing about a person or a deal). A request that got no answer is not counted and is tried again. With the
/// build switch off or without a sign-in nothing is asked and nothing shows.
@MainActor
@Observable
final class DealsHomeModel {
    nonisolated static let dayKey = "dealsStatusDay"
    nonisolated static let answerKey = "dealsStatusAvailable"

    nonisolated static let hadBagsKey = "dealsHadBags"
    nonisolated static let hadHighlightKey = "dealsHadRoasterShelf"
    /// An answer of `GET /deals` older than this is read again when the app comes to the foreground.
    nonisolated static let readLifetime: TimeInterval = 3_600

    private(set) var isRowShown = false
    /// Decided when the title screen appears and kept while it is on view: each shelf's room.
    private(set) var reserved = DealShelves()
    /// The deals of the last read; nil before one. Held in memory only; empty after a failed read.
    private(set) var listed: [API.Deal]?
    @ObservationIgnored private var readAt: Date?
    @ObservationIgnored private var isReading = false
    @ObservationIgnored private var isEligible = false
    @ObservationIgnored let previewSwitch: LawyerPreviewConsent
    @ObservationIgnored private let defaults: UserDefaults
    @ObservationIgnored private let now: @Sendable () -> Date
    @ObservationIgnored private let consent: @MainActor () -> PlacementCountingConsent
    @ObservationIgnored private var isAsking = false
    @ObservationIgnored private var keptBatcher: PlacementEventBatcher?
    @ObservationIgnored private var keptPictures: DealPictures?

    init(
        previewSwitch: LawyerPreviewConsent = .live,
        defaults: UserDefaults = .standard,
        now: @escaping @Sendable () -> Date = { Date() },
        consent: @escaping @MainActor () -> PlacementCountingConsent = { PlacementCountingConsent.app }
    ) {
        self.previewSwitch = previewSwitch
        self.defaults = defaults
        self.now = now
        self.consent = consent
    }

    var slot: DealsSlot {
        guard reserved != DealShelves() else {
            return isRowShown ? .row : .nothing
        }
        let empty = DealShelves(deals: reserved.deals.map { _ in [] }, highlight: reserved.highlight.map { _ in [] })
        guard let listed else {
            return .loading(empty)
        }
        let content = DealShelf.shelves(listed.filter { deal in DealShelf.isCurrent(deal, at: now()) })
        let shelves = DealShelves(deals: reserved.deals.map { _ in content.deals }, highlight: reserved.highlight.map { _ in content.highlight })
        return shelves == empty ? .rowInShelfSpace(empty) : .shelf(shelves)
    }

    /// The title screen appears (start, return, foreground): row or shelf is decided here and nowhere else. On a first
    /// run (no bags and no brews of the person's own) it is the row.
    func appear(isSignedIn: Bool, offersOn: Bool, isFirstRun: Bool) {
        isEligible = previewSwitch.isOn && isSignedIn && offersOn && !isFirstRun
        reserved = DealShelves(
            deals: isEligible && defaults.bool(forKey: Self.hadBagsKey) ? [] : nil,
            highlight: isEligible && defaults.bool(forKey: Self.hadHighlightKey) ? [] : nil
        )
    }

    /// After `appear`: the day's status, then `GET /deals` when a shelf is possible: once a start, and again on the
    /// foreground when the answer is over an hour old. It changes what is in the reserved room, never row or shelf.
    /// `offersOn` is the answer now: the foreground also comes while the screen is not on view, so it may have changed
    /// since the last appearance, and with offers off nothing is read.
    func refresh(
        reader: (any DealsReading)?, isSignedIn: Bool, offersOn: Bool, isForeground: Bool, pictures: DealPictures?
    ) async {
        await load(reader: reader, isSignedIn: isSignedIn)
        guard isEligible, offersOn, let reader else {
            return
        }
        guard isRowShown else {
            // No deals, or no answer.
            listed = []
            readAt = nil
            keepShelves([])
            return
        }
        let isStale = readAt.map { isForeground && now().timeIntervalSince($0) > Self.readLifetime } ?? true
        guard isStale, !isReading else {
            return
        }
        isReading = true
        defer { isReading = false }
        do {
            let deals = try await reader.listDeals().deals.filter { deal in PlacementEventBatcher.isPlacementID(deal.placementId) }
            listed = deals
            readAt = now()
            await pictures?.keepOnly(DealShelf.imageIDs(of: deals))
            keepShelves(deals.filter { deal in DealShelf.isCurrent(deal, at: now()) })
        } catch is CancellationError {
            return
        } catch {
            guard !Task.isCancelled else {
                return
            }
            listed = []
            readAt = now()
            keepShelves([])
        }
    }

    /// Sets `isRowShown`, asking the server only when nothing was answered today. Any error hides the row.
    func load(reader: (any DealsReading)?, isSignedIn: Bool) async {
        guard previewSwitch.isOn, isSignedIn, let reader else {
            isRowShown = false
            return
        }
        let today = PlacementEventBatcher.utcDay(of: now())
        if defaults.string(forKey: Self.dayKey) == today {
            isRowShown = defaults.bool(forKey: Self.answerKey)
            return
        }
        guard !isAsking else {
            return
        }
        isAsking = true
        defer { isAsking = false }
        do {
            let status = try await reader.getOffersStatus()
            keep(status.dealsAvailable, day: today)
        } catch APIError.transport {
            isRowShown = false
        } catch is CancellationError {
            isRowShown = false
        } catch {
            keep(false, day: today)
        }
    }

    /// The bags' pictures, made once and shared by the list and the title screen.
    func pictures(reader: (any DealPictureReading)?, vision: PackageVision) -> DealPictures {
        if let keptPictures {
            return keptPictures
        }
        let made = DealPictures(reader: reader, vision: vision)
        keptPictures = made
        return made
    }

    /// The batcher of placement events, made once; it records nothing without the counting consent.
    func batcher(client: any PlacementEventSending) -> PlacementEventBatcher {
        if let keptBatcher {
            return keptBatcher
        }
        let made = PlacementEventBatcher(client: client, defaults: defaults, now: now, consent: consent)
        keptBatcher = made
        return made
    }

    /// "Open product" on the sheet of a title screen bag: counts a tap for the deal and gives the bag's redirect.
    func tappedProduct(_ item: DealShelfItem, baseURL: URL?, client: any PlacementEventSending) -> URL? {
        DealsListModel(batcher: batcher(client: client)).tappedProduct(item, baseURL: baseURL)
    }

    /// The foreground: sends what is due. Nothing with the build switch off.
    func sendEvents(client: (any PlacementEventSending)?) async {
        guard previewSwitch.isOn, let client else {
            return
        }
        await batcher(client: client).sendIfDue()
    }

    /// Forgets the day's answer and whether there were bags (UI-test launches).
    nonisolated static func forget(in defaults: UserDefaults = .standard) {
        forgetDay(in: defaults)
        defaults.removeObject(forKey: hadBagsKey)
        defaults.removeObject(forKey: hadHighlightKey)
    }

    nonisolated static func forgetDay(in defaults: UserDefaults) {
        defaults.removeObject(forKey: dayKey)
        defaults.removeObject(forKey: answerKey)
    }

    /// A yes or no per shelf; nothing about a deal.
    private func keepShelves(_ deals: [API.Deal]) {
        let content = DealShelf.shelves(deals)
        defaults.set(!content.deals.isEmpty, forKey: Self.hadBagsKey)
        defaults.set(!content.highlight.isEmpty, forKey: Self.hadHighlightKey)
    }

    private func keep(_ available: Bool, day: String) {
        defaults.set(day, forKey: Self.dayKey)
        defaults.set(available, forKey: Self.answerKey)
        isRowShown = available
    }
}
