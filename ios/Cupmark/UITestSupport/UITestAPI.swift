#if DEBUG
import Foundation

/// The stub API of a UI-test launch (M2-T33): an `APIClient` whose session answers every
/// request in the process, from the fixtures, so nothing reaches a network. The base URL is on
/// the reserved `.test` domain, so even a request that escaped the stub could not reach a
/// server.
///
/// - `GET /barcodes/<UITestFixtures.barcode>` answers the catalogue bean (the lookup result).
/// - With `UITestFixtures.openFoodFactsHitArgument` (M2-T92) the catalogue has no bean for that barcode (404) and
///   `GET /barcodes/<barcode>/open_food_facts` answers a product, so the lookup shows the confirm screen.
/// - With `UITestFixtures.beanCreatedArgument` or the Open Food Facts hit (M2-T101), `POST /beans` answers 201 with the
///   catalogue bean, so a described or confirmed bean is created.
/// - `POST /feedback` answers 204 (M4-T27); with `UITestFixtures.feedbackLimitArgument` it answers 429 with
///   `Retry-After: 7200`, the daily limit. The body is never read or kept.
/// - With `UITestFixtures.communityArgument` (M4-T23), `GET /beans/<catalogue bean>/community` answers the fixed body of
///   the mode (`UITestCommunityMode`: 12 raters, the overall only, 4 raters, or 403); the described bean's route
///   (M4-T24) answers the same with `verified: false`. `GET /beans/<either bean>/recipes/top` (M4-T26) answers the
///   mode's top recipes: in `full`, a ratio and a temperature for espresso and no number for any other method.
/// - With `UITestFixtures.rankingsArgument` (M4-T25), `GET /rankings` answers the fixed page of the mode
///   (`UITestRankingsMode`) and `GET /beans/<catalogue bean>` and `GET /beans/<described bean>` the fixture beans.
/// - With `UITestFixtures.labelPhotoArgument` (M2-T129), `GET /catalogue_images/<catalogueImageID>` answers a JPEG.
/// - With `UITestFixtures.curatedEntryArgument`, `GET /catalogue_images/<curatedImageID>` answers the made-up package.
/// - With `UITestFixtures.catalogueCoffeeArgument` (M7-T16), `GET /beans/<described bean>` answers the bean from the
///   made-up catalogue coffee, with its made-up roaster or without one (`UITestCatalogueMode`).
/// - With `UITestFixtures.cataloguePickArgument` (M7-T27), the pick flow's routes answer the mode
///   (`UITestCataloguePickMode`): made-up countries, a roaster list in two pages, a roaster's coffees, the coffee's
///   detail, and `POST /beans` the bean from the picked coffee; or `not_available`; or 503.
///   `GET /catalogue_daily` (M7-T102) answers the three coffees of the day in `ok` and `many`, and 503 in `off` and
///   `unreachable`. In `locked` every one of these routes answers 403 and the launch is a free person's (ADR 0093).
/// - Every other request answers 503, which the app treats as "unavailable for now": a screen
///   that asks for something else shows its offline state, and nothing waits forever.
enum UITestAPI {
    static let baseURL = URL(string: "https://api.cupmark.test")

    /// The client the screens of a UI-test launch use; nil only if the base URL did not parse.
    /// `tokenProvider` is the stub's own, which never fails, unless a launch brings its session (`UITestRootMode.sessionExpiredArgument`).
    static func makeClient(tokenProvider: (any TokenProvider)? = nil) -> APIClient? {
        guard let baseURL else {
            return nil
        }
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [UITestStubURLProtocol.self]
        configuration.urlCache = nil
        configuration.httpCookieStorage = nil
        return APIClient(
            baseURL: baseURL,
            tokenProvider: tokenProvider ?? UITestTokenProvider(),
            session: URLSession(configuration: configuration),
            imageCache: nil
        )
    }

    /// The `Retry-After` seconds of the daily-limit answer of `POST /feedback`.
    static let feedbackRetryAfterSeconds = 7_200

    /// The headers of an answer: JSON, and `Retry-After` on the daily-limit answer of `POST /feedback`.
    static func headers(method: String, path: String, status: Int) -> [String: String] {
        var headers = ["Content-Type": "application/json"]
        if method == "POST", path == "/feedback", status == 429 {
            headers["Retry-After"] = String(feedbackRetryAfterSeconds)
        }
        return headers
    }

