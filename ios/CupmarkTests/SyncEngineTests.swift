import SwiftData
import XCTest
@testable import Cupmark

/// The outbox and `SyncEngine` (M2-T16, ADR 0025) against `FakeSyncServer`, with in-memory
/// stores (one on disk for the restart), a test clock and a fixed jitter: every status rule,
/// the order, the rewrite of references from bean to shelf entry to brew, the `Idempotency-Key`
/// of a create repeated after a lost answer (M19-T64), sign-in required, stopping, and an outbox
/// that survives a restart.
@MainActor
final class SyncEngineTests: XCTestCase {
    private struct Harness {
        let store: AccountStore
        let server: FakeSyncServer
        let engine: SyncEngine
        let clock: TestClock
        let tokens: FakeTokenProvider
    }

    private var folders: [URL] = []

    override func tearDown() async throws {
        for folder in folders {
            try? FileManager.default.removeItem(at: folder)
        }
        folders = []
        // No super call: XCTest\'s own async tearDown only reports success (it does nothing else), and calling it
        // from the main actor would send `self` off it, which Swift 6.1 rejects.
    }

    private func makeHarness(
        store: AccountStore? = nil,
        server: FakeSyncServer? = nil,
        tokens: FakeTokenProvider = FakeTokenProvider(),
        jitter: Double = 1,
        isCurrentAccount: @escaping @Sendable () async -> Bool = { true }
    ) throws -> Harness {
        let store = try store ?? AccountStore.inMemory()
        let server = try server ?? FakeSyncServer()
        let clock = TestClock()
        let engine = SyncEngine(
            store: store,
            client: server.client(tokens: tokens),
            now: { clock.now },
            jitter: { jitter },
            sleep: { _ in },
            isCurrentAccount: isCurrentAccount
        )
        return Harness(store: store, server: server, engine: engine, clock: clock, tokens: tokens)
    }

    // MARK: - Fixtures

    private func id(_ n: Int) -> String {
        FakeSyncBackend.id(n)
    }

    private func newBean(barcode: String? = "4006381333931") throws -> StoredBean {
        StoredBean(API.BeanCreate(
            vocabularyVersion: Vocabulary.version,
            barcode: barcode,
            attributes: API.BeanAttributes(process: try StoreFixtures.first(Vocabulary.Process.self))
        ))
    }

    private func serverBean(_ beanID: String) -> API.Bean {
        API.Bean(
            beanId: beanID,
            vocabularyVersion: Vocabulary.version,
            verified: true,
            barcode: nil,
            openFoodFactsMatch: false,
            openFoodFacts: nil,
            pickedAttributes: API.BeanAttributes(),
            operatorAttributes: API.BeanAttributes()
        )
    }

    private func shelfValues(beanID: String) throws -> API.ShelfEntryInput {
        var values = try StoreFixtures.shelfEntryInput()
        values.beanId = beanID
        return values
    }

    private func brewValues(shelfEntryID: String, brewedAt: String = "2026-11-25T08:30:00.123Z") throws -> API.BrewInput {
        var values = try StoreFixtures.brewInput(brewedAt: brewedAt)
        values.shelfEntryId = shelfEntryID
        return values
    }

    private func recipeValues(dose: Int = 180) throws -> API.RecipeInput {
        var parameters = try StoreFixtures.parameters()
        parameters.doseDg = dose
        return API.RecipeInput(vocabularyVersion: Vocabulary.version, parameters: parameters)
    }

    /// A bean and a shelf entry on the server, and the same, synced, on the device.
    private func syncedShelfEntry(_ harness: Harness, beanID: Int = 901, entryID: Int = 902) throws -> StoredShelfEntry {
        let bean = serverBean(id(beanID))
        let values = try shelfValues(beanID: id(beanID))
        harness.server.backend.seed(bean: bean)
        harness.server.backend.seed(shelfEntry: id(entryID), values)
        var local = StoredBean(bean)
        try harness.store.addBean(&local, syncState: .synced)
        var entry = StoredShelfEntry(values, serverID: id(entryID))
        try harness.store.addShelfEntry(&entry, bean: local, syncState: .synced)
        return entry
    }

    private func queue(_ store: AccountStore) throws -> [String] {
        try store.outboxOperations().map { operation in "\(operation.actionRaw) \(operation.resourceRaw)" }
    }

