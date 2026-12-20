import SwiftData
import SwiftUI
import XCTest
@testable import Cupmark

/// A bean from a catalogue coffee of the pick flow in the outbox (M7-T26, ADR 0067, ADR 0025):
/// its create carries `catalogue_coffee_id` instead of a barcode; a 409 reads the coffee and
/// adopts its bean as a barcode's; a 503 or 429 backs off without holding the rest of the queue; a
/// 404 parks it on the sync issues screen, where discard and redo work, and only what needs the
/// bean waits. Against the real `SyncEngine`, `AccountStore` and `FakeSyncServer`.
@MainActor
final class CatalogueBeanSyncTests: XCTestCase {
    private struct Harness {
        let store: AccountStore
        let server: FakeSyncServer
        let engine: SyncEngine
        let clock: TestClock
    }

    /// Counts calls across threads.
    private final class Counter: @unchecked Sendable {
        private let lock = NSLock()
        private var value = 0

        /// The count before this call.
        func next() -> Int {
            lock.withLock {
                defer { value += 1 }
                return value
            }
        }
    }

    /// The bean from the coffee, its bag and a brew of it, made on the device.
    private struct Picked {
        let bean: StoredBean
        let entry: StoredShelfEntry
        let brew: StoredBrew
    }

    private func makeHarness() throws -> Harness {
        let store = try AccountStore.inMemory()
        let server = try FakeSyncServer()
        let clock = TestClock()
        let engine = SyncEngine(
            store: store,
            client: server.client(),
            now: { clock.now },
            jitter: { 1 },
            sleep: { _ in }
        )
        return Harness(store: store, server: server, engine: engine, clock: clock)
    }

    private func id(_ n: Int) -> String {
        FakeSyncBackend.id(n)
    }

    private var coffeeID: String { id(801) }

    /// Made-up records (ADR 0061): nothing here is CoffeeDB data.
    private var coffee: API.BeanCatalogueCoffee {
        API.BeanCatalogueCoffee(
            catalogueCoffeeId: coffeeID,
            name: "Made-up Washed Lot",
            coffeedbUrl: "https://coffeedb.pro/coffees/00000000-0000-4000-8000-000000000801"
        )
    }

    private var roaster: API.Roaster {
        API.Roaster(
            roasterId: id(802),
            name: "Made-up Roastery",
            city: "Testtown",
            website: "https://example.org",
            countryId: id(803),
            countryCode: "de",
            coffeedbUrl: "https://coffeedb.pro/roasters/made-up-roastery",
            linkSource: .catalogue
        )
    }

    /// The coffee's bean as the server has it after another person picked the coffee.
    private func serverBean(_ beanID: String) -> API.Bean {
        API.Bean(
            beanId: beanID,
            vocabularyVersion: Vocabulary.version,
            verified: false,
            openFoodFactsMatch: false,
            pickedAttributes: API.BeanAttributes(),
            operatorAttributes: API.BeanAttributes(),
            roaster: roaster,
            catalogueCoffee: coffee
        )
    }

    private func create() throws -> API.BeanCreate {
        API.BeanCreate(
            vocabularyVersion: Vocabulary.version,
            attributes: API.BeanAttributes(process: try StoreFixtures.first(Vocabulary.Process.self)),
            catalogueCoffeeId: coffeeID
        )
    }

    private func queue(_ store: AccountStore) throws -> [String] {
        try store.outboxOperations().map { operation in "\(operation.actionRaw) \(operation.resourceRaw)" }
    }

    private func body<T: Decodable>(_ type: T.Type, of request: RecordedRequest?) throws -> T {
        try JSONDecoder().decode(type, from: XCTUnwrap(request?.body))
    }

