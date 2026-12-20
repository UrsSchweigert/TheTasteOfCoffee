import Foundation
import Observation

/// What a CoffeeDB route gave: its value, or "a subscription is needed" (the route's 403, ADR 0093). A typed result, so a
/// caller that gets a refusal is not handling an error.
enum CatalogueResult<Value> {
    case value(Value)
    case subscriptionNeeded

    /// Runs `read`; a 403 (`APIError.entitlementRequired`) becomes `.subscriptionNeeded`, every other failure is thrown.
    static func catching(_ read: () async throws -> Value) async throws -> CatalogueResult<Value> {
        do {
            return .value(try await read())
        } catch APIError.entitlementRequired {
            return .subscriptionNeeded
        }
    }

    var value: Value? {
        if case .value(let value) = self {
            return value
        }
        return nil
    }
}

extension CatalogueResult: Sendable where Value: Sendable {}

extension APIClient {
    /// `GET /roaster_countries`, a 403 as `.subscriptionNeeded`.
    func roasterCountriesResult() async throws -> CatalogueResult<API.RoasterCountryList> {
        try await CatalogueResult.catching { try await listRoasterCountries() }
    }

    /// `GET /roasters`, one page; a 403 as `.subscriptionNeeded`.
    func roastersResult(countryID: ResourceID, cursor: API.Cursor? = nil, limit: Int? = nil) async throws -> CatalogueResult<API.RoasterPage> {
        try await CatalogueResult.catching { try await listRoasters(countryID: countryID, cursor: cursor, limit: limit) }
    }

    /// `GET /roasters/{roaster_id}/coffees`, one page; a 403 as `.subscriptionNeeded`.
    func roasterCoffeesResult(_ roasterID: ResourceID, cursor: API.Cursor? = nil, limit: Int? = nil) async throws -> CatalogueResult<API.CatalogueCoffeePage> {
        try await CatalogueResult.catching { try await listRoasterCoffees(roasterID, cursor: cursor, limit: limit) }
    }

    /// `GET /catalogue_daily`; a 403 as `.subscriptionNeeded`.
    func catalogueDailyResult() async throws -> CatalogueResult<API.CatalogueDaily> {
        try await CatalogueResult.catching { try await getCatalogueDaily() }
    }

    /// `GET /catalogue_coffees/{id}`; a 403 as `.subscriptionNeeded`.
    func catalogueCoffeeResult(_ catalogueCoffeeID: ResourceID) async throws -> CatalogueResult<API.CatalogueCoffeeDetail> {
        try await CatalogueResult.catching { try await getCatalogueCoffee(catalogueCoffeeID) }
    }
}

/// What the phone has learned, once a day, about the two CoffeeDB paths a free or expired person may ask (ADR 0093 point 4).
///
/// A person without paid access asks no CoffeeDB route, except `GET /roaster_countries` and `GET /catalogue_daily` at most
/// once a day each, to learn whether the path exists: a 403 means it does (a teaser may show), any other answer that it
/// does not (the switch is off or the lookup is down: nothing shows). The finding of the day is kept in the app's defaults
/// with its UTC day; it holds no text and nothing about the person.
@MainActor
final class CoffeeDBProbeLedger {
    enum Route: String, CaseIterable, Sendable {
        case roasterCountries
        case catalogueDaily
    }

    enum Finding: String, Sendable {
        /// 403: the path exists and needs a subscription.
        case needsSubscription
        /// Any other answer: no teaser.
        case noTeaser
    }

    static let defaultsKey = "coffeeDBProbeLedger"

    private let defaults: UserDefaults
    private let now: () -> Date

    init(defaults: UserDefaults = .standard, now: @escaping () -> Date = { Date() }) {
        self.defaults = defaults
        self.now = now
    }

    private var today: String {
        API.CalendarDate.utcDay(of: now()).map(\.description) ?? ""
    }

    /// What was found today for `route`; nil when it was not asked today (so it may be asked once).
    func finding(for route: Route) -> Finding? {
        guard let kept = defaults.dictionary(forKey: Self.defaultsKey) as? [String: String], let value = kept[route.rawValue] else {
            return nil
        }
        let parts = value.split(separator: "|", maxSplits: 1).map(String.init)
        guard parts.count == 2, parts[0] == today else {
            return nil
        }
        return Finding(rawValue: parts[1])
    }

    func record(_ finding: Finding, for route: Route) {
        var kept = (defaults.dictionary(forKey: Self.defaultsKey) as? [String: String]) ?? [:]
        kept[route.rawValue] = today + "|" + finding.rawValue
        defaults.set(kept, forKey: Self.defaultsKey)
    }

    func forget() {
        defaults.removeObject(forKey: Self.defaultsKey)
    }
}