    private func body<T: Decodable>(_ type: T.Type, of request: RecordedRequest?) throws -> T {
        try JSONDecoder().decode(type, from: XCTUnwrap(request?.body))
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

    // MARK: - Queueing

    func testEveryLocalWriteQueuesItsOperationInTheSameSave() throws {
        let store = try AccountStore.inMemory()
        var bean = try newBean()
        try store.addBean(&bean)
        var entry = StoredShelfEntry(try StoreFixtures.shelfEntryInput())
        try store.addShelfEntry(&entry, bean: bean)
        try store.addBrew(shelfEntry: entry) { try StoredBrew(try StoreFixtures.brewInput()) }
        try store.addRecipe { StoredRecipe(try recipeValues()) }
        try store.setProfile(API.Profile(locale: VocabularyLanguage.fallback, consent: API.Consent(contributeToAggregates: false)))
        // Items read from the server queue nothing.
        try store.addRecipe(syncState: .synced) { StoredRecipe(try recipeValues(), serverID: id(1)) }

        XCTAssertEqual(try queue(store), ["create bean", "create shelf_entry", "create brew", "create recipe", "update profile"])
        XCTAssertEqual(try store.outboxOperations().map(\.sequence), [1, 2, 3, 4, 5])
        // Saved with the items: a second context on the same container reads them.
        let other = ModelContext(store.container)
        XCTAssertEqual(try other.fetch(FetchDescriptor<OutboxOperation>()).count, 5)
        XCTAssertEqual(try other.fetch(FetchDescriptor<StoredRecipe>()).count, 2)
    }

    func testEditsThatAreNotSentYetShareOneUpdate() throws {
        let store = try AccountStore.inMemory()
        var recipe = StoredRecipe(try recipeValues(), serverID: id(1))
        try store.addRecipe(&recipe, syncState: .synced)
        try store.update(recipe) { item in
            item.doseDg = 190
        }
        try store.update(recipe) { item in
            item.doseDg = 200
        }
        XCTAssertEqual(try queue(store), ["update recipe"])

        // A create that is not sent yet carries the edit itself.
        var fresh = StoredRecipe(try recipeValues())
        try store.addRecipe(&fresh)
        try store.update(fresh) { item in
            item.doseDg = 210
        }
        XCTAssertEqual(try queue(store), ["update recipe", "create recipe"])
    }

    func testDeletingACreateThatWasNeverSentRemovesItAndItsOperation() throws {
        let store = try AccountStore.inMemory()
        var recipe = StoredRecipe(try recipeValues())
        try store.addRecipe(&recipe)
        try store.markDeleted(recipe)
        XCTAssertTrue(try store.outboxOperations().isEmpty)
        XCTAssertTrue(try store.context.fetch(FetchDescriptor<StoredRecipe>()).isEmpty)
    }

    func testDeletingACreateThatMayBeOnTheServerQueuesADeleteAfterIt() async throws {
        let harness = try makeHarness()
        var recipe = StoredRecipe(try recipeValues())
        try harness.store.addRecipe(&recipe)
        // As if the app had sent the create and been ended before the answer.
        try harness.store.writeAndSave {
            try XCTUnwrap(try harness.store.nextOutboxOperation()).sentWithoutAnswer = true
        }

        try harness.store.markDeleted(recipe)
        XCTAssertEqual(recipe.syncState, .pendingDelete)
        XCTAssertEqual(try queue(harness.store), ["create recipe", "delete recipe"])

        let result = await harness.engine.drain()
        XCTAssertEqual(result, .idle)
        XCTAssertEqual(harness.server.log, ["POST /recipes", "DELETE /recipes/\(id(1))"])
        XCTAssertTrue(harness.server.backend.storedRecipes.isEmpty)
        XCTAssertTrue(try harness.store.context.fetch(FetchDescriptor<StoredRecipe>()).isEmpty)
        XCTAssertTrue(try harness.store.outboxOperations().isEmpty)
    }

    // MARK: - Order and references

    func testOperationsGoOutInOrderAndReferencesGetTheServerIDs() async throws {
        let harness = try makeHarness()
        var bean = try newBean()
        try harness.store.addBean(&bean)
        var entry = StoredShelfEntry(try StoreFixtures.shelfEntryInput())
        try harness.store.addShelfEntry(&entry, bean: bean)
        var brew = try StoredBrew(try StoreFixtures.brewInput())
        try harness.store.addBrew(&brew, shelfEntry: entry)
        var recipe = StoredRecipe(try recipeValues())
        try harness.store.addRecipe(&recipe)

        let result = await harness.engine.drain()

        XCTAssertEqual(result, .idle)
        XCTAssertEqual(harness.server.log, ["POST /beans", "POST /shelf", "POST /brews", "POST /recipes"])
        let beanID = try XCTUnwrap(bean.serverID)
        let entryID = try XCTUnwrap(entry.serverID)
        XCTAssertEqual(beanID, id(1))
        XCTAssertEqual(entryID, id(2))
        XCTAssertEqual(brew.serverID, id(3))
        XCTAssertEqual(recipe.serverID, id(4))
        // The shelf entry named the bean by its local relationship; the request carried the
        // server id the bean had by then. The same for the brew and its shelf entry.
        XCTAssertEqual(try body(API.ShelfEntryInput.self, of: harness.server.requests[1]).beanId, beanID)
        XCTAssertEqual(try body(API.BrewInput.self, of: harness.server.requests[2]).shelfEntryId, entryID)
        XCTAssertEqual([bean.syncState, entry.syncState, brew.syncState, recipe.syncState], [.synced, .synced, .synced, .synced])
        XCTAssertTrue(try harness.store.outboxOperations().isEmpty)
    }

    func testAnOperationWhoseReferenceNeverGotAServerIDIsParked() async throws {
        let harness = try makeHarness()
        harness.server.backend.setOverride { request in
            request.path == "/beans" ? StubResponse(status: 400) : nil
        }
        var bean = try newBean()
        try harness.store.addBean(&bean)
        var entry = StoredShelfEntry(try StoreFixtures.shelfEntryInput())
        try harness.store.addShelfEntry(&entry, bean: bean)

        let result = await harness.engine.drain()

        XCTAssertEqual(result, .idle)
        XCTAssertEqual(harness.server.log, ["POST /beans"])
        let operations = try harness.store.outboxOperations()
        XCTAssertEqual(operations.map(\.parked), [true, true])
        XCTAssertEqual(operations.map(\.parkReason), [.rejected, .missingReference])
        XCTAssertEqual(bean.syncIssue, .rejected)
        XCTAssertEqual(entry.syncIssue, .rejected)
    }

    // MARK: - Status rules

    func testA2xxStoresTheServerIDAndValues() async throws {
        let harness = try makeHarness()
        var bean = try newBean()
        try harness.store.addBean(&bean)
        try harness.store.setProfile(API.Profile(locale: VocabularyLanguage.fallback, consent: API.Consent(contributeToAggregates: true)))

        let result = await harness.engine.drain()

        XCTAssertEqual(result, .idle)
        // A profile the server never confirmed is checked first (M2-T29): 404, so it is sent.
        XCTAssertEqual(harness.server.log, ["POST /beans", "GET /profile", "PUT /profile"])
        XCTAssertEqual(bean.serverID, id(1))
        // Values only the server has: `verified` and the operator attributes.
        XCTAssertFalse(bean.verified)
        XCTAssertEqual(bean.syncState, .synced)
        XCTAssertEqual(try harness.store.profile()?.syncState, .synced)
    }

    func testRetryableAnswersBackOffWithJitterAndHoldTheQueue() async throws {
        let harness = try makeHarness(jitter: 1)
        let posts = Counter()
        harness.server.backend.setOverride { request in
            guard request.method == "POST" else {
                return nil
            }
            switch posts.next() {
            case 0: return StubResponse(status: 429)
            case 1: return StubResponse(status: 429)
            case 2: throw URLError(.networkConnectionLost)
            default: return nil
            }
        }
        var first = StoredRecipe(try recipeValues(dose: 150))
        try harness.store.addRecipe(&first)
        var second = StoredRecipe(try recipeValues(dose: 160))
        try harness.store.addRecipe(&second)
        let start = harness.clock.now

        // 429: 2 s (attempt 1, full jitter), then 4 s.
        var result = await harness.engine.drain()
        XCTAssertEqual(result, .waiting(until: start.addingTimeInterval(2)))
        result = await harness.engine.drain()
        XCTAssertEqual(result, .waiting(until: start.addingTimeInterval(2)))
        XCTAssertEqual(harness.server.log, ["POST /recipes"], "nothing is sent before the backoff ends")

        harness.clock.advance(2)
        result = await harness.engine.drain()
        XCTAssertEqual(result, .waiting(until: start.addingTimeInterval(6)))

        // A transport failure: 8 s, and the create is sent again with the same key (M19-T64).
        harness.clock.advance(4)
        result = await harness.engine.drain()
        XCTAssertEqual(result, .waiting(until: start.addingTimeInterval(14)))
        XCTAssertEqual(try harness.store.nextOutboxOperation()?.sentWithoutAnswer, true)

        harness.clock.advance(8)
        result = await harness.engine.drain()
        XCTAssertEqual(result, .idle)
        XCTAssertEqual(harness.server.log, ["POST /recipes", "POST /recipes", "POST /recipes", "POST /recipes", "POST /recipes"])
        XCTAssertEqual(try body(API.RecipeInput.self, of: harness.server.requests[3]).parameters.doseDg, 150)
        XCTAssertEqual(try body(API.RecipeInput.self, of: harness.server.requests[4]).parameters.doseDg, 160)
        let keys = harness.server.requests.map { request in request.header("Idempotency-Key") }
        XCTAssertEqual(Set(keys.prefix(4)).count, 1, "one key for every send of the first create")
        XCTAssertNotEqual(keys[3], keys[4], "the second create has its own")
        XCTAssertEqual([first.syncState, second.syncState], [.synced, .synced])
    }

    func testServerErrorsAreRetried() async throws {
        for status in [500, 502, 503] {
            let harness = try makeHarness()
            let sent = Counter()
            harness.server.backend.setOverride { request in
                request.method == "PUT" && sent.next() == 0 ? StubResponse(status: status) : nil
            }
            var recipe = StoredRecipe(try recipeValues(), serverID: id(700))
            harness.server.backend.seed(recipe: id(700), try recipeValues())
            try harness.store.addRecipe(&recipe, syncState: .synced)
            try harness.store.update(recipe) { item in
                item.doseDg = 200
            }

            let result = await harness.engine.drain()
            XCTAssertEqual(result, .waiting(until: harness.clock.now.addingTimeInterval(2)), "\(status)")
            harness.clock.advance(2)
            let retried = await harness.engine.drain()
            XCTAssertEqual(retried, .idle, "\(status)")
            XCTAssertEqual(harness.server.backend.storedRecipes[id(700)]?.parameters.doseDg, 200, "\(status)")
            XCTAssertEqual(recipe.syncState, .synced, "\(status)")
        }
    }

    func testA401IsRefreshedOnceAndSentAgain() async throws {
        let harness = try makeHarness()
        harness.server.backend.setOverride { request in
            request.header("Authorization") == "Bearer access-token-1" ? StubResponse(status: 401) : nil
        }
        var recipe = StoredRecipe(try recipeValues())
        try harness.store.addRecipe(&recipe)

        let result = await harness.engine.drain()

        XCTAssertEqual(result, .idle)
        let refreshes = await harness.tokens.refreshCount
        XCTAssertEqual(refreshes, 1)
        XCTAssertEqual(harness.server.log, ["POST /recipes", "POST /recipes"])
        XCTAssertEqual(recipe.syncState, .synced)
    }

    func testA401AfterAFailedRefreshAsksForSignInAndKeepsTheOperations() async throws {
        let harness = try makeHarness(tokens: FakeTokenProvider(refreshFails: true))
        // Also what a write with the token of a deleted account gets (ADR 0017, Addendum).
        harness.server.backend.setOverride { _ in StubResponse(status: 401) }
        var asked = 0
        harness.engine.onSignInRequired = { asked += 1 }
        try harness.store.addRecipe { StoredRecipe(try recipeValues()) }
        try harness.store.addRecipe { StoredRecipe(try recipeValues(dose: 200)) }

        let result = await harness.engine.drain()

        XCTAssertEqual(result, .signInRequired)
        XCTAssertEqual(asked, 1)
        XCTAssertEqual(harness.server.log, ["POST /recipes"])
        let operations = try harness.store.outboxOperations()
        XCTAssertEqual(operations.count, 2)
        XCTAssertFalse(operations.contains(where: \.parked))
        // Stopped: nothing more is sent until a new engine starts after sign-in.
        let again = await harness.engine.drain()
        XCTAssertEqual(again, .signInRequired)
        XCTAssertEqual(harness.server.log.count, 1)
    }

    func testA400ParksTheOperationFlagsTheItemAndIsNeverRetried() async throws {
        let harness = try makeHarness()
        let posts = Counter()
        harness.server.backend.setOverride { request in
            request.method == "POST" && posts.next() == 0 ? StubResponse(status: 400) : nil
        }
        var rejected = StoredRecipe(try recipeValues(dose: 150))
        try harness.store.addRecipe(&rejected)
        var accepted = StoredRecipe(try recipeValues(dose: 160))
        try harness.store.addRecipe(&accepted)

        var result = await harness.engine.drain()
        XCTAssertEqual(result, .idle)
        harness.clock.advance(86_400)
        result = await harness.engine.drain()
        XCTAssertEqual(result, .idle)

        XCTAssertEqual(harness.server.log, ["POST /recipes", "POST /recipes"])
        let operations = try harness.store.outboxOperations()
        XCTAssertEqual(operations.count, 1)
        XCTAssertEqual(operations.first?.parked, true)
        XCTAssertEqual(operations.first?.parkReason, .rejected)
        XCTAssertEqual(operations.first?.localID, rejected.localID)
        XCTAssertEqual(rejected.syncIssue, .rejected)
        XCTAssertEqual(rejected.syncState, .pendingCreate)
        XCTAssertEqual(accepted.syncState, .synced)
        // A parked item takes no more operations: an edit is not queued.
        try harness.store.update(rejected) { item in
            item.doseDg = 170
        }
        XCTAssertEqual(try harness.store.outboxOperations().count, 1)
    }

    func testA404OnADeleteCountsAsDone() async throws {
        let harness = try makeHarness()
        // On the device, no longer on the server.
        var recipe = StoredRecipe(try recipeValues(), serverID: id(700))
        try harness.store.addRecipe(&recipe, syncState: .synced)
        try harness.store.markDeleted(recipe)

        let result = await harness.engine.drain()

        XCTAssertEqual(result, .idle)
        XCTAssertEqual(harness.server.log, ["DELETE /recipes/\(id(700))"])
        XCTAssertTrue(try harness.store.context.fetch(FetchDescriptor<StoredRecipe>()).isEmpty)
        XCTAssertTrue(try harness.store.outboxOperations().isEmpty)
    }

    func testA404OnAPutRemovesTheLocalItem() async throws {
        let harness = try makeHarness()
        let entry = try syncedShelfEntry(harness)
        // A brew deleted on another device, edited here.
        var brew = try StoredBrew(try brewValues(shelfEntryID: id(902)), serverID: id(703))
        try harness.store.addBrew(&brew, shelfEntry: entry, syncState: .synced)
        try harness.store.update(brew) { item in
            item.waterG = 320
        }

        let result = await harness.engine.drain()

        XCTAssertEqual(result, .idle)
        // A brew edit reads the brew before its `PUT` (ADR 0104 point 4); its 404 is handled as one on the `PUT`.
        XCTAssertEqual(harness.server.log, ["GET /brews/\(id(703))"])
        XCTAssertTrue(try harness.store.context.fetch(FetchDescriptor<StoredBrew>()).isEmpty)
        XCTAssertTrue(try harness.store.outboxOperations().isEmpty)
    }

    func testA404OnAPutForAnItemTheServerStillHasParksAndKeepsIt() async throws {
        let harness = try makeHarness()
        let entry = try syncedShelfEntry(harness)
        let values = try brewValues(shelfEntryID: id(902))
        harness.server.backend.seed(brew: id(703), values)
        // The server refuses a reference in the body (a gone shelf entry or bean) with 404.
        harness.server.backend.setOverride { request in
            request.method == "PUT" ? StubResponse(status: 404) : nil
        }
        var brew = try StoredBrew(values, serverID: id(703))
        try harness.store.addBrew(&brew, shelfEntry: entry, syncState: .synced)
        try harness.store.update(brew) { item in
            item.waterG = 320
        }

        let result = await harness.engine.drain()

        XCTAssertEqual(result, .idle)
        XCTAssertEqual(harness.server.log, ["GET /brews/\(id(703))", "PUT /brews/\(id(703))", "GET /brews/\(id(703))"])
        XCTAssertEqual(try harness.store.brewsNewestFirst().map(\.localID), [brew.localID])
        XCTAssertEqual(brew.waterG, 320)
        XCTAssertEqual(brew.syncIssue, .rejected)
        let operations = try harness.store.outboxOperations()
        XCTAssertEqual(operations.map(\.parked), [true])
        XCTAssertEqual(operations.first?.parkReason, .rejected)
    }

    func testA404OnAPutWhoseReadFailsIsRetriedWithBackoff() async throws {
        let harness = try makeHarness()
        harness.server.backend.seed(recipe: id(700), try recipeValues())
        let reads = Counter()
        harness.server.backend.setOverride { request in
            if request.method == "PUT" {
                return StubResponse(status: 404)
            }
            if request.method == "GET", reads.next() == 0 {
                throw URLError(.networkConnectionLost)
            }
            return nil
        }
        var recipe = StoredRecipe(try recipeValues(), serverID: id(700))
        try harness.store.addRecipe(&recipe, syncState: .synced)
        try harness.store.update(recipe) { item in
            item.doseDg = 200
        }

        let first = await harness.engine.drain()
        XCTAssertEqual(first, .waiting(until: harness.clock.now.addingTimeInterval(2)))
        XCTAssertEqual(try harness.store.recipes().count, 1, "a failed read removes nothing")
        harness.clock.advance(2)
        let second = await harness.engine.drain()

        XCTAssertEqual(second, .idle)
        XCTAssertEqual(harness.server.log, ["PUT /recipes/\(id(700))", "GET /recipes/\(id(700))", "PUT /recipes/\(id(700))", "GET /recipes/\(id(700))"])
        XCTAssertEqual(try harness.store.recipes().map(\.localID), [recipe.localID])
        XCTAssertEqual(try harness.store.outboxOperations().first?.parkReason, .rejected)
    }

    func testA409OnAShelfDeleteRestoresTheEntry() async throws {
        let harness = try makeHarness()
        let entry = try syncedShelfEntry(harness)
        // A brew made on another device that this one has not pulled yet.
        harness.server.backend.seed(brew: id(950), try brewValues(shelfEntryID: id(902)))
        try harness.store.markDeleted(entry)
        XCTAssertTrue(try harness.store.shelfEntries().isEmpty)

        let result = await harness.engine.drain()

        XCTAssertEqual(result, .idle)
        XCTAssertEqual(harness.server.log, ["DELETE /shelf/\(id(902))"])
        XCTAssertEqual(try harness.store.shelfEntries().map(\.localID), [entry.localID])
        XCTAssertEqual(entry.syncState, .synced)
        XCTAssertEqual(entry.syncIssue, .deleteRestored)
        XCTAssertTrue(try harness.store.outboxOperations().isEmpty)
    }

    /// A server without ADR 0064 (or rolled back) answers 409; the app keeps the revert (ADR 0064 point 18).
    func testA409OnAShelfPutRevertsTheBeanAndSendsTheOtherValues() async throws {
        let harness = try makeHarness()
        harness.server.backend.setLocksBeanWithBrews(true)
        let entry = try syncedShelfEntry(harness)
        let oldBean = try XCTUnwrap(entry.bean)
        harness.server.backend.seed(brew: id(950), try brewValues(shelfEntryID: id(902)))
        var otherBean = StoredBean(serverBean(id(903)))
        harness.server.backend.seed(bean: serverBean(id(903)))
        try harness.store.addBean(&otherBean, syncState: .synced)
        let newSize = try StoreFixtures.last(Vocabulary.BagSize.self)

        try harness.store.writeAndSave {
            let same = try harness.store.sameItem(entry)
            try harness.store.stageCoffeeChange(of: same, to: try harness.store.sameItem(otherBean))
            same.bagSize = newSize
        }

        let result = await harness.engine.drain()

        XCTAssertEqual(result, .idle)
        XCTAssertEqual(harness.server.log, ["PUT /shelf/\(id(902))", "GET /shelf/\(id(902))", "PUT /shelf/\(id(902))"])
        XCTAssertEqual(entry.bean?.localID, oldBean.localID)
        XCTAssertEqual(entry.bagSize, newSize)
        XCTAssertEqual(entry.syncIssue, .beanChangeReverted)
        XCTAssertEqual(entry.syncState, .synced)
        XCTAssertEqual(harness.server.backend.shelfEntries[id(902)]?.beanId, id(901))
        XCTAssertEqual(harness.server.backend.shelfEntries[id(902)]?.bagSize, newSize)
    }

    func testA409OnABeanCreateAdoptsTheCatalogueBeanForTheBarcode() async throws {
        let harness = try makeHarness()
        var existing = serverBean(id(904))
        existing.barcode = "4006381333931"
        harness.server.backend.seed(bean: existing)
        harness.server.backend.setOverride { request in
            request.method == "POST" && request.path == "/beans" ? StubResponse(status: 409) : nil
        }
        var bean = try newBean(barcode: "4006381333931")
        try harness.store.addBean(&bean)

        let result = await harness.engine.drain()

        XCTAssertEqual(result, .idle)
        XCTAssertEqual(harness.server.log, ["POST /beans", "GET /barcodes/4006381333931"])
        XCTAssertEqual(bean.serverID, id(904))
        XCTAssertEqual(bean.syncState, .synced)
    }

    // MARK: - Creates without an answer (M19-T64, ADR 0101)

    /// The `Idempotency-Key` headers of the requests that match.
    private func keys(_ server: FakeSyncServer, method: String = "POST", path: String) -> [String?] {
        server.requests.filter { request in request.method == method && request.path == path }.map { request in request.header("Idempotency-Key") }
    }

    func testABrewCreateWithoutAnAnswerIsSentAgainWithItsKeyAndNotDuplicated() async throws {
        let harness = try makeHarness()
        let entry = try syncedShelfEntry(harness)
        let backend = harness.server.backend
        let posts = Counter()
        backend.setOverride { request in
            guard request.method == "POST", posts.next() == 0 else {
                return nil
            }
            // The server stores the brew, then the answer is lost.
            _ = try backend.respond(request)
            throw URLError(.networkConnectionLost)
        }
        var brew = try StoredBrew(try brewValues(shelfEntryID: id(902)))
        try harness.store.addBrew(&brew, shelfEntry: entry)
        // Another brew on the same entry at another time.
        backend.seed(brew: id(960), try brewValues(shelfEntryID: id(902), brewedAt: "2026-11-24T07:00:00.000Z"))

        let first = await harness.engine.drain()
        XCTAssertEqual(first, .waiting(until: harness.clock.now.addingTimeInterval(2)))
        let operation = try XCTUnwrap(try harness.store.nextOutboxOperation())
        XCTAssertTrue(operation.sentWithoutAnswer)
        let key = try XCTUnwrap(operation.idempotencyKey)
        XCTAssertTrue(APIClient.isValidIdempotencyKey(key))
        harness.clock.advance(2)
        let second = await harness.engine.drain()

        XCTAssertEqual(second, .idle)
        // No list is read: the repeat with the same key is answered with the first brew (200).
        XCTAssertEqual(harness.server.log, ["POST /brews", "POST /brews"])
        XCTAssertEqual(keys(harness.server, path: "/brews"), [key, key])
        XCTAssertEqual(backend.storedBrews.count, 2)
        XCTAssertEqual(brew.serverID, id(1))
        XCTAssertEqual(brew.syncState, .synced)
        XCTAssertTrue(try harness.store.outboxOperations().isEmpty)
    }

    func testARepeatThatFailsBacksOffLikeASendAndKeepsItsKey() async throws {
        let harness = try makeHarness(jitter: 1)
        let posts = Counter()
        harness.server.backend.setOverride { request in
            switch posts.next() {
            case 0: throw URLError(.timedOut)
            case 1, 2: return StubResponse(status: 503)
            default: return nil
            }
        }
        try harness.store.addRecipe { StoredRecipe(try recipeValues()) }
        let start = harness.clock.now

        var result = await harness.engine.drain()
        XCTAssertEqual(result, .waiting(until: start.addingTimeInterval(2)))
        harness.clock.advance(2)
        result = await harness.engine.drain()
        XCTAssertEqual(result, .waiting(until: start.addingTimeInterval(6)), "attempt 2: 4 s")
        harness.clock.advance(4)
        result = await harness.engine.drain()
        XCTAssertEqual(result, .waiting(until: start.addingTimeInterval(14)), "attempt 3: 8 s")
        harness.clock.advance(8)
        result = await harness.engine.drain()

        XCTAssertEqual(result, .idle)
        XCTAssertEqual(harness.server.log, ["POST /recipes", "POST /recipes", "POST /recipes", "POST /recipes"])
        let sent = keys(harness.server, path: "/recipes")
        XCTAssertEqual(Set(sent).count, 1)
        XCTAssertNotNil(sent.first ?? nil)
        XCTAssertEqual(harness.server.backend.storedRecipes.count, 1)
    }

    func testAnEditAfterALostAnswerDoesNotMakeADuplicate() async throws {
        let harness = try makeHarness()
        let backend = harness.server.backend
        let posts = Counter()
        backend.setOverride { request in
            guard request.method == "POST", posts.next() == 0 else {
                return nil
            }
            _ = try backend.respond(request)
            throw URLError(.networkConnectionLost)
        }
        var recipe = StoredRecipe(try recipeValues(dose: 150))
        try harness.store.addRecipe(&recipe)
        let first = await harness.engine.drain()
        XCTAssertEqual(first, .waiting(until: harness.clock.now.addingTimeInterval(2)))

        // Edited while the create's answer is unknown: the repeat sends what was sent, the edit follows as an update.
        try harness.store.update(recipe) { item in
            item.doseDg = 160
        }
        XCTAssertEqual(try queue(harness.store), ["create recipe", "update recipe"])
        harness.clock.advance(2)
        let second = await harness.engine.drain()

        XCTAssertEqual(second, .idle)
        XCTAssertEqual(harness.server.log, ["POST /recipes", "POST /recipes", "PUT /recipes/\(id(1))"])
        let posted = harness.server.requests.filter { request in request.method == "POST" }
        XCTAssertEqual(try posted.map { request in try body(API.RecipeInput.self, of: request).parameters.doseDg }, [150, 150])
        XCTAssertEqual(Set(keys(harness.server, path: "/recipes")).count, 1)
        XCTAssertEqual(backend.storedRecipes.count, 1)
        XCTAssertEqual(backend.storedRecipes[id(1)]?.parameters.doseDg, 160)
        XCTAssertEqual(recipe.serverID, id(1))
        XCTAssertEqual(recipe.doseDg, 160)
        XCTAssertEqual(recipe.syncState, .synced)
    }

    func testAConnectionThatWasNeverMadeIsSentAgainAsItIsNow() async throws {
        let harness = try makeHarness()
        let posts = Counter()
        harness.server.backend.setOverride { request in
            if request.method == "POST", posts.next() == 0 {
                throw URLError(.notConnectedToInternet)
            }
            return nil
        }
        try harness.store.addRecipe { StoredRecipe(try recipeValues()) }

        _ = await harness.engine.drain()
        XCTAssertEqual(try harness.store.nextOutboxOperation()?.sentWithoutAnswer, false)
        harness.clock.advance(2)
        let result = await harness.engine.drain()

        XCTAssertEqual(result, .idle)
        XCTAssertEqual(harness.server.log, ["POST /recipes", "POST /recipes"])
        XCTAssertEqual(Set(keys(harness.server, path: "/recipes")).count, 1)
    }

    /// An older build left the create without an answer and without a key: it goes out with a new key (that build
    /// sent none, so the server has nothing to match it with).
    func testACreateAnOlderBuildLeftWithoutAnAnswerGetsAKey() async throws {
        let harness = try makeHarness()
        let entry = try syncedShelfEntry(harness)
        var twin = try StoredBrew(try brewValues(shelfEntryID: id(902)))
        try harness.store.addBrew(&twin, shelfEntry: entry)
        let pending = try XCTUnwrap(try harness.store.nextOutboxOperation())
        try harness.store.writeAndSave {
            try XCTUnwrap(try harness.store.nextOutboxOperation()).sentWithoutAnswer = true
        }
        XCTAssertTrue(pending.sentWithoutAnswer)
        XCTAssertNil(pending.idempotencyKey)

        let result = await harness.engine.drain()

        XCTAssertEqual(result, .idle)
        XCTAssertEqual(harness.server.log, ["POST /brews"])
        XCTAssertNotNil(keys(harness.server, path: "/brews").first ?? nil)
        XCTAssertEqual(twin.serverID, id(1))
    }

    func testLostAnswersOfShelfEntryAndRecipeCreatesAreAnsweredByTheirKeys() async throws {
        let harness = try makeHarness()
        let backend = harness.server.backend
        var bean = StoredBean(serverBean(id(901)))
        backend.seed(bean: serverBean(id(901)))
        try harness.store.addBean(&bean, syncState: .synced)
        var entry = StoredShelfEntry(try shelfValues(beanID: id(901)))
        try harness.store.addShelfEntry(&entry, bean: bean)
        var recipe = StoredRecipe(try recipeValues(dose: 175))
        try harness.store.addRecipe(&recipe)
        // An unrelated recipe with other values.
        backend.seed(recipe: id(979), try recipeValues(dose: 120))
        // The first answer of each create is lost after the server stored it.
        let shelfPosts = Counter()
        let recipePosts = Counter()
        backend.setOverride { request in
            guard request.method == "POST" else {
                return nil
            }
            let counter = request.path == "/shelf" ? shelfPosts : recipePosts
            guard counter.next() == 0 else {
                return nil
            }
            _ = try backend.respond(request)
            throw URLError(.networkConnectionLost)
        }

        _ = await harness.engine.drain()
        harness.clock.advance(2)
        _ = await harness.engine.drain()
        harness.clock.advance(4)
        let result = await harness.engine.drain()

        XCTAssertEqual(result, .idle)
        XCTAssertEqual(harness.server.log, ["POST /shelf", "POST /shelf", "POST /recipes", "POST /recipes"])
        XCTAssertEqual(backend.shelfEntries.count, 1)
        XCTAssertEqual(backend.storedRecipes.count, 2)
        XCTAssertEqual(entry.serverID, backend.shelfEntries.keys.first)
        XCTAssertEqual(recipe.serverID, backend.storedRecipes.first { _, values in values.parameters.doseDg == 175 }?.key)
        XCTAssertEqual([entry.syncState, recipe.syncState], [.synced, .synced])
    }

    func testALostBeanCreateIsAnsweredByItsKey() async throws {
        let harness = try makeHarness()
        let backend = harness.server.backend
        let posts = Counter()
        backend.setOverride { request in
            guard request.method == "POST", posts.next() == 0 else {
                return nil
            }
            _ = try backend.respond(request)
            throw URLError(.networkConnectionLost)
        }
        // No barcode: a 409 could not be resolved by a lookup, only the key finds it.
        var bean = try newBean(barcode: nil)
        try harness.store.addBean(&bean)

        _ = await harness.engine.drain()
        harness.clock.advance(2)
        let result = await harness.engine.drain()

        XCTAssertEqual(result, .idle)
        XCTAssertEqual(harness.server.log, ["POST /beans", "POST /beans"])
        XCTAssertEqual(Set(keys(harness.server, path: "/beans")).count, 1)
        XCTAssertEqual(backend.storedBeans.count, 1)
        XCTAssertEqual(bean.serverID, id(1))
        XCTAssertEqual(bean.syncState, .synced)
    }

    /// How a repeat of a create can be refused without saying what the server holds (review of M19-T64).
    private enum Refusal: CaseIterable {
        case neverConnected
        case unauthorized
        case throttled

        /// How many POSTs the refusal takes: a 401 is refreshed and sent once more by the client.
        var posts: Int { self == .unauthorized ? 2 : 1 }

        func answer() throws -> StubResponse {
            switch self {
            case .neverConnected: throw URLError(.notConnectedToInternet)
            case .unauthorized: return StubResponse(status: 401)
            case .throttled: return StubResponse(status: 429)
            }
        }
    }

    /// The first POST is stored and its answer lost; the next `refusal.posts` POSTs are refused.
    private func loseThenRefuse(_ backend: FakeSyncBackend, _ refusal: Refusal) {
        let posts = Counter()
        backend.setOverride { request in
            guard request.method == "POST" else {
                return nil
            }
            // `backend.respond` asks this override again: that inner call is count 1 and lets the fake answer.
            let n = posts.next()
            if n == 0 {
                _ = try backend.respond(request)
                throw URLError(.networkConnectionLost)
            }
            if (2...(1 + refusal.posts)).contains(n) {
                return try refusal.answer()
            }
            return nil
        }
    }

    /// Drains until idle, a minute apart; an engine that stopped for sign-in is replaced, as after a new sign-in.
    private func drainUntilIdle(_ harness: Harness) async throws -> Harness {
        var current = harness
        for _ in 0..<6 {
            let result = await current.engine.drain()
            if result == .idle {
                return current
            }
            if result == .signInRequired {
                current = try makeHarness(store: harness.store, server: harness.server)
            }
            current.clock.advance(60)
        }
        XCTFail("the outbox did not drain")
        return current
    }

    /// A lost answer, an edit, then a repeat that is refused without a word about the first send: the next repeat
    /// still sends the first body with the first key, so the server answers it (no 409, no second recipe) and the
    /// edit follows as the update.
    func testARefusedRepeatKeepsTheKeyWithTheBodySentFirst() async throws {
        for refusal in Refusal.allCases {
            let harness = try makeHarness()
            let backend = harness.server.backend
            loseThenRefuse(backend, refusal)
            var recipe = StoredRecipe(try recipeValues(dose: 150))
            try harness.store.addRecipe(&recipe)
            _ = await harness.engine.drain()
            try harness.store.update(recipe) { item in
                item.doseDg = 160
            }

            _ = try await drainUntilIdle(harness)

            let label = "\(refusal)"
            XCTAssertEqual(backend.storedRecipes.count, 1, label)
            XCTAssertEqual(backend.storedRecipes.values.first?.parameters.doseDg, 160, label)
            let posts = harness.server.requests.filter { request in request.method == "POST" }
            XCTAssertEqual(posts.count, 2 + refusal.posts, label)
            XCTAssertEqual(try posts.map { request in try body(API.RecipeInput.self, of: request).parameters.doseDg }, Array(repeating: 150, count: posts.count), label)
            XCTAssertEqual(Set(posts.map { request in request.header("Idempotency-Key") }).count, 1, label)
            XCTAssertEqual(harness.server.log.last, "PUT /recipes/\(id(1))", label)
            XCTAssertEqual(recipe.serverID, id(1), label)
            XCTAssertEqual(recipe.syncState, .synced, label)
            XCTAssertTrue(try harness.store.outboxOperations().isEmpty, label)
        }
    }

    /// The same refused repeat, then the item is deleted: the create may be on the server, so the delete goes too.
    func testADeleteAfterARefusedRepeatStillReachesTheServer() async throws {
        let harness = try makeHarness()
        let backend = harness.server.backend
        loseThenRefuse(backend, .neverConnected)
        var recipe = StoredRecipe(try recipeValues(dose: 150))
        try harness.store.addRecipe(&recipe)
        _ = await harness.engine.drain()
        harness.clock.advance(60)
        _ = await harness.engine.drain()
        XCTAssertEqual(try harness.store.nextOutboxOperation()?.sentWithoutAnswer, true, "the refusal of a repeat proves nothing")

        try harness.store.markDeleted(recipe)
        XCTAssertEqual(try queue(harness.store), ["create recipe", "delete recipe"])
        _ = try await drainUntilIdle(harness)

        XCTAssertTrue(backend.storedRecipes.isEmpty)
        XCTAssertEqual(harness.server.log.last, "DELETE /recipes/\(id(1))")
        XCTAssertTrue(try harness.store.context.fetch(FetchDescriptor<StoredRecipe>()).isEmpty)
    }

    func testA409ToTheKeyParksTheCreateInsteadOfMakingASecondItem() async throws {
        let harness = try makeHarness()
        harness.server.backend.setOverride { request in
            request.method == "POST" ? StubResponse(status: 409) : nil
        }
        var recipe = StoredRecipe(try recipeValues())
        try harness.store.addRecipe(&recipe)

        let result = await harness.engine.drain()

        XCTAssertEqual(result, .idle)
        XCTAssertEqual(harness.server.log, ["POST /recipes"])
        XCTAssertEqual(try harness.store.outboxOperations().first?.parked, true)
        XCTAssertEqual(recipe.syncIssue, .rejected)
        XCTAssertNil(recipe.serverID)
    }

    // MARK: - Restart, stop and account

    func testTheOutboxSurvivesARestart() async throws {
        let folder = FileManager.default.temporaryDirectory.appending(path: "SyncEngineTests-\(UUID().uuidString)", directoryHint: .isDirectory)
        folders.append(folder)
        let account = StoreAccountID(stableID: "restart-account")

        do {
            let store = try AccountStore.open(for: account, in: folder)
            try store.addRecipe { StoredRecipe(try recipeValues(dose: 150)) }
            try store.addRecipe { StoredRecipe(try recipeValues(dose: 160)) }
            // Ended while the first create was on its way.
            try store.writeAndSave {
                let first = try XCTUnwrap(try store.nextOutboxOperation())
                first.attemptCount = 1
                first.sentWithoutAnswer = true
                first.idempotencyKey = "00000000-0000-4000-8000-0000000000a1"
            }
        }

        let reopened = try AccountStore.open(for: account, in: folder)
        let operations = try reopened.outboxOperations()
        XCTAssertEqual(operations.map(\.sequence), [1, 2])
        XCTAssertEqual(operations.map(\.sentWithoutAnswer), [true, false])
        XCTAssertEqual(operations.first?.attemptCount, 1)
        XCTAssertEqual(operations.map(\.idempotencyKey), ["00000000-0000-4000-8000-0000000000a1", nil])

        let harness = try makeHarness(store: reopened)
        let result = await harness.engine.drain()

        XCTAssertEqual(result, .idle)
        XCTAssertEqual(harness.server.log, ["POST /recipes", "POST /recipes"])
        // The key kept across the restart goes with the repeat.
        XCTAssertEqual(keys(harness.server, path: "/recipes").first, "00000000-0000-4000-8000-0000000000a1")
        XCTAssertTrue(try reopened.outboxOperations().isEmpty)
        XCTAssertEqual(try reopened.recipes().map(\.syncState), [.synced, .synced])
    }

    func testAStoppedEngineSendsNothing() async throws {
        let harness = try makeHarness()
        try harness.store.addRecipe { StoredRecipe(try recipeValues()) }
        harness.engine.stop()

        let result = await harness.engine.drain()

        XCTAssertEqual(result, .stopped)
        XCTAssertTrue(harness.server.log.isEmpty)
        XCTAssertEqual(try harness.store.outboxOperations().count, 1)
    }

    func testAnEngineWhoseAccountIsNoLongerSignedInStopsBeforeSending() async throws {
        let harness = try makeHarness(isCurrentAccount: { false })
        try harness.store.addRecipe { StoredRecipe(try recipeValues()) }

        let result = await harness.engine.drain()

        XCTAssertEqual(result, .stopped)
        XCTAssertTrue(harness.engine.isStopped)
        XCTAssertTrue(harness.server.log.isEmpty)
        let operation = try XCTUnwrap(try harness.store.nextOutboxOperation())
        XCTAssertEqual(operation.attemptCount, 0)
        XCTAssertFalse(operation.sentWithoutAnswer)
    }

    func testTheSessionSaysWhichAccountIsSignedIn() async throws {
        let account = AccountID(subject: AuthFixtures.subject)
        let other = AccountID(subject: AuthFixtures.otherSubject)
        let session = AuthSession(
            endpoint: FakeTokenEndpoint(),
            store: FakeCredentialStore(StoredCredential(refreshToken: "refresh-1", accountID: account))
        )
        let signedIn = await session.isSignedIn(as: account)
        let otherSignedIn = await session.isSignedIn(as: other)
        XCTAssertTrue(signedIn)
        XCTAssertFalse(otherSignedIn)
        await session.signOut()
        let afterSignOut = await session.isSignedIn(as: account)
        XCTAssertFalse(afterSignOut)
    }

    func testTheHostIgnoresSignInRequiredFromAnEngineItReplaced() throws {
        let server = try FakeSyncServer()
        let root = LabelPhotoFixtures.temporaryDirectory()
        folders.append(root)
        let host = SyncHost(
            makeStore: { _ in try AccountStore.inMemory() },
            makeEngine: { _, store in SyncEngine(store: store, client: server.client(), sleep: { _ in }) },
            labelPhotos: LabelPhotoFolders(root: root)
        )
        host.switchTo(AccountID(subject: AuthFixtures.subject))
        let old = try XCTUnwrap(host.engine)
        host.switchTo(AccountID(subject: AuthFixtures.otherSubject))
        let current = try XCTUnwrap(host.engine)

        old.onSignInRequired?()
        XCTAssertFalse(host.signInRequired)
        current.onSignInRequired?()
        XCTAssertTrue(host.signInRequired)
    }

    func testTheHostStopsTheEngineWhenTheAccountChanges() throws {
        let server = try FakeSyncServer()
        let root = LabelPhotoFixtures.temporaryDirectory()
        folders.append(root)
        let host = SyncHost(
            makeStore: { _ in try AccountStore.inMemory() },
            makeEngine: { _, store in SyncEngine(store: store, client: server.client(), sleep: { _ in }) },
            labelPhotos: LabelPhotoFolders(root: root)
        )
        let account = AccountID(subject: AuthFixtures.subject)
        host.switchTo(account)
        let engine = try XCTUnwrap(host.engine)
        XCTAssertFalse(engine.isStopped)

        host.switchTo(nil)
        XCTAssertTrue(engine.isStopped)
        XCTAssertNil(host.engine)
        XCTAssertNil(host.store)
    }

    /// An engine stopped while its loop is between the idle work and its rest does not start the rest
    /// (an hour here) after the stop: its loop ends at once, so the store's files are not held.
    func testAnEngineStoppedBeforeItsRestEndsItsLoopAtOnce() async throws {
        let server = try FakeSyncServer()
        let store = try AccountStore.inMemory()
        let engine = SyncEngine(
            store: store,
            client: server.client(),
            sleep: { seconds in try await Task.sleep(for: .seconds(seconds)) },
            idleWait: 3600
        )
        let loop = Locked<Task<Void, Never>?>(nil)
        let stopped = Locked(false)
        // The stop lands in the idle slot, before the rest is stored: as a sign-out or a deletion can.
        engine.onIdle = { [weak engine] in
            loop.value = engine?.stop()
            stopped.value = true
            return .done
        }
        engine.start()
        try await waitUntil("the engine stopped itself in its idle slot") { stopped.value }
        let running = try XCTUnwrap(loop.value, "stop() hands out the loop")

        let ended = Locked(false)
        Task {
            await running.value
            ended.value = true
        }
        try await waitUntil("the stopped loop ended", timeout: 5) { ended.value }
    }

    /// Waits on the main actor until `condition` holds, at most `timeout` seconds.
    private func waitUntil(_ message: String, timeout: TimeInterval = 10, _ condition: () -> Bool) async throws {
        let deadline = Date().addingTimeInterval(timeout)
        while !condition() {
            guard Date() < deadline else {
                XCTFail("timed out: \(message)")
                return
            }
            try await Task.sleep(for: .milliseconds(10))
        }
    }

    // MARK: - Backoff

    func testTheBackoffDoublesUpToItsMaximumAndJitterHalvesAtMost() {
        let backoff = SyncBackoff(base: 2, maximum: 300)
        XCTAssertEqual(backoff.delay(afterAttempt: 1, jitter: 1), 2)
        XCTAssertEqual(backoff.delay(afterAttempt: 2, jitter: 1), 4)
        XCTAssertEqual(backoff.delay(afterAttempt: 3, jitter: 1), 8)
        XCTAssertEqual(backoff.delay(afterAttempt: 1, jitter: 0), 1)
        XCTAssertEqual(backoff.delay(afterAttempt: 3, jitter: 0.5), 6)
        XCTAssertEqual(backoff.delay(afterAttempt: 20, jitter: 1), 300)
        XCTAssertEqual(backoff.delay(afterAttempt: 10_000, jitter: 0), 150)
        XCTAssertEqual(backoff.delay(afterAttempt: 1, jitter: 7), 2)
        XCTAssertEqual(backoff.delay(afterAttempt: 1, jitter: -1), 1)
    }

    func testOnlyAnswersThatSayNothingWasWrittenSkipTheCheck() {
        XCTAssertTrue(SyncEngine.mayHaveActed(.transport(.timedOut)))
        XCTAssertTrue(SyncEngine.mayHaveActed(.transport(.networkConnectionLost)))
        for code in [URLError.Code.notConnectedToInternet, .cannotFindHost, .cannotConnectToHost, .dnsLookupFailed] {
            XCTAssertFalse(SyncEngine.mayHaveActed(.transport(code)), "\(code)")
        }
        XCTAssertTrue(SyncEngine.mayHaveActed(.server(status: 500)))
        XCTAssertTrue(SyncEngine.mayHaveActed(.serviceUnavailable))
        XCTAssertFalse(SyncEngine.mayHaveActed(.tooManyRequests))
        XCTAssertFalse(SyncEngine.mayHaveActed(.badRequest))
        XCTAssertFalse(SyncEngine.mayHaveActed(.unauthorized))
        XCTAssertFalse(SyncEngine.mayHaveActed(.conflict))
        XCTAssertFalse(SyncEngine.mayHaveActed(.notFound))
        // M4-T18: a 403 `entitlement_required` refuses before the route writes anything.
        XCTAssertFalse(SyncEngine.mayHaveActed(.entitlementRequired))
    }
}

// MARK: - Moving brews to another bag (ADR 0104)

/// A move of brews through the outbox and the engine against `FakeSyncServer`, which answers like the server: one `PUT
/// /brews/{brew_id}` per brew moves it, 404 for a bag the caller does not have, and 409 on the delete of a bag that
/// still has brews. The order (moves after a pending bag's create, the old bag's delete after the moves), a restart,
/// a repeated send, an old edit from a device that has not pulled the move, and the ways out of a refused move.
extension SyncEngineTests {
    /// Bag 902 with brews 950 and 951 and bag 904 without brews, one bean, all on the server and synced here.
    private struct MoveWorld {
        let source: StoredShelfEntry
        let target: StoredShelfEntry
        let first: StoredBrew
        let second: StoredBrew
    }