    /// The status and body for a request without a query.
    static func answer(method: String, path: String) -> (status: Int, body: Data) {
        answer(method: method, path: path, query: [])
    }

    /// The status and body for a request; `query` is read by the paged pick-flow routes only (M7-T27).
    static func answer(method: String, path: String, query: [URLQueryItem]) -> (status: Int, body: Data) {
        if let mode = UITestCataloguePickMode.ofProcess, let answer = mode.answer(method: method, path: path, query: query) {
            return answer
        }
        if let answer = UITestDeals.answer(method: method, path: path) {
            return answer
        }
        if let answer = UITestLists.answer(method: method, path: path) {
            return answer
        }
        if let answer = UITestCurated.answer(method: method, path: path) {
            return answer
        }
        if let mode = UITestContributorMode.ofProcess, let answer = mode.answer(method: method, path: path) {
            return answer
        }
        if method == "GET", ProcessInfo.processInfo.arguments.contains(UITestFixtures.openFoodFactsHitArgument) {
            if path == "/barcodes/\(UITestFixtures.barcode)" {
                return (404, Data())
            }
            if path == "/barcodes/\(UITestFixtures.barcode)/open_food_facts",
               let body = try? JSONEncoder().encode(API.OpenFoodFactsProduct(
                name: "Cupmark Test Blend",
                brand: "Cupmark Test Roastery",
                looksLikeCoffee: ProcessInfo.processInfo.arguments.contains(UITestFixtures.notCoffeeArgument) ? .no : nil
               )) {
                return (200, body)
            }
        }
        if method == "POST", path == "/beans",
           ProcessInfo.processInfo.arguments.contains(UITestFixtures.beanCreatedArgument)
            || ProcessInfo.processInfo.arguments.contains(UITestFixtures.openFoodFactsHitArgument),
           let body = try? JSONEncoder().encode(
            ProcessInfo.processInfo.arguments.contains(UITestFixtures.namelessBeanArgument)
                ? UITestFixtures.describedBean()
                : UITestFixtures.catalogueBean()
           ) {
            return (201, body)
        }
        if method == "POST", path == "/feedback" {
            if ProcessInfo.processInfo.arguments.contains(UITestFixtures.feedbackLimitArgument) {
                return (429, Data())
            }
            return (204, Data())
        }
        if method == "GET", path == "/shelf_community", let mode = UITestShelfCommunityMode.ofProcess {
            return mode.answer()
        }
        if method == "GET", path == "/beans/\(UITestFixtures.catalogueBeanID)/community",
           let mode = UITestCommunityMode.ofProcess {
            return mode.answer(verified: true)
        }
        // The top recipes of either fixture bean (M4-T26), by the `method` of the query.
        let topPaths = [UITestFixtures.catalogueBeanID, UITestFixtures.describedBeanID].map { id in "/beans/\(id)/recipes/top" }
        if method == "GET", topPaths.contains(path), let mode = UITestCommunityMode.ofProcess {
            let picked = query.first { item in item.name == "method" }?.value
            return mode.topRecipes(method: picked.flatMap(Vocabulary.Method.init(rawValue:)))
        }
        // The second bag's bean, which has no brews and is not verified (M4-T24): the same mode, `verified: false`. The
        // unowned coffee of the `unowned` ranking answers the same.
        let unverifiedPaths = [UITestFixtures.describedBeanID, UITestFixtures.unownedBeanID].map { id in "/beans/\(id)/community" }
        if method == "GET", unverifiedPaths.contains(path),
           let mode = UITestCommunityMode.ofProcess {
            return mode.answer(verified: false)
        }
        // The bean from a made-up catalogue coffee (M7-T16), read when its bag is shown: with or without its roaster.
        if method == "GET", path == "/beans/\(UITestFixtures.describedBeanID)", let mode = UITestCatalogueMode.ofProcess,
           let body = try? JSONEncoder().encode(UITestFixtures.describedBean(withRoaster: mode == .roaster)) {
            return (200, body)
        }
        // Explore (M4-T25): the ranking page of the mode, whatever the filter, and the fixture beans for their names.
        if method == "GET", let mode = UITestRankingsMode.ofProcess {
            if path == "/rankings" {
                return mode.answer()
            }
            if path == "/beans/\(UITestFixtures.catalogueBeanID)", let body = try? JSONEncoder().encode(UITestFixtures.catalogueBean()) {
                return (200, body)
            }
            if path == "/beans/\(UITestFixtures.describedBeanID)", let body = try? JSONEncoder().encode(UITestFixtures.describedBean()) {
                return (200, body)
            }
            if mode == .unowned, path == "/beans/\(UITestFixtures.unownedBeanID)",
               let body = try? JSONEncoder().encode(UITestFixtures.unownedBean()) {
                return (200, body)
            }
            if mode == .many, let id = UITestFixtures.moreRankedBeanIDs.first(where: { path == "/beans/\($0)" }) {
                var bean = UITestFixtures.describedBean()
                bean.beanId = id
                if let body = try? JSONEncoder().encode(bean) {
                    return (200, body)
                }
            }
        }
        if method == "GET", path == "/catalogue_images/\(UITestFixtures.curatedImageID)", UITestFixtures.hasCuratedEntry {
            // The picture of the catalogue bean's curated entry: the made-up package, so the bag takes its look.
            return (200, UITestFixtures.packageJPEG())
        }
        if method == "GET", path == "/catalogue_images/\(UITestFixtures.catalogueImageID)", UITestFixtures.hasPackagePhotos {
            // The catalogue bean's Open Food Facts picture (M2-T129): a JPEG, as the server copies it.
            return (200, UITestFixtures.catalogueImageJPEG())
        }
        if method == "GET", path == "/barcodes/\(UITestFixtures.barcode)",
           let body = try? JSONEncoder().encode(UITestFixtures.catalogueBean()) {
            return (200, body)
        }
        return (503, Data())
    }
}

