import SwiftData
import XCTest
@testable import Cupmark

/// The pick flow of a bag without a barcode (M7-T27, ADR 0067, ADR 0053 point 7): the entry offered only when
/// `GET /roaster_countries` answered `ok`, the country list sorted for the locale, the paged lists read only as the
/// person scrolls, the coffee's way to its bean, and the one confirm screen's create with its 409, 404 and offline
/// paths. Every record is made up (ADR 0061); nothing reaches CoffeeDB.
@MainActor
final class CataloguePickTests: XCTestCase {
    private var folders: [URL] = []
    /// The stub servers of the test, kept alive until it ends (a released server answers nothing).
    private var servers: [StubServer] = []

    override func tearDown() async throws {
        servers = []
        for folder in folders {
            try? FileManager.default.removeItem(at: folder)
        }
        folders = []
        // No super call: XCTest\'s own async tearDown only reports success (it does nothing else), and calling it
        // from the main actor would send `self` off it, which Swift 6.1 rejects.
    }

    private func id(_ n: Int) -> String {
        FakeSyncBackend.id(n)
    }

    // MARK: - Made-up records

    private var countryID: String { id(803) }
    private var roasterID: String { id(802) }
    private var coffeeID: String { id(801) }

    private func country(_ code: String, label: String, n: Int) -> API.RoasterCountry {
        API.RoasterCountry(countryId: id(n), label: label, countryCode: code)
    }

    private func roasterSummary(_ n: Int, name: String) -> API.RoasterSummary {
        API.RoasterSummary(roasterId: id(n), name: name, city: "Testtown", coffeedbUrl: "https://coffeedb.pro/roasters/made-up-\(n)")
    }

    private func prefill() throws -> API.BeanAttributes {
        API.BeanAttributes(
            process: try StoreFixtures.last(Vocabulary.Process.self),
            origin: try StoreFixtures.first(Vocabulary.Origin.self)
        )
    }

    private func listedCoffee(_ n: Int, name: String, available: Bool = true, prefill: API.BeanAttributes = API.BeanAttributes()) -> API.CatalogueCoffee {
        API.CatalogueCoffee(
            catalogueCoffeeId: id(n),
            name: name,
            available: available,
            vocabularyVersion: Vocabulary.version,
            prefillAttributes: prefill,
            coffeedbUrl: "https://coffeedb.pro/coffees/00000000-0000-4000-8000-000000000\(n)"
        )
    }

    private func keptCoffee(name: String = "PickedLotName9X") -> API.BeanCatalogueCoffee {
        API.BeanCatalogueCoffee(catalogueCoffeeId: coffeeID, name: name, coffeedbUrl: "https://coffeedb.pro/coffees/00000000-0000-4000-8000-000000000801")
    }

    private func detail(beanID: String? = nil, prefill: API.BeanAttributes = API.BeanAttributes()) -> API.CatalogueCoffeeDetail {
        API.CatalogueCoffeeDetail(
            catalogueCoffeeId: coffeeID,
            name: "PickedLotName9X",
            available: true,
            vocabularyVersion: Vocabulary.version,
            prefillAttributes: prefill,
            coffeedbUrl: "https://coffeedb.pro/coffees/00000000-0000-4000-8000-000000000801",
            beanId: beanID
        )
    }

    nonisolated private static func json<T: Encodable>(_ value: T, status: Int = 200) throws -> StubResponse {
        StubResponse(status: status, body: try JSONEncoder().encode(value), headers: ["Content-Type": "application/json"])
    }

    private func stubClient(_ handler: @escaping StubServer.Handler) throws -> (APIClient, StubServer) {
        let server = try StubServer(handler: handler)
        servers.append(server)
        let client = APIClient(baseURL: server.baseURL, tokenProvider: FakeTokenProvider(), session: server.makeSession(), imageCache: nil)
        return (client, server)
    }

    // MARK: - The entry: offered only after an ok answer

    func testTheEntryIsOfferedOnlyAfterAnOkAnswerAndTheAnswerIsHeldForTheSession() async throws {
        let list = API.RoasterCountryList(status: .ok, items: [country("de", label: "Germany", n: 803)])
        let (client, _) = try stubClient { _ in try CataloguePickTests.json(list) }
        let store = try AccountStore.inMemory()
        let entry = CataloguePickEntry()
        XCTAssertEqual(entry.state, .checking)
        XCTAssertFalse(entry.isOffered, "not shown while the check runs; nothing else waits for it")

        await entry.check(read: { try await client.listRoasterCountries() }, session: store.catalogueSession)

        XCTAssertEqual(entry.state, .offered)
        XCTAssertEqual(store.catalogueSession.roasterCountries, list, "the country list reads the held answer")
    }