    private func moveWorld(_ harness: Harness) throws -> MoveWorld {
        let source = try syncedShelfEntry(harness)
        let values = try shelfValues(beanID: id(901))
        harness.server.backend.seed(shelfEntry: id(904), values)
        var target = StoredShelfEntry(values, serverID: id(904))
        try harness.store.addShelfEntry(&target, bean: try XCTUnwrap(source.bean), syncState: .synced)
        let first = try syncedBrew(harness, on: source, brewID: 950, brewedAt: "2026-11-25T08:30:00.123Z")
        let second = try syncedBrew(harness, on: source, brewID: 951, brewedAt: "2026-11-26T08:30:00.123Z")
        return MoveWorld(source: source, target: target, first: first, second: second)
    }

    private func syncedBrew(_ harness: Harness, on entry: StoredShelfEntry, brewID: Int, brewedAt: String) throws -> StoredBrew {
        let values = try brewValues(shelfEntryID: try XCTUnwrap(entry.serverID), brewedAt: brewedAt)
        harness.server.backend.seed(brew: id(brewID), values)
        var brew = try StoredBrew(values, serverID: id(brewID))
        try harness.store.addBrew(&brew, shelfEntry: entry, syncState: .synced)
        return brew
    }

    /// The server's brews on `shelfEntryID`: what its brew count of the bag is.
    private func serverBrewCount(_ harness: Harness, on shelfEntryID: String) -> Int {
        harness.server.backend.storedBrews.values.filter { brew in brew.shelfEntryId == shelfEntryID }.count
    }

