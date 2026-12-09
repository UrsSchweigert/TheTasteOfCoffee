import XCTest
@testable import Cupmark

/// The small shelf of the best community coffees on the title screen (M7-T127).
@MainActor
final class CommunityShelfTests: XCTestCase {
    private let ids = (1...6).map { "01JD00000000000000000000B\($0)" }

    private actor Reader: ExploreReading {
        private(set) var rankingCalls = 0
        private(set) var limits: [Int?] = []
        private let page: Result<API.RankingPage, Error>
        private let beans: [String: API.Bean]

        init(page: Result<API.RankingPage, Error>, beans: [String: API.Bean] = [:]) {
            self.page = page
            self.beans = beans
        }

        func listRankings(filter: APIClient.RankingFilter?, cursor: API.Cursor?, limit: Int?) async throws -> API.RankingPage {
            XCTAssertNil(filter)
            rankingCalls += 1
            limits.append(limit)
            return try page.get()
        }

        func getBean(_ beanID: ResourceID) async throws -> API.Bean {
            guard let bean = beans[beanID.rawValue] else {
                throw APIError.serviceUnavailable
            }
            return bean
        }

        func getBeanCommunity(_ beanID: ResourceID) async throws -> API.Community {
            throw APIError.serviceUnavailable
        }

        func getBeanTopRecipes(_ beanID: ResourceID, method: Vocabulary.Method) async throws -> API.TopRecipes {
            throw APIError.serviceUnavailable
        }
    }

    private func bean(_ id: String, name: String) -> API.Bean {
        API.Bean(
            beanId: id,
            vocabularyVersion: Vocabulary.version,
            verified: true,
            openFoodFactsMatch: true,
            openFoodFacts: API.OpenFoodFactsProduct(name: name, brand: "Made Up Roastery"),
            pickedAttributes: API.BeanAttributes(),
            operatorAttributes: API.BeanAttributes()
        )
    }

    private func reader(items: Int, readable: Set<Int>? = nil) -> Reader {
        let page = API.RankingPage(status: .ok, items: (0..<items).map { index in
            API.RankingItem(beanId: ids[index], overall: 4.5 - Double(index) / 10)
        })
        var beans: [String: API.Bean] = [:]
        for index in 0..<items where readable?.contains(index) ?? true {
            beans[ids[index]] = bean(ids[index], name: "Coffee \(index)")
        }
        return Reader(page: .success(page), beans: beans)
    }

    private func load(_ model: CommunityShelfModel, _ state: API.EntitlementState, _ reader: Reader, owned: [ExploreCoffee] = [], now: Date = Date()) async throws {
        let vocabulary = try VocabularyStore.load(from: Bundle(for: AppBundleToken.self))
        await model.load(entitlement: Entitlement(state: state), reader: reader, owned: owned, vocabulary: vocabulary, language: .en, now: now)
    }

    func testAnEntitledUserSeesUpToFiveBagsInRankOrder() async throws {
        let model = CommunityShelfModel()
        let reader = reader(items: 6)
        try await load(model, .subscribed, reader)
        XCTAssertEqual(model.bags.map(\.title), ["Coffee 0", "Coffee 1", "Coffee 2", "Coffee 3", "Coffee 4"])
        XCTAssertEqual(model.bags.map(\.rank), [1, 2, 3, 4, 5])
        XCTAssertEqual(model.bags.first?.maker, "Made Up Roastery")
        XCTAssertEqual(model.bags.first?.overall, 4.5)
        let limits = await reader.limits
        XCTAssertEqual(limits, [5])
    }

    func testWithoutPaidAccessNothingIsAskedAndAShownShelfIsCleared() async throws {
        for state in [API.EntitlementState.free, .expired] {
            let model = CommunityShelfModel()
            try await load(model, .trial, reader(items: 2))
            XCTAssertEqual(model.bags.count, 2)
            let silent = reader(items: 2)
            try await load(model, state, silent)
            XCTAssertTrue(model.bags.isEmpty)
            let calls = await silent.rankingCalls
            XCTAssertEqual(calls, 0)
        }
    }

    func testAnEmptyStaleOrFailedAnswerShowsNothing() async throws {
        let answers: [Result<API.RankingPage, Error>] = [
            .success(API.RankingPage(status: .ok, items: [])),
            .success(API.RankingPage(status: .notAvailable, items: [])),
            .failure(APIError.serviceUnavailable),
        ]
        for answer in answers {
            let model = CommunityShelfModel()
            try await load(model, .subscribed, Reader(page: answer))
            XCTAssertTrue(model.bags.isEmpty)
        }
    }

    func testABeanThatCannotBeReadIsLeftOutAndKeepsTheOthersPlaces() async throws {
        let model = CommunityShelfModel()
        try await load(model, .subscribed, reader(items: 3, readable: [0, 2]))
        XCTAssertEqual(model.bags.map(\.rank), [1, 3])
    }

    func testTheOwnBagsTitleWinsAndTheAnswerIsKeptForAnHour() async throws {
        let model = CommunityShelfModel()
        let reader = reader(items: 1)
        let start = Date(timeIntervalSince1970: 1_000_000)
        try await load(model, .subscribed, reader, owned: [ExploreCoffee(beanID: ids[0], title: "My Bag")], now: start)
        XCTAssertEqual(model.bags.map(\.title), ["My Bag"])
        try await load(model, .subscribed, reader, now: start.addingTimeInterval(CommunityShelfModel.maximumAge - 1))
        var calls = await reader.rankingCalls
        XCTAssertEqual(calls, 1)
        try await load(model, .subscribed, reader, now: start.addingTimeInterval(CommunityShelfModel.maximumAge + 1))
        calls = await reader.rankingCalls
        XCTAssertEqual(calls, 2)
    }
}
