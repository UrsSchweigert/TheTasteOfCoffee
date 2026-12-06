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
///   (M4-T24) answers the same with `verified: false`.
/// - With `UITestFixtures.rankingsArgument` (M4-T25), `GET /rankings` answers the fixed page of the mode
///   (`UITestRankingsMode`) and `GET /beans/<catalogue bean>` and `GET /beans/<described bean>` the fixture beans.
/// - With `UITestFixtures.labelPhotoArgument` (M2-T129), `GET /catalogue_images/<catalogueImageID>` answers a JPEG.
/// - With `UITestFixtures.catalogueCoffeeArgument` (M7-T16), `GET /beans/<described bean>` answers the bean from the
///   made-up catalogue coffee, with its made-up roaster or without one (`UITestCatalogueMode`).
/// - Every other request answers 503, which the app treats as "unavailable for now": a screen
///   that asks for something else shows its offline state, and nothing waits forever.
enum UITestAPI {
    static let baseURL = URL(string: "https://api.cupmark.test")

    /// The client the screens of a UI-test launch use; nil only if the base URL did not parse.
    static func makeClient() -> APIClient? {
        guard let baseURL else {
            return nil
        }
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [UITestStubURLProtocol.self]
        configuration.urlCache = nil
        configuration.httpCookieStorage = nil
        return APIClient(
            baseURL: baseURL,
            tokenProvider: UITestTokenProvider(),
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

    /// The status and body for a request.
    static func answer(method: String, path: String) -> (status: Int, body: Data) {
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
        if method == "GET", path == "/beans/\(UITestFixtures.catalogueBeanID)/community",
           let mode = UITestCommunityMode.ofProcess {
            return mode.answer(verified: true)
        }
        // The second bag's bean, which has no brews and is not verified (M4-T24): the same mode, `verified: false`.
        if method == "GET", path == "/beans/\(UITestFixtures.describedBeanID)/community",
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
        guard let url = request.url else {
            client?.urlProtocol(self, didFailWithError: URLError(.badURL))
            return
        }
        let method = request.httpMethod ?? "GET"
        let path = url.path(percentEncoded: true)
        let answer = UITestAPI.answer(method: method, path: path)
        guard let response = HTTPURLResponse(
            url: url,
            statusCode: answer.status,
            httpVersion: "HTTP/1.1",
            headerFields: UITestAPI.headers(method: method, path: path, status: answer.status)
        ) else {
            client?.urlProtocol(self, didFailWithError: URLError(.badServerResponse))
            return
        }
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: answer.body)
        client?.urlProtocolDidFinishLoading(self)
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

/// The fixed answer of `GET /rankings` of a UI-test launch (M4-T25).
enum UITestRankingsMode: String, Sendable {
    /// Status `ok`: the two fixture beans and one bean the catalogue cannot read, best first.
    case ok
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
                API.RankingItem(beanId: UITestFixtures.catalogueBeanID, overall: 4.2),
                API.RankingItem(beanId: UITestFixtures.describedBeanID, overall: 3.9),
                API.RankingItem(beanId: UITestFixtures.unreadBeanID, overall: 3.6),
            ])
        case .empty:
            page = API.RankingPage(status: .ok, items: [])
        case .notAvailable:
            page = API.RankingPage(status: .notAvailable, items: [])
        }
        return (200, (try? JSONEncoder().encode(page)) ?? Data())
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
#endif