    private func movesQueue(_ store: AccountStore) throws -> [String] {
        try store.outboxOperations().map { operation in
            "\(operation.actionRaw) \(operation.resourceRaw)\(operation.parked ? " parked" : "")"
        }
    }

    private func pull(_ harness: Harness) async throws {
        let result = await Puller(store: harness.store, client: harness.server.client()).pull()
        guard case .completed = result else {
            return XCTFail("the pull did not complete: \(result)")
        }
    }

    func testAMoveIsOnePutPerBrewWithoutAReadAndTheEmptiedBagGoesAfterIt() async throws {
        let harness = try makeHarness()
        let world = try moveWorld(harness)
        try harness.store.moveBrews([world.first, world.second], to: world.target)
        try harness.store.markDeleted(world.source)
        XCTAssertEqual(try movesQueue(harness.store), ["move_brew brew", "move_brew brew", "delete shelf_entry"])

        let result = await harness.engine.drain()

        XCTAssertEqual(result, .idle)
        XCTAssertEqual(harness.server.log, ["PUT /brews/\(id(950))", "PUT /brews/\(id(951))", "DELETE /shelf/\(id(902))"])
        XCTAssertEqual(try body(API.BrewInput.self, of: harness.server.requests.first).shelfEntryId, id(904))
        XCTAssertEqual(serverBrewCount(harness, on: id(904)), 2)
        XCTAssertNil(harness.server.backend.shelfEntries[id(902)], "the old bag is gone: its count was 0")
        XCTAssertEqual([world.first, world.second].map(\.syncState), [.synced, .synced])
        XCTAssertEqual(world.first.shelfEntry?.localID, world.target.localID)
        XCTAssertTrue(try harness.store.outboxOperations().isEmpty)
        XCTAssertNil(try harness.store.shelfEntry(localID: world.source.localID))
    }

