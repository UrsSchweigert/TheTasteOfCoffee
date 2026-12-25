import Foundation
import XCTest
@testable import Cupmark

/// A small in-memory Cupmark API for the outbox tests (M2-T16), served through
/// `StubServer`, which records every request. Sendable: it holds only its backend and stub, both Sendable.
final class FakeSyncServer: Sendable {
    let backend: FakeSyncBackend
    let stub: StubServer

    init() throws {
        let backend = FakeSyncBackend()
        self.backend = backend
        stub = try StubServer { request in try backend.respond(request) }
    }

    /// The requests so far, as `METHOD /path`.
    var log: [String] {
        stub.requests.map { request in "\(request.method) \(request.path)" }
    }

    var requests: [RecordedRequest] { stub.requests }

    /// A client whose requests go to this server.
    func client(tokens: any TokenProvider = FakeTokenProvider()) -> APIClient {
        APIClient(baseURL: stub.baseURL, tokenProvider: tokens, session: stub.makeSession(), imageCache: nil)
    }
}

/// The state and answers of `FakeSyncServer`. It keeps beans, shelf entries, brews, recipes
/// and the profile, answers the routes the engine uses with their contract statuses, and
/// lets a test answer any request itself first (`setOverride`).
final class FakeSyncBackend: @unchecked Sendable {
    /// Answers a request before the fake does; nil lets the fake answer. Throw a `URLError`
    /// to fail the request in transport.
    typealias Override = @Sendable (RecordedRequest) throws -> StubResponse?

    private let lock = NSLock()
    private var nextID = 1
    private var beans: [String: API.Bean] = [:]
    private var shelf: [String: API.ShelfEntryInput] = [:]
    private var brews: [String: API.BrewInput] = [:]
    private var recipes: [String: API.RecipeInput] = [:]
    private var profile: API.Profile?
    /// Open Food Facts products by 13-digit barcode, as the server's cache holds them (M2-T25).
    private var openFoodFacts: [String: API.OpenFoodFactsProduct] = [:]
    private var override: Override?
    /// A server before ADR 0064 (M2-T150): `PUT /shelf/{id}` answers 409 when the coffee would change while brews
    /// reference the entry. The app keeps its revert for such a server (ADR 0064 point 18).
    private var locksBeanWithBrews = false
    /// The catalogue coffees the pick flow knows (M7-T26), by id, each with its roaster, and the
    /// lookup's switch (ADR 0067 point 4). Off: the coffee routes and a create with a coffee answer
    /// 404, and a bean read answers the kept coffee without the roaster.
    private var catalogueCoffees: [String: (coffee: API.BeanCatalogueCoffee, roaster: API.Roaster?)] = [:]
    private var catalogueOff = false
    /// The change cursor (M19-T61, ADR 0101): off is a server before contract 0.41.0 (no `sync_cursor`, and a 400 for
    /// `updated_since`, which it does not know). Every change is counted either way.
    private var servesChangeCursor = false
    /// A counter that goes up with every change of a shelf entry, brew or recipe.
    private var revision = 0
    /// The revision of the last change of each item, by `<list>/<id>`.
    private var changedAt: [String: Int] = [:]
    /// The deletions, in order: list, id, revision.
    private var deletions: [(list: String, id: String, revision: Int)] = []
    /// Cursors of a revision below this answer `full_resync` (the deletion log does not reach back).
    private var oldestCursorRevision = 0
    /// How many revisions an incremental answer reaches back before its cursor (the real server: 2 minutes), so a
    /// change can arrive twice.
    private var cursorOverlap = 0
    /// The `Idempotency-Key`s of the creates (M19-T64), by `<list>/<key>`: the canonical body and the id made.
    private var idempotencyKeys: [String: (body: Data, id: String)] = [:]
    /// False: the server ignores the header, as one before contract 0.41.0.
    private var honoursIdempotencyKey = true
    /// See `setAgreements(switchOn:)`.
    private var agreementsSwitch: Bool?
    /// See `setRefusesWithoutConsent(_:)`.
    private var refusesWithoutConsent = false
    private var answeredAt: API.Timestamp?
    private var aiTermsAt: API.Timestamp?
    /// The fake's clock for the two dates: one second later for every date it sets.
    private var agreementClock: Int64 = 1_797_000_000_000
    /// The pick lists (M7-T27): the countries, the roasters by country id, the listed coffees by roaster id.
    private var roasterCountries: [API.RoasterCountry] = []
    private var roastersByCountry: [String: [API.RoasterSummary]] = [:]
    private var coffeesByRoaster: [String: [API.CatalogueCoffee]] = [:]