/// A token that is never sent anywhere: the stub answers every request.
struct UITestTokenProvider: TokenProvider {
    func currentAccessToken() async throws -> String {
        "ui-test-access-token"
    }

    func refresh() async throws {}
}

/// Answers every request of the UI-test session with `UITestAPI.answer`.
final class UITestStubURLProtocol: URLProtocol {
    override class func canInit(with request: URLRequest) -> Bool {
        true
    }

    override class func canonicalRequest(for request: URLRequest) -> URLRequest {
        request
    }

    override func startLoading() {
        UITestTraffic.began()
        if UITestRootMode.offline {
            // No network: the request fails the way a phone without a connection does.
            client?.urlProtocol(self, didFailWithError: URLError(.notConnectedToInternet))
            UITestTraffic.ended(path: request.url?.path(percentEncoded: true))
            return
        }
        guard let url = request.url else {
            client?.urlProtocol(self, didFailWithError: URLError(.badURL))
            UITestTraffic.ended()
            return
        }
        let method = request.httpMethod ?? "GET"
        let path = url.path(percentEncoded: true)
        let query = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? []
        let request = self.request
        if method != "GET", UITestLawyerPreview.isOn() {
            // The lawyer preview's tests say what was written, not only where (`/shelf#post`): a write is a note of its own,
            // for the launches with the build switch on only, so no other test's marker changes.
            UITestTraffic.note("\(path)#\(method.lowercased())")
        }
        if UITestCoach.failsOffline(method: method, path: path) {
            // The coach's request alone fails like a lost connection; the status before it was answered.
            UITestTraffic.note("\(path)#asked")
            client?.urlProtocol(self, didFailWithError: URLError(.notConnectedToInternet))
            UITestTraffic.ended(path: path)
            return
        }
        let sharing = UITestSharingNetwork.answer(method: method, path: path, body: { UITestSharingNetwork.bodyData(of: request) })
            ?? UITestShopScan.answer(method: method, path: path)
            ?? UITestCoach.answer(method: method, path: path, body: { UITestSharingNetwork.bodyData(of: request) })
        let answer = UITestFixtures.failsDaily(path: path) ? (status: 503, body: Data()) : sharing ?? UITestAPI.answer(method: method, path: path, query: query)
        guard let response = HTTPURLResponse(
            url: url,
            statusCode: answer.status,
            httpVersion: "HTTP/1.1",
            headerFields: UITestAPI.headers(method: method, path: path, status: answer.status)
        ) else {
            client?.urlProtocol(self, didFailWithError: URLError(.badServerResponse))
            UITestTraffic.ended()
            return
        }
        let delay = UITestFixtures.answerDelay(path: path)
        guard delay > 0 else {
            deliver(response, body: answer.body)
            return
        }
        // A slow server (M14-T48): the answer comes later; other requests are not held up.
        // `nonisolated(unsafe)` (M19-T75): a `URLProtocol` is not `Sendable`, but its client may be told from any
        // thread, and nothing else touches this instance once loading started. UI-test launches only.
        nonisolated(unsafe) let loader = self
        let body = answer.body
        DispatchQueue.global().asyncAfter(deadline: .now() + delay) {
            loader.deliver(response, body: body)
        }
    }