    func testTheEntryIsNotOfferedWhenTheLookupIsNotAvailable() async throws {
        let (client, server) = try stubClient { _ in try CataloguePickTests.json(API.RoasterCountryList(status: .notAvailable, items: [])) }
        let store = try AccountStore.inMemory()
        let entry = CataloguePickEntry()
        await entry.check(read: { try await client.listRoasterCountries() }, session: store.catalogueSession)
        XCTAssertEqual(entry.state, .hidden)
        XCTAssertEqual(server.requests.count, 1)
        XCTAssertNil(store.catalogueSession.roasterCountries)
    }

    func testTheEntryIsNotOfferedForAnOkAnswerWithoutCountries() async throws {
        let (client, _) = try stubClient { _ in try CataloguePickTests.json(API.RoasterCountryList(status: .ok, items: [])) }
        let store = try AccountStore.inMemory()
        let entry = CataloguePickEntry()
        await entry.check(read: { try await client.listRoasterCountries() }, session: store.catalogueSession)
        XCTAssertEqual(entry.state, .hidden, "an empty list would be a dead end")
    }

    func testTheEntryIsNotOfferedAfterAnErrorStatus() async throws {
        for status in [404, 429, 500, 503] {
            let (client, server) = try stubClient { _ in StubResponse(status: status) }
            let store = try AccountStore.inMemory()
            let entry = CataloguePickEntry()
            await entry.check(read: { try await client.listRoasterCountries() }, session: store.catalogueSession)
            XCTAssertEqual(entry.state, .hidden, "status \(status)")
            XCTAssertEqual(server.requests.map(\.path), ["/roaster_countries"], "the server was asked")
        }
    }

    func testTheEntryIsNotOfferedOffline() async throws {
        let (client, _) = try stubClient { _ in throw URLError(.notConnectedToInternet) }
        let store = try AccountStore.inMemory()
        let entry = CataloguePickEntry()
        await entry.check(read: { try await client.listRoasterCountries() }, session: store.catalogueSession)
        XCTAssertEqual(entry.state, .hidden)
    }

    func testTheEntryIsNotOfferedAfterATimeoutAndTheCheckEndsAtTheDeadline() async throws {
        let list = API.RoasterCountryList(status: .ok, items: [country("de", label: "Germany", n: 803)])
        let (client, _) = try stubClient { _ in
            StubResponse(status: 200, body: try JSONEncoder().encode(list), delay: 5)
        }
        let store = try AccountStore.inMemory()
        let entry = CataloguePickEntry()
        let started = Date()
        await entry.check(read: { try await client.listRoasterCountries() }, session: store.catalogueSession, deadline: .milliseconds(300))
        XCTAssertEqual(entry.state, .hidden)
        XCTAssertLessThan(Date().timeIntervalSince(started), 3, "the check gives up at its deadline")
        XCTAssertNil(store.catalogueSession.roasterCountries)
    }

    func testWithoutAShelfTheEntryIsNotOffered() async {
        let entry = CataloguePickEntry()
        await entry.check(read: nil, session: nil)
        XCTAssertEqual(entry.state, .hidden)
    }

    func testAnOfferedEntryGoesWhenTheSwitchIsTurnedOff() async throws {
        let server = try FakeSyncServer()
        server.backend.seed(roasterCountries: [country("de", label: "Germany", n: 803)])
        let client = server.client()
        let store = try AccountStore.inMemory()
        let entry = CataloguePickEntry()
        await entry.check(read: { try await client.listRoasterCountries() }, session: store.catalogueSession)
        XCTAssertEqual(entry.state, .offered)
        server.backend.setCatalogueSwitchedOff(true)
        await entry.check(read: { try await client.listRoasterCountries() }, session: store.catalogueSession)
        XCTAssertEqual(entry.state, .hidden, "every opening of the add flow asks again")
    }

    /// Popping back to the scanner runs the add flow's task again: it asks nothing within the same opening, unless the
    /// pick flow dropped the held list (a 404), and a new opening asks again.
    func testOneOpeningOfTheAddFlowAsksForTheCountriesOnce() async throws {
        let server = try FakeSyncServer()
        server.backend.seed(roasterCountries: [country("de", label: "Germany", n: 803)])
        let client = server.client()
        let store = try AccountStore.inMemory()
        let read: CataloguePickEntry.Read = { try await client.listRoasterCountries() }
        let entry = CataloguePickEntry()

        await entry.checkOnce(read: read, session: store.catalogueSession)
        await entry.checkOnce(read: read, session: store.catalogueSession)
        XCTAssertEqual(entry.state, .offered)
        XCTAssertEqual(server.log, ["GET /roaster_countries"], "back on the scanner: no second request")

        store.catalogueSession.dropPickLists()
        server.backend.setCatalogueSwitchedOff(true)
        await entry.checkOnce(read: read, session: store.catalogueSession)
        XCTAssertEqual(entry.state, .hidden, "the pick flow found the lookup gone: asked again, the entry goes")
        await entry.checkOnce(read: read, session: store.catalogueSession)
        XCTAssertEqual(server.log.count, 2)

        let nextOpening = CataloguePickEntry()
        await nextOpening.checkOnce(read: read, session: store.catalogueSession)
        XCTAssertEqual(server.log.count, 3, "every opening of the add flow asks")
    }

