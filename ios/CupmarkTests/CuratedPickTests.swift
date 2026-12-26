import XCTest
@testable import Cupmark

/// The pick of a curated coffee without a barcode (ADR 0069 point 3): the one entry shows when either source has
/// something, the lists are read page by page, and a failure says so. Every record is made up.
@MainActor
final class CuratedPickTests: XCTestCase {
    private var servers: [StubServer] = []

    override func tearDown() async throws {
        servers = []
    }

    nonisolated private static let makerID = "01JD00000000000000000000M1"

    nonisolated private static func json<T: Encodable>(_ value: T) throws -> StubResponse {
        StubResponse(status: 200, body: try JSONEncoder().encode(value), headers: ["Content-Type": "application/json"])
    }

    private func client(_ handler: @escaping StubServer.Handler) throws -> (APIClient, StubServer) {
        let server = try StubServer(handler: handler)
        servers.append(server)
        return (APIClient(baseURL: server.baseURL, tokenProvider: FakeTokenProvider(), session: server.makeSession(), imageCache: nil), server)
    }

    private var makers: API.CuratedMakerPage {
        API.CuratedMakerPage(items: [API.CuratedMaker(makerId: Self.makerID, name: "Made-up Roastery")])
    }

    private func check(_ client: APIClient, isOpen: Bool) async throws -> CataloguePickEntry {
        let store = try AccountStore.inMemory()
        let entry = CataloguePickEntry()
        await entry.check(
            read: { try await client.listRoasterCountries() },
            session: store.catalogueSession,
            isOpen: isOpen,
            curated: { try await client.listCuratedMakers() }
        )
        return entry
    }

    func testCuratedMakersAloneOfferTheEntryAlsoWithoutPaidAccess() async throws {
        let page = makers
        let (client, server) = try client { _ in try Self.json(page) }
        let entry = try await check(client, isOpen: false)
        XCTAssertTrue(entry.isOffered)
        XCTAssertTrue(entry.offersCurated)
        XCTAssertFalse(entry.offersCountries)
        XCTAssertEqual(server.requests.map(\.path), ["/curated_makers"], "CoffeeDB is not asked without paid access")
    }

    func testBothSourcesAreOfferedTogether() async throws {
        let page = makers
        let countries = API.RoasterCountryList(status: .ok, items: [API.RoasterCountry(countryId: Self.makerID, label: "Germany", countryCode: "de")])
        let (client, _) = try client { request in
            try request.path == "/curated_makers" ? Self.json(page) : Self.json(countries)
        }
        let entry = try await check(client, isOpen: true)
        XCTAssertTrue(entry.offersCurated)
        XCTAssertTrue(entry.offersCountries)
    }

    func testWithoutMakersOrOfflineTheEntryIsHidden() async throws {
        let (empty, _) = try client { _ in try Self.json(API.CuratedMakerPage(items: [])) }
        let none = try await check(empty, isOpen: false)
        XCTAssertEqual(none.state, .hidden)
        let (offline, _) = try client { _ in throw URLError(.notConnectedToInternet) }
        let unreachable = try await check(offline, isOpen: true)
        XCTAssertEqual(unreachable.state, .hidden)
    }

#if DEBUG
    func testTheCoffeeListReadsTheNextPageWithTheCursorAndSaysWhenItFails() async throws {
        let (client, server) = try client { _ in try Self.json(API.CuratedCoffeePage(items: [], nextCursor: "next")) }
        server.setHandler { request in
            if request.queryItems.isEmpty {
                var bean = UITestFixtures.catalogueBean()
                bean.curated = API.BeanCurated(name: "Lot", makerId: Self.makerID, maker: "Made-up Roastery", revision: 1)
                return try Self.json(API.CuratedCoffeePage(items: [bean], nextCursor: "next"))
            }
            return StubResponse(status: 503)
        }
        let list = CataloguePageList(fetch: CuratedReads.coffees(client: client, makerID: Self.makerID))
        await list.loadFirst()
        XCTAssertEqual(list.items.map(\.name), ["Lot"])
        await list.loadMore()
        XCTAssertEqual(server.requests.last?.queryItems, [URLQueryItem(name: "cursor", value: "next")])
        XCTAssertEqual(list.problem, .unreachable)
        XCTAssertEqual(list.items.count, 1, "what was listed stays")
    }

    func testABeanWithoutAPublishedEntryIsNotListed() {
        XCTAssertNil(CuratedCoffee(UITestFixtures.describedBean()))
    }
#endif
}