    private func deliver(_ response: HTTPURLResponse, body: Data) {
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: body)
        client?.urlProtocolDidFinishLoading(self)
        UITestTraffic.ended(path: request.url?.path(percentEncoded: true))
    }

    override func stopLoading() {}
}

/// The fixed answer of the community route of a UI-test launch (M4-T23). The bodies are what the server returns; the
/// app decides what to show from them and from the launch's fixed entitlement.
enum UITestCommunityMode: String, Sendable {
    /// Status `ok`: every criterion on the bean scale (1 to 5), 12 raters, overall 3.7.
    case full
    /// Status `overall_only` (give-to-get): the overall and 12 raters.
    case overallOnly = "overall-only"
    /// Status `not_enough_ratings`: no number.
    case notEnough = "not-enough"
    /// Status `ok` with one rater fewer than the minimum, as an old cached or wrongly stubbed body: the app shows no number.
    case belowMinimum = "below-minimum"
    /// Status `ok` with exactly the minimum of raters: the numbers show.
    case atMinimum = "at-minimum"
    /// 403 `entitlement_required`.
    case forbidden

    /// The mode named by the process's launch arguments, nil without the argument.
    static var ofProcess: UITestCommunityMode? {
        let arguments = ProcessInfo.processInfo.arguments
        guard let index = arguments.firstIndex(of: UITestFixtures.communityArgument), index + 1 < arguments.endIndex else {
            return nil
        }
        return UITestCommunityMode(rawValue: arguments[index + 1])
    }

    /// The answer of the top recipes route (M4-T26): in `full`, espresso has a community ratio (1:2.0 to 1:2.5) and
    /// temperature (from 92 degrees), every other method no number; the other modes are not entitled (403).
    func topRecipes(method: Vocabulary.Method?) -> (status: Int, body: Data) {
        guard self == .full, let method else {
            return (403, Data())
        }
        let body: API.TopRecipes
        if method == .espresso {
            body = API.TopRecipes(status: .ok, ratio: API.RatioRange(low: 20, high: 25), waterTempC: API.TemperatureRange(low: 92))
        } else {
            body = API.TopRecipes(status: .notEnoughRatings)
        }
        return (200, (try? JSONEncoder().encode(body)) ?? Data())
    }

    /// The answer for a bean; `verified` is the server's flag of that bean.
    func answer(verified: Bool) -> (status: Int, body: Data) {
        let encoder = JSONEncoder()
        switch self {
        case .forbidden:
            return (403, Data())
        case .notEnough:
            return (200, (try? encoder.encode(API.Community(status: .notEnoughRatings))) ?? Data())
        case .overallOnly:
            return (200, (try? encoder.encode(API.Community(status: .overallOnly, verified: verified, overall: 3.7, raters: 12))) ?? Data())
        case .belowMinimum:
            let body = API.Community(status: .ok, verified: verified, overall: 3.7, raters: CommunityState.minimumRaters - 1)
            return (200, (try? encoder.encode(body)) ?? Data())
        case .atMinimum:
            let body = API.Community(status: .ok, verified: verified, overall: 3.7, raters: CommunityState.minimumRaters)
            return (200, (try? encoder.encode(body)) ?? Data())
        case .full:
            let stats = { (mean: Double) in API.CriterionStats(mean: mean, spread: 0.6) }
            let criteria = API.CommunityCriteria(
                aroma: stats(3.5), flavour: stats(3.6), aftertaste: stats(3.4), acidity: stats(3.8),
                body: stats(3.6), sweetness: stats(3.7), balance: stats(3.8), overall: stats(3.7)
            )
            // The optional parts as the server sends them when enough people contributed (M4-T25): notes, buy-again,
            // one intensity (the others withheld) and two methods, best first.
            let body = API.Community(
                status: .ok, verified: verified, overall: 3.7, raters: 12, criteria: criteria,
                buyAgainShare: 0.62,
                intensities: API.CommunityIntensities(body: API.IntensityShares(low: 0.2, medium: 0.5, high: 0.3)),
                flavourNotes: Array(Vocabulary.FlavourNote.allCases.prefix(3)),
                methods: [API.MethodOverall(method: .espresso, overall: 3.9), API.MethodOverall(method: .v60, overall: 3.5)]
            )
            return (200, (try? encoder.encode(body)) ?? Data())
        }
    }
}