    func testACancelledCheckIsNoAnswerAndTheNextCheckAsks() async throws {
        let list = API.RoasterCountryList(status: .ok, items: [country("de", label: "Germany", n: 803)])
        let (client, _) = try stubClient { _ in
            StubResponse(status: 200, body: try JSONEncoder().encode(list), delay: 5)
        }
        let store = try AccountStore.inMemory()
        let entry = CataloguePickEntry()
        let read: CataloguePickEntry.Read = { try await client.listRoasterCountries() }
        let check = Task { await entry.checkOnce(read: read, session: store.catalogueSession) }
        try await Task.sleep(for: .milliseconds(200))
        check.cancel()
        await check.value
        XCTAssertFalse(entry.hasAnswered)
        XCTAssertEqual(entry.state, .checking, "a cancelled check leaves the entry as it was")
    }

    // MARK: - Countries

    private func countryList() -> API.RoasterCountryList {
        API.RoasterCountryList(status: .ok, items: [
            country("ke", label: "Kenya", n: 811),
            country("at", label: "Austria", n: 812),
            country("de", label: "Germany", n: 813),
            country("qq", label: "Madeupland", n: 814),
        ])
    }

    func testTheCountriesAreNamedAndSortedForTheLocale() {
        let english = RoasterCountryRows.sections(countryList(), locale: Locale(identifier: "en"))
        XCTAssertEqual(english.flatMap(\.rows).map(\.name), ["Austria", "Germany", "Kenya", "Madeupland"])
        XCTAssertEqual(english.map(\.letter), ["A", "G", "K", "M"])

        let german = RoasterCountryRows.sections(countryList(), locale: Locale(identifier: "de"))
        XCTAssertEqual(german.flatMap(\.rows).map(\.name), ["Deutschland", "Kenia", "Madeupland", "Österreich"])
        XCTAssertEqual(german.map(\.letter), ["D", "K", "M", "O"], "Österreich is under O")
        XCTAssertEqual(german.flatMap(\.rows).first?.countryID, id(813), "the row keeps the server's id for the request")
    }

    func testACountryTheSystemCannotNameShowsTheServersLabel() throws {
        let row = try XCTUnwrap(RoasterCountryRows.row(country("qq", label: "Madeupland", n: 814), locale: Locale(identifier: "de")))
        XCTAssertEqual(row.name, "Madeupland")
    }

    func testACountryWithAMalformedIdIsLeftOut() {
        let list = API.RoasterCountryList(status: .ok, items: [API.RoasterCountry(countryId: "not-an-id", label: "Germany", countryCode: "de")])
        XCTAssertTrue(RoasterCountryRows.sections(list, locale: Locale(identifier: "en")).isEmpty)
    }

    func testTheCountryListUsesTheHeldAnswerWithoutARequest() async throws {
        let store = try AccountStore.inMemory()
        store.catalogueSession.hold(countryList())
        var reads = 0
        let model = RoasterCountryListModel(read: {
            reads += 1
            return self.countryList()
        }, session: store.catalogueSession, locale: Locale(identifier: "en"))
        await model.load()
        XCTAssertEqual(reads, 0)
        guard case .loaded(let sections) = model.phase else {
            return XCTFail("the list is shown")
        }
        XCTAssertEqual(sections.count, 4)
    }

    func testTheCountryListSaysWhenTheLookupTurnedOffAndCanTryAgain() async throws {
        let store = try AccountStore.inMemory()
        var answers = [API.RoasterCountryList(status: .notAvailable, items: []), countryList()]
        let model = RoasterCountryListModel(read: {
            answers.removeFirst()
        }, session: store.catalogueSession, locale: Locale(identifier: "en"))
        await model.load()
        XCTAssertEqual(model.phase, .failed(.unavailable))
        await model.reload()
        guard case .loaded = model.phase else {
            return XCTFail("Try Again reads the list again")
        }
    }

    func testTheCountryListSaysWhenItCannotBeReached() async throws {
        let store = try AccountStore.inMemory()
        let model = RoasterCountryListModel(read: {
            throw APIError.serviceUnavailable
        }, session: store.catalogueSession, locale: Locale(identifier: "en"))
        await model.load()
        XCTAssertEqual(model.phase, .failed(.unreachable))
    }

    // MARK: - Paged lists

    private struct Row: Identifiable, Sendable, Equatable {
        let id: String
    }

