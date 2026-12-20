import XCTest
@testable import Cupmark

/// What of the title screen's lookup row shows (M7-T85, M7-T124): the globe follows `GET /roaster_countries`, "More
/// Artisans" and the community row are always there, and nothing waits for the answer.
@MainActor
final class ExploreSectionTests: XCTestCase {
    private var servers: [StubServer] = []

    override func tearDown() async throws {
        servers = []
        // No super call: XCTest\'s own async tearDown only reports success (it does nothing else), and calling it
        // from the main actor would send `self` off it, which Swift 6.1 rejects.
    }

    private func stubClient(_ handler: @escaping StubServer.Handler) throws -> APIClient {
        let server = try StubServer(handler: handler)
        servers.append(server)
        return APIClient(baseURL: server.baseURL, tokenProvider: FakeTokenProvider(), session: server.makeSession(), imageCache: nil)
    }

    private func okList() -> API.RoasterCountryList {
        API.RoasterCountryList(status: .ok, items: [API.RoasterCountry(countryId: FakeSyncBackend.id(803), label: "Germany", countryCode: "de")])
    }

    private func check(_ model: ExploreSectionModel, with client: APIClient, store: AccountStore, deadline: Duration = CataloguePickEntry.deadline) async {
        await model.check(read: { try await client.listRoasterCountries() }, session: store.catalogueSession, deadline: deadline)
    }

    func testTheFreeRowsStartHiddenAndNothingWaitsForTheAnswer() {
        let model = ExploreSectionModel()
        XCTAssertFalse(model.showsBrowse)
        XCTAssertTrue(model.showsNearMe, "More Artisans needs no lookup")
    }

    func testAnOkAnswerWithCountriesShowsBrowseAndHoldsTheAnswerForTheSession() async throws {
        let list = okList()
        let client = try stubClient { _ in StubResponse(status: 200, body: try JSONEncoder().encode(list), headers: ["Content-Type": "application/json"]) }
        let store = try AccountStore.inMemory()
        let model = ExploreSectionModel()
        await check(model, with: client, store: store)
        XCTAssertTrue(model.showsBrowse)
        XCTAssertTrue(model.showsNearMe, "More Artisans is always there")
        XCTAssertEqual(store.catalogueSession.roasterCountries, list, "the country list reads this answer without a second request")
    }

    func testNotAvailableHidesTheFreeRows() async throws {
        let body = try JSONEncoder().encode(API.RoasterCountryList(status: .notAvailable, items: []))
        let client = try stubClient { _ in StubResponse(status: 200, body: body, headers: ["Content-Type": "application/json"]) }
        let model = ExploreSectionModel()
        await check(model, with: client, store: try AccountStore.inMemory())
        XCTAssertFalse(model.showsBrowse)
        XCTAssertTrue(model.showsNearMe, "More Artisans needs no lookup")
    }

    func testAnOkAnswerWithoutCountriesHidesTheFreeRows() async throws {
        let body = try JSONEncoder().encode(API.RoasterCountryList(status: .ok, items: []))
        let client = try stubClient { _ in StubResponse(status: 200, body: body, headers: ["Content-Type": "application/json"]) }
        let model = ExploreSectionModel()
        await check(model, with: client, store: try AccountStore.inMemory())
        XCTAssertFalse(model.showsBrowse)
    }

    func testAnErrorHidesTheFreeRows() async throws {
        for status in [404, 429, 503] {
            let client = try stubClient { _ in StubResponse(status: status) }
            let model = ExploreSectionModel()
            await check(model, with: client, store: try AccountStore.inMemory())
            XCTAssertFalse(model.showsBrowse, "status \(status)")
            XCTAssertTrue(model.showsNearMe, "status \(status)")
        }
    }

    func testNoNetworkHidesTheFreeRows() async throws {
        let client = try stubClient { _ in throw URLError(.notConnectedToInternet) }
        let model = ExploreSectionModel()
        await check(model, with: client, store: try AccountStore.inMemory())
        XCTAssertFalse(model.showsBrowse)
    }

    func testNoAnswerWithinTheDeadlineHidesTheFreeRows() async throws {
        let list = okList()
        let client = try stubClient { _ in StubResponse(status: 200, body: try JSONEncoder().encode(list), delay: 5) }
        let model = ExploreSectionModel()
        let started = Date()
        await check(model, with: client, store: try AccountStore.inMemory(), deadline: .milliseconds(300))
        XCTAssertFalse(model.showsBrowse)
        XCTAssertLessThan(Date().timeIntervalSince(started), 3, "the check gives up at its deadline")
        XCTAssertEqual(CataloguePickEntry.deadline, .seconds(8), "the title screen waits 8 seconds, as the pick flow's entry does")
    }

