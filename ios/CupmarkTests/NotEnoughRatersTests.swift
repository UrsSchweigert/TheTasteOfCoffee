import XCTest
@testable import Cupmark

/// The honest empty state of community numbers: below the minimum of raters every screen's model gives the sentence
/// and nothing else, at the minimum it gives the numbers. A fake aggregate client answers; the app never asks for a count.
@MainActor
final class NotEnoughRatersTests: XCTestCase {
    private let beanID = "01JD00000000000000000000B1"
    private let entitled = Entitlement(state: .subscribed)

    private struct FakeAggregate: CommunityReading {
        let body: API.Community

        func getBeanCommunity(_ beanID: ResourceID) async throws -> API.Community {
            body
        }
    }

    private func body(status: API.CommunityStatus, raters: Int) -> API.Community {
        API.Community(status: status, verified: true, overall: 4.1, raters: raters)
    }

    private func isSentenceOnly(_ state: CommunityState) -> Bool {
        state == .notEnoughRatings && state.values.isEmpty && state.overall == nil
    }

    func testRatersBelowTheMinimumGiveTheSentenceOnlyThroughTheLoader() async {
        for raters in [0, 1, CommunityState.minimumRaters - 1] {
            for status in [API.CommunityStatus.ok, .overallOnly] {
                let loader = CommunityLoader(reader: FakeAggregate(body: body(status: status, raters: raters)))
                let state = await loader.state(forBean: beanID, entitlement: entitled)
                XCTAssertTrue(isSentenceOnly(state), "\(raters) raters, \(status)")
            }
        }
        let server = CommunityLoader(reader: FakeAggregate(body: API.Community(status: .notEnoughRatings)))
        let answered = await server.state(forBean: beanID, entitlement: entitled)
        XCTAssertTrue(isSentenceOnly(answered))
    }

    func testTheMinimumIsTheContractsMinimumForRaterTotal() throws {
        let root = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
        let yaml = try String(contentsOf: root.appendingPathComponent("contracts/openapi.yaml"), encoding: .utf8)
        let lines = yaml.components(separatedBy: "\n")
        let start = try XCTUnwrap(lines.firstIndex { $0 == "    RaterTotal:" }, "RaterTotal is not in the contract")
        let minimumLine = try XCTUnwrap(lines[start...].prefix(8).first { $0.trimmingCharacters(in: .whitespaces).hasPrefix("minimum:") })
        let value = minimumLine.split(separator: ":").last.flatMap { Int($0.trimmingCharacters(in: .whitespaces)) }
        XCTAssertEqual(CommunityState.minimumRaters, value, "the app's minimum differs from RaterTotal.minimum in the contract")
    }

    func testTheCommunityThresholdShowsTheNumber() async {
        let loader = CommunityLoader(reader: FakeAggregate(body: body(status: .overallOnly, raters: CommunityState.minimumRaters)))
        let state = await loader.state(forBean: beanID, entitlement: entitled)
        XCTAssertEqual(state.overall, CommunityValue(mean: 4.1, raters: CommunityState.minimumRaters))
    }

    func testTheBeanPageGivesTheSentenceAndTheShelfTagNothingBelowTheThreshold() {
        for raters in [0, 1, CommunityState.minimumRaters - 1] {
            XCTAssertEqual(BeanPageState.state(from: body(status: .overallOnly, raters: raters), entitlement: entitled), .notEnoughRatings)
            let item = API.ShelfCommunityItem(beanId: beanID, status: .ok, verified: true, overall: 4.1, raters: raters)
            XCTAssertNil(ShelfCommunityTag.tag(from: item, paid: true), "\(raters) raters: no tag under the bag")
        }
        let enough = API.ShelfCommunityItem(beanId: beanID, status: .ok, verified: true, overall: 4.1, raters: CommunityState.minimumRaters)
        guard case .numbers(let numbers)? = ShelfCommunityTag.tag(from: enough, paid: true) else {
            return XCTFail("the minimum of raters shows the number")
        }
        XCTAssertEqual(numbers.raters, CommunityState.minimumRaters)
        guard case .numbers = BeanPageState.state(from: body(status: .overallOnly, raters: CommunityState.minimumRaters), entitlement: entitled) else {
            return XCTFail("the minimum of raters shows the number on the bean page")
        }
    }