    private func pages(_ pages: [String?: CataloguePickPage<Row>], failing: Set<String> = [], log: @escaping (String?) -> Void) -> CataloguePageList<Row>.Fetch {
        var failuresLeft = failing
        return { cursor in
            log(cursor)
            if let cursor, failuresLeft.contains(cursor) {
                failuresLeft.remove(cursor)
                throw APIError.serviceUnavailable
            }
            guard let page = pages[cursor] else {
                throw APIError.notFound
            }
            return page
        }
    }

    func testAListReadsTheFirstPageOnceAndTheNextOnlyWhenAskedForIt() async {
        var cursors: [String?] = []
        let list = CataloguePageList(fetch: pages([
            nil: CataloguePickPage(items: [Row(id: "a"), Row(id: "b")], nextCursor: "c2"),
            "c2": CataloguePickPage(items: [Row(id: "b"), Row(id: "c")], nextCursor: nil),
        ], log: { cursors.append($0) }))

        await list.loadFirst()
        await list.loadFirst()
        XCTAssertEqual(cursors, [nil], "the first page once; nothing read ahead")
        XCTAssertEqual(list.items.map(\.id), ["a", "b"])
        XCTAssertTrue(list.hasMore)

        await list.loadMore()
        XCTAssertEqual(cursors, [nil, "c2"])
        XCTAssertEqual(list.items.map(\.id), ["a", "b", "c"], "in the server's order, an item already listed not again")
        XCTAssertFalse(list.hasMore)

        await list.loadMore()
        XCTAssertEqual(cursors, [nil, "c2"], "no page after the last")
    }

    func testAFailedPageKeepsWhatWasListedAndTryAgainAsksForTheSamePage() async {
        var cursors: [String?] = []
        let list = CataloguePageList(fetch: pages([
            nil: CataloguePickPage(items: [Row(id: "a")], nextCursor: "c2"),
            "c2": CataloguePickPage(items: [Row(id: "b")], nextCursor: nil),
        ], failing: ["c2"], log: { cursors.append($0) }))
        await list.loadFirst()
        await list.loadMore()
        XCTAssertEqual(list.problem, .unreachable)
        XCTAssertEqual(list.items.map(\.id), ["a"], "nothing is lost")
        await list.loadMore()
        XCTAssertEqual(cursors, [nil, "c2"], "no further read while the problem is shown")
        await list.retry()
        XCTAssertNil(list.problem)
        XCTAssertEqual(cursors, [nil, "c2", "c2"])
        XCTAssertEqual(list.items.map(\.id), ["a", "b"])
    }

    func testAListThatIsGoneSaysItIsNotAvailable() async {
        let list = CataloguePageList(fetch: pages([:], log: { _ in }))
        await list.loadFirst()
        XCTAssertEqual(list.problem, .unavailable)
        XCTAssertTrue(list.items.isEmpty)
    }

    func testAnEmptyListIsEmpty() async {
        let list = CataloguePageList(fetch: pages([nil: CataloguePickPage(items: [], nextCursor: nil)], log: { _ in }))
        await list.loadFirst()
        XCTAssertTrue(list.isEmpty)
        XCTAssertNil(list.problem)
    }

    func testARepeatedCursorEndsTheList() async {
        var cursors: [String?] = []
        let list = CataloguePageList(fetch: pages([
            nil: CataloguePickPage(items: [Row(id: "a")], nextCursor: "c2"),
            "c2": CataloguePickPage(items: [Row(id: "b")], nextCursor: "c2"),
        ], log: { cursors.append($0) }))
        await list.loadFirst()
        await list.loadMore()
        await list.loadMore()
        XCTAssertEqual(cursors, [nil, "c2"])
        XCTAssertFalse(list.hasMore)
    }

    func testTheRoasterListPagesThroughTheServerWithItsCursorAndHoldsThePages() async throws {
        let server = try FakeSyncServer()
        let roasters = (0..<3).map { n in roasterSummary(820 + n, name: "Roastery \(n)") }
        server.backend.seed(roasters: roasters, country: countryID)
        let client = server.client()
        let store = try AccountStore.inMemory()
        let country = try XCTUnwrap(ResourceID(countryID))
        let list = CataloguePageList(fetch: CataloguePickReads.roasters(country: country, session: store.catalogueSession) { id, cursor in
            try await client.listRoasters(countryID: id, cursor: cursor, limit: 2)
        })
        await list.loadFirst()
        await list.loadMore()
        XCTAssertEqual(list.items.map(\.name), ["Roastery 0", "Roastery 1", "Roastery 2"], "the server's order")
        let cursors = server.requests.map { request in request.queryItems.first { item in item.name == "cursor" }?.value }
        XCTAssertEqual(cursors, [nil, "o2"])
        let countryQuery = server.requests.first?.queryItems.first { item in item.name == "country_id" }?.value
        XCTAssertEqual(countryQuery, countryID, "the request names the country id only")

        // A second opening uses the held pages.
        let again = CataloguePageList(fetch: CataloguePickReads.roasters(country: country, session: store.catalogueSession) { id, cursor in
            try await client.listRoasters(countryID: id, cursor: cursor, limit: 2)
        })
        await again.loadFirst()
        XCTAssertEqual(server.requests.count, 2)
        XCTAssertEqual(again.items.count, 2)
    }