/// The fixed answer of `GET /shelf_community` of a UI-test launch: the two fixture beans, as the server answers a paid or a
/// free caller who rated the first bag only.
enum UITestShelfCommunityMode: String, Sendable {
    /// Paid: the first bean `ok` (4.2 from 23 raters, buy-again, three notes), the second `not_enough_ratings`.
    case paid
    /// Free: the first bean `overall_only` (the bag has rated brews), the second `locked`.
    case free

    static var ofProcess: UITestShelfCommunityMode? {
        let arguments = ProcessInfo.processInfo.arguments
        guard let index = arguments.firstIndex(of: UITestFixtures.shelfCommunityArgument), index + 1 < arguments.endIndex else {
            return nil
        }
        return UITestShelfCommunityMode(rawValue: arguments[index + 1])
    }

    func answer() -> (status: Int, body: Data) {
        let items: [API.ShelfCommunityItem]
        switch self {
        case .paid:
            items = [
                API.ShelfCommunityItem(
                    beanId: UITestFixtures.catalogueBeanID, status: .ok, verified: true, overall: 4.2, raters: 23,
                    buyAgainShare: 0.64, flavourNotes: Array(Vocabulary.FlavourNote.allCases.prefix(3))
                ),
                API.ShelfCommunityItem(beanId: UITestFixtures.describedBeanID, status: .notEnoughRatings),
            ]
        case .free:
            items = [
                API.ShelfCommunityItem(beanId: UITestFixtures.catalogueBeanID, status: .overallOnly, verified: true, overall: 4.2, raters: 23),
                API.ShelfCommunityItem(beanId: UITestFixtures.describedBeanID, status: .locked),
            ]
        }
        return (200, (try? JSONEncoder().encode(API.ShelfCommunity(items: items))) ?? Data())
    }
}

/// The fixed answer of `GET /rankings` of a UI-test launch (M4-T25).
enum UITestRankingsMode: String, Sendable {
    /// Status `ok`: the two fixture beans and one bean the catalogue cannot read, best first.
    case ok
    /// Status `ok` with five beans that can all be read (M14-T54): the community shelf's four and a second page.
    case many
    /// Status `ok`: the first fixture bean, which is on the shelf, and one readable coffee that is not.
    case unowned
    /// Status `ok` with no item: nothing ranks yet.
    case empty
    /// Status `not_available`: the ranking is too old.
    case notAvailable = "not-available"

    static var ofProcess: UITestRankingsMode? {
        let arguments = ProcessInfo.processInfo.arguments
        guard let index = arguments.firstIndex(of: UITestFixtures.rankingsArgument), index + 1 < arguments.endIndex else {
            return nil
        }
        return UITestRankingsMode(rawValue: arguments[index + 1])
    }

    func answer() -> (status: Int, body: Data) {
        let page: API.RankingPage
        switch self {
        case .ok:
            page = API.RankingPage(status: .ok, items: [
                API.RankingItem(beanId: UITestFixtures.catalogueBeanID, overall: 4.2, raters: 23),
                API.RankingItem(beanId: UITestFixtures.describedBeanID, overall: 3.9, raters: 12),
                API.RankingItem(beanId: UITestFixtures.unreadBeanID, overall: 3.6),
            ])
        case .many:
            let more = UITestFixtures.moreRankedBeanIDs.enumerated().map { index, id in
                API.RankingItem(beanId: id, overall: 3.5 - Double(index) * 0.2)
            }
            page = API.RankingPage(status: .ok, items: [
                API.RankingItem(beanId: UITestFixtures.catalogueBeanID, overall: 4.2, raters: 23),
                API.RankingItem(beanId: UITestFixtures.describedBeanID, overall: 3.9, raters: 12),
            ] + more)
        case .unowned:
            page = API.RankingPage(status: .ok, items: [
                API.RankingItem(beanId: UITestFixtures.catalogueBeanID, overall: 4.2, raters: 23),
                API.RankingItem(beanId: UITestFixtures.unownedBeanID, overall: 3.9, raters: 12),
            ])
        case .empty:
            page = API.RankingPage(status: .ok, items: [])
        case .notAvailable:
            page = API.RankingPage(status: .notAvailable, items: [])
        }
        return (200, (try? JSONEncoder().encode(page)) ?? Data())
    }
}
/// The pick-flow mode of a UI-test launch (M7-T27).
enum UITestCataloguePickMode: String, Sendable {
    /// The lookup is on: the made-up countries, roasters and coffees.
    case ok
    /// As `ok`, with long lists (many countries, roasters, coffees and near-me roasters) to count the rows on a screen
    /// (M7-T105).
    case many
    /// The lookup is off: `GET /roaster_countries` answers `not_available`.
    case off
    /// CoffeeDB cannot be asked: the pick-flow routes answer 503.
    case unreachable
    /// A free person (ADR 0093): every CoffeeDB route answers 403 `entitlement_required`, and the launch's CoffeeDB
    /// entitlement is `free` (`UITestLaunch.coffeeDBProvider`), so the app asks only the two daily probes.
    case locked