    /// The bean is saved with its create (its `POST /beans` could not be answered when it was
    /// picked), put on a bag, and brewed.
    private func pickShelveAndBrew(_ harness: Harness) throws -> Picked {
        let result = try harness.store.addOfflineBean(try create(), catalogueCoffee: coffee)
        let bean = result.bean
        XCTAssertTrue(result.picksKept)
        XCTAssertNil(bean.serverID)
        XCTAssertNil(bean.barcode)
        XCTAssertEqual(bean.catalogueCoffee, coffee, "the picked coffee's name and link are kept with the bean")
        var entry = StoredShelfEntry(try StoreFixtures.shelfEntryInput())
        try harness.store.addShelfEntry(&entry, bean: bean)
        var brew = try StoredBrew(try StoreFixtures.brewInput())
        try harness.store.addBrew(&brew, shelfEntry: entry)
        XCTAssertEqual(try queue(harness.store), ["create bean", "create shelf_entry", "create brew"])
        return Picked(bean: bean, entry: entry, brew: brew)
    }

    /// A recipe made after the bag: it names no bean.
    private func addRecipe(_ harness: Harness) throws {
        var recipe = StoredRecipe(API.RecipeInput(vocabularyVersion: Vocabulary.version, parameters: try StoreFixtures.parameters()))
        try harness.store.addRecipe(&recipe)
    }

    // MARK: - Create

    func testTheCreateCarriesTheCoffeeIdInsteadOfABarcodeAndTheBeanKeepsTheCoffee() async throws {
        let harness = try makeHarness()
        harness.server.backend.seed(catalogueCoffee: coffee, roaster: roaster)
        let picked = try pickShelveAndBrew(harness)

        let result = await harness.engine.drain()

        XCTAssertEqual(result, .idle)
        XCTAssertEqual(harness.server.log, ["POST /beans", "POST /shelf", "POST /brews"])
        let sent = try body(API.BeanCreate.self, of: harness.server.requests.first)
        XCTAssertEqual(sent.catalogueCoffeeId, coffeeID)
        XCTAssertNil(sent.barcode)
        XCTAssertNil(sent.openFoodFactsConfirmed)
        XCTAssertEqual(sent.attributes.process, try StoreFixtures.first(Vocabulary.Process.self))
        let raw = try XCTUnwrap(String(data: XCTUnwrap(harness.server.requests.first?.body), encoding: .utf8))
        XCTAssertFalse(raw.contains("Made-up"), "no CoffeeDB text is sent back")

        let beanID = try XCTUnwrap(picked.bean.serverID)
        XCTAssertEqual(picked.bean.syncState, .synced)
        XCTAssertEqual(picked.bean.catalogueCoffee, coffee)
        XCTAssertEqual(harness.store.catalogueSession.roaster(ofBean: beanID), roaster, "the roaster is held for the session")
        XCTAssertEqual(harness.server.backend.shelfEntries.values.first?.beanId, beanID)
        XCTAssertTrue(try harness.store.outboxOperations().isEmpty)
    }

    func testAPickedCoffeeThatIsOnTheDeviceAlreadyIsOneBean() throws {
        let store = try AccountStore.inMemory()
        let first = try store.addOfflineBean(try create(), catalogueCoffee: coffee).bean
        let second = try store.addOfflineBean(try create(), catalogueCoffee: coffee).bean

        XCTAssertEqual(first.localID, second.localID)
        XCTAssertEqual(try queue(store), ["create bean"])
        XCTAssertEqual(try store.bean(catalogueCoffeeID: coffeeID)?.localID, first.localID)
    }