    func setOverride(_ override: Override?) {
        lock.withLock { self.override = override }
    }

    /// The answers of the lawyer preview (contract 0.52.0, ADR 0112, 0113, 0114): nil (the default) is a server before
    /// them, which stores a profile write as it is. Set, the fake stores a write as the server does (the roaster-talks
    /// and offers answers left out are false, `ai_terms_version` left out keeps the stored one, `agreements_version` left
    /// out stores none), sets the two dates when their answers change, and sends `agreements` in every profile answer
    /// while `switchOn` is true (the server's `sharing-enabled`), none while it is false.
    func setAgreements(switchOn: Bool?) {
        lock.withLock { agreementsSwitch = switchOn }
    }

    /// Contract 0.58.0 (ADR 0120): while true and the sharing switch is on, the seven shared writes and the four
    /// community reads answer 403 `{"code": "consent_required"}` and store nothing, unless the stored profile has all
    /// three sharing answers true. Everything else (profile, deletes, recipes, reads of the person's own items) as before.
    func setRefusesWithoutConsent(_ refuses: Bool) {
        lock.withLock { refusesWithoutConsent = refuses }
    }

    /// The routes ADR 0120 refuses, as `METHOD` and path parts with `*` for an id.
    static let consentRoutes: [(method: String, parts: [String])] = [
        ("POST", ["beans"]), ("POST", ["beans", "*", "label_photos"]), ("POST", ["label_photos", "*", "complete"]),
        ("POST", ["shelf"]), ("PUT", ["shelf", "*"]), ("POST", ["brews"]), ("PUT", ["brews", "*"]),
        ("GET", ["beans", "*", "community"]), ("GET", ["beans", "*", "recipes", "top"]), ("GET", ["rankings"]),
        ("GET", ["shelf_community"]),
    ]

