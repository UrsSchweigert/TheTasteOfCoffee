import XCTest
@testable import Cupmark

/// "Browse roasters" and the offered-only lists (M7-T86, ADR 0070 points 1.3, 1.5, 1.7 and 2.3): an empty page that
/// carries a cursor means "read on", a roaster with no offered coffee is an empty list, the roaster page shows the
/// mapped attributes as vocabulary labels, and browsing picks, saves, stores and queues nothing. Every record is made
/// up (ADR 0061); nothing reaches CoffeeDB.
@MainActor
final class CatalogueBrowseTests: XCTestCase {
    private var appBundle: Bundle { Bundle(for: AppBundleToken.self) }

    private func id(_ n: Int) -> String {
        FakeSyncBackend.id(n)
    }

    private func coffee(_ n: Int, name: String, prefill: API.BeanAttributes = API.BeanAttributes()) -> API.CatalogueCoffee {
        API.CatalogueCoffee(
            catalogueCoffeeId: id(n),
            name: name,
            available: true,
            vocabularyVersion: Vocabulary.version,
            prefillAttributes: prefill,
            coffeedbUrl: "https://coffeedb.pro/coffees/00000000-0000-4000-8000-000000000\(n)"
        )
    }

    private func bundle(_ language: String) throws -> Bundle {
        let path = try XCTUnwrap(appBundle.path(forResource: language, ofType: "lproj"))
        return try XCTUnwrap(Bundle(path: path))
    }

    // MARK: - Empty pages that carry a cursor

    func testAnEmptyPageWithACursorMeansReadOnNotNothingOnOffer() async {
        var asked: [String?] = []
        let list = CataloguePageList<API.CatalogueCoffee> { cursor in
            asked.append(cursor)
            switch cursor {
            case nil: return CataloguePickPage(items: [], nextCursor: "c1")
            case "c1": return CataloguePickPage(items: [], nextCursor: "c2")
            default: return CataloguePickPage(items: [self.coffee(801, name: "Made-up Lot")], nextCursor: nil)
            }
        }
        await list.loadFirst()
        XCTAssertEqual(asked, [nil, "c1", "c2"], "the list read on at once; nothing would scroll into view in an empty list")
        XCTAssertEqual(list.items.map(\.name), ["Made-up Lot"])
        XCTAssertFalse(list.isEmpty)
        XCTAssertFalse(list.hasMore)
        XCTAssertNil(list.problem)
    }

    func testAnEmptyPageWithACursorIsNotEmptyWhileItsCursorIsUnread() async {
        let list = CataloguePageList<API.CatalogueCoffee> { _ in CataloguePickPage(items: [], nextCursor: "c1") }
        // A server that repeats its cursor ends the list: nothing on offer.
        await list.loadFirst()
        XCTAssertTrue(list.isEmpty, "the repeated cursor ended the list")
    }

    func testAnEmptyLastPageWithoutACursorIsAnEmptyList() async {
        let list = CataloguePageList<API.CatalogueCoffee> { _ in CataloguePickPage(items: [], nextCursor: nil) }
        await list.loadFirst()
        XCTAssertTrue(list.isEmpty, "a roaster with no offered coffee: the sentence of the empty list")
    }

    func testEmptyPagesWithNewCursorsAreReadOnlyUpToALimitThenTryAgainOffers() async {
        var reads = 0
        let list = CataloguePageList<API.CatalogueCoffee> { _ in
            reads += 1
            return CataloguePickPage(items: [], nextCursor: "c\(reads)")
        }
        await list.loadFirst()
        XCTAssertEqual(reads, CataloguePageList<API.CatalogueCoffee>.maxEmptyPagesInARow, "never without end")
        XCTAssertEqual(list.problem, .unreachable)
        XCTAssertFalse(list.isEmpty, "not claimed to be empty")
        await list.retry()
        XCTAssertEqual(reads, CataloguePageList<API.CatalogueCoffee>.maxEmptyPagesInARow * 2, "Try Again reads on from the cursor")
    }