    /// The pick flow read the coffee again (a renamed coffee, a new link): the bean still waiting
    /// for its create keeps the newer name and link.
    func testAPickedCoffeeThatIsOnTheDeviceWithoutAServerIdTakesTheNewerNameAndLink() throws {
        let store = try AccountStore.inMemory()
        let bean = try store.addOfflineBean(try create(), catalogueCoffee: coffee).bean
        var newer = coffee
        newer.name = "Made-up Washed Lot, renamed"
        newer.coffeedbUrl = "https://coffeedb.pro/coffees/00000000-0000-4000-8000-000000000802"

        let again = try store.addOfflineBean(try create(), catalogueCoffee: newer)

        XCTAssertEqual(again.bean.localID, bean.localID)
        XCTAssertTrue(again.picksKept)
        XCTAssertEqual(bean.catalogueCoffee, newer)
        XCTAssertEqual(try queue(store), ["create bean"])

        // Another coffee's answer never lands on this bean.
        var other = newer
        other.catalogueCoffeeId = id(810)
        other.name = "Made-up Other Lot"
        _ = try store.addOfflineBean(API.BeanCreate(vocabularyVersion: Vocabulary.version, attributes: API.BeanAttributes(), catalogueCoffeeId: coffeeID), catalogueCoffee: other)
        XCTAssertEqual(bean.catalogueCoffee, newer)
    }

    // MARK: - 409

    func testA409ReadsTheCoffeeAndAdoptsItsBean() async throws {
        let harness = try makeHarness()
        harness.server.backend.seed(catalogueCoffee: coffee, roaster: roaster)
        harness.server.backend.seed(bean: serverBean(id(900)))
        let picked = try pickShelveAndBrew(harness)

        let result = await harness.engine.drain()

        XCTAssertEqual(result, .idle)
        XCTAssertEqual(harness.server.log, [
            "POST /beans", "GET /catalogue_coffees/\(coffeeID)", "GET /beans/\(id(900))", "POST /shelf", "POST /brews",
        ])
        XCTAssertEqual(picked.bean.serverID, id(900))
        XCTAssertEqual(picked.bean.syncState, .synced)
        XCTAssertEqual(picked.bean.catalogueCoffee, coffee)
        XCTAssertEqual(harness.store.catalogueSession.roaster(ofBean: id(900)), roaster)
        XCTAssertEqual(harness.server.backend.storedBeans.count, 1, "no second bean for the coffee")
        XCTAssertEqual(harness.server.backend.shelfEntries.values.first?.beanId, id(900))
        XCTAssertTrue(try harness.store.outboxOperations().isEmpty)
    }

    /// The same rule as a barcode's bean: when the device already holds the server's bean, the bags move to it and
    /// the copy made for the create goes, so one server bean has one local bean.
    func testA409AdoptsTheBeanTheDeviceAlreadyHoldsAndMovesTheBagsToIt() async throws {
        let harness = try makeHarness()
        harness.server.backend.seed(catalogueCoffee: coffee, roaster: roaster)
        harness.server.backend.seed(bean: serverBean(id(900)))
        var cached = StoredBean(serverBean(id(900)))
        try harness.store.addBean(&cached, syncState: .synced)
        // Made before the cached copy came (for example while a pull was on its way), so a second local bean.
        var made = StoredBean(try create(), catalogueCoffee: coffee)
        try harness.store.addBean(&made)
        var entry = StoredShelfEntry(try StoreFixtures.shelfEntryInput())
        try harness.store.addShelfEntry(&entry, bean: made)

        let result = await harness.engine.drain()

        XCTAssertEqual(result, .idle)
        XCTAssertEqual(harness.server.log, ["POST /beans", "GET /catalogue_coffees/\(coffeeID)", "GET /beans/\(id(900))", "POST /shelf"])
        XCTAssertEqual(entry.bean?.localID, cached.localID)
        XCTAssertNil(try harness.store.bean(localID: made.localID))
        XCTAssertEqual(try harness.store.beans().map(\.localID), [cached.localID])
        XCTAssertEqual(harness.server.backend.shelfEntries.values.first?.beanId, id(900))
    }