    func testRankingsNeverShowAPlaceUnderTheThreshold() async throws {
        let page = API.RankingPage(status: .ok, items: [
            API.RankingItem(beanId: beanID, overall: 4.5, raters: CommunityState.minimumRaters - 1),
            API.RankingItem(beanId: "01JD00000000000000000000B2", overall: 4.0, raters: CommunityState.minimumRaters)
        ])
        let model = ExploreRankingsModel(reader: StubRankings(page: page), names: ExploreNames())
        await model.load(entitlement: entitled)
        XCTAssertEqual(model.rows.map(\.beanID), ["01JD00000000000000000000B2"])
        XCTAssertEqual(model.rows.map(\.rank), [2], "the server's rank is kept")
    }

    func testAPageOfPlacesAllUnderTheThresholdIsNotEmptyWhileACursorRemains() async throws {
        let page = API.RankingPage(status: .ok, items: [API.RankingItem(beanId: beanID, overall: 4.5, raters: CommunityState.minimumRaters - 1)], nextCursor: "next")
        let model = ExploreRankingsModel(reader: StubRankings(page: page), names: ExploreNames())
        await model.load(entitlement: entitled)
        XCTAssertTrue(model.rows.isEmpty)
        XCTAssertEqual(model.state, .loaded)
        XCTAssertNotNil(model.nextCursor)
    }

    func testTheEmptyStatesHaveNoFieldForACount() {
        for state in [CommunityState.notEnoughRatings, .locked, .hidden] {
            XCTAssertTrue(Mirror(reflecting: state).children.isEmpty, "\(state)")
        }
        XCTAssertTrue(Mirror(reflecting: BeanPageState.notEnoughRatings).children.isEmpty)
        XCTAssertTrue(Mirror(reflecting: ShelfCommunityTag.locked).children.isEmpty)
    }

    func testTheSentenceHasNoDigitInAnyLanguageAndTheOwnRatingSitsBesideIt() throws {
        let app = Bundle(for: AppBundleToken.self)
        let expected = ["en": "Not enough raters yet", "de": "Noch zu wenige Bewertende"]
        for (language, sentence) in expected {
            let bundle = try XCTUnwrap(app.path(forResource: language, ofType: "lproj").flatMap(Bundle.init(path:)))
            let text = String(localized: "community.not_enough", bundle: bundle)
            XCTAssertEqual(text, sentence)
            XCTAssertNil(text.rangeOfCharacter(from: .decimalDigits), language)
            let spoken = NotEnoughRaters.spokenOwn(3.5, locale: Locale(identifier: language), bundle: bundle)
            XCTAssertTrue(spoken.contains("3"), spoken)
            XCTAssertTrue(spoken.contains("5"), spoken)
        }
        XCTAssertEqual(NotEnoughRaters.ownText(3.5, locale: Locale(identifier: "en")), "3.5")
    }
}

private struct StubRankings: ExploreReading {
    let page: API.RankingPage

    func listRankings(filter: APIClient.RankingFilter?, cursor: API.Cursor?, limit: Int?) async throws -> API.RankingPage {
        page
    }

    func getBean(_ beanID: ResourceID) async throws -> API.Bean {
        throw APIError.serviceUnavailable
    }

    func getBeanCommunity(_ beanID: ResourceID) async throws -> API.Community {
        throw APIError.serviceUnavailable
    }

    func getBeanTopRecipes(_ beanID: ResourceID, method: Vocabulary.Method) async throws -> API.TopRecipes {
        throw APIError.serviceUnavailable
    }
}
