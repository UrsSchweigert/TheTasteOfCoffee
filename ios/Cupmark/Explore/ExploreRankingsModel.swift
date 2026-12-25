import Foundation
import Observation

/// What a ranking is filtered by (M4-T25, docs/04 F4): nothing (all coffees) or one facet, because the server keeps one
/// list per single facet and refuses two filters (`GET /rankings`).
enum RankingFacet: String, CaseIterable, Identifiable, Sendable {
    case all
    case origin
    case process
    case roastLevel = "roast_level"
    case method
    case priceBand = "price_band"

    var id: String { rawValue }
}

/// The values a facet offers, built from the bundled vocabulary (no typed search, invariant 1). The server does not rank
/// blend, other and unknown origins, nor other and unknown processes, and ranks a region as its country, so the origin
/// facet offers countries only.
enum RankingFacetValues {
    /// The origins a ranking can be filtered by: the countries (top-level entries), without blend, other and unknown.
    static var origins: [Vocabulary.Origin] {
        let excluded: [Vocabulary.Origin] = [.blend, .other, .unknown]
        return Vocabulary.Origin.allCases.filter { origin in
            origin.country == nil && !excluded.contains(origin)
        }
    }

    /// The processes a ranking can be filtered by, without other and unknown.
    static var processes: [Vocabulary.Process] {
        let excluded: [Vocabulary.Process] = [.other, .unknown]
        return Vocabulary.Process.allCases.filter { process in !excluded.contains(process) }
    }

    static var roastLevels: [Vocabulary.RoastLevel] { Vocabulary.RoastLevel.allCases }
    static var methods: [Vocabulary.Method] { Vocabulary.Method.allCases }
    static var priceBands: [Vocabulary.PriceBand] { Vocabulary.PriceBand.allCases }
}

/// One place of a ranking: its rank, counted in the server's order and never changed, the bean and its overall mean.
struct RankingRow: Identifiable, Equatable, Sendable {
    let rank: Int
    let beanID: String
    let overall: Double
    /// The server's number of distinct raters (the minimum or more); nil when the server sent none.
    var raters: Int?

    var id: Int { rank }
}

/// The rankings of Explore (M4-T25): one page at a time in the server's order. A ranking never reorders, filters or
/// marks a place on the device (no placement exists here). Nothing is stored: the rows and the beans' names live in
/// this model for as long as the screen is open.
@MainActor
@Observable
final class ExploreRankingsModel {
    enum State: Equatable, Sendable {
        /// A facet is chosen without its value: nothing is asked yet.
        case needsValue
        case loading
        /// The rows are in `rows`.
        case loaded
        /// The server's list is empty: nothing ranks there yet.
        case empty
        /// The stored ranking is too old (`not_available`).
        case notAvailable
        /// No paid access: the locked state with the paywall entry, without a request when the device knows it.
        case locked
        /// 403 `consent_required` (ADR 0120): the local-only note, never the paywall entry.
        case localOnly
        /// Offline or a failed read.
        case failed
    }

    /// Rows per page.
    static let pageSize = 20

    var facet: RankingFacet = .all
    var origin: Vocabulary.Origin?
    var process: Vocabulary.Process?
    var roastLevel: Vocabulary.RoastLevel?
    var method: Vocabulary.Method?
    var priceBand: Vocabulary.PriceBand?

    private(set) var state: State = .loading
    private(set) var rows: [RankingRow] = []
    private(set) var nextCursor: API.Cursor?
    private(set) var isLoadingMore = false
    /// How many places the server's pages held so far, shown or not: the next page's first rank follows it.
    private var placesSeen = 0
    /// The names of the rows' beans: the shelf's titles, and those read in this session (`ExploreNames`).
    let names: ExploreNames

    private let reader: (any ExploreReading)?

    init(reader: (any ExploreReading)?, names: ExploreNames) {
        self.reader = reader
        self.names = names
    }

    /// The one filter of the request: nil for all coffees, and nil while the chosen facet has no value
    /// (`needsValue`).
    var filter: APIClient.RankingFilter? {
        switch facet {
        case .all: return nil
        case .origin: return origin.map { value in .origin(value) }
        case .process: return process.map { value in .process(value) }
        case .roastLevel: return roastLevel.map { value in .roastLevel(value) }
        case .method: return method.map { value in .method(value) }
        case .priceBand: return priceBand.map { value in .priceBand(value) }
        }
    }

    /// Whether the chosen facet still waits for its value.
    var needsValue: Bool {
        facet != .all && filter == nil
    }