    func testA409ForACoffeeWhoseBeanWasRejectedParksTheCreate() async throws {
        let harness = try makeHarness()
        harness.server.backend.seed(catalogueCoffee: coffee, roaster: roaster)
        // The coffee has a bean, but it was rejected: the coffee read leaves `bean_id` out.
        harness.server.backend.setOverride { request in
            request.method == "POST" && request.path == "/beans" ? StubResponse(status: 409) : nil
        }
        let picked = try pickShelveAndBrew(harness)

        _ = await harness.engine.drain()

        XCTAssertEqual(Array(harness.server.log.prefix(2)), ["POST /beans", "GET /catalogue_coffees/\(coffeeID)"])
        let operation = try XCTUnwrap(harness.store.outboxOperations(for: picked.bean.localID).first)
        XCTAssertTrue(operation.parked)
        XCTAssertEqual(operation.parkReason, .rejected)
        XCTAssertEqual(picked.bean.syncIssue, .rejected)
    }

    func testA404ReadingTheCoffeeAfterA409ParksTheCreateAsNotFound() async throws {
        let harness = try makeHarness()
        harness.server.backend.seed(catalogueCoffee: coffee, roaster: roaster)
        harness.server.backend.seed(bean: serverBean(id(900)))
        harness.server.backend.setOverride { request in
            request.path.hasPrefix("/catalogue_coffees/") ? StubResponse(status: 404) : nil
        }
        let picked = try pickShelveAndBrew(harness)

        _ = await harness.engine.drain()

        let operation = try XCTUnwrap(harness.store.outboxOperations(for: picked.bean.localID).first)
        XCTAssertTrue(operation.parked)
        XCTAssertEqual(operation.parkReason, .catalogueCoffeeNotFound)
        XCTAssertNil(picked.bean.serverID)
    }

    /// The coffee names a bean the server no longer gives (rejected between the two reads): the
    /// create is parked as `rejected`, and only what needs the bean waits.
    func testA404ReadingTheCoffeesBeanAfterA409ParksTheCreateAsRejected() async throws {
        let harness = try makeHarness()
        harness.server.backend.seed(catalogueCoffee: coffee, roaster: roaster)
        harness.server.backend.seed(bean: serverBean(id(900)))
        harness.server.backend.setOverride { request in
            request.method == "GET" && request.path == "/beans/\(FakeSyncBackend.id(900))" ? StubResponse(status: 404) : nil
        }
        let picked = try pickShelveAndBrew(harness)
        try addRecipe(harness)

        let result = await harness.engine.drain()

        XCTAssertEqual(result, .idle)
        XCTAssertEqual(harness.server.log, [
            "POST /beans", "GET /catalogue_coffees/\(coffeeID)", "GET /beans/\(id(900))", "POST /recipes",
        ])
        let operations = try harness.store.outboxOperations()
        XCTAssertEqual(operations.map { operation in "\(operation.actionRaw) \(operation.resourceRaw)" }, ["create bean", "create shelf_entry", "create brew"])
        XCTAssertTrue(operations.allSatisfy(\.parked))
        XCTAssertEqual(operations.map(\.parkReason), [.rejected, .missingReference, .missingReference])
        XCTAssertNil(picked.bean.serverID)
        XCTAssertEqual(picked.bean.syncIssue, .rejected)
        XCTAssertEqual(harness.server.backend.storedRecipes.count, 1)
    }

    // MARK: - 503 and 429