    /// A move to a bag made offline on a coffee scanned offline, the old bag removed, the app ended and started again:
    /// the moves wait for the new bag's create (they are not parked for a missing id), the old bag's delete waits for
    /// the moves, and everything arrives in that order once the coffee is settled. The server's counts are exact.
    func testMovesToABagMadeOfflineWaitForItsCreateAcrossARestartAndArriveInOrder() async throws {
        let folder = FileManager.default.temporaryDirectory.appending(path: "SyncEngineMoveTests-\(UUID().uuidString)", directoryHint: .isDirectory)
        folders.append(folder)
        let account = StoreAccountID(stableID: "move-brews-account")
        let server = try FakeSyncServer()
        let barcode = "5901234123457"

        do {
            let harness = try makeHarness(store: try AccountStore.open(for: account, in: folder), server: server)
            let world = try moveWorld(harness)
            server.backend.setOverride { _ in throw URLError(.notConnectedToInternet) }
            let canonical = try XCTUnwrap(CanonicalBarcode(barcode))
            let beanID = try harness.store.writeApart { () throws -> UUID in
                let bean = try harness.store.pendingBean(barcode: canonical)
                try harness.store.save()
                return bean.localID
            }
            var target = StoredShelfEntry(try StoreFixtures.shelfEntryInput())
            try harness.store.addShelfEntry(&target, bean: try XCTUnwrap(harness.store.bean(localID: beanID)))
            try harness.store.moveBrews([world.first, world.second], to: target)
            try harness.store.markDeleted(world.source)
            XCTAssertEqual(try movesQueue(harness.store), [
                "look_up bean", "create shelf_entry", "move_brew brew", "move_brew brew", "delete shelf_entry",
            ])

            _ = await harness.engine.drain()

            XCTAssertFalse(server.log.contains { line in line.hasPrefix("PUT") || line.hasPrefix("DELETE") }, "offline: nothing written")
        }

        // The app was ended; the queue is on disk.
        let reopened = try AccountStore.open(for: account, in: folder)
        XCTAssertEqual(try movesQueue(reopened), [
            "look_up bean", "create shelf_entry", "move_brew brew", "move_brew brew", "delete shelf_entry",
        ])
        let harness = try makeHarness(store: reopened, server: server)
        server.backend.setOverride(nil)
        server.backend.seed(openFoodFacts: API.OpenFoodFactsProduct(name: "Test Roast", brand: "Test Roastery", imageId: id(990)), barcode: barcode)
        // Back online later: the look-up that failed offline waits for its next attempt, which has come.
        harness.clock.advance(7200)

        var before = server.requests.count
        var result = await harness.engine.drain()

        XCTAssertEqual(result, .idle)
        XCTAssertEqual(Array(server.log.dropFirst(before)), ["GET /barcodes/\(barcode)", "GET /barcodes/\(barcode)/open_food_facts"])
        XCTAssertEqual(try movesQueue(reopened), [
            "await_confirmation bean", "create shelf_entry", "move_brew brew", "move_brew brew", "delete shelf_entry",
        ], "the moves wait for the bag, and the old bag's delete waits for the moves")
        XCTAssertEqual(serverBrewCount(harness, on: id(902)), 2)

        let prompts = PendingBeansModel(store: reopened)
        prompts.reload()
        prompts.confirm()
        before = server.requests.count
        result = await harness.engine.drain()

        XCTAssertEqual(result, .idle)
        XCTAssertEqual(Array(server.log.dropFirst(before)), [
            "POST /beans", "POST /shelf", "PUT /brews/\(id(950))", "PUT /brews/\(id(951))", "DELETE /shelf/\(id(902))",
        ])
        let newBag = try XCTUnwrap(reopened.brew(serverID: id(950))?.shelfEntry?.serverID)
        XCTAssertEqual(serverBrewCount(harness, on: newBag), 2)
        XCTAssertNil(server.backend.shelfEntries[id(902)])
        XCTAssertEqual(server.backend.storedBrews.count, 2, "no brew made twice")
        XCTAssertTrue(try reopened.outboxOperations().isEmpty)
        XCTAssertTrue(try reopened.syncIssues().isEmpty)
    }