    func testARoasterPageThatAnswers404DropsTheHeldLists() async throws {
        let server = try FakeSyncServer()
        // The contract answers an empty page while lookups are off; a 404 (a route gone, a server that no longer
        // knows the country) is treated as the coffees' and the country list's 404 (ADR 0067, M7-T27 addendum).
        server.backend.setOverride { request in request.path == "/roasters" ? StubResponse(status: 404) : nil }
        let client = server.client()
        let store = try AccountStore.inMemory()
        store.catalogueSession.hold(countryList())
        let country = try XCTUnwrap(ResourceID(countryID))
        let list = CataloguePageList(fetch: CataloguePickReads.roasters(country: country, session: store.catalogueSession) { id, cursor in
            try await client.listRoasters(countryID: id, cursor: cursor, limit: 2)
        })
        await list.loadFirst()
        XCTAssertEqual(list.problem, .unavailable)
        XCTAssertNil(store.catalogueSession.roasterCountries, "held lists are not trusted any more (ADR 0067, M7-T27)")
    }

    func testACoffeeListThatTurnsUnavailableDropsTheHeldLists() async throws {
        let server = try FakeSyncServer()
        server.backend.setCatalogueSwitchedOff(true)
        let client = server.client()
        let store = try AccountStore.inMemory()
        store.catalogueSession.hold(countryList())
        let roaster = try XCTUnwrap(ResourceID(roasterID))
        let list = CataloguePageList(fetch: CataloguePickReads.coffees(roaster: roaster, session: store.catalogueSession) { id, cursor in
            try await client.listRoasterCoffees(id, cursor: cursor)
        })
        await list.loadFirst()
        XCTAssertEqual(list.problem, .unavailable)
        XCTAssertNil(store.catalogueSession.roasterCountries, "held lists are not trusted any more")
    }

    // MARK: - A picked coffee

    private func reads(_ client: APIClient) -> CatalogueCoffeeReads {
        CatalogueCoffeeReads(client: client)
    }

    func testACoffeeWithoutABeanLeadsToItsConfirmScreenWithItsPrefill() async throws {
        let server = try FakeSyncServer()
        let prefill = try prefill()
        server.backend.seed(catalogueCoffee: keptCoffee(), roaster: nil)
        server.backend.seed(coffees: [listedCoffee(801, name: "PickedLotName9X", prefill: prefill)], roaster: roasterID)
        let store = try AccountStore.inMemory()
        let choice = CatalogueCoffeeChoice(store: store, reads: reads(server.client()))

        await choice.choose(listedCoffee(801, name: "PickedLotName9X", prefill: prefill))
        guard case .newBean(let coffee) = choice.destination else {
            return XCTFail("the confirm screen of a new bean")
        }
        XCTAssertEqual(coffee.prefillAttributes, prefill)
        XCTAssertEqual(server.log, ["GET /catalogue_coffees/\(coffeeID)"])

        // Picked again in the session: the held answer, no request.
        choice.destination = nil
        await choice.choose(listedCoffee(801, name: "PickedLotName9X", prefill: prefill))
        XCTAssertNotNil(choice.destination)
        XCTAssertEqual(server.log.count, 1)
    }

    func testACoffeeWithABeanUsesThatBeanAndCreatesNone() async throws {
        let server = try FakeSyncServer()
        let existing = API.Bean(
            beanId: id(850),
            vocabularyVersion: Vocabulary.version,
            verified: false,
            openFoodFactsMatch: false,
            pickedAttributes: API.BeanAttributes(),
            operatorAttributes: API.BeanAttributes(),
            catalogueCoffee: keptCoffee()
        )
        server.backend.seed(bean: existing)
        server.backend.seed(catalogueCoffee: keptCoffee(), roaster: nil)
        let store = try AccountStore.inMemory()
        let choice = CatalogueCoffeeChoice(store: store, reads: reads(server.client()))

        await choice.choose(listedCoffee(801, name: "PickedLotName9X"))
        XCTAssertEqual(choice.destination, .existingBean(existing))
        XCTAssertEqual(server.log, ["GET /catalogue_coffees/\(coffeeID)", "GET /beans/\(id(850))"])
        XCTAssertFalse(server.log.contains("POST /beans"))
    }