    func testA503OrA429BacksOffAndOnlyWhatNeedsTheBeanWaits() async throws {
        for status in [503, 429] {
            let harness = try makeHarness()
            harness.server.backend.seed(catalogueCoffee: coffee, roaster: roaster)
            harness.server.backend.setOverride { request in
                request.method == "POST" && request.path == "/beans" ? StubResponse(status: status) : nil
            }
            let picked = try pickShelveAndBrew(harness)
            try addRecipe(harness)

            let first = await harness.engine.drain()

            XCTAssertEqual(first, .idle, "\(status): the rest of the queue is not held")
            XCTAssertEqual(harness.server.log, ["POST /beans", "POST /recipes"], "\(status)")
            XCTAssertEqual(try queue(harness.store), ["create bean", "create shelf_entry", "create brew"], "\(status)")
            let operation = try XCTUnwrap(harness.store.outboxOperations(for: picked.bean.localID).first)
            XCTAssertFalse(operation.parked, "\(status)")
            XCTAssertEqual(operation.attemptCount, 1, "\(status)")
            // ADR 0025: 2 s × 2^(n−1) after attempt n, here with the whole jitter.
            let wait = SyncBackoff().delay(afterAttempt: 1, jitter: 1)
            XCTAssertEqual(operation.nextAttemptAt, harness.clock.now.addingTimeInterval(wait), "\(status)")
            XCTAssertEqual(try harness.store.nextLookUpAttempt(after: harness.clock.now), operation.nextAttemptAt, "\(status): the engine wakes for it")
            XCTAssertNil(picked.bean.syncIssue, "\(status)")

            // Before the wait is over nothing is sent again.
            let again = await harness.engine.drain()
            XCTAssertEqual(again, .idle, "\(status)")
            XCTAssertEqual(harness.server.log.count, 2, "\(status)")

            // A second failure waits twice as long.
            harness.clock.advance(wait)
            _ = await harness.engine.drain()
            let second = try XCTUnwrap(harness.store.outboxOperations(for: picked.bean.localID).first)
            XCTAssertEqual(second.attemptCount, 2, "\(status)")
            XCTAssertEqual(second.nextAttemptAt, harness.clock.now.addingTimeInterval(SyncBackoff().delay(afterAttempt: 2, jitter: 1)), "\(status)")

            harness.server.backend.setOverride(nil)
            harness.clock.advance(SyncBackoff().maximum)
            let last = await harness.engine.drain()

            XCTAssertEqual(last, .idle, "\(status)")
            XCTAssertEqual(Array(harness.server.log.suffix(3)), ["POST /beans", "POST /shelf", "POST /brews"], "\(status)")
            XCTAssertNotNil(picked.bean.serverID, "\(status)")
            XCTAssertTrue(try harness.store.outboxOperations().isEmpty, "\(status)")
        }
    }

    /// A 503 on either read after a 409 backs off like the create's own 503, holds nothing else,
    /// and the next attempt adopts the coffee's bean: nothing is lost and no second bean is made.
    func testA503OnTheReadsAfterA409BacksOffAndRetriesWithoutLoss() async throws {
        for failing in ["/catalogue_coffees/\(coffeeID)", "/beans/\(id(900))"] {
            let harness = try makeHarness()
            harness.server.backend.seed(catalogueCoffee: coffee, roaster: roaster)
            harness.server.backend.seed(bean: serverBean(id(900)))
            harness.server.backend.setOverride { request in
                request.method == "GET" && request.path == failing ? StubResponse(status: 503) : nil
            }
            let picked = try pickShelveAndBrew(harness)
            try addRecipe(harness)

            let first = await harness.engine.drain()

            XCTAssertEqual(first, .idle, "\(failing): the rest of the queue is not held")
            XCTAssertEqual(harness.server.log.first, "POST /beans", failing)
            XCTAssertTrue(harness.server.log.contains("GET \(failing)"), failing)
            XCTAssertEqual(harness.server.log.last, "POST /recipes", failing)
            XCTAssertFalse(harness.server.log.contains("POST /shelf"), failing)
            XCTAssertEqual(try queue(harness.store), ["create bean", "create shelf_entry", "create brew"], failing)
            let operation = try XCTUnwrap(harness.store.outboxOperations(for: picked.bean.localID).first)
            XCTAssertFalse(operation.parked, failing)
            XCTAssertEqual(operation.attemptCount, 1, failing)
            let wait = SyncBackoff().delay(afterAttempt: 1, jitter: 1)
            XCTAssertEqual(operation.nextAttemptAt, harness.clock.now.addingTimeInterval(wait), failing)
            XCTAssertNil(picked.bean.syncIssue, failing)
            XCTAssertNil(picked.bean.serverID, failing)

            harness.server.backend.setOverride(nil)
            harness.clock.advance(wait)
            let sent = harness.server.log.count
            let last = await harness.engine.drain()

            XCTAssertEqual(last, .idle, failing)
            XCTAssertEqual(Array(harness.server.log.dropFirst(sent)), [
                "POST /beans", "GET /catalogue_coffees/\(coffeeID)", "GET /beans/\(id(900))", "POST /shelf", "POST /brews",
            ], failing)
            XCTAssertEqual(picked.bean.serverID, id(900), failing)
            XCTAssertEqual(picked.bean.catalogueCoffee, coffee, failing)
            XCTAssertEqual(harness.server.backend.storedBeans.count, 1, "\(failing): no second bean for the coffee")
            XCTAssertEqual(harness.server.backend.shelfEntries.values.first?.beanId, id(900), failing)
            XCTAssertEqual(harness.server.backend.storedBrews.count, 1, failing)
            XCTAssertTrue(try harness.store.outboxOperations().isEmpty, failing)
        }
    }