    func testAMoveToABagWaitingForItsCreateIsSentAfterIt() async throws {
        let harness = try makeHarness()
        let world = try moveWorld(harness)
        var target = StoredShelfEntry(try shelfValues(beanID: id(901)))
        try harness.store.addShelfEntry(&target, bean: try XCTUnwrap(world.source.bean))
        try harness.store.moveBrews([world.first], to: target)
        // The move waits for the new bag's create: the create goes first, then the move.
        let operations = try harness.store.outboxOperations()
        XCTAssertEqual(operations.map(\.actionRaw), ["create", "move_brew"])

        let result = await harness.engine.drain()

        XCTAssertEqual(result, .idle)
        XCTAssertEqual(harness.server.log, ["POST /shelf", "PUT /brews/\(id(950))"])
        XCTAssertEqual(harness.server.backend.storedBrews[id(950)]?.shelfEntryId, target.serverID)
        XCTAssertTrue(try harness.store.syncIssues().isEmpty)
    }

    func testAMoveWhoseFirstAnswerWasLostIsSentAgainAndCountsOnce() async throws {
        let harness = try makeHarness()
        let world = try moveWorld(harness)
        let backend = harness.server.backend
        let moved = Locked(false)
        backend.setOverride { request in
            guard request.method == "PUT", !moved.value else {
                return nil
            }
            // The server did the move; its answer is lost.
            moved.value = true
            var values = try JSONDecoder().decode(API.BrewInput.self, from: XCTUnwrap(request.body))
            values.shelfEntryId = FakeSyncBackend.id(904)
            backend.seed(brew: FakeSyncBackend.id(950), values)
            return StubResponse(status: 500)
        }
        try harness.store.moveBrews([world.first], to: world.target)

        let first = await harness.engine.drain()
        XCTAssertEqual(first, .waiting(until: harness.clock.now.addingTimeInterval(2)))
        XCTAssertEqual(try harness.store.outboxOperations().first?.sentWithoutAnswer, true)
        harness.clock.advance(3)
        let second = await harness.engine.drain()

        XCTAssertEqual(second, .idle)
        XCTAssertEqual(harness.server.log, ["PUT /brews/\(id(950))", "PUT /brews/\(id(950))"])
        XCTAssertEqual(serverBrewCount(harness, on: id(904)), 1)
        XCTAssertEqual(serverBrewCount(harness, on: id(902)), 1)
        XCTAssertEqual(harness.server.backend.storedBrews.count, 2)
        XCTAssertEqual(world.first.syncState, .synced)
    }