    static var ofProcess: UITestCataloguePickMode? {
        let arguments = ProcessInfo.processInfo.arguments
        guard let index = arguments.firstIndex(of: UITestFixtures.cataloguePickArgument), index + 1 < arguments.endIndex else {
            return nil
        }
        return UITestCataloguePickMode(rawValue: arguments[index + 1])
    }

    /// The answer of a pick-flow route in this mode; nil for every other request.
    func answer(method: String, path: String, query: [URLQueryItem]) -> (status: Int, body: Data)? {
        let parts = path.split(separator: "/").map(String.init)
        let isPickRoute = parts.first == "roaster_countries" || parts.first == "roasters" || parts.first == "catalogue_coffees" || parts.first == "catalogue_pictures" || parts.first == "catalogue_daily"
        // Only the lookup that is on makes a bean from a coffee; otherwise `POST /beans` answers as before.
        let isCreate = (self == .ok || self == .many) && method == "POST" && path == "/beans"
        guard isPickRoute || isCreate else {
            return nil
        }
        switch self {
        case .unreachable:
            return (503, Data())
        case .locked:
            // The count of these requests is what the tests read: the app asks each probe path at most once a day.
            return (403, Data())
        case .off:
            if parts.first == "catalogue_daily" {
                // The lookup is off: the server answers 503 and the section is hidden (M7-T102).
                return (503, Data())
            }
            if parts.first == "roaster_countries" {
                return UITestCataloguePickMode.encoded(API.RoasterCountryList(status: .notAvailable, items: []))
            }
            return parts.first == "roasters" && parts.count == 1 ? UITestCataloguePickMode.encoded(API.RoasterPage(items: [])) : (404, Data())
        case .ok:
            return UITestCataloguePickMode.answerOn(method: method, parts: parts, query: query, many: false)
        case .many:
            return UITestCataloguePickMode.answerOn(method: method, parts: parts, query: query, many: true)
        }
    }

    private static func answerOn(method: String, parts: [String], query: [URLQueryItem], many: Bool) -> (status: Int, body: Data) {
        let value = { (name: String) in query.first { item in item.name == name }?.value }
        switch (method, parts.first ?? "", parts.count) {
        case ("GET", "roaster_countries", 1):
            return encoded(UITestFixtures.pickCountries(many: many))
        case ("GET", "roasters", 1):
            if value("limit") == UITestFixtures.nearMeLimit {
                return encoded(UITestFixtures.nearMeRoasters(country: value("country_id"), many: many))
            }
            return encoded(UITestFixtures.pickRoasters(country: value("country_id"), cursor: value("cursor"), many: many))
        case ("GET", "roasters", 3) where parts[1] == UITestFixtures.pickRoasterID:
            return encoded(UITestFixtures.pickCoffees(many: many))
        case ("GET", "roasters", 3):
            return encoded(API.CatalogueCoffeePage(items: []))
        case ("GET", "catalogue_coffees", 2):
            guard let detail = UITestFixtures.pickCoffeeDetail(parts[1], many: many) else {
                return (404, Data())
            }
            return encoded(detail)
        case ("PUT", "catalogue_coffees", 3) where parts[2] == "look_result":
            // A phone's report of a look (M7-T146): recorded, nothing to answer.
            return (204, Data())
        case ("GET", "catalogue_daily", 1):
            // The coffees of the day (M7-T102): three made-up coffees, the first being the pick flow's own.
            if let daily = UITestFixtures.catalogueDaily() {
                return encoded(daily)
            }
            return (503, Data())
        case ("GET", "catalogue_pictures", 2):
            // The small picture of the first coffee (M7-T94); any other id is unknown. With the package-look argument
            // it is the large made-up package, whose front can be cut for a card's bag (M7-T108 follow-up).
            // With the plain-product-shot argument (M7-T111) it is that package too, in which no package is "found".
            let large = ProcessInfo.processInfo.arguments.contains(UITestFixtures.packageLookArgument)
                || ProcessInfo.processInfo.arguments.contains(UITestFixtures.plainProductShotArgument)
            let picture = large ? UITestFixtures.packageJPEG() : UITestFixtures.catalogueImageJPEG()
            UITestPictureRequests.record(parts[1])
            let known = parts[1] == UITestFixtures.pickPictureID || parts[1].hasPrefix(UITestFixtures.manyPictureIDPrefix)
            return known ? (200, picture) : (404, Data())
        case ("POST", "beans", 1):
            return encoded(UITestFixtures.pickBean(), status: 201)
        default:
            return (404, Data())
        }
    }