    /// The server made the bean but its answer was lost on the way back: the create waits without
    /// holding the queue, and its retry gets a 409 and adopts the bean the first send made.
    func testARetryAfterALostAnswerGetsA409AndAdoptsTheBean() async throws {
        let harness = try makeHarness()
        harness.server.backend.seed(catalogueCoffee: coffee, roaster: roaster)
        let backend = harness.server.backend
        let made = serverBean(id(900))
        let creates = Counter()
        backend.setOverride { request in
            guard request.method == "POST", request.path == "/beans", creates.next() == 0 else {
                return nil
            }
            // The server writes the bean, then the connection drops before the answer.
            backend.seed(bean: made)
            throw URLError(.networkConnectionLost)
        }
        let picked = try pickShelveAndBrew(harness)
        try addRecipe(harness)

        let first = await harness.engine.drain()

        XCTAssertEqual(first, .idle, "the rest of the queue is not held")
        XCTAssertEqual(harness.server.log, ["POST /beans", "POST /recipes"])
        let operation = try XCTUnwrap(harness.store.outboxOperations(for: picked.bean.localID).first)
        XCTAssertFalse(operation.parked)
        XCTAssertTrue(operation.sentWithoutAnswer)
        XCTAssertNil(picked.bean.serverID)
        XCTAssertEqual(try queue(harness.store), ["create bean", "create shelf_entry", "create brew"])

        harness.clock.advance(SyncBackoff().maximum)
        let last = await harness.engine.drain()

        XCTAssertEqual(last, .idle)
        XCTAssertEqual(Array(harness.server.log.dropFirst(2)), [
            "POST /beans", "GET /catalogue_coffees/\(coffeeID)", "GET /beans/\(id(900))", "POST /shelf", "POST /brews",
        ])
        XCTAssertEqual(picked.bean.serverID, id(900))
        XCTAssertEqual(picked.bean.syncState, .synced)
        XCTAssertEqual(harness.server.backend.storedBeans.count, 1, "the retry made no second bean")
        XCTAssertEqual(harness.server.backend.shelfEntries.values.first?.beanId, id(900))
        XCTAssertTrue(try harness.store.outboxOperations().isEmpty)
    }

    // MARK: - 404

