import SwiftData
import XCTest
@testable import Cupmark

/// A bag's coffee changed although it has brews (M2-T152, ADR 0064), through the store, the outbox, the engine and the
/// pull, against `FakeSyncServer` (which follows M2-T150: no 409 for a coffee change with brews; `setLocksBeanWithBrews`
/// gives the older server for the revert of point 18).
/// - The change is one write of the same bag and one queued `change_bean`; the brews queue nothing and follow.
/// - A plain shelf `PUT` reads the server's `bean_id` first and sends it (point 9), so a device with old data does not
///   undo a change made elsewhere; the change itself is sent without that read.
/// - Offline, a pending coffee, a refused coffee, a restart and the pull on another device.
@MainActor
final class CoffeeChangeSyncTests: XCTestCase {
    /// Not `StoreFixtures`' bean barcode.
    private static let barcode = "5901234123457"

    private struct Harness {
        let store: AccountStore
        let server: FakeSyncServer
        let engine: SyncEngine
        let clock: TestClock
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

    private func makeHarness(store: AccountStore? = nil, server: FakeSyncServer? = nil) throws -> Harness {
        let store = try store ?? AccountStore.inMemory()
        let server = try server ?? FakeSyncServer()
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

    private func serverBean(_ beanID: String, barcode: String? = nil) -> API.Bean {
        API.Bean(
            beanId: beanID,
            vocabularyVersion: Vocabulary.version,
            verified: true,
            barcode: barcode,
            openFoodFactsMatch: false,
            openFoodFacts: nil,
            pickedAttributes: API.BeanAttributes(),
            operatorAttributes: API.BeanAttributes()
        )
    }

    private func queue(_ store: AccountStore) throws -> [String] {
        try store.outboxOperations().map { operation in
            "\(operation.actionRaw) \(operation.resourceRaw)\(operation.parked ? " parked" : "")"
        }
    }

    private func body<T: Decodable>(_ type: T.Type, of request: RecordedRequest?) throws -> T {
        try JSONDecoder().decode(type, from: XCTUnwrap(request?.body))
    }

    /// Bean 901 with bag 902 and a rated brew 950, on the server and synced on the device; bean 903 on both, unused.
    private struct Bag {
        let entry: StoredShelfEntry
        let brew: StoredBrew
        let other: StoredBean
    }

    private func syncedBagWithBrew(_ harness: Harness, cacheOther: Bool = true, otherOnServer: Bool = true) throws -> Bag {
        let first = serverBean(id(901))
        var values = try StoreFixtures.shelfEntryInput()
        values.beanId = id(901)
        harness.server.backend.seed(bean: first)
        harness.server.backend.seed(shelfEntry: id(902), values)
        var local = StoredBean(first)
        try harness.store.addBean(&local, syncState: .synced)
        var entry = StoredShelfEntry(values, serverID: id(902))
        try harness.store.addShelfEntry(&entry, bean: local, syncState: .synced)
        var brewValues = try StoreFixtures.brewInput()
        brewValues.shelfEntryId = id(902)
        harness.server.backend.seed(brew: id(950), brewValues)
        var brew = try StoredBrew(brewValues, serverID: id(950))
        try harness.store.addBrew(&brew, shelfEntry: entry, syncState: .synced)
        if otherOnServer {
            harness.server.backend.seed(bean: serverBean(id(903)))
        }
        var other = StoredBean(serverBean(id(903)))
        if cacheOther {
            try harness.store.addBean(&other, syncState: .synced)
        }
        return Bag(entry: entry, brew: brew, other: other)
    }

    /// The bag goes on another coffee of the device, as the store writes it at once (M2-T168). The bag screen has no
    /// control for it since M2-T189; the store, the outbox and the sync still carry the change (ADR 0064).
    private func chooseOtherCoffee(_ bag: Bag, in store: AccountStore) throws {
        XCTAssertEqual(bag.entry.liveBrewCount, 1)
        XCTAssertEqual(bag.entry.liveRatedBrewCount, 1)
        XCTAssertTrue(try store.changeCoffee(of: bag.entry, to: bag.other))
    }

    // MARK: - The change itself

    func testAChangeWithBrewsIsOnePutOfTheSameBagAndTheBrewsFollow() async throws {
        let harness = try makeHarness()
        let bag = try syncedBagWithBrew(harness)
        try chooseOtherCoffee(bag, in: harness.store)
        XCTAssertEqual(try queue(harness.store), ["change_bean shelf_entry"], "one operation; the brew queues nothing")

        let result = await harness.engine.drain()

        XCTAssertEqual(result, .idle)
        XCTAssertEqual(harness.server.log, ["PUT /shelf/\(id(902))"], "the change is sent without reading the server's coffee")
        XCTAssertEqual(harness.server.backend.shelfEntries[id(902)]?.beanId, id(903))
        XCTAssertEqual(harness.server.backend.storedBrews[id(950)]?.shelfEntryId, id(902), "no brew is rewritten")
        XCTAssertEqual(bag.entry.bean?.serverID, id(903))
        XCTAssertEqual(bag.entry.syncState, .synced)
        XCTAssertNil(bag.entry.syncIssue)
        XCTAssertEqual(bag.brew.shelfEntry?.localID, bag.entry.localID)
        XCTAssertEqual(bag.brew.syncState, .synced)
        XCTAssertTrue(try harness.store.outboxOperations().isEmpty)
        // Personal statistics follow at once: the brew counts for the new coffee.
        let statistics = StatisticsBrew.values(of: try harness.store.brewsNewestFirst())
        XCTAssertEqual(statistics.map { brew in brew.bean?.id }, [bag.other.localID])
    }

    func testAChangeMadeOfflineIsKeptAndSentLater() async throws {
        let harness = try makeHarness()
        let bag = try syncedBagWithBrew(harness)
        harness.server.backend.setOverride { _ in throw URLError(.notConnectedToInternet) }
        try chooseOtherCoffee(bag, in: harness.store)

        let offline = await harness.engine.drain()

        XCTAssertEqual(offline, .waiting(until: harness.clock.now.addingTimeInterval(2)))
        XCTAssertEqual(bag.entry.bean?.localID, bag.other.localID, "the bag shows the new coffee offline")
        XCTAssertEqual(try queue(harness.store), ["change_bean shelf_entry"])
        XCTAssertEqual(harness.server.backend.shelfEntries[id(902)]?.beanId, id(901))

        harness.server.backend.setOverride(nil)
        harness.clock.advance(3)
        let online = await harness.engine.drain()

        XCTAssertEqual(online, .idle)
        XCTAssertEqual(harness.server.backend.shelfEntries[id(902)]?.beanId, id(903))
        XCTAssertTrue(try harness.store.outboxOperations().isEmpty)
    }

    func testAChangeQueuedOnDiskSurvivesARestart() async throws {
        let folder = FileManager.default.temporaryDirectory.appending(path: "CoffeeChangeSyncTests-\(UUID().uuidString)", directoryHint: .isDirectory)
        folders.append(folder)
        let account = StoreAccountID(stableID: "coffee-change-account")
        let server = try FakeSyncServer()

        do {
            let harness = try makeHarness(store: try AccountStore.open(for: account, in: folder), server: server)
            let bag = try syncedBagWithBrew(harness)
            try chooseOtherCoffee(bag, in: harness.store)
        }

        let reopened = try AccountStore.open(for: account, in: folder)
        XCTAssertEqual(try queue(reopened), ["change_bean shelf_entry"])
        let harness = try makeHarness(store: reopened, server: server)
        let result = await harness.engine.drain()

        XCTAssertEqual(result, .idle)
        XCTAssertEqual(server.log, ["PUT /shelf/\(id(902))"])
        XCTAssertEqual(server.backend.shelfEntries[id(902)]?.beanId, id(903))
        XCTAssertEqual(try reopened.shelfEntries().first?.liveBrewCount, 1)
    }

    /// An update that is not sent yet becomes the change (still one operation), and the edits after the change are
    /// carried by it.
    func testAnUnsentUpdateBecomesTheChangeAndLaterEditsRideOnIt() async throws {
        let harness = try makeHarness()
        let bag = try syncedBagWithBrew(harness)
        try harness.store.setFinished(true, for: bag.entry)
        XCTAssertEqual(try queue(harness.store), ["update shelf_entry"])

        try chooseOtherCoffee(bag, in: harness.store)
        XCTAssertEqual(try queue(harness.store), ["change_bean shelf_entry"])
        try harness.store.setFinished(false, for: bag.entry)
        XCTAssertEqual(try queue(harness.store), ["change_bean shelf_entry"])

        let result = await harness.engine.drain()

        XCTAssertEqual(result, .idle)
        XCTAssertEqual(harness.server.log, ["PUT /shelf/\(id(902))"])
        let sent = try body(API.ShelfEntryInput.self, of: harness.server.requests.last)
        XCTAssertEqual(sent.beanId, id(903))
        XCTAssertEqual(sent.finished, false)
    }

    // MARK: - A second device with old data (ADR 0064 point 9)

    /// The coffee was changed on another device; this one has not pulled and marks the bag finished. Its `PUT` sends
    /// the server's coffee, so the change stays, and the bag here takes that coffee (fetched, it was not cached).
    func testAPlainEditTakesTheServersCoffeeAndDoesNotUndoAChangeMadeElsewhere() async throws {
        let harness = try makeHarness()
        let bag = try syncedBagWithBrew(harness, cacheOther: false)
        var changed = try XCTUnwrap(harness.server.backend.shelfEntries[id(902)])
        changed.beanId = id(903)
        harness.server.backend.seed(shelfEntry: id(902), changed)
        try harness.store.setFinished(true, for: bag.entry)
        XCTAssertEqual(try queue(harness.store), ["update shelf_entry"])

        let result = await harness.engine.drain()

        XCTAssertEqual(result, .idle)
        XCTAssertEqual(harness.server.log, ["GET /shelf/\(id(902))", "GET /beans/\(id(903))", "PUT /shelf/\(id(902))"])
        XCTAssertEqual(harness.server.backend.shelfEntries[id(902)]?.beanId, id(903), "the change made elsewhere stays")
        XCTAssertEqual(harness.server.backend.shelfEntries[id(902)]?.finished, true, "and this device's edit is sent")
        XCTAssertEqual(bag.entry.bean?.serverID, id(903))
        XCTAssertEqual(bag.entry.liveBrewCount, 1)
        XCTAssertNil(bag.entry.syncIssue, "the person made the change elsewhere: nothing to report")
        XCTAssertEqual(bag.entry.syncState, .synced)
        XCTAssertTrue(try harness.store.outboxOperations().isEmpty)
    }

    /// Runs a main-actor step from inside the fake server's answer, while the engine awaits that request: what the
    /// person does on the phone while a read is on its way.
    private final class WhileOnItsWay: @unchecked Sendable {
        private let lock = NSLock()
        private var step: (@MainActor () -> Void)?

        init(_ step: @escaping @MainActor () -> Void) {
            self.step = step
        }

        /// Runs the step once, on the main actor, and waits for it.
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

    /// The server's bag is on bean 905 (changed elsewhere, not cached here); this device marks the bag finished.
    private func staleEditOfABagChangedElsewhere(_ harness: Harness, beanOnServer: Bool = true) throws -> Bag {
        let bag = try syncedBagWithBrew(harness)
        if beanOnServer {
            harness.server.backend.seed(bean: serverBean(id(905)))
        }
        var changed = try XCTUnwrap(harness.server.backend.shelfEntries[id(902)])
        changed.beanId = id(905)
        harness.server.backend.seed(shelfEntry: id(902), changed)
        try harness.store.setFinished(true, for: bag.entry)
        XCTAssertEqual(try queue(harness.store), ["update shelf_entry"])
        return bag
    }

    /// Review of M2-T152: a change of coffee made while the engine's `GET /shelf/{id}` is on its way turns that very
    /// update into `change_bean`. The engine must see it after the answer, leave the bag on the person's coffee and
    /// send it, not the server's.
    func testAChangeMadeWhileTheBagIsReadIsSentAndNotUndone() async throws {
        let harness = try makeHarness()
        let bag = try staleEditOfABagChangedElsewhere(harness)
        let store = harness.store
        let hook = WhileOnItsWay {
            try? self.chooseOtherCoffee(bag, in: store)
        }
        harness.server.backend.setOverride { request in
            if request.method == "GET", request.path == "/shelf/\(FakeSyncBackend.id(902))" {
                hook.runOnce()
            }
            return nil
        }

        let result = await harness.engine.drain()

        XCTAssertEqual(result, .idle)
        XCTAssertEqual(harness.server.log, ["GET /shelf/\(id(902))", "PUT /shelf/\(id(902))"], "no takeover, no bean fetched")
        XCTAssertEqual(harness.server.backend.shelfEntries[id(902)]?.beanId, id(903), "the person's change is sent")
        XCTAssertEqual(harness.server.backend.shelfEntries[id(902)]?.finished, true)
        XCTAssertEqual(bag.entry.bean?.serverID, id(903), "the bag keeps the person's coffee")
        XCTAssertTrue(try harness.store.outboxOperations().isEmpty)
    }

    func testAChangeMadeWhileTheServersCoffeeIsFetchedIsSentAndNotUndone() async throws {
        let harness = try makeHarness()
        let bag = try staleEditOfABagChangedElsewhere(harness)
        let store = harness.store
        let hook = WhileOnItsWay {
            try? self.chooseOtherCoffee(bag, in: store)
        }
        harness.server.backend.setOverride { request in
            if request.method == "GET", request.path == "/beans/\(FakeSyncBackend.id(905))" {
                hook.runOnce()
            }
            return nil
        }

        let result = await harness.engine.drain()

        XCTAssertEqual(result, .idle)
        XCTAssertEqual(harness.server.log, ["GET /shelf/\(id(902))", "GET /beans/\(id(905))", "PUT /shelf/\(id(902))"])
        XCTAssertEqual(harness.server.backend.shelfEntries[id(902)]?.beanId, id(903))
        XCTAssertEqual(bag.entry.bean?.serverID, id(903))
        XCTAssertTrue(try harness.store.outboxOperations().isEmpty)
    }

    /// The server's coffee cannot be read (rejected: `GET /beans` 404). The edit is not parked; the bag here stays as
    /// the pull would leave it, and the `PUT` sends the server's coffee, never the old one over it.
    func testAServersCoffeeThatCannotBeReadIsKeptAndTheEditStillGoesOut() async throws {
        let harness = try makeHarness()
        let bag = try staleEditOfABagChangedElsewhere(harness, beanOnServer: false)

        let result = await harness.engine.drain()

        XCTAssertEqual(result, .idle)
        XCTAssertEqual(harness.server.log, ["GET /shelf/\(id(902))", "GET /beans/\(id(905))", "PUT /shelf/\(id(902))"])
        XCTAssertEqual(harness.server.backend.shelfEntries[id(902)]?.beanId, id(905), "the server's coffee stays")
        XCTAssertEqual(harness.server.backend.shelfEntries[id(902)]?.finished, true, "the edit went out")
        XCTAssertEqual(bag.entry.bean?.serverID, id(901), "the bag here is left as it is")
        XCTAssertTrue(try harness.store.outboxOperations().isEmpty, "nothing parked")
        XCTAssertTrue(try harness.store.syncIssues().isEmpty)
    }

    func testAServersCoffeeThatCannotBeDecodedIsKeptAndTheEditStillGoesOut() async throws {
        let harness = try makeHarness()
        let bag = try staleEditOfABagChangedElsewhere(harness)
        harness.server.backend.setOverride { request in
            request.path == "/beans/\(FakeSyncBackend.id(905))" ? StubResponse(status: 200, body: Data("{\"bean_id\": 7}".utf8)) : nil
        }

        let result = await harness.engine.drain()

        XCTAssertEqual(result, .idle)
        XCTAssertEqual(harness.server.backend.shelfEntries[id(902)]?.beanId, id(905))
        XCTAssertEqual(harness.server.backend.shelfEntries[id(902)]?.finished, true)
        XCTAssertEqual(bag.entry.bean?.serverID, id(901))
        XCTAssertTrue(try harness.store.outboxOperations().isEmpty)
    }

    func testAPlainEditWithTheSameCoffeeOnlyReadsAndSends() async throws {
        let harness = try makeHarness()
        let bag = try syncedBagWithBrew(harness)
        try harness.store.setFinished(true, for: bag.entry)

        let result = await harness.engine.drain()

        XCTAssertEqual(result, .idle)
        XCTAssertEqual(harness.server.log, ["GET /shelf/\(id(902))", "PUT /shelf/\(id(902))"])
        XCTAssertEqual(bag.entry.bean?.serverID, id(901))
        XCTAssertEqual(try harness.store.outboxOperations().count, 0)
    }

    func testAFailedReadBacksOffAndWritesNothing() async throws {
        let harness = try makeHarness()
        let bag = try syncedBagWithBrew(harness)
        try harness.store.setFinished(true, for: bag.entry)
        harness.server.backend.setOverride { request in
            request.method == "GET" ? StubResponse(status: 503) : nil
        }

        let first = await harness.engine.drain()

        XCTAssertEqual(first, .waiting(until: harness.clock.now.addingTimeInterval(2)))
        XCTAssertEqual(harness.server.log, ["GET /shelf/\(id(902))"])
        XCTAssertEqual(harness.server.backend.shelfEntries[id(902)]?.finished, nil, "nothing was sent")
        let operation = try XCTUnwrap(harness.store.outboxOperations().first)
        XCTAssertEqual(operation.attemptCount, 1, "the read counts as an attempt")
        XCTAssertFalse(operation.sentWithoutAnswer, "a read cannot have written anything")

        harness.server.backend.setOverride(nil)
        harness.clock.advance(3)
        let second = await harness.engine.drain()

        XCTAssertEqual(second, .idle)
        XCTAssertEqual(harness.server.backend.shelfEntries[id(902)]?.finished, true)
    }

    func testABagRemovedOnTheServerIsRemovedHereOnTheRead() async throws {
        let harness = try makeHarness()
        let first = serverBean(id(901))
        var values = try StoreFixtures.shelfEntryInput()
        values.beanId = id(901)
        var local = StoredBean(first)
        try harness.store.addBean(&local, syncState: .synced)
        var entry = StoredShelfEntry(values, serverID: id(902))
        try harness.store.addShelfEntry(&entry, bean: local, syncState: .synced)
        try harness.store.setFinished(true, for: entry)

        let result = await harness.engine.drain()

        XCTAssertEqual(result, .idle)
        XCTAssertEqual(harness.server.log, ["GET /shelf/\(id(902))"])
        XCTAssertTrue(try harness.store.shelfEntries().isEmpty)
        XCTAssertTrue(try harness.store.outboxOperations().isEmpty)
    }

    /// An update was on its way without an answer when the person changed the coffee. Its retry must not take the
    /// server's (old) coffee back: the change queued behind it is the newer word.
    func testAnUpdateOnItsWayDoesNotUndoAChangeQueuedBehindIt() async throws {
        let harness = try makeHarness()
        let bag = try syncedBagWithBrew(harness)
        try harness.store.setFinished(true, for: bag.entry)
        harness.server.backend.setOverride { request in
            request.method == "PUT" ? StubResponse(status: 503) : nil
        }
        let first = await harness.engine.drain()
        XCTAssertEqual(first, .waiting(until: harness.clock.now.addingTimeInterval(2)))
        XCTAssertEqual(try harness.store.outboxOperations().first?.sentWithoutAnswer, true)

        try chooseOtherCoffee(bag, in: harness.store)
        XCTAssertEqual(try queue(harness.store), ["update shelf_entry", "change_bean shelf_entry"])
        harness.server.backend.setOverride(nil)
        harness.clock.advance(3)
        let before = harness.server.requests.count
        let second = await harness.engine.drain()

        XCTAssertEqual(second, .idle)
        XCTAssertEqual(Array(harness.server.log.dropFirst(before)), ["PUT /shelf/\(id(902))", "PUT /shelf/\(id(902))"])
        XCTAssertEqual(harness.server.backend.shelfEntries[id(902)]?.beanId, id(903))
        XCTAssertEqual(bag.entry.bean?.serverID, id(903))
    }

    // MARK: - Fallbacks and refusals

    /// A server without ADR 0064 (or rolled back) answers 409: the revert of ADR 0025 still applies (point 18).
    func testAServerWithoutTheChangeStillRevertsIt() async throws {
        let harness = try makeHarness()
        harness.server.backend.setLocksBeanWithBrews(true)
        let bag = try syncedBagWithBrew(harness)
        try chooseOtherCoffee(bag, in: harness.store)

        let result = await harness.engine.drain()

        XCTAssertEqual(result, .idle)
        XCTAssertEqual(harness.server.log, ["PUT /shelf/\(id(902))", "GET /shelf/\(id(902))", "PUT /shelf/\(id(902))"])
        XCTAssertEqual(bag.entry.bean?.serverID, id(901))
        XCTAssertEqual(bag.entry.syncIssue, .beanChangeReverted)
        XCTAssertEqual(harness.server.backend.shelfEntries[id(902)]?.beanId, id(901))
        XCTAssertEqual(bag.entry.liveBrewCount, 1)
    }

    /// A new coffee the server does not have (unknown or rejected): 404, the bag is still there, so the change is
    /// parked and shown as a sync issue; the brews stay on the bag (point 17).
    func testARefusedCoffeeIsParkedAndTheBrewsStayOnTheBag() async throws {
        let harness = try makeHarness()
        let bag = try syncedBagWithBrew(harness, otherOnServer: false)
        try chooseOtherCoffee(bag, in: harness.store)

        let result = await harness.engine.drain()

        XCTAssertEqual(result, .idle)
        XCTAssertEqual(harness.server.log, ["PUT /shelf/\(id(902))", "GET /shelf/\(id(902))"])
        XCTAssertEqual(try queue(harness.store), ["change_bean shelf_entry parked"])
        XCTAssertEqual(bag.entry.liveBrewCount, 1)
        let issues = try harness.store.syncIssues()
        XCTAssertEqual(issues.map(\.localID), [bag.entry.localID])
        XCTAssertEqual(issues.first?.kind, .parked(.changeBean, .rejected))
        // Later edits wait with it, as for any parked operation.
        try harness.store.setFinished(true, for: bag.entry)
        XCTAssertEqual(try queue(harness.store), ["change_bean shelf_entry parked"])
    }

    // MARK: - A pending coffee (ADR 0064 point 17)

    /// The bag with brews is put on a coffee scanned offline. Its update waits for
    /// the look-up; a brew logged meanwhile is sent at once (on the server it belongs to the old coffee until the
    /// update lands) and then follows.
    func testABagWithBrewsMovedToAPendingCoffeeWaitsAndABrewLoggedMeanwhileGoesAtOnce() async throws {
        let harness = try makeHarness()
        let bag = try syncedBagWithBrew(harness)
        let barcode = try XCTUnwrap(CanonicalBarcode(CoffeeChangeSyncTests.barcode))
        // The pending bean is made in the same write as the change, as the scan flow of the bag screen does.
        var pendingID = UUID()
        XCTAssertTrue(try harness.store.writeApart { () throws -> Bool in
            let made = try harness.store.pendingBean(barcode: barcode)
            pendingID = made.localID
            return try harness.store.changeCoffee(of: bag.entry, to: made)
        })
        let pending = try XCTUnwrap(harness.store.bean(localID: pendingID))
        XCTAssertEqual(bag.entry.bean?.localID, pending.localID)
        XCTAssertNil(pending.serverID)
        XCTAssertEqual(pending.barcode, CoffeeChangeSyncTests.barcode)
        XCTAssertEqual(try harness.store.shelfEntries().count, 1, "the same bag, no second one")
        XCTAssertEqual(try queue(harness.store), ["look_up bean", "change_bean shelf_entry"])

        var later = try StoredBrew(try StoreFixtures.brewInput(brewedAt: "2026-11-26T08:30:00.000Z"))
        try harness.store.addBrew(&later, shelfEntry: bag.entry)
        let product = API.OpenFoodFactsProduct(name: "Test Roast Espresso", brand: "Test Roastery", imageId: id(990))
        harness.server.backend.seed(openFoodFacts: product, barcode: CoffeeChangeSyncTests.barcode)

        var before = harness.server.requests.count
        var result = await harness.engine.drain()

        XCTAssertEqual(result, .idle)
        XCTAssertEqual(Array(harness.server.log.dropFirst(before)), [
            "GET /barcodes/\(CoffeeChangeSyncTests.barcode)",
            "GET /barcodes/\(CoffeeChangeSyncTests.barcode)/open_food_facts",
            "POST /brews",
        ])
        XCTAssertEqual(try queue(harness.store), ["await_confirmation bean", "change_bean shelf_entry"])
        let laterID = try XCTUnwrap(later.serverID)
        XCTAssertEqual(harness.server.backend.storedBrews[laterID]?.shelfEntryId, id(902))
        XCTAssertEqual(harness.server.backend.shelfEntries[id(902)]?.beanId, id(901), "the old coffee until the update lands")

        let prompts = PendingBeansModel(store: harness.store)
        prompts.reload()
        XCTAssertEqual(prompts.current?.beanID, pending.localID)
        prompts.confirm()
        before = harness.server.requests.count
        result = await harness.engine.drain()

        XCTAssertEqual(result, .idle)
        XCTAssertEqual(Array(harness.server.log.dropFirst(before)), ["POST /beans", "PUT /shelf/\(id(902))"])
        let newBeanID = try XCTUnwrap(pending.serverID)
        XCTAssertEqual(harness.server.backend.shelfEntries[id(902)]?.beanId, newBeanID)
        XCTAssertEqual(harness.server.backend.storedBrews.values.filter { brew in brew.shelfEntryId == id(902) }.count, 2)
        XCTAssertEqual(bag.entry.liveBrewCount, 2)
        XCTAssertTrue(try harness.store.outboxOperations().isEmpty)
    }

    // MARK: - Another device learns it through the pull (ADR 0064 point 10)

    func testThePullPutsTheBagOnTheNewCoffeeAndTheStatisticsFollow() async throws {
        let harness = try makeHarness()
        let bag = try syncedBagWithBrew(harness, cacheOther: false)
        var changed = try XCTUnwrap(harness.server.backend.shelfEntries[id(902)])
        changed.beanId = id(903)
        harness.server.backend.seed(shelfEntry: id(902), changed)

        let puller = Puller(store: harness.store, client: harness.server.client())
        let pulled = await puller.pull()
        guard case .completed = pulled else {
            return XCTFail("the pull failed: \(pulled)")
        }

        XCTAssertEqual(bag.entry.bean?.serverID, id(903))
        XCTAssertEqual(bag.entry.liveBrewCount, 1)
        XCTAssertEqual(bag.brew.syncState, .synced)
        XCTAssertTrue(try harness.store.outboxOperations().isEmpty, "the pull queues nothing")
        let statistics = StatisticsBrew.values(of: try harness.store.brewsNewestFirst())
        XCTAssertEqual(statistics.first?.bean?.id, bag.entry.bean?.localID)
    }
}