    func testA429OrNoNetworkOnAMoveIsRetried() async throws {
        let harness = try makeHarness()
        let world = try moveWorld(harness)
        harness.server.backend.setOverride { request in
            request.method == "PUT" ? StubResponse(status: 429) : nil
        }
        try harness.store.moveBrews([world.first], to: world.target)

        let limited = await harness.engine.drain()
        XCTAssertNotEqual(limited, .idle)
        XCTAssertEqual(try movesQueue(harness.store), ["move_brew brew"], "nothing parked")
        harness.server.backend.setOverride { _ in throw URLError(.notConnectedToInternet) }
        harness.clock.advance(3)
        let offline = await harness.engine.drain()
        XCTAssertNotEqual(offline, .idle)
        XCTAssertEqual(try movesQueue(harness.store), ["move_brew brew"], "nothing parked")
        harness.server.backend.setOverride(nil)
        harness.clock.advance(60)
        let online = await harness.engine.drain()

        XCTAssertEqual(online, .idle)
        XCTAssertEqual(harness.server.backend.storedBrews[id(950)]?.shelfEntryId, id(904))
        XCTAssertTrue(try harness.store.outboxOperations().isEmpty)
    }

    // MARK: Old edits from a device that has not pulled the move (ADR 0104 point 4)

    /// Device A moved brew 950 to bag 904; this device (B) has not pulled and rates the brew. Its `PUT` reads the
    /// brew first and sends the server's bag, so the brew stays on A's bag, and here it follows to that bag.
    func testAStaleRatingSendsTheServersBagAndTheBrewStaysWhereTheOtherDevicePutIt() async throws {
        let harness = try makeHarness()
        let world = try moveWorld(harness)
        var movedOnA = try XCTUnwrap(harness.server.backend.storedBrews[id(950)])
        movedOnA.shelfEntryId = id(904)
        harness.server.backend.seed(brew: id(950), movedOnA)
        try harness.store.rateBrew(world.first, rating: RatingValues(try StoreFixtures.rating()))
        XCTAssertEqual(try movesQueue(harness.store), ["update brew"])

        let result = await harness.engine.drain()

        XCTAssertEqual(result, .idle)
        XCTAssertEqual(harness.server.log, ["GET /brews/\(id(950))", "PUT /brews/\(id(950))"])
        XCTAssertEqual(harness.server.backend.storedBrews[id(950)]?.shelfEntryId, id(904), "the move made elsewhere stays")
        XCTAssertNotNil(harness.server.backend.storedBrews[id(950)]?.rating, "and the rating is sent")
        XCTAssertEqual(world.first.shelfEntry?.localID, world.target.localID, "the brew here follows to that bag")
        XCTAssertNil(world.first.syncIssue)
        XCTAssertEqual(world.first.syncState, .synced)
    }