/// Whether the app may ask CoffeeDB for this person, and whether a locked teaser shows (ADR 0093 points 4 to 6).
///
/// - Paid access (trial or subscribed) asks every CoffeeDB route as before.
/// - Free and expired people ask none, except the two probes of `CoffeeDBProbeLedger`, at most once a day each.
/// - Until the first read of the entitlement the level is `unknown` and nothing is asked; with no kept entitlement
///   a person counts as free until the server answers, and a paid person is put right by the change notice.
/// - A teaser shows only after a probe answered 403, and never a CoffeeDB value: it is the app's own line.
@MainActor
@Observable
final class CoffeeDBAccess {
    enum Level: Equatable, Sendable {
        case unknown
        case open
        case locked
    }

    private(set) var level: Level = .unknown
    /// The globe and "More Artisans": `GET /roaster_countries` answered 403 today.
    private(set) var needsSubscriptionForRoasters = false
    /// "Highlight of the day": `GET /catalogue_daily` answered 403 today.
    private(set) var needsSubscriptionForHighlight = false

    @ObservationIgnored private let ledger: CoffeeDBProbeLedger
    /// The probes under way: a second call for the same route while one runs asks nothing and returns at once; the first
    /// one sets the teaser when it ends.
    @ObservationIgnored private var asking: Set<CoffeeDBProbeLedger.Route> = []

    init(ledger: CoffeeDBProbeLedger = CoffeeDBProbeLedger()) {
        self.ledger = ledger
    }

    var isOpen: Bool {
        level == .open
    }

    var isLocked: Bool {
        level == .locked
    }

    var showsRoasterTeaser: Bool {
        isLocked && needsSubscriptionForRoasters
    }

    var showsHighlightTeaser: Bool {
        isLocked && needsSubscriptionForHighlight
    }

    /// The level an entitlement gives: paid access opens CoffeeDB, nothing else does.
    static func level(of entitlement: Entitlement?) -> Level {
        guard let entitlement else {
            return .locked
        }
        return entitlement.canAddOrEditPaidContent() ? .open : .locked
    }

    /// Reads the entitlement the provider holds (no request) and sets the level; returns whether the level changed.
    /// Without a provider the person counts as free.
    @discardableResult
    func reload(from provider: (any EntitlementProvider)?) async -> Bool {
        let entitlement = await provider?.current()
        return set(Self.level(of: entitlement))
    }

    /// Sets the level; the teasers follow what the ledger holds for today.
    @discardableResult
    func set(_ newLevel: Level) -> Bool {
        let changed = newLevel != level
        level = newLevel
        if newLevel == .locked {
            needsSubscriptionForRoasters = ledger.finding(for: .roasterCountries) == .needsSubscription
            needsSubscriptionForHighlight = ledger.finding(for: .catalogueDaily) == .needsSubscription
        } else {
            needsSubscriptionForRoasters = false
            needsSubscriptionForHighlight = false
        }
        return changed
    }

    /// For a locked person: finds out once a day whether `route` exists. `read` is the route's request as a typed result.
    /// A held finding of today is used and nothing is asked. A request that did not run to an answer (no network, cancelled)
    /// is not recorded, so a later opening asks again.
    func probe<Value: Sendable>(_ route: CoffeeDBProbeLedger.Route, read: () async throws -> CatalogueResult<Value>) async {
        guard isLocked else {
            return
        }
        if ledger.finding(for: route) == nil {
            guard asking.insert(route).inserted else {
                return
            }
            defer {
                asking.remove(route)
            }
            do {
                switch try await read() {
                case .subscriptionNeeded:
                    ledger.record(.needsSubscription, for: route)
                case .value:
                    ledger.record(.noTeaser, for: route)
                }
            } catch let error as APIError {
                if case .transport = error {
                    return
                }
                ledger.record(.noTeaser, for: route)
            } catch {
                return
            }
        }
        guard isLocked else {
            return
        }
        let needs = ledger.finding(for: route) == .needsSubscription
        switch route {
        case .roasterCountries:
            needsSubscriptionForRoasters = needs
        case .catalogueDaily:
            needsSubscriptionForHighlight = needs
        }
    }
}

/// The three locked teasers (ADR 0093 point 6). A teaser is the app's own line and nothing of CoffeeDB: this model holds
/// the kind and no name, picture, count or country.
struct CoffeeDBTeaserModel: Equatable, Sendable {
    enum Kind: Equatable, Sendable {
        /// The card in place of "Highlight of the day".
        case highlight
        /// The globe of the roaster row.
        case roasters
        /// The line under the Apple results of "More Artisans".
        case artisans
        /// The line of "Beans like yours" on Explore.
        case similar
    }

    let kind: Kind

    var identifier: String {
        switch kind {
        case .highlight: return "teaser-highlight"
        case .roasters: return "teaser-roasters"
        case .artisans: return "teaser-artisans"
        case .similar: return "teaser-similar"
        }
    }

    /// The paywall line the teaser opens it with.
    var line: String {
        switch kind {
        case .highlight: return L10n.teaserHighlight
        case .roasters: return L10n.teaserRoasters
        case .artisans: return L10n.teaserArtisans
        case .similar: return L10n.teaserSimilar
        }
    }
}