    /// The refusal of ADR 0120 for this request, nil when it goes on. Called with `lock` held.
    private func consentRefusal(_ request: RecordedRequest, _ parts: [String]) -> StubResponse? {
        guard refusesWithoutConsent, agreementsSwitch == true else {
            return nil
        }
        let refused = FakeSyncBackend.consentRoutes.contains { route in
            route.method == request.method && route.parts.count == parts.count
                && zip(route.parts, parts).allSatisfy { pattern, part in pattern == "*" || pattern == part }
        }
        let consent = profile?.consent
        let allThree = consent?.contributeToAggregates == true && consent?.contributeShelfStatistics == true
            && consent?.contributeRoasterTalks == true
        guard refused, !allThree else {
            return nil
        }
        return StubResponse(status: 403, body: Data(#"{"code":"consent_required"}"#.utf8))
    }

    /// The dates the fake set, as `agreements` states them.
    var storedAgreementDates: (answeredAt: API.Timestamp?, aiTermsAt: API.Timestamp?) {
        lock.withLock { (answeredAt, aiTermsAt) }
    }

    /// Makes the fake answer like a server of contract 0.41.0 (true) or an older one (false, the default).
    func setServesChangeCursor(_ serves: Bool) {
        lock.withLock { servesChangeCursor = serves }
    }

    /// Cursors made before now answer `full_resync` from here on.
    func expireChangeCursors() {
        lock.withLock { oldestCursorRevision = revision + 1 }
    }

    /// An incremental answer reaches back `revisions` changes before its cursor.
    func setCursorOverlap(_ revisions: Int) {
        lock.withLock { cursorOverlap = revisions }
    }

    /// False: the server ignores `Idempotency-Key`, as one before contract 0.41.0.
    func setHonoursIdempotencyKey(_ honours: Bool) {
        lock.withLock { honoursIdempotencyKey = honours }
    }

    /// Makes the fake answer like a server without ADR 0064 (the 409 of D14).
    func setLocksBeanWithBrews(_ locks: Bool) {
        lock.withLock { locksBeanWithBrews = locks }
    }

    /// A new server-style id: a ULID of 26 Crockford base32 characters.
    func makeID() -> String {
        lock.withLock {
            defer { nextID += 1 }
            return FakeSyncBackend.id(nextID)
        }
    }

    static func id(_ n: Int) -> String {
        "01JDQ6Y8Z5W4V3T2S1R0P9" + String(format: "%04d", n)
    }

    // MARK: - Seeding and reading the server's state

    func seed(bean: API.Bean) {
        lock.withLock { beans[bean.beanId] = bean }
    }

    func seed(shelfEntry id: String, _ values: API.ShelfEntryInput) {
        lock.withLock {
            shelf[id] = values
            changed("shelf", id)
        }
    }

    /// Changes a shelf entry without counting it as a change, so an incremental answer does not carry it: as a
    /// curator's publish, which changes what a full read joins to the entry (ADR 0101).
    func seedQuietly(shelfEntry id: String, _ values: API.ShelfEntryInput) {
        lock.withLock { shelf[id] = values }
    }

    func seed(brew id: String, _ values: API.BrewInput) {
        lock.withLock {
            brews[id] = values
            changed("brews", id)
        }
    }

    func seed(recipe id: String, _ values: API.RecipeInput) {
        lock.withLock {
            recipes[id] = values
            changed("recipes", id)
        }
    }

    func seed(profile values: API.Profile?) {
        lock.withLock { profile = values }
    }

    /// An Open Food Facts hit for `barcode` (M2-T25).
    func seed(openFoodFacts product: API.OpenFoodFactsProduct, barcode: String) {
        lock.withLock { openFoodFacts[barcode] = product }
    }

    /// A catalogue coffee of the pick flow with its roaster (M7-T26).
    func seed(catalogueCoffee coffee: API.BeanCatalogueCoffee, roaster: API.Roaster?) {
        lock.withLock { catalogueCoffees[coffee.catalogueCoffeeId] = (coffee, roaster) }
    }

    /// The countries of `GET /roaster_countries` (M7-T27).
    func seed(roasterCountries countries: [API.RoasterCountry]) {
        lock.withLock { roasterCountries = countries }
    }

    /// The roasters of a country, in the order `GET /roasters` pages them (M7-T27).
    func seed(roasters: [API.RoasterSummary], country countryID: String) {
        lock.withLock { roastersByCountry[countryID] = roasters }
    }

    /// The coffees of a roaster, in the order `GET /roasters/{id}/coffees` pages them (M7-T27). The detail of a
    /// listed coffee that is also seeded with `seed(catalogueCoffee:roaster:)` answers its prefill and availability.
    func seed(coffees: [API.CatalogueCoffee], roaster roasterID: String) {
        lock.withLock { coffeesByRoaster[roasterID] = coffees }
    }

    /// Turns the CoffeeDB lookup off (true) or on (false), as the server-side switch does.
    func setCatalogueSwitchedOff(_ off: Bool) {
        lock.withLock { catalogueOff = off }
    }

    /// Removes an item as another device would (M2-T17).
    func remove(shelfEntry id: String) {
        lock.withLock {
            if shelf.removeValue(forKey: id) != nil {
                deleted("shelf", id)
            }
        }
    }

    func remove(brew id: String) {
        lock.withLock {
            if brews.removeValue(forKey: id) != nil {
                deleted("brews", id)
            }
        }
    }

    func remove(recipe id: String) {
        lock.withLock {
            if recipes.removeValue(forKey: id) != nil {
                deleted("recipes", id)
            }
        }
    }

    var storedProfile: API.Profile? { lock.withLock { profile } }

    var shelfEntries: [String: API.ShelfEntryInput] { lock.withLock { shelf } }
    var storedBrews: [String: API.BrewInput] { lock.withLock { brews } }
    var storedRecipes: [String: API.RecipeInput] { lock.withLock { recipes } }
    var storedBeans: [String: API.Bean] { lock.withLock { beans } }

    // MARK: - Answers

    func respond(_ request: RecordedRequest) throws -> StubResponse {
        if let override = lock.withLock({ self.override }), let answer = try override(request) {
            return answer
        }
        let parts = request.path.split(separator: "/").map(String.init)
        return try lock.withLock { () throws -> StubResponse in
            if let refusal = consentRefusal(request, parts) {
                return refusal
            }
            switch (request.method, parts.first ?? "", parts.count) {
            case ("POST", "beans", 1):
                let create = try decode(API.BeanCreate.self, request)
                if let repeated = try repeatOfCreate("beans", create, request, current: { id in beans[id] }) {
                    return repeated
                }
                if let coffeeID = create.catalogueCoffeeId {
                    let answer = try createCatalogueBean(create, coffeeID)
                    if answer.status == 201, let made = try? JSONDecoder().decode(API.Bean.self, from: answer.body) {
                        try keep("beans", create, request, id: made.beanId)
                    }
                    return answer
                }
                // As the backend: a barcode has one bean, and a confirmation needs a cached hit.
                if let barcode = create.barcode, beans.values.contains(where: { bean in bean.barcode == barcode }) {
                    return StubResponse(status: 409)
                }
                var product: API.OpenFoodFactsProduct?
                if create.openFoodFactsConfirmed == true {
                    guard let barcode = create.barcode, let hit = openFoodFacts[barcode] else {
                        return StubResponse(status: 409)
                    }
                    product = hit
                }
                let bean = API.Bean(
                    beanId: nextServerID(),
                    vocabularyVersion: create.vocabularyVersion,
                    verified: false,
                    barcode: create.barcode,
                    openFoodFactsMatch: product != nil,
                    openFoodFacts: product,
                    pickedAttributes: create.attributes,
                    operatorAttributes: API.BeanAttributes()
                )
                beans[bean.beanId] = bean
                try keep("beans", create, request, id: bean.beanId)
                return try reply(201, bean)
            case ("GET", "beans", 2):
                guard var bean = beans[parts[1]] else {
                    return StubResponse(status: 404)
                }
                if catalogueOff {
                    bean.roaster = nil
                }
                return try reply(200, bean)
            case ("GET", "catalogue_coffees", 2):
                guard !catalogueOff, let known = catalogueCoffees[parts[1]] else {
                    return StubResponse(status: 404)
                }
                let beanID = beans.values.first { bean in bean.catalogueCoffee?.catalogueCoffeeId == parts[1] }?.beanId
                let listed = coffeesByRoaster.values.joined().first { coffee in coffee.catalogueCoffeeId == parts[1] }
                let detail = API.CatalogueCoffeeDetail(
                    catalogueCoffeeId: known.coffee.catalogueCoffeeId,
                    name: known.coffee.name,
                    available: listed?.available ?? true,
                    vocabularyVersion: Vocabulary.version,
                    prefillAttributes: listed?.prefillAttributes ?? API.BeanAttributes(),
                    coffeedbUrl: known.coffee.coffeedbUrl,
                    beanId: beanID
                )
                return try reply(200, detail)
            // The pick lists (M7-T27), as the backend answers them while the switch is on or off (M7-T22).
            case ("GET", "roaster_countries", 1):
                let items = catalogueOff ? [] : roasterCountries
                return try reply(200, API.RoasterCountryList(status: catalogueOff ? .notAvailable : .ok, items: items))
            case ("GET", "roasters", 1):
                let countryID = request.queryItems.first { item in item.name == "country_id" }?.value ?? ""
                let all = catalogueOff ? [] : roastersByCountry[countryID] ?? []
                let page = try FakeSyncBackend.page(all, request)
                return try reply(200, API.RoasterPage(items: page.items, nextCursor: page.next))
            case ("GET", "roasters", 3) where parts[2] == "coffees":
                guard !catalogueOff, let all = coffeesByRoaster[parts[1]] else {
                    return StubResponse(status: 404)
                }
                let page = try FakeSyncBackend.page(all, request)
                return try reply(200, API.CatalogueCoffeePage(items: page.items, nextCursor: page.next))
            case ("GET", "barcodes", 2):
                return try beans.values.first { bean in bean.barcode == parts[1] }.map { bean in try reply(200, bean) } ?? StubResponse(status: 404)
            case ("GET", "barcodes", 3) where parts[2] == "open_food_facts":
                if beans.values.contains(where: { bean in bean.barcode == parts[1] }) {
                    return StubResponse(status: 409)
                }
                return try openFoodFacts[parts[1]].map { product in try reply(200, product) } ?? StubResponse(status: 404)

            // Shelf entries as the backend keeps them (ADR 0038): the decoded body is stored as
            // sent and returned as stored, so an absent `finished` stays absent and `false`
            // stays `false`; a PUT replaces the whole entry, so a body without `finished`
            // clears a stored `true`. The same holds for `finished_date`, which the server accepts only on a finished
            // bag and not more than a day after today's UTC date (ADR 0086 point 3): 400 otherwise.
            case ("POST", "shelf", 1):
                let values = try decode(API.ShelfEntryInput.self, request)
                guard Self.finishedDateHolds(values) else {
                    return StubResponse(status: 400)
                }
                if let repeated = try repeatOfCreate("shelf", values, request, current: { id in shelf[id].map { joined(id, $0) } }) {
                    return repeated
                }
                guard beans[values.beanId] != nil else {
                    return StubResponse(status: 404)
                }
                let id = nextServerID()
                shelf[id] = values
                changed("shelf", id)
                try keep("shelf", values, request, id: id)
                return try reply(201, joined(id, values))
            case ("GET", "shelf", 1):
                guard let change = changes("shelf", request) else {
                    return StubResponse(status: 400)
                }
                if change.fullResync {
                    return try reply(200, API.ShelfEntryPage(items: [], fullResync: true))
                }
                let all = shelf.sorted { $0.key < $1.key }.filter { change.includes($0.key) }
                let page = try FakeSyncBackend.page(all, request)
                return try reply(200, API.ShelfEntryPage(
                    items: page.items.map { joined($0.key, $0.value) },
                    nextCursor: page.next,
                    syncCursor: change.syncCursor,
                    deletedIds: change.deletedIDs
                ))
            case ("GET", "shelf", 2):
                return try shelf[parts[1]].map { values in try reply(200, joined(parts[1], values)) } ?? StubResponse(status: 404)
            case ("PUT", "shelf", 2):
                let values = try decode(API.ShelfEntryInput.self, request)
                guard Self.finishedDateHolds(values) else {
                    return StubResponse(status: 400)
                }
                guard let old = shelf[parts[1]] else {
                    return StubResponse(status: 404)
                }
                let hasBrews = brews.values.contains { brew in brew.shelfEntryId == parts[1] }
                if locksBeanWithBrews, hasBrews, old.beanId != values.beanId {
                    return StubResponse(status: 409)
                }
                // ADR 0064 point 5: a new coffee the catalogue does not have is 404, as on a create.
                if old.beanId != values.beanId, beans[values.beanId] == nil {
                    return StubResponse(status: 404)
                }
                shelf[parts[1]] = values
                changed("shelf", parts[1])
                return try reply(200, joined(parts[1], values))
            case ("DELETE", "shelf", 2):
                guard shelf[parts[1]] != nil else {
                    return StubResponse(status: 404)
                }
                if brews.values.contains(where: { brew in brew.shelfEntryId == parts[1] }) {
                    return StubResponse(status: 409)
                }
                shelf[parts[1]] = nil
                deleted("shelf", parts[1])
                return StubResponse(status: 204)

            case ("POST", "brews", 1):
                let values = try decode(API.BrewInput.self, request)
                if let repeated = try repeatOfCreate("brews", values, request, current: { id in brews[id].map { API.Brew(brewId: id, values: $0) } }) {
                    return repeated
                }
                guard shelf[values.shelfEntryId] != nil else {
                    return StubResponse(status: 404)
                }
                let id = nextServerID()
                brews[id] = values
                changed("brews", id)
                try keep("brews", values, request, id: id)
                return try reply(201, API.Brew(brewId: id, values: values))
            case ("GET", "brews", 1):
                guard let change = changes("brews", request) else {
                    return StubResponse(status: 400)
                }
                if change.fullResync {
                    return try reply(200, API.BrewPage(items: [], fullResync: true))
                }
                let all = brews.sorted { $0.key < $1.key }.filter { change.includes($0.key) }
                let page = try FakeSyncBackend.page(all, request)
                return try reply(200, API.BrewPage(
                    items: page.items.map { API.Brew(brewId: $0.key, values: $0.value) },
                    nextCursor: page.next,
                    syncCursor: change.syncCursor,
                    deletedIds: change.deletedIDs
                ))
            case ("GET", "brews", 2):
                return try brews[parts[1]].map { values in try reply(200, API.Brew(brewId: parts[1], values: values)) } ?? StubResponse(status: 404)
            case ("PUT", "brews", 2):
                let values = try decode(API.BrewInput.self, request)
                // As the server: 404 for an unknown brew, and for a bag (shelf entry) the caller does not have (ADR 0104).
                guard brews[parts[1]] != nil, shelf[values.shelfEntryId] != nil else {
                    return StubResponse(status: 404)
                }
                brews[parts[1]] = values
                changed("brews", parts[1])
                return try reply(200, API.Brew(brewId: parts[1], values: values))
            case ("DELETE", "brews", 2):
                guard brews.removeValue(forKey: parts[1]) != nil else {
                    return StubResponse(status: 404)
                }
                deleted("brews", parts[1])
                return StubResponse(status: 204)

            case ("POST", "recipes", 1):
                let values = try decode(API.RecipeInput.self, request)
                if let repeated = try repeatOfCreate("recipes", values, request, current: { id in recipes[id].map { API.Recipe(recipeId: id, values: $0) } }) {
                    return repeated
                }
                let id = nextServerID()
                recipes[id] = values
                changed("recipes", id)
                try keep("recipes", values, request, id: id)
                return try reply(201, API.Recipe(recipeId: id, values: values))
            case ("GET", "recipes", 1):
                guard let change = changes("recipes", request) else {
                    return StubResponse(status: 400)
                }
                if change.fullResync {
                    return try reply(200, API.RecipePage(items: [], fullResync: true))
                }
                let all = recipes.sorted { $0.key < $1.key }.filter { change.includes($0.key) }
                let page = try FakeSyncBackend.page(all, request)
                return try reply(200, API.RecipePage(
                    items: page.items.map { API.Recipe(recipeId: $0.key, values: $0.value) },
                    nextCursor: page.next,
                    syncCursor: change.syncCursor,
                    deletedIds: change.deletedIDs
                ))
            case ("GET", "recipes", 2):
                return try recipes[parts[1]].map { values in try reply(200, API.Recipe(recipeId: parts[1], values: values)) } ?? StubResponse(status: 404)
            case ("PUT", "recipes", 2):
                let values = try decode(API.RecipeInput.self, request)
                guard recipes[parts[1]] != nil else {
                    return StubResponse(status: 404)
                }
                recipes[parts[1]] = values
                changed("recipes", parts[1])
                return try reply(200, API.Recipe(recipeId: parts[1], values: values))
            case ("DELETE", "recipes", 2):
                guard recipes.removeValue(forKey: parts[1]) != nil else {
                    return StubResponse(status: 404)
                }
                deleted("recipes", parts[1])
                return StubResponse(status: 204)

            case ("GET", "profile", 1):
                return try profile.map { values in try reply(200, withAgreements(values)) } ?? StubResponse(status: 404)
            case ("PUT", "profile", 1):
                var values = try decode(API.Profile.self, request)
                // The entitlement and the sharing state are the server's own: a write never changes them.
                values.entitlement = profile?.entitlement
                values.sharing = profile?.sharing
                // Like the real server: a write that leaves `sharing_opt_out` out keeps the stored value.
                if values.consent.sharingOptOut == nil {
                    values.consent.sharingOptOut = profile?.consent.sharingOptOut
                }
                // Like the real server: a write that leaves `ai_coach` or `coach_review` out keeps the stored value.
                if values.consent.aiCoach == nil {
                    values.consent.aiCoach = profile?.consent.aiCoach
                }
                if values.consent.coachReview == nil {
                    values.consent.coachReview = profile?.consent.coachReview
                }
                // Like the real server: a write that leaves `contribute_shelf_statistics` out stores false.
                values.consent.contributeShelfStatistics = values.consent.contributeShelfStatistics ?? false
                values.agreements = nil
                if agreementsSwitch != nil, !storeAgreements(&values, prior: profile) {
                    return StubResponse(status: 400)
                }
                profile = values
                // Like the real server: the answer is the stored profile plus `sharing`, never the entitlement.
                var answer = withAgreements(values)
                answer.entitlement = nil
                return try reply(200, answer)
            default:
                return StubResponse(status: 500)
            }
        }
    }

    /// A write of contract 0.52.0 over `prior`, as the server stores it (`putProfile`, `agreementDatesAfter`): a version
    /// outside 1 to 1000 is 400, the full-replace answers left out are false, the AI-terms version left out is kept, and
    /// each date moves when its answers or version change. False (nothing stored) for a version the server answers with
    /// 400. Called with `lock` held.
    private func storeAgreements(_ values: inout API.Profile, prior: API.Profile?) -> Bool {
        for version in [values.consent.agreementsVersion, values.consent.aiTermsVersion].compactMap({ $0 }) where !(1...1000).contains(version) {
            return false
        }
        values.consent.contributeRoasterTalks = values.consent.contributeRoasterTalks ?? false
        values.consent.offers = values.consent.offers ?? false
        if values.consent.aiTermsVersion == nil {
            values.consent.aiTermsVersion = prior?.consent.aiTermsVersion
        }
        func answers(_ consent: API.Consent?) -> [Bool] {
            [
                consent?.contributeToAggregates == true, consent?.contributeShelfStatistics == true,
                consent?.contributeRoasterTalks == true, consent?.offers == true,
            ]
        }
        let sharingChanged = answers(values.consent) != answers(prior?.consent)
            || values.consent.agreementsVersion != prior?.consent.agreementsVersion
        let aiChanged = (values.consent.aiCoach == true) != (prior?.consent.aiCoach == true)
            || values.consent.aiTermsVersion != prior?.consent.aiTermsVersion
        if sharingChanged {
            agreementClock += 1000
            answeredAt = API.Timestamp(millisecondsSince1970: agreementClock)
        }
        if aiChanged {
            agreementClock += 1000
            aiTermsAt = API.Timestamp(millisecondsSince1970: agreementClock)
        }
        return true
    }

    /// `values` with `agreements` while the fake's sharing switch is on. Called with `lock` held.
    private func withAgreements(_ values: API.Profile) -> API.Profile {
        var answer = values
        answer.agreements = agreementsSwitch == true
            ? API.Agreements(
                answeredAt: answeredAt,
                aiTermsAt: aiTermsAt,
                agreementsVersion: values.consent.agreementsVersion,
                aiTermsVersion: values.consent.aiTermsVersion
            )
            : nil
        return answer
    }

    /// One page of a list route: `limit` items (the contract's default, 50, without one)
    /// after the offset in `cursor` (`o<offset>`), and the cursor of the next page.
    static func page<Item>(_ all: [Item], _ request: RecordedRequest) throws -> (items: [Item], next: String?) {
        let query = request.queryItems
        let limit = query.first { item in item.name == "limit" }?.value.flatMap { value in Int(value) } ?? 50
        var offset = 0
        if let cursor = query.first(where: { item in item.name == "cursor" })?.value {
            guard cursor.hasPrefix("o"), let value = Int(cursor.dropFirst()) else {
                throw URLError(.badServerResponse)
            }
            offset = value
        }
        let start = min(offset, all.count)
        let end = min(start + max(1, limit), all.count)
        return (Array(all[start..<end]), end < all.count ? "o\(end)" : nil)
    }

    /// `POST /beans` with `catalogue_coffee_id`, as the backend (M7-T23): 404 while the lookup is
    /// off or for an unknown coffee, 409 when the coffee has a bean, else a new bean with the
    /// coffee and its roaster. Called with the lock held.
    private func createCatalogueBean(_ create: API.BeanCreate, _ coffeeID: String) throws -> StubResponse {
        guard !catalogueOff, let known = catalogueCoffees[coffeeID] else {
            return StubResponse(status: 404)
        }
        if beans.values.contains(where: { bean in bean.catalogueCoffee?.catalogueCoffeeId == coffeeID }) {
            return StubResponse(status: 409)
        }
        let bean = API.Bean(
            beanId: nextServerID(),
            vocabularyVersion: create.vocabularyVersion,
            verified: false,
            openFoodFactsMatch: false,
            pickedAttributes: create.attributes,
            operatorAttributes: API.BeanAttributes(),
            roaster: known.roaster,
            catalogueCoffee: known.coffee
        )
        beans[bean.beanId] = bean
        return try reply(201, bean)
    }

    // MARK: - Change cursor and idempotency keys (called with the lock held)

    /// The server's rule for `finished_date` (backend `finishedDateHolds`): none, or a day on a bag whose `finished`
    /// is true and not later than one day after today's UTC date.
    static func finishedDateHolds(_ values: API.ShelfEntryInput, now: Date = Date()) -> Bool {
        guard let day = values.finishedDate else {
            return true
        }
        guard values.finished == true else {
            return false
        }
        guard let utc = TimeZone(identifier: "UTC"), let latest = API.CalendarDate(date: now.addingTimeInterval(86_400), timeZone: utc) else {
            return false
        }
        return day <= latest
    }

    private func changed(_ list: String, _ id: String) {
        revision += 1
        changedAt["\(list)/\(id)"] = revision
    }

    private func deleted(_ list: String, _ id: String) {
        revision += 1
        changedAt["\(list)/\(id)"] = nil
        deletions.append((list, id, revision))
    }

    /// What a list answer holds: everything (no `updated_since`), or what changed after the cursor.
    struct Change {
        var since: Int?
        var list: String
        var changedAt: [String: Int]
        var fullResync = false
        var syncCursor: String?
        var deletedIDs: [String]?

        func includes(_ id: String) -> Bool {
            guard let since else {
                return true
            }
            return (changedAt["\(list)/\(id)"] ?? 0) > since
        }
    }

    /// The change part of a list request. A cursor is `c<revision>x<list>`; another list's, or one the fake did not
    /// make, is 400 (nil), as is `updated_since` on a server that does not serve cursors.
    private func changes(_ list: String, _ request: RecordedRequest) -> Change? {
        let given = request.queryItems.first { item in item.name == "updated_since" }?.value
        let cursor = servesChangeCursor ? "c\(revision)x\(list)" : nil
        guard let given else {
            return Change(since: nil, list: list, changedAt: changedAt, syncCursor: cursor)
        }
        guard servesChangeCursor, given.hasPrefix("c"), given.hasSuffix("x\(list)"),
              let since = Int(given.dropFirst().dropLast(list.count + 1)) else {
            return nil
        }
        if since < oldestCursorRevision {
            return Change(since: since, list: list, changedAt: changedAt, fullResync: true)
        }
        let from = since - cursorOverlap
        let gone = deletions.filter { deletion in deletion.list == list && deletion.revision > from }.map(\.id)
        return Change(since: from, list: list, changedAt: changedAt, syncCursor: cursor, deletedIDs: gone)
    }

    /// A create with an `Idempotency-Key` the fake knows: 200 with the item as it is now for the same body, 409 for
    /// another (ADR 0101). Nil: create it (no key, an unknown key, a server that ignores keys, a deleted first result).
    private func repeatOfCreate<Body: Encodable, Item: Encodable>(
        _ list: String,
        _ body: Body,
        _ request: RecordedRequest,
        current: (String) -> Item?
    ) throws -> StubResponse? {
        guard honoursIdempotencyKey, let key = request.header("Idempotency-Key")?.lowercased(),
              let known = idempotencyKeys["\(list)/\(key)"] else {
            return nil
        }
        guard known.body == (try canonical(body)) else {
            return StubResponse(status: 409)
        }
        guard let item = current(known.id) else {
            return nil
        }
        return try reply(200, item)
    }

    /// Keeps the key of a create that made `id`.
    private func keep<Body: Encodable>(_ list: String, _ body: Body, _ request: RecordedRequest, id: String) throws {
        guard honoursIdempotencyKey, let key = request.header("Idempotency-Key")?.lowercased() else {
            return
        }
        idempotencyKeys["\(list)/\(key)"] = (try canonical(body), id)
    }

    private func canonical<Body: Encodable>(_ body: Body) throws -> Data {
        let encoder = JSONEncoder()
        encoder.outputFormatting = .sortedKeys
        return try encoder.encode(body)
    }

    /// Called with the lock held.
    /// A shelf entry as the server answers it: with the revision of its bean's published curated entry joined
    /// (`curated_revision`, ADR 0069 point 7), absent when the bean has none. Called under the lock.
    private func joined(_ id: String, _ values: API.ShelfEntryInput) -> API.ShelfEntry {
        API.ShelfEntry(shelfEntryId: id, values: values, curatedRevision: beans[values.beanId]?.curated?.revision)
    }

    private func nextServerID() -> String {
        defer { nextID += 1 }
        return FakeSyncBackend.id(nextID)
    }

    private func decode<T: Decodable>(_ type: T.Type, _ request: RecordedRequest) throws -> T {
        try JSONDecoder().decode(type, from: request.body ?? Data())
    }

    private func reply<T: Encodable>(_ status: Int, _ value: T) throws -> StubResponse {
        StubResponse(status: status, body: try JSONEncoder().encode(value))
    }
}