    /// The bag the other device moved the brew to is not on this device yet: the brew stays here until the pull, and
    /// the `PUT` still sends the server's bag.
    func testAStaleEditForABagThisDeviceDoesNotHaveSendsTheServersBag() async throws {
        let harness = try makeHarness()
        let world = try moveWorld(harness)
        harness.server.backend.seed(shelfEntry: id(906), try shelfValues(beanID: id(901)))
        var movedOnA = try XCTUnwrap(harness.server.backend.storedBrews[id(950)])
        movedOnA.shelfEntryId = id(906)
        harness.server.backend.seed(brew: id(950), movedOnA)
        try harness.store.update(world.first) { brew in brew.waterG = 300 }

        let result = await harness.engine.drain()

        XCTAssertEqual(result, .idle)
        XCTAssertEqual(harness.server.log, ["GET /brews/\(id(950))", "PUT /brews/\(id(950))"])
        XCTAssertEqual(harness.server.backend.storedBrews[id(950)]?.shelfEntryId, id(906))
        XCTAssertEqual(harness.server.backend.storedBrews[id(950)]?.parameters.waterG, 300)
        XCTAssertEqual(world.first.shelfEntry?.localID, world.source.localID)

        try await pull(harness)

        XCTAssertEqual(world.first.shelfEntry?.serverID, id(906), "the pull brings the bag and re-links the brew")
    }

    func testAPlainEditOfABrewOnTheServersBagOnlyReadsAndSends() async throws {
        let harness = try makeHarness()
        let world = try moveWorld(harness)
        try harness.store.update(world.first) { brew in brew.waterG = 300 }

        let result = await harness.engine.drain()

        XCTAssertEqual(result, .idle)
        XCTAssertEqual(harness.server.log, ["GET /brews/\(id(950))", "PUT /brews/\(id(950))"])
        XCTAssertEqual(harness.server.backend.storedBrews[id(950)]?.shelfEntryId, id(902))
        XCTAssertEqual(world.first.shelfEntry?.localID, world.source.localID)
    }

    /// The person moves the brew while the engine's read of it is on its way: that very update becomes the move. The
    /// engine must see it after the answer and send the person's bag, not take the server's.
    func testAMoveMadeWhileTheBrewIsReadIsSentAndNotUndone() async throws {
        let harness = try makeHarness()
        let world = try moveWorld(harness)
        try harness.store.update(world.first) { brew in brew.waterG = 300 }
        let store = harness.store
        let hook = MoveWhileOnItsWay {
            try? store.moveBrews([world.first], to: world.target)
        }
        harness.server.backend.setOverride { request in
            if request.method == "GET", request.path == "/brews/\(FakeSyncBackend.id(950))" {
                hook.runOnce()
            }
            return nil
        }

        let result = await harness.engine.drain()

        XCTAssertEqual(result, .idle)
        XCTAssertEqual(harness.server.log, ["GET /brews/\(id(950))", "PUT /brews/\(id(950))"])
        XCTAssertEqual(harness.server.backend.storedBrews[id(950)]?.shelfEntryId, id(904), "the person's move is sent")
        XCTAssertEqual(harness.server.backend.storedBrews[id(950)]?.parameters.waterG, 300)
        XCTAssertEqual(world.first.shelfEntry?.localID, world.target.localID)
        XCTAssertTrue(try harness.store.outboxOperations().isEmpty)
    }

    func testABrewGoneOnTheServerIsRemovedHereOnTheRead() async throws {
        let harness = try makeHarness()
        let world = try moveWorld(harness)
        harness.server.backend.remove(brew: id(950))
        try harness.store.update(world.first) { brew in brew.waterG = 300 }

        let result = await harness.engine.drain()

        XCTAssertEqual(result, .idle)
        XCTAssertEqual(harness.server.log, ["GET /brews/\(id(950))"])
        XCTAssertNil(try harness.store.brew(localID: world.first.localID))
        XCTAssertTrue(try harness.store.outboxOperations().isEmpty)
    }

    // MARK: Refusals

    /// The target bag is gone on the server (removed on another device): 404, the brew is still there, so the move is
    /// parked and shown with the wording of a refused change. The brew stays on the bag the person chose; a retry
    /// sends it again; a discard drops the move, and the next pull puts the brew back on the server's bag.
    func testARefusedMoveIsParkedAndADiscardPutsTheBrewBackOnTheServersBag() async throws {
        let harness = try makeHarness()
        let world = try moveWorld(harness)
        harness.server.backend.remove(shelfEntry: id(904))
        try harness.store.moveBrews([world.first], to: world.target)

        var result = await harness.engine.drain()

        XCTAssertEqual(result, .idle)
        XCTAssertEqual(harness.server.log, ["PUT /brews/\(id(950))", "GET /brews/\(id(950))"])
        XCTAssertEqual(try movesQueue(harness.store), ["move_brew brew parked"])
        XCTAssertEqual(world.first.shelfEntry?.localID, world.target.localID, "the brew stays where the person put it")
        XCTAssertEqual(harness.server.backend.storedBrews[id(950)]?.shelfEntryId, id(902))
        var issues = try harness.store.syncIssues()
        XCTAssertEqual(issues.map(\.localID), [world.first.localID])
        let kind = try XCTUnwrap(issues.first?.kind)
        XCTAssertEqual(kind, .parked(.moveBrew, .rejected))
        XCTAssertEqual(SyncIssueTexts.title(for: kind), SyncIssueTexts.title(for: .parked(.update, .rejected)))
        XCTAssertEqual(SyncIssueTexts.message(for: kind), SyncIssueTexts.message(for: .parked(.update, .rejected)))
        XCTAssertTrue(try XCTUnwrap(issues.first).allowsDiscard)

        // Retry: sent again, refused again.
        try harness.store.redo(try XCTUnwrap(issues.first))
        let before = harness.server.requests.count
        result = await harness.engine.drain()
        XCTAssertEqual(result, .idle)
        XCTAssertEqual(Array(harness.server.log.dropFirst(before)), ["PUT /brews/\(id(950))", "GET /brews/\(id(950))"])
        XCTAssertEqual(try movesQueue(harness.store), ["move_brew brew parked"])

        // A pull meanwhile does not undo the move.
        try await pull(harness)
        XCTAssertEqual(world.first.shelfEntry?.localID, world.target.localID)

        // Discard: the move is dropped, and the pull puts the brew back on the server's bag.
        issues = try harness.store.syncIssues()
        try harness.store.discard(try XCTUnwrap(issues.first))
        XCTAssertTrue(try harness.store.outboxOperations().isEmpty)
        try await pull(harness)

        XCTAssertEqual(world.first.shelfEntry?.localID, world.source.localID)
        XCTAssertEqual(world.first.syncState, .synced)
        XCTAssertTrue(try harness.store.syncIssues().isEmpty)
    }

    /// A brew logged on another device is still on the old bag, which this device does not know: the server refuses
    /// the bag's delete (409), and the bag comes back, flagged, as for every refused delete.
    func testABagDeleteRefusedForABrewLoggedElsewhereRestoresTheBag() async throws {
        let harness = try makeHarness()
        let world = try moveWorld(harness)
        harness.server.backend.seed(brew: id(952), try brewValues(shelfEntryID: id(902), brewedAt: "2026-11-27T08:30:00.123Z"))
        try harness.store.moveBrews([world.first, world.second], to: world.target)
        try harness.store.markDeleted(world.source)

        let result = await harness.engine.drain()

        XCTAssertEqual(result, .idle)
        XCTAssertEqual(harness.server.log, ["PUT /brews/\(id(950))", "PUT /brews/\(id(951))", "DELETE /shelf/\(id(902))"])
        XCTAssertNotNil(harness.server.backend.shelfEntries[id(902)])
        XCTAssertEqual(world.source.syncState, .synced)
        XCTAssertEqual(world.source.syncIssue, .deleteRestored)
        XCTAssertEqual(try harness.store.shelfEntries().map(\.localID).sorted { $0.uuidString < $1.uuidString },
                       [world.source.localID, world.target.localID].sorted { $0.uuidString < $1.uuidString })

        try await pull(harness)
        XCTAssertEqual(world.source.liveBrewCount, 1, "the brew logged elsewhere arrives on it")
        XCTAssertEqual(world.target.liveBrewCount, 2)
    }

    /// Runs a main-actor step from inside the fake server's answer, while the engine awaits that request.
    private final class MoveWhileOnItsWay: @unchecked Sendable {
        private let lock = NSLock()
        private var step: (@MainActor () -> Void)?

        init(_ step: @escaping @MainActor () -> Void) {
            self.step = step
        }

        func runOnce() {
            guard let step = lock.withLock({ () -> (@MainActor () -> Void)? in
                defer { self.step = nil }
                return self.step
            }) else {
                return
            }
            DispatchQueue.main.sync {
                MainActor.assumeIsolated {
                    step()
                }
            }
        }
    }
}