    /// What a new read depends on: the screen reads again when it changes.
    var requestKey: String {
        guard let filter else {
            return needsValue ? facet.rawValue + ":" : "all"
        }
        let item = filter.queryItem
        return item.name + ":" + (item.value ?? "")
    }

    /// Reads the first page for the current choice. Without paid access (as the device knows it) nothing is asked and
    /// the state is `locked`; a 403 from the server says the same.
    func load(entitlement: Entitlement?, mode: SharingMode = .community) async {
        rows = []
        placesSeen = 0
        nextCursor = nil
        // Local-only mode (ADR 0112 point 3): no rankings and no request; the screen shows the local-only note.
        guard !mode.isLocalOnly else {
            state = .needsValue
            return
        }
        guard entitlement?.canAddOrEditPaidContent() == true else {
            state = .locked
            return
        }
        guard !needsValue else {
            state = .needsValue
            return
        }
        guard let reader else {
            state = .failed
            return
        }
        state = .loading
        let key = requestKey
        do {
            let page = try await reader.listRankings(filter: filter, cursor: nil, limit: ExploreRankingsModel.pageSize)
            guard !Task.isCancelled, key == requestKey else {
                return
            }
            apply(page, startingAt: 1)
        } catch {
            guard !Task.isCancelled, key == requestKey else {
                return
            }
            state = ExploreRankingsModel.state(for: error)
        }
        await loadBeans()
    }

    /// Reads the next page and appends it; its ranks go on from the last row's.
    func loadMore() async {
        guard let reader, let cursor = nextCursor, !isLoadingMore, state == .loaded else {
            return
        }
        isLoadingMore = true
        defer { isLoadingMore = false }
        let key = requestKey
        do {
            let page = try await reader.listRankings(filter: filter, cursor: cursor, limit: ExploreRankingsModel.pageSize)
            guard !Task.isCancelled, key == requestKey else {
                return
            }
            apply(page, startingAt: placesSeen + 1)
        } catch {
            // The rows already shown stay; the button stays to try again.
            return
        }
        await loadBeans()
    }

    /// The state of a page. A page whose overall lies off the bean scale is on another scale and is shown as a whole
    /// or not at all; an empty `ok` page means nothing ranks yet.
    private func apply(_ page: API.RankingPage, startingAt first: Int) {
        if page.status == .notAvailable {
            rows = []
            nextCursor = nil
            state = .notAvailable
            return
        }
        let scale = Vocabulary.Ranges.scale
        guard page.items.allSatisfy({ item in scale.minimum <= item.overall && item.overall <= scale.maximum }) else {
            rows = []
            nextCursor = nil
            state = .failed
            return
        }
        // A place whose rater count is under the minimum is not shown: the server never sends one, and the card has no
        // sentence for it. The places keep their server ranks.
        let added = page.items.enumerated().compactMap { index, item -> RankingRow? in
            if let raters = item.raters, raters < CommunityState.minimumRaters {
                return nil
            }
            return RankingRow(rank: first + index, beanID: item.beanId, overall: item.overall, raters: item.raters)
        }
        rows += added
        placesSeen = first - 1 + page.items.count
        nextCursor = page.nextCursor
        // Pages of places that are all under the minimum leave no rows: more pages may follow, so it is not empty yet.
        state = rows.isEmpty && nextCursor == nil ? .empty : .loaded
    }

    /// Reads the names the rows still need (ids only are sent): at most two at a time, never one the shelf has or this
    /// session read, and a failed one once more at most (`ExploreNames`).
    private func loadBeans() async {
        guard let reader, !Task.isCancelled else {
            return
        }
        await names.read(rows.map(\.beanID), with: reader)
    }

    /// 403 `entitlement_required` is the locked state, 403 `consent_required` the local-only note; anything else
    /// (offline, 5xx, a broken answer) a failed read.
    static func state(for error: Error) -> State {
        switch error as? APIError {
        case .entitlementRequired?: return .locked
        case .consentRequired?: return .localOnly
        default: return .failed
        }
    }
}

/// The name of a catalogue bean as the shelf would show it: its catalogue coffee's name (CoffeeDB, M7-T16), else the
/// Open Food Facts name (untrusted text, shown verbatim only), else its brand, else its attributes in words
/// (`ShelfBeanSummary.title`).
enum ExploreBeanTitle {
    static func summary(of bean: API.Bean) -> ShelfBeanSummary {
        ShelfBeanSummary(apiBean: bean).withCatalogueRoaster(bean.roaster?.name)
    }
}