    func testACoffeeWhoseBeanIsOnTheDeviceUsesItWithoutARequest() async throws {
        let server = try FakeSyncServer()
        let store = try AccountStore.inMemory()
        let create = API.BeanCreate(vocabularyVersion: Vocabulary.version, attributes: API.BeanAttributes(), catalogueCoffeeId: coffeeID)
        let local = try store.addOfflineBean(create, catalogueCoffee: keptCoffee()).bean
        let choice = CatalogueCoffeeChoice(store: store, reads: reads(server.client()))

        await choice.choose(listedCoffee(801, name: "PickedLotName9X"))
        XCTAssertEqual(choice.destination, .storedBean(local.localID))
        XCTAssertTrue(server.log.isEmpty)
    }

    func testACoffeeThatCannotBeReadSaysWhyAndKeepsTheList() async throws {
        let server = try FakeSyncServer()
        let store = try AccountStore.inMemory()
        store.catalogueSession.hold(countryList())
        let choice = CatalogueCoffeeChoice(store: store, reads: reads(server.client()))
        let coffee = listedCoffee(801, name: "PickedLotName9X")

        // Unknown to the server (or switched off): 404.
        await choice.choose(coffee)
        XCTAssertNil(choice.destination)
        XCTAssertEqual(choice.problem, .unavailable)
        XCTAssertEqual(choice.failure?.coffee, coffee, "Try Again and Describe keep the coffee")
        XCTAssertNil(store.catalogueSession.roasterCountries)

        // Not reachable: 503.
        server.backend.setOverride { _ in StubResponse(status: 503) }
        await choice.choose(coffee)
        XCTAssertEqual(choice.problem, .unreachable)
        XCTAssertNil(choice.pending)
    }

    // MARK: - The confirm screen

    private struct Confirm {
        let model: CatalogueCoffeeConfirmModel
        let store: AccountStore
        let server: FakeSyncServer
    }

    private func makeConfirm(server: FakeSyncServer? = nil, store: AccountStore? = nil, prefill: API.BeanAttributes = API.BeanAttributes()) throws -> Confirm {
        let server = try server ?? FakeSyncServer()
        let store = try store ?? AccountStore.inMemory()
        let now = try StoreFixtures.timestamp("2026-12-06T08:30:00.000Z").date
        let bag = ShelfEntryEditorModel(mode: .addConfirming, store: store, now: { now }, calendar: try StoreFixtures.calendar("Europe/Berlin"))
        let model = CatalogueCoffeeConfirmModel(coffee: detail(prefill: prefill), bag: bag, client: server.client())
        return Confirm(model: model, store: store, server: server)
    }

    private func body(_ request: RecordedRequest?) throws -> [String: Any] {
        let data = try XCTUnwrap(request?.body)
        return try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
    }

    func testTheConfirmScreenStartsFromThePrefillAndSendsTheCoffeeIdWithTheChangedPicks() async throws {
        let prefill = try prefill()
        let confirm = try makeConfirm(prefill: prefill)
        confirm.server.backend.seed(catalogueCoffee: keptCoffee(), roaster: nil)
        XCTAssertEqual(confirm.model.picks, prefill, "prefilled")
        XCTAssertFalse(confirm.model.bag.needsName, "a coffee from CoffeeDB has its name")
        let species = try StoreFixtures.first(Vocabulary.Species.self)
        confirm.model.picks.species = species
        confirm.model.picks.process = nil

        let localID = await confirm.model.save()

        XCTAssertNotNil(localID)
        XCTAssertEqual(confirm.server.log.filter { $0 == "POST /beans" }.count, 1)
        let sent = try body(confirm.server.requests.first { $0.method == "POST" && $0.path == "/beans" })
        XCTAssertEqual(sent["catalogue_coffee_id"] as? String, coffeeID)
        XCTAssertNil(sent["barcode"])
        XCTAssertNil(sent["open_food_facts_confirmed"])
        let attributes = try XCTUnwrap(sent["attributes"] as? [String: Any])
        XCTAssertEqual(attributes["species"] as? String, species.rawValue, "the person's change is sent")
        XCTAssertNil(attributes["process"], "a value the person removed is not sent")
        XCTAssertEqual(attributes["origin"] as? String, prefill.origin?.rawValue)
        XCTAssertEqual(Set(sent.keys), ["vocabulary_version", "attributes", "catalogue_coffee_id"], "ids only, no text")

        let entry = try XCTUnwrap(confirm.store.shelfEntries().first)
        XCTAssertEqual(entry.localID, localID)
        XCTAssertEqual(entry.bean?.catalogueCoffee, keptCoffee(), "the bean keeps the coffee's id, name and link")
        guard case .saved = confirm.model.state else {
            return XCTFail("saved")
        }
        XCTAssertFalse(confirm.model.canSave, "a second tap adds no second bag")
    }