    private static func encoded<Value: Encodable>(_ value: Value, status: Int = 200) -> (status: Int, body: Data) {
        guard let body = try? JSONEncoder().encode(value) else {
            return (500, Data())
        }
        return (status, body)
    }
}

/// The CoffeeDB mode of a UI-test launch (M7-T16).
enum UITestCatalogueMode: String, Sendable {
    /// The bean's read answers its roaster.
    case roaster
    /// The bean's read answers no roaster (the lookup switched off or not reachable).
    case noRoaster = "no-roaster"

    static var ofProcess: UITestCatalogueMode? {
        let arguments = ProcessInfo.processInfo.arguments
        guard let index = arguments.firstIndex(of: UITestFixtures.catalogueCoffeeArgument), index + 1 < arguments.endIndex else {
            return nil
        }
        return UITestCatalogueMode(rawValue: arguments[index + 1])
    }
}
/// The requests the stub has begun and answered (M19-T52), shown by `UITestTrafficMarker` when the launch asks for it
/// (`UITestFixtures.trafficArgument`). A UI test waits for the positive sign "every request was answered" before it
/// checks that something did NOT appear, instead of waiting out a timeout. The stub answers on a background queue, so
/// the counts are locked; a change is announced on the main queue.
enum UITestTraffic {
    static let changed = Notification.Name("CupmarkUITestTrafficChanged")
    private static let lock = NSLock()
    nonisolated(unsafe) private static var begun = 0
    nonisolated(unsafe) private static var answered = 0
    nonisolated(unsafe) private static var answeredByPath: [String: Int] = [:]

    static func began() {
        lock.lock()
        begun += 1
        lock.unlock()
        announce()
    }

    /// Counts an event that is not a request (a write's content, for a test to read in the marker) as one answered path.
    /// `key` has no space and no "=".
    static func note(_ key: String) {
        lock.lock()
        answeredByPath[key, default: 0] += 1
        lock.unlock()
        announce()
    }

    static func ended(path: String? = nil) {
        lock.lock()
        answered += 1
        if let path {
            answeredByPath[path, default: 0] += 1
        }
        lock.unlock()
        announce()
    }

    /// "answered/begun" and then " <path>=<answers>" for every path answered, for example
    /// "3/3 /catalogue_daily=1 /roaster_countries=2" when nothing is in flight.
    static var reading: String {
        lock.lock()
        defer { lock.unlock() }
        let paths = answeredByPath.sorted { $0.key < $1.key }.map { " \($0.key)=\($0.value)" }.joined()
        return "\(answered)/\(begun)\(paths)"
    }

    private static func announce() {
        DispatchQueue.main.async {
            NotificationCenter.default.post(name: changed, object: nil)
        }
    }
}

/// The picture requests the stub got for the made-up coffees of a roaster's list (M7-T148), read by the UI test through
/// `UITestPictureRequestMarker`. The stub answers on a background queue, so the count is locked.
enum UITestPictureRequests {
    private static let lock = NSLock()
    nonisolated(unsafe) private static var manyCountValue = 0

    static func record(_ imageID: String) {
        guard imageID.hasPrefix(UITestFixtures.manyPictureIDPrefix) else {
            return
        }
        lock.lock()
        defer { lock.unlock() }
        manyCountValue += 1
    }

    static var manyCount: Int {
        lock.lock()
        defer { lock.unlock() }
        return manyCountValue
    }
}
#endif