    func testA404ParksTheCreateOnTheSyncIssuesScreenAndNothingElseWaits() async throws {
        let harness = try makeHarness()
        harness.server.backend.seed(catalogueCoffee: coffee, roaster: roaster)
        harness.server.backend.setCatalogueSwitchedOff(true)
        let picked = try pickShelveAndBrew(harness)
        try addRecipe(harness)
        // Another bag, on a bean the server has.
        var other = StoredBean(try StoreFixtures.bean())
        try harness.store.addBean(&other, syncState: .synced)
        harness.server.backend.seed(bean: try StoreFixtures.bean())
        var otherEntry = StoredShelfEntry(try StoreFixtures.shelfEntryInput())
        try harness.store.addShelfEntry(&otherEntry, bean: other)

        let result = await harness.engine.drain()

        XCTAssertEqual(result, .idle)
        XCTAssertEqual(harness.server.log, ["POST /beans", "POST /recipes", "POST /shelf"], "everything that does not need the bean went out")
        XCTAssertNotNil(otherEntry.serverID)
        XCTAssertEqual(harness.server.backend.storedRecipes.count, 1)
        let operations = try harness.store.outboxOperations()
        XCTAssertEqual(operations.map { operation in "\(operation.actionRaw) \(operation.resourceRaw)" }, ["create bean", "create shelf_entry", "create brew"])
        XCTAssertTrue(operations.allSatisfy(\.parked))
        XCTAssertEqual(operations.map(\.parkReason), [.catalogueCoffeeNotFound, .missingReference, .missingReference])

        let issues = try harness.store.syncIssues()
        XCTAssertEqual(issues.map(\.localID), [picked.bean.localID, picked.entry.localID, picked.brew.localID])
        let beanIssue = try XCTUnwrap(issues.first)
        XCTAssertEqual(beanIssue.kind, .parked(.create, .catalogueCoffeeNotFound))
        XCTAssertEqual(SyncIssueTexts.title(for: beanIssue.kind), L10n.syncIssuesCatalogueCoffeeNotFoundTitle)
        XCTAssertEqual(SyncIssueTexts.message(for: beanIssue.kind), L10n.syncIssuesCatalogueCoffeeNotFoundMessage)
        XCTAssertEqual(beanIssue.discardBlock, .beanHasShelfEntries)
        XCTAssertEqual(issues[1].discardBlock, .shelfEntryHasBrews)
        XCTAssertEqual(SyncIssueTexts.title(for: issues[1].kind), L10n.syncIssuesRejectedCreateTitle)

        // Discard, from the brew up: each discard is allowed once nothing on the device names the item.
        try harness.store.discard(try XCTUnwrap(harness.store.syncIssues().first { issue in issue.localID == picked.brew.localID }))
        try harness.store.discard(try XCTUnwrap(harness.store.syncIssues().first { issue in issue.localID == picked.entry.localID }))
        let lastIssue = try XCTUnwrap(harness.store.syncIssues().first)
        XCTAssertNil(lastIssue.discardBlock)
        try harness.store.discard(lastIssue)

        XCTAssertEqual(try harness.store.syncIssues(), [])
        XCTAssertTrue(try harness.store.outboxOperations().isEmpty)
        XCTAssertNil(try harness.store.bean(catalogueCoffeeID: coffeeID))
        XCTAssertEqual(try harness.store.shelfEntries().map(\.localID), [otherEntry.localID])
        let requests = harness.server.requests.count
        let after = await harness.engine.drain()
        XCTAssertEqual(after, .idle)
        XCTAssertEqual(harness.server.requests.count, requests, "nothing is left to send")
    }

    func testRedoAfterTheLookupIsOnAgainCreatesTheBeanAndWhatNamesIt() async throws {
        let harness = try makeHarness()
        harness.server.backend.seed(catalogueCoffee: coffee, roaster: roaster)
        harness.server.backend.setCatalogueSwitchedOff(true)
        let picked = try pickShelveAndBrew(harness)
        _ = await harness.engine.drain()
        XCTAssertEqual(try harness.store.syncIssues().count, 3)

        harness.server.backend.setCatalogueSwitchedOff(false)
        // Redo of the brew takes its bag's and its bean's parked creates with it (ADR 0025, Addendum M2-T18).
        try harness.store.redo(try XCTUnwrap(harness.store.syncIssues().first { issue in issue.localID == picked.brew.localID }))
        let result = await harness.engine.drain()

        XCTAssertEqual(result, .idle)
        XCTAssertEqual(Array(harness.server.log.suffix(3)), ["POST /beans", "POST /shelf", "POST /brews"])
        XCTAssertNotNil(picked.bean.serverID)
        XCTAssertEqual(try harness.store.syncIssues(), [])
        XCTAssertTrue(try harness.store.outboxOperations().isEmpty)
    }