    func testWithoutAClientTheFreeRowsAreHidden() async {
        let model = ExploreSectionModel()
        await model.check(read: nil, session: nil)
        XCTAssertFalse(model.showsBrowse)
    }

    func testTheTitleScreenAsksOnceAndKeepsTheRowsOnARepeat() async throws {
        let server = try FakeSyncServer()
        server.backend.seed(roasterCountries: [API.RoasterCountry(countryId: FakeSyncBackend.id(803), label: "Germany", countryCode: "de")])
        let client = server.client()
        let store = try AccountStore.inMemory()
        let model = ExploreSectionModel()
        await check(model, with: client, store: store)
        await check(model, with: client, store: store)
        XCTAssertTrue(model.showsBrowse)
        XCTAssertEqual(server.log, ["GET /roaster_countries"], "coming back to the title screen asks nothing again")
    }

    func testAFailedCheckIsAskedAgainOnReturnButASuccessfulOrNotAvailableOneIsNot() async throws {
        let server = try FakeSyncServer()
        server.backend.seed(roasterCountries: [API.RoasterCountry(countryId: FakeSyncBackend.id(803), label: "Germany", countryCode: "de")])
        let client = server.client()
        let store = try AccountStore.inMemory()
        let read: CataloguePickEntry.Read = { try await client.listRoasterCountries() }

        // A check that got no answer (the server is cold, the deadline passed).
        let model = ExploreSectionModel()
        await model.check(read: { throw URLError(.timedOut) }, session: store.catalogueSession)
        XCTAssertFalse(model.showsBrowse)
        await model.checkAgainIfUnanswered(read: read, session: store.catalogueSession)
        XCTAssertTrue(model.showsBrowse, "the return to the title screen asked again and the rows appeared")
        XCTAssertEqual(server.log, ["GET /roaster_countries"])
        await model.checkAgainIfUnanswered(read: read, session: store.catalogueSession)
        XCTAssertEqual(server.log.count, 1, "a successful answer is not asked again")

        // not_available is an answer: kept.
        server.backend.setCatalogueSwitchedOff(true)
        let off = ExploreSectionModel()
        await off.check(read: read, session: store.catalogueSession)
        XCTAssertFalse(off.showsBrowse)
        server.backend.setCatalogueSwitchedOff(false)
        await off.checkAgainIfUnanswered(read: read, session: store.catalogueSession)
        XCTAssertFalse(off.showsBrowse)
        XCTAssertEqual(server.log.count, 2, "not_available is not asked again")
    }

    // MARK: - One row for near me and the globe (M7-T97)

    func testBeforeAnAnswerTheRowHoldsMoreArtisansAlone() {
        let model = ExploreSectionModel()
        XCTAssertTrue(model.rowParts.isShown)
        XCTAssertEqual(model.rowParts, ExploreRowParts(showsNearMe: true, showsAll: false))
    }

    func testAnOkAnswerShowsTheNearMePartAndTheGlobeTogether() async throws {
        let list = okList()
        let client = try stubClient { _ in StubResponse(status: 200, body: try JSONEncoder().encode(list), headers: ["Content-Type": "application/json"]) }
        let model = ExploreSectionModel()
        await check(model, with: client, store: try AccountStore.inMemory())
        XCTAssertEqual(model.rowParts, ExploreRowParts(showsNearMe: true, showsAll: true))
        XCTAssertTrue(model.rowParts.isShown)
    }

    func testNotAvailableHidesOnlyTheGlobe() async throws {
        let body = try JSONEncoder().encode(API.RoasterCountryList(status: .notAvailable, items: []))
        let client = try stubClient { _ in StubResponse(status: 200, body: body, headers: ["Content-Type": "application/json"]) }
        let model = ExploreSectionModel()
        await check(model, with: client, store: try AccountStore.inMemory())
        XCTAssertEqual(model.rowParts, ExploreRowParts(showsNearMe: true, showsAll: false))
    }

    func testTheRowSplitsEightyToTwentyAndTheGlobeKeepsFortyFourPoints() {
        let both = ExploreRowParts(showsNearMe: true, showsAll: true)
        let wide = both.widths(total: 350)
        XCTAssertEqual(wide.near, 280, accuracy: 0.01)
        XCTAssertEqual(wide.all, 70, accuracy: 0.01)
        let narrow = both.widths(total: 150)
        XCTAssertEqual(narrow.all, 44, "the globe never gets less than 44 points")
        XCTAssertEqual(narrow.near, 106, accuracy: 0.01)
        XCTAssertEqual(ExploreRowParts(showsNearMe: true, showsAll: false).widths(total: 300).near, 300)
        XCTAssertEqual(ExploreRowParts(showsNearMe: false, showsAll: true).widths(total: 300).all, 300)
        XCTAssertEqual(ExploreRowParts(showsNearMe: false, showsAll: false).widths(total: 300).near, 0)
    }
}
