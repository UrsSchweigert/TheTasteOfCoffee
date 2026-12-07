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
        var failing = true
        var asked: [String?] = []
        let list = CataloguePageList<API.CatalogueCoffee> { cursor in
            asked.append(cursor)
            if cursor == nil {
                return CataloguePickPage(items: [], nextCursor: "c1")
            }
            if failing {
                throw APIError.invalidResponse
            }
            return CataloguePickPage(items: [self.coffee(801, name: "Made-up Lot")], nextCursor: nil)
        }
        await list.loadFirst()
        XCTAssertEqual(list.problem, .unreachable)
        failing = false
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
}