    // MARK: - Pull

    /// A pull makes no catalogue read (M7-T78): a cached, verified bean from a catalogue coffee is not asked for again,
    /// however often the pull runs; the read when a screen shows it is the one way to refresh it.
    func testAPullMakesNoCatalogueRead() async throws {
        let store = try AccountStore.inMemory()
        let server = try FakeSyncServer()
        // Catalogue beans are created unverified and stay so: the realistic state.
        let stored = serverBean(id(900))
        XCTAssertFalse(stored.verified)
        var cached = StoredBean(stored)
        try store.addBean(&cached, syncState: .synced)
        var entry = StoredShelfEntry(try StoreFixtures.shelfEntryInput(), serverID: id(901))
        try store.addShelfEntry(&entry, bean: cached, syncState: .synced)
        var input = try StoreFixtures.shelfEntryInput()
        input.beanId = id(900)
        server.backend.seed(shelfEntry: id(901), input)
        var renamed = stored
        renamed.catalogueCoffee?.name = "Made-up Washed Lot, renamed"
        server.backend.seed(bean: renamed)
        let puller = Puller(store: store, client: server.client())
        let originalName = cached.catalogueCoffeeName

        for _ in 0..<2 {
            guard case .completed = await puller.pull() else {
                return XCTFail("the pull did not complete")
            }
        }

        XCTAssertFalse(server.log.contains("GET /beans/\(id(900))"), "the pull does not read a catalogue bean")
        XCTAssertFalse(server.log.contains { entry in entry.contains("/catalogue_coffees") || entry.contains("/roasters") })
        XCTAssertEqual(cached.catalogueCoffeeName, originalName)
        XCTAssertNil(store.catalogueSession.roaster(ofBean: id(900)))
        XCTAssertFalse(store.catalogueSession.hasAnswer(forBean: id(900)))

        // The read when the bean is shown still refreshes the kept name and holds the roaster.
        let reader = CatalogueRoasterReader()
        let client = server.client()
        await reader.show(beanServerID: id(900), isFromCatalogueCoffee: true, store: store, read: { resource in try await client.getBean(resource) })
        XCTAssertEqual(cached.catalogueCoffeeName, "Made-up Washed Lot, renamed")
        XCTAssertEqual(store.catalogueSession.roaster(ofBean: id(900)), roaster)
    }

    /// A catalogue bean that is not cached yet (new phone, a coffee saved on another device) is still read once by the
    /// pull, and keeps its name, link and credit; the next pull does not read it again.
    func testAPullReadsAnUncachedCatalogueBeanOnce() async throws {
        let store = try AccountStore.inMemory()
        let server = try FakeSyncServer()
        var input = try StoreFixtures.shelfEntryInput()
        input.beanId = id(900)
        server.backend.seed(shelfEntry: id(901), input)
        server.backend.seed(bean: serverBean(id(900)))
        let puller = Puller(store: store, client: server.client())

        for _ in 0..<2 {
            guard case .completed = await puller.pull() else {
                return XCTFail("the pull did not complete")
            }
        }

        XCTAssertEqual(server.log.filter { line in line == "GET /beans/\(id(900))" }.count, 1)
        let bean = try XCTUnwrap(try store.bean(serverID: id(900)))
        XCTAssertEqual(bean.catalogueCoffee, coffee, "the kept name, link and credit are stored")
    }
}