    func testA409PutsTheBagOnTheCoffeesBeanAsTheOutboxWould() async throws {
        let confirm = try makeConfirm()
        let existing = API.Bean(
            beanId: id(860),
            vocabularyVersion: Vocabulary.version,
            verified: false,
            openFoodFactsMatch: false,
            pickedAttributes: API.BeanAttributes(),
            operatorAttributes: API.BeanAttributes(),
            catalogueCoffee: keptCoffee()
        )
        confirm.server.backend.seed(catalogueCoffee: keptCoffee(), roaster: nil)
        confirm.server.backend.seed(bean: existing)

        let localID = await confirm.model.save()

        XCTAssertNotNil(localID)
        XCTAssertEqual(confirm.server.log, ["POST /beans", "GET /catalogue_coffees/\(coffeeID)", "GET /beans/\(id(860))"])
        let entry = try XCTUnwrap(confirm.store.shelfEntries().first)
        XCTAssertEqual(entry.bean?.serverID, id(860), "the coffee's existing bean; none is created")
        XCTAssertEqual(confirm.server.backend.storedBeans.count, 1)
    }

    /// A 409 whose coffee then names no bean: the server rejected the coffee's bean and makes none. The outbox parks such
    /// a create as rejected; the screen says the coffee is not available and offers no Try Again.
    func testA409ForACoffeeWithoutABeanSaysNotAvailableAsTheOutboxWould() async throws {
        let confirm = try makeConfirm()
        confirm.server.backend.seed(catalogueCoffee: keptCoffee(), roaster: nil)
        confirm.server.backend.setOverride { request in
            request.method == "POST" && request.path == "/beans" ? StubResponse(status: 409) : nil
        }

        let localID = await confirm.model.save()

        XCTAssertNil(localID)
        XCTAssertEqual(confirm.server.log, ["POST /beans", "GET /catalogue_coffees/\(coffeeID)"])
        XCTAssertEqual(confirm.model.state, .failed(.beanUnavailable))
        XCTAssertEqual(CatalogueCoffeeConfirmScreen.message(for: .beanUnavailable), L10n.cataloguePickCoffeeUnavailable)
        XCTAssertFalse(confirm.model.canSave, "no endless Try Again: another tap gets the same 409")
        XCTAssertTrue(try confirm.store.shelfEntries().isEmpty)
        XCTAssertTrue(try confirm.store.outboxOperations().isEmpty, "nothing queued")
        await confirm.model.save()
        XCTAssertEqual(confirm.server.log.count, 2, "nothing is sent again")
    }

    func testA409WhoseBeanIsGoneSaysNotAvailableAsTheOutboxWould() async throws {
        let confirm = try makeConfirm()
        let existing = API.Bean(
            beanId: id(861),
            vocabularyVersion: Vocabulary.version,
            verified: false,
            openFoodFactsMatch: false,
            pickedAttributes: API.BeanAttributes(),
            operatorAttributes: API.BeanAttributes(),
            catalogueCoffee: keptCoffee()
        )
        confirm.server.backend.seed(catalogueCoffee: keptCoffee(), roaster: nil)
        confirm.server.backend.seed(bean: existing)
        let gone = "/beans/\(id(861))"
        confirm.server.backend.setOverride { request in
            request.method == "GET" && request.path == gone ? StubResponse(status: 404) : nil
        }

        let localID = await confirm.model.save()

        XCTAssertNil(localID)
        XCTAssertEqual(confirm.server.log, ["POST /beans", "GET /catalogue_coffees/\(coffeeID)", "GET /beans/\(id(861))"])
        XCTAssertEqual(confirm.model.state, .failed(.beanUnavailable))
        XCTAssertFalse(confirm.model.canSave)
        XCTAssertTrue(try confirm.store.shelfEntries().isEmpty)
        XCTAssertTrue(try confirm.store.outboxOperations().isEmpty)
    }

    func testA404SaysTheCoffeeIsNotAvailableAndWritesNothing() async throws {
        let confirm = try makeConfirm()
        confirm.server.backend.seed(catalogueCoffee: keptCoffee(), roaster: nil)
        confirm.server.backend.setCatalogueSwitchedOff(true)

        let localID = await confirm.model.save()

        XCTAssertNil(localID)
        XCTAssertEqual(confirm.model.state, .failed(.coffeeGone))
        XCTAssertTrue(try confirm.store.shelfEntries().isEmpty)
        XCTAssertTrue(try confirm.store.outboxOperations().isEmpty, "nothing queued")
        XCTAssertTrue(confirm.model.canSave, "Try Again is offered")
        XCTAssertTrue(confirm.model.isEditable, "the picks stay, for Try Again or Describe")
    }