    func testAFailureWhileReadingOnKeepsTheCursorForTryAgain() async {
        // A class on the main actor, not a captured `var`: the fetch is a main-actor closure, so it is `Sendable`.
        @MainActor final class Failing {
            var on = true
        }
        let failing = Failing()
        var asked: [String?] = []
        let list = CataloguePageList<API.CatalogueCoffee> { cursor in
            asked.append(cursor)
            if cursor == nil {
                return CataloguePickPage(items: [], nextCursor: "c1")
            }
            if failing.on {
                throw APIError.invalidResponse
            }
            return CataloguePickPage(items: [self.coffee(801, name: "Made-up Lot")], nextCursor: nil)
        }
        await list.loadFirst()
        XCTAssertEqual(list.problem, .unreachable)
        failing.on = false
        await list.retry()
        XCTAssertEqual(asked, [nil, "c1", "c1"])
        XCTAssertEqual(list.items.count, 1)
        XCTAssertNil(list.problem)
    }

    // MARK: - The roaster page

    func testTheAttributesAreVocabularyLabelsInTheOrderOriginProcessRoastLevel() throws {
        let vocabulary = try VocabularyStore.load(from: appBundle)
        let attributes = API.BeanAttributes(
            process: try StoreFixtures.last(Vocabulary.Process.self),
            roastLevel: try StoreFixtures.first(Vocabulary.RoastLevel.self),
            origin: try StoreFixtures.first(Vocabulary.Origin.self)
        )
        for language in [VocabularyLanguage.en, .de] {
            let labels = CatalogueBrowse.attributeLabels(attributes, vocabulary: vocabulary, language: language)
            XCTAssertEqual(labels, [
                try vocabulary.label(for: try StoreFixtures.first(Vocabulary.Origin.self), language: language),
                try vocabulary.label(for: try StoreFixtures.last(Vocabulary.Process.self), language: language),
                try vocabulary.label(for: try StoreFixtures.first(Vocabulary.RoastLevel.self), language: language),
            ])
        }
        XCTAssertEqual(CatalogueBrowse.attributeLabels(API.BeanAttributes(), vocabulary: vocabulary, language: .en), [], "an unmapped attribute is absent")
    }

    func testTheRoasterPlaceUsesTheSystemsCountryName() {
        XCTAssertEqual(CatalogueBrowse.place(city: "Madeupburg", countryCode: "de", locale: Locale(identifier: "en")), "Madeupburg, Germany")
        XCTAssertEqual(CatalogueBrowse.place(city: "Madeupburg", countryCode: "de", locale: Locale(identifier: "de")), "Madeupburg, Deutschland")
        XCTAssertEqual(CatalogueBrowse.place(city: nil, countryCode: "de", locale: Locale(identifier: "en")), "Germany")
        XCTAssertNil(CatalogueBrowse.place(city: nil, countryCode: "x", locale: Locale(identifier: "en")))
    }

    func testVoiceOverReadsRoasterNameAndCity() throws {
        XCTAssertEqual(CatalogueRecord.roasterAccessibilityLabel(name: "Made-up Roasters", city: "Madeupburg", bundle: try bundle("en")), "Roaster, Made-up Roasters, Madeupburg")
        XCTAssertEqual(CatalogueRecord.roasterAccessibilityLabel(name: "Made-up Roasters", city: "Madeupburg", bundle: try bundle("de")), "Rösterei, Made-up Roasters, Madeupburg")
        XCTAssertEqual(CatalogueRecord.roasterAccessibilityLabel(name: "Made-up Roasters", city: nil, bundle: try bundle("en")), "Roaster, Made-up Roasters")
        XCTAssertEqual(CatalogueRecord.roasterAccessibilityLabel(name: "Made-up Roasters", city: "  ", bundle: try bundle("en")), "Roaster, Made-up Roasters")
    }

    // MARK: - Browsing changes nothing

