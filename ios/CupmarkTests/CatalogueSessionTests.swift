import SwiftData
import XCTest
@testable import Cupmark

/// What of CoffeeDB is kept and what is held for the session only (M7-T26, ADR 0067 point 3): the
/// cached bean keeps the catalogue coffee (id, name, `coffeedb_url`); `Bean.roaster` and the pick
/// lists live in `CatalogueSession` and never reach the disk.
@MainActor
final class CatalogueSessionTests: XCTestCase {
    private var folders: [URL] = []

    override func tearDown() async throws {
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

    private func newFolder() throws -> URL {
        let folder = FileManager.default.temporaryDirectory.appending(path: "CatalogueSessionTests-\(UUID().uuidString)", directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        folders.append(folder)
        return folder
    }

    /// Not an `AccountID`, so the store gets no photo folders outside the test's folder.
    private let account = StoreAccountID(stableID: "catalogue-session-test")

    // Made-up markers (ADR 0061): each appears in one place only, so a scan of the store's files
    // finds exactly where it went.
    private let coffeeName = "KeptCoffeeName7Q"
    private let roasterName = "SessionRoasterName7Q"
    private let roasterCity = "SessionRoasterCity7Q"
    private let roasterWebsite = "https://session-roaster-site-7q.example"
    private let countryLabel = "SessionCountryLabel7Q"
    private let listedRoaster = "SessionListedRoaster7Q"
    private let listedCoffee = "SessionListedCoffee7Q"
    private let detailCoffee = "SessionDetailCoffee7Q"

    private var coffee: API.BeanCatalogueCoffee {
        API.BeanCatalogueCoffee(
            catalogueCoffeeId: id(801),
            name: coffeeName,
            coffeedbUrl: "https://coffeedb.pro/coffees/00000000-0000-4000-8000-000000000801"
        )
    }

    private var roaster: API.Roaster {
        API.Roaster(
            roasterId: id(802),
            name: roasterName,
            city: roasterCity,
            website: roasterWebsite,
            countryId: id(803),
            countryCode: "de",
            coffeedbUrl: "https://coffeedb.pro/roasters/made-up-roastery",
            linkSource: .catalogue
        )
    }

    /// Every file of the store (the database, its write-ahead log and index) as one byte string.
    private func storeBytes(in folder: URL) throws -> Data {
        var all = Data()
        let names = try FileManager.default.contentsOfDirectory(atPath: folder.path)
        XCTAssertFalse(names.isEmpty)
        for name in names {
            let url = folder.appending(path: name, directoryHint: .notDirectory)
            var isDirectory: ObjCBool = false
            if FileManager.default.fileExists(atPath: url.path, isDirectory: &isDirectory), !isDirectory.boolValue {
                all.append(try Data(contentsOf: url))
            }
        }
        return all
    }

    private func contains(_ bytes: Data, _ text: String) -> Bool {
        bytes.range(of: Data(text.utf8)) != nil
    }

    func testTheRoasterAndThePickListsAreNeverWrittenToDiskAndTheCoffeeIsKept() async throws {
        let folder = try newFolder()
        let server = try FakeSyncServer()
        server.backend.seed(catalogueCoffee: coffee, roaster: roaster)
        let processID = try StoreFixtures.first(Vocabulary.Process.self)

        var beanID = ""
        do {
            let store = try AccountStore.open(for: account, in: folder)
            let clock = TestClock()
            let engine = SyncEngine(store: store, client: server.client(), now: { clock.now }, jitter: { 1 }, sleep: { _ in })
            let create = API.BeanCreate(
                vocabularyVersion: Vocabulary.version,
                attributes: API.BeanAttributes(process: processID),
                catalogueCoffeeId: coffee.catalogueCoffeeId
            )
            let bean = try store.addOfflineBean(create, catalogueCoffee: coffee).bean
            var entry = StoredShelfEntry(try StoreFixtures.shelfEntryInput())
            try store.addShelfEntry(&entry, bean: bean)
            let result = await engine.drain()
            XCTAssertEqual(result, .idle)
            beanID = try XCTUnwrap(bean.serverID)

            // The pick lists of the pick flow (M7-T27), held while the person picks.
            let session = store.catalogueSession
            session.hold(API.RoasterCountryList(status: .ok, items: [API.RoasterCountry(countryId: id(803), label: countryLabel, countryCode: "de")]))
            let summary = API.RoasterSummary(roasterId: id(802), name: listedRoaster, city: roasterCity, coffeedbUrl: roaster.coffeedbUrl)
            session.hold(API.RoasterPage(items: [summary]), country: id(803), cursor: nil)
            let listed = API.CatalogueCoffee(
                catalogueCoffeeId: id(804),
                name: listedCoffee,
                available: true,
                vocabularyVersion: Vocabulary.version,
                prefillAttributes: API.BeanAttributes(process: processID),
                coffeedbUrl: "https://coffeedb.pro/coffees/00000000-0000-4000-8000-000000000804"
            )
            session.hold(API.CatalogueCoffeePage(items: [listed]), roaster: id(802), cursor: nil)
            session.hold(API.CatalogueCoffeeDetail(
                catalogueCoffeeId: id(805),
                name: detailCoffee,
                available: true,
                vocabularyVersion: Vocabulary.version,
                prefillAttributes: API.BeanAttributes(),
                coffeedbUrl: "https://coffeedb.pro/coffees/00000000-0000-4000-8000-000000000805"
            ))

            // A pull answers the bean with its roaster, and saves.
            let puller = Puller(store: store, client: server.client())
            guard case .completed = await puller.pull() else {
                return XCTFail("the pull did not complete")
            }
            // And a later write saves again, with everything held.
            try store.setFinished(true, for: entry)

            XCTAssertEqual(session.roaster(ofBean: beanID), roaster)
            XCTAssertEqual(session.roasterCountries?.items.first?.label, countryLabel)
            XCTAssertEqual(session.roasterPage(country: id(803), cursor: nil)?.items.first?.name, listedRoaster)
            XCTAssertEqual(session.coffeePage(roaster: id(802), cursor: nil)?.items.first?.name, listedCoffee)
            XCTAssertEqual(session.coffee(id(805))?.name, detailCoffee)

            let bytes = try storeBytes(in: folder)
            XCTAssertTrue(contains(bytes, coffeeName), "the kept coffee name is on disk: the scan finds what is stored")
            for text in [roasterName, roasterCity, roasterWebsite, countryLabel, listedRoaster, listedCoffee, detailCoffee] {
                XCTAssertFalse(contains(bytes, text), "\(text) is never written to disk")
            }
        }

        // The next session starts with nothing held, and the bean keeps its coffee.
        let reopened = try AccountStore.open(for: account, in: folder)
        XCTAssertNil(reopened.catalogueSession.roaster(ofBean: beanID))
        XCTAssertNil(reopened.catalogueSession.roasterCountries)
        let bean = try XCTUnwrap(reopened.bean(serverID: beanID))
        XCTAssertEqual(bean.catalogueCoffee, coffee)
        XCTAssertNil(try bean.apiBean().roaster)
    }

    func testAHeldAnswerIsUsedForAtMost24Hours() {
        let clock = TestClock()
        let session = CatalogueSession(now: { clock.now })
        let bean = API.Bean(
            beanId: id(900),
            vocabularyVersion: Vocabulary.version,
            verified: false,
            openFoodFactsMatch: false,
            pickedAttributes: API.BeanAttributes(),
            operatorAttributes: API.BeanAttributes(),
            roaster: roaster,
            catalogueCoffee: coffee
        )
        session.take(bean)
        session.hold(API.RoasterCountryList(status: .ok, items: []))

        clock.advance(CatalogueSession.maximumAge - 1)
        XCTAssertEqual(session.roaster(ofBean: id(900)), roaster)
        XCTAssertNotNil(session.roasterCountries)

        clock.advance(1)
        XCTAssertNil(session.roaster(ofBean: id(900)))
        XCTAssertFalse(session.hasAnswer(forBean: id(900)))
        XCTAssertNil(session.roasterCountries)
    }

    func testAnAnswerWithoutARoasterReplacesTheHeldOne() {
        let session = CatalogueSession()
        var bean = API.Bean(
            beanId: id(900),
            vocabularyVersion: Vocabulary.version,
            verified: false,
            openFoodFactsMatch: false,
            pickedAttributes: API.BeanAttributes(),
            operatorAttributes: API.BeanAttributes(),
            roaster: roaster,
            catalogueCoffee: coffee
        )
        session.take(bean)
        XCTAssertEqual(session.roaster(ofBean: id(900)), roaster)

        // Switched off: the server answers the kept name without the roaster.
        bean.roaster = nil
        session.take(bean)
        XCTAssertNil(session.roaster(ofBean: id(900)))
        XCTAssertTrue(session.hasAnswer(forBean: id(900)))

        session.hold(API.RoasterCountryList(status: .ok, items: []))
        session.dropPickLists()
        XCTAssertNil(session.roasterCountries)
        XCTAssertTrue(session.hasAnswer(forBean: id(900)), "dropping the pick lists keeps the beans' answers")
        session.removeAll()
        XCTAssertFalse(session.hasAnswer(forBean: id(900)))
    }

    // MARK: - Stored values

    func testTheStoredBeanKeepsTheCatalogueCoffeeAndNotTheRoaster() throws {
        let bean = API.Bean(
            beanId: id(900),
            vocabularyVersion: Vocabulary.version,
            verified: false,
            openFoodFactsMatch: false,
            pickedAttributes: API.BeanAttributes(),
            operatorAttributes: API.BeanAttributes(),
            roaster: roaster,
            catalogueCoffee: coffee
        )
        let stored = StoredBean(bean)

        XCTAssertEqual(stored.catalogueCoffeeID, coffee.catalogueCoffeeId)
        XCTAssertEqual(stored.catalogueCoffeeName, coffee.name)
        XCTAssertEqual(stored.catalogueCoffeeURL, coffee.coffeedbUrl)
        XCTAssertTrue(stored.isFromCatalogueCoffee)
        XCTAssertEqual(try stored.apiBean(), bean.storedPart, "the stored bean is the answer without its roaster")
        XCTAssertNil(bean.storedPart.roaster)

        // A bean without a catalogue coffee clears it.
        var plain = bean
        plain.catalogueCoffee = nil
        stored.apply(plain)
        XCTAssertNil(stored.catalogueCoffee)
        XCTAssertNil(stored.catalogueCoffeeID)
        XCTAssertNil(stored.catalogueCoffeeName)
        XCTAssertNil(stored.catalogueCoffeeURL)
    }

    func testTheCreateOfABeanFromACoffeeSendsTheIdOnly() throws {
        let processID = try StoreFixtures.first(Vocabulary.Process.self)
        let create = API.BeanCreate(
            vocabularyVersion: Vocabulary.version,
            attributes: API.BeanAttributes(process: processID),
            catalogueCoffeeId: coffee.catalogueCoffeeId
        )
        let withCoffee = StoredBean(create, catalogueCoffee: coffee)
        XCTAssertEqual(withCoffee.catalogueCoffee, coffee)
        XCTAssertEqual(try withCoffee.apiCreate(), create)

        // Only the id when no coffee (or another one) was given.
        let idOnly = StoredBean(create)
        XCTAssertEqual(idOnly.catalogueCoffeeID, coffee.catalogueCoffeeId)
        XCTAssertNil(idOnly.catalogueCoffee)
        var other = coffee
        other.catalogueCoffeeId = id(806)
        XCTAssertNil(StoredBean(create, catalogueCoffee: other).catalogueCoffee)
        XCTAssertEqual(StoredBean(create, catalogueCoffee: other).catalogueCoffeeID, coffee.catalogueCoffeeId)

        // Never with a barcode or an Open Food Facts confirmation, which the contract does not allow with it.
        idOnly.barcode = "4006381333931"
        idOnly.openFoodFactsConfirmed = true
        let sent = try idOnly.apiCreate()
        XCTAssertNil(sent.barcode)
        XCTAssertNil(sent.openFoodFactsConfirmed)
        XCTAssertEqual(sent.catalogueCoffeeId, coffee.catalogueCoffeeId)

        // A bean without a coffee sends none.
        let plain = StoredBean(API.BeanCreate(vocabularyVersion: Vocabulary.version, barcode: "4006381333931", attributes: API.BeanAttributes()))
        XCTAssertNil(try plain.apiCreate().catalogueCoffeeId)
        XCTAssertFalse(plain.isFromCatalogueCoffee)
    }
}