    func testWhenTheCreateCannotBeAnsweredTheBeanAndTheBagAreSavedOnTheDevice() async throws {
        let prefill = try prefill()
        let confirm = try makeConfirm(prefill: prefill)
        confirm.server.backend.seed(catalogueCoffee: keptCoffee(), roaster: nil)
        confirm.server.backend.setOverride { request in
            request.method == "POST" ? StubResponse(status: 503) : nil
        }

        let localID = await confirm.model.save()

        XCTAssertNotNil(localID)
        let entry = try XCTUnwrap(confirm.store.shelfEntries().first)
        let bean = try XCTUnwrap(entry.bean)
        XCTAssertNil(bean.serverID, "made by the outbox later")
        XCTAssertEqual(bean.catalogueCoffee, keptCoffee())
        let create = try bean.apiCreate()
        XCTAssertEqual(create.catalogueCoffeeId, coffeeID)
        XCTAssertEqual(create.attributes, prefill)
        XCTAssertNil(create.barcode)

        // Online again: the outbox creates the bean with the coffee id.
        confirm.server.backend.setOverride(nil)
        let clock = TestClock()
        let engine = SyncEngine(store: confirm.store, client: confirm.server.client(), now: { clock.now }, jitter: { 1 }, sleep: { _ in })
        let result = await engine.drain()
        XCTAssertEqual(result, .idle)
        XCTAssertNotNil(try XCTUnwrap(confirm.store.shelfEntries().first).bean?.serverID)
    }

    func testA400IsShownAndTheSameBodyIsNotSentAgain() async throws {
        let confirm = try makeConfirm()
        confirm.server.backend.setOverride { _ in StubResponse(status: 400) }
        await confirm.model.save()
        XCTAssertEqual(confirm.model.state, .failed(.rejected))
        XCTAssertFalse(confirm.model.canSave)
        confirm.model.picks.species = try StoreFixtures.first(Vocabulary.Species.self)
        XCTAssertTrue(confirm.model.canSave, "a changed pick may be sent")
    }

    // MARK: - Nothing of the pick lists on disk

    func testThePickFlowKeepsOnlyTheCoffeeOnDisk() async throws {
        let folder = FileManager.default.temporaryDirectory.appending(path: "CataloguePickTests-\(UUID().uuidString)", directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        folders.append(folder)
        let account = StoreAccountID(stableID: "catalogue-pick-test")
        let server = try FakeSyncServer()
        let countryLabel = "PickCountryLabel9X"
        let roasterName = "PickRoasterName9X"
        let otherCoffee = "PickOtherLot9X"
        server.backend.seed(roasterCountries: [country("qq", label: countryLabel, n: 803)])
        server.backend.seed(roasters: [roasterSummary(802, name: roasterName)], country: countryID)
        server.backend.seed(coffees: [listedCoffee(801, name: "PickedLotName9X"), listedCoffee(804, name: otherCoffee)], roaster: roasterID)
        server.backend.seed(catalogueCoffee: keptCoffee(), roaster: nil)
        let client = server.client()

        do {
            let store = try AccountStore.open(for: account, in: folder)
            let entry = CataloguePickEntry()
            await entry.check(read: { try await client.listRoasterCountries() }, session: store.catalogueSession)
            XCTAssertTrue(entry.isOffered)
            let roasters = CataloguePageList(fetch: CataloguePickReads.roasters(country: try XCTUnwrap(ResourceID(countryID)), session: store.catalogueSession) { id, cursor in
                try await client.listRoasters(countryID: id, cursor: cursor)
            })
            await roasters.loadFirst()
            let coffees = CataloguePageList(fetch: CataloguePickReads.coffees(roaster: try XCTUnwrap(ResourceID(roasterID)), session: store.catalogueSession) { id, cursor in
                try await client.listRoasterCoffees(id, cursor: cursor)
            })
            await coffees.loadFirst()
            let picked = try XCTUnwrap(coffees.items.first)
            let choice = CatalogueCoffeeChoice(store: store, reads: CatalogueCoffeeReads(client: client))
            await choice.choose(picked)
            guard case .newBean(let coffee) = choice.destination else {
                return XCTFail("the confirm screen")
            }
            let bag = ShelfEntryEditorModel(mode: .addConfirming, store: store)
            let model = CatalogueCoffeeConfirmModel(coffee: coffee, bag: bag, client: client)
            let saved = await model.save()
            XCTAssertNotNil(saved)

            var bytes = Data()
            for name in try FileManager.default.contentsOfDirectory(atPath: folder.path) {
                let url = folder.appending(path: name, directoryHint: .notDirectory)
                var isDirectory: ObjCBool = false
                if FileManager.default.fileExists(atPath: url.path, isDirectory: &isDirectory), !isDirectory.boolValue {
                    bytes.append(try Data(contentsOf: url))
                }
            }
            XCTAssertNotNil(bytes.range(of: Data("PickedLotName9X".utf8)), "the kept coffee name is on disk")
            for text in [countryLabel, roasterName, "Testtown", otherCoffee] {
                XCTAssertNil(bytes.range(of: Data(text.utf8)), "\(text) is never written to disk")
            }
        }
        let reopened = try AccountStore.open(for: account, in: folder)
        XCTAssertNil(reopened.catalogueSession.roasterCountries, "the next session starts with nothing held")
    }
}