    func testBrowsingMakesOnlyReadsAndStoresAndQueuesNothing() async throws {
        let server = try FakeSyncServer()
        let countryID = id(803)
        let roasterID = id(802)
        server.backend.seed(roasterCountries: [API.RoasterCountry(countryId: countryID, label: "Germany", countryCode: "de")])
        server.backend.seed(roasters: [API.RoasterSummary(roasterId: roasterID, name: "Made-up Roasters", city: "Madeupburg", coffeedbUrl: "https://coffeedb.pro/roasters/made-up")], country: countryID)
        server.backend.seed(coffees: [coffee(801, name: "Made-up Lot", prefill: API.BeanAttributes(origin: try StoreFixtures.first(Vocabulary.Origin.self)))], roaster: roasterID)
        let client = server.client()
        let store = try AccountStore.inMemory()
        let context = CatalogueListContext.browsing(client: client, store: store, vocabulary: try VocabularyStore.load(from: appBundle), language: .en)
        XCTAssertTrue(context.isBrowsing)
        XCTAssertNil(context.pick)

        let countries = RoasterCountryListModel(read: { try await client.listRoasterCountries() }, session: context.session, locale: context.locale)
        await countries.load()
        guard case .loaded(let sections) = countries.phase, let row = sections.first?.rows.first else {
            return XCTFail("the countries")
        }
        let roasters = CataloguePageList(fetch: CataloguePickReads.roasters(country: try XCTUnwrap(ResourceID(row.countryID)), session: context.session) { id, cursor in
            try await client.listRoasters(countryID: id, cursor: cursor)
        })
        await roasters.loadFirst()
        let summary = try XCTUnwrap(roasters.items.first)
        let coffees = CataloguePageList(fetch: CataloguePickReads.coffees(roaster: try XCTUnwrap(ResourceID(summary.roasterId)), session: context.session) { id, cursor in
            try await client.listRoasterCoffees(id, cursor: cursor)
        })
        await coffees.loadFirst()
        XCTAssertEqual(coffees.items.map(\.name), ["Made-up Lot"])

        XCTAssertFalse(server.log.isEmpty)
        XCTAssertTrue(server.log.allSatisfy { line in line.hasPrefix("GET ") }, "only reads: \(server.log)")
        XCTAssertTrue(try store.beans().isEmpty, "no bean was made")
        XCTAssertTrue(try store.outboxOperations().isEmpty, "nothing was queued")
    }

    // MARK: - Add to shelf (M7-T95, ADR 0072)

    private func browsingFlow(server: FakeSyncServer, store: AccountStore, saved: @escaping @MainActor @Sendable (UUID) -> Void = { _ in }) throws -> CataloguePickFlow {
        let client = server.client()
        let shelf = ShelfAddContext(store: store, onSaved: saved)
        return CataloguePickFlow(client: client, shelf: shelf, vocabulary: try VocabularyStore.load(from: appBundle), language: .en) { picks in
            BeanEntryModel(barcode: nil, client: client, picks: picks)
        }
    }

    func testBrowsingStaysGetOnlyUntilAddToShelfAndThenMakesThePickFlowsOwnCreate() async throws {
        let server = try FakeSyncServer()
        let countryID = id(803)
        let roasterID = id(802)
        let listed = coffee(801, name: "Made-up Lot", prefill: API.BeanAttributes(origin: try StoreFixtures.first(Vocabulary.Origin.self)))
        server.backend.seed(roasterCountries: [API.RoasterCountry(countryId: countryID, label: "Germany", countryCode: "de")])
        server.backend.seed(roasters: [API.RoasterSummary(roasterId: roasterID, name: "Made-up Roasters", city: "Madeupburg", coffeedbUrl: "https://coffeedb.pro/roasters/made-up")], country: countryID)
        server.backend.seed(coffees: [listed], roaster: roasterID)
        server.backend.seed(catalogueCoffee: API.BeanCatalogueCoffee(catalogueCoffeeId: id(801), name: "Made-up Lot", coffeedbUrl: listed.coffeedbUrl), roaster: nil)
        let store = try AccountStore.inMemory()
        let flow = try browsingFlow(server: server, store: store)
        let context = CatalogueListContext.browsing(client: server.client(), store: store, vocabulary: flow.vocabulary, language: .en, addToShelf: flow)
        XCTAssertTrue(context.isBrowsing, "the lists stay read-only")
        XCTAssertNil(context.pick, "nothing is picked by a row")

        // Browsing: reads only.
        let client = server.client()
        let coffees = CataloguePageList(fetch: CataloguePickReads.coffees(roaster: try XCTUnwrap(ResourceID(roasterID)), session: context.session) { id, cursor in
            try await client.listRoasterCoffees(id, cursor: cursor)
        })
        await coffees.loadFirst()
        XCTAssertTrue(server.log.allSatisfy { line in line.hasPrefix("GET ") }, "only reads before the tap: \(server.log)")

        // The tap on "Add to shelf": the pick flow's choice, then its confirm screen.
        let choice = CatalogueCoffeeChoice(store: store, reads: CatalogueCoffeeReads(client: client))
        await choice.choose(try XCTUnwrap(coffees.items.first))
        guard case .newBean(let detail) = choice.destination else {
            return XCTFail("the confirm screen of a new bean")
        }
        XCTAssertFalse(server.log.contains { line in line.hasPrefix("POST ") }, "nothing is written before the confirm screen's button")
        let bag = ShelfEntryEditorModel(mode: .addConfirming, store: store)
        let model = CatalogueCoffeeConfirmModel(coffee: detail, bag: bag, client: client)
        let saved = await model.save()
        XCTAssertNotNil(saved, "the bag is on the shelf")
        XCTAssertEqual(server.log.filter { line in line == "POST /beans" }.count, 1)
        let sent = try XCTUnwrap(server.requests.first { request in request.method == "POST" && request.path == "/beans" })
        let json = try XCTUnwrap(JSONSerialization.jsonObject(with: try XCTUnwrap(sent.body)) as? [String: Any])
        XCTAssertEqual(json["catalogue_coffee_id"] as? String, id(801))
        XCTAssertEqual(try store.shelfEntries().count, 1)
    }

    func testAddToShelfThatCannotReadTheCoffeeSaysSoAndWritesNothing() async throws {
        let server = try FakeSyncServer()
        let store = try AccountStore.inMemory()
        server.backend.setOverride { _ in StubResponse(status: 404) }
        let choice = CatalogueCoffeeChoice(store: store, reads: CatalogueCoffeeReads(client: server.client()))
        await choice.choose(coffee(801, name: "Made-up Lot"))
        XCTAssertNil(choice.destination)
        XCTAssertEqual(choice.problem, .unavailable)
        XCTAssertTrue(try store.beans().isEmpty)
        XCTAssertTrue(try store.outboxOperations().isEmpty)
    }

    func testTheCoffeePageShowsOriginProcessAndRoastLevelAsLabelsInOrderAndNothingElse() throws {
        let vocabulary = try VocabularyStore.load(from: appBundle)
        let origin = try StoreFixtures.first(Vocabulary.Origin.self)
        let process = try StoreFixtures.first(Vocabulary.Process.self)
        let roast = try StoreFixtures.first(Vocabulary.RoastLevel.self)
        let facts: [CatalogueCoffeeFact] = CatalogueBrowse.facts(API.BeanAttributes(process: process, roastLevel: roast, origin: origin), vocabulary: vocabulary, language: .en)
        XCTAssertEqual(facts.map(\.field), [.origin, .process, .roastLevel])
        XCTAssertEqual(facts.map(\.value), [
            VocabularyLabels.label(for: origin, in: vocabulary, language: .en),
            VocabularyLabels.label(for: process, in: vocabulary, language: .en),
            VocabularyLabels.label(for: roast, in: vocabulary, language: .en)
        ])
        XCTAssertEqual(CatalogueBrowse.facts(API.BeanAttributes(origin: origin), vocabulary: vocabulary, language: .en).map(\.field), [.origin], "an attribute the server could not map has no row")
        let variety = try StoreFixtures.first(Vocabulary.Variety.self)
        let withVariety = CatalogueBrowse.facts(API.BeanAttributes(process: process, roastLevel: roast, origin: origin, variety: variety), vocabulary: vocabulary, language: .en)
        XCTAssertEqual(withVariety.map(\.field), [.origin, .variety, .process, .roastLevel], "a variety has its own row, after the origin (M7-T114)")
        XCTAssertTrue(CatalogueBrowse.facts(API.BeanAttributes(), vocabulary: vocabulary, language: .en).isEmpty)
    }

    func testTheButtonsAreReadAsLearnMoreAndAddToShelfWithTheCoffee() throws {
        XCTAssertEqual(L10n.catalogueCoffeeLearnMoreSpoken("Made-up Lot", bundle: try bundle("en")), "Learn more, Made-up Lot")
        XCTAssertEqual(L10n.catalogueCoffeeAddToShelfSpoken("Made-up Lot", bundle: try bundle("en")), "Add to shelf, Made-up Lot")
        XCTAssertEqual(L10n.catalogueCoffeeLearnMoreSpoken("Made-up Lot", bundle: try bundle("de")), "Mehr erfahren, Made-up Lot")
        XCTAssertEqual(L10n.catalogueCoffeeAddToShelfSpoken("Made-up Lot", bundle: try bundle("de")), "Zum Regal hinzufügen, Made-up Lot")
    }
}
