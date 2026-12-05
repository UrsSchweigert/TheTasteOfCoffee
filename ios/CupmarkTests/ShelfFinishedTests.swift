import SwiftData
import XCTest
@testable import Cupmark

/// A bag can be finished (M2-T67, ADR 0038): `AccountStore.setFinished` and the outbox, the body
/// of every create and replace, and the two comparisons of shelf entry values (the pull, and the
/// adoption after an unanswered create, ADR 0025) against `FakeSyncServer`, which stores a body
/// as sent and returns it as stored, as the backend does.
///
/// The rule tested here: the app always sends `finished` as a boolean, and an absent server
/// value counts as false. So an entry the server holds without the field (written by an older
/// build, or never marked) equals a local `false`, and is neither rewritten on every pull nor
/// missed by the adoption match.
@MainActor
final class ShelfFinishedTests: XCTestCase {
    private struct Harness {
        let store: AccountStore
        let server: FakeSyncServer
        let engine: SyncEngine
        let clock: TestClock
    }

    private struct WriteFailed: Error {}
    private struct PullDidNotComplete: Error {}

    private func makeHarness() throws -> Harness {
        let store = try AccountStore.inMemory()
        let server = try FakeSyncServer()
        let clock = TestClock()
        let engine = SyncEngine(
            store: store,
            client: server.client(),
            now: { clock.now },
            jitter: { 1 },
            sleep: { _ in },
            isCurrentAccount: { true }
        )
        return Harness(store: store, server: server, engine: engine, clock: clock)
    }

    // MARK: - Fixtures

    private func id(_ n: Int) -> String {
        FakeSyncBackend.id(n)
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

    /// The fixture's values on `beanID`, with `finished` as given (nil: the field is absent).
    private func shelfValues(beanID: String, finished: Bool? = nil) throws -> API.ShelfEntryInput {
        var values = try StoreFixtures.shelfEntryInput()
        values.beanId = beanID
        values.finished = finished
        return values
    }

    /// A bean on the server and synced on the device.
    @discardableResult
    private func syncedBean(_ harness: Harness, beanID: Int = 901) throws -> StoredBean {
        let bean = serverBean(id(beanID))
        harness.server.backend.seed(bean: bean)
        if let cached = try harness.store.bean(serverID: bean.beanId) {
            return cached
        }
        let local = StoredBean(bean)
        try harness.store.addBean(local, syncState: .synced)
        return local
    }

    /// A shelf entry on the server with `serverFinished` (nil: absent), and the same entry,
    /// synced, on the device, built from those values (so locally `serverFinished ?? false`).
    @discardableResult
    private func syncedShelfEntry(_ harness: Harness, entryID: Int = 902, serverFinished: Bool? = nil) throws -> StoredShelfEntry {
        let bean = try syncedBean(harness)
        let values = try shelfValues(beanID: id(901), finished: serverFinished)
        harness.server.backend.seed(shelfEntry: id(entryID), values)
        let entry = StoredShelfEntry(values, serverID: id(entryID))
        try harness.store.addShelfEntry(entry, bean: bean, syncState: .synced)
        return entry
    }

    private func queue(_ store: AccountStore) throws -> [String] {
        try store.outboxOperations().map { operation in "\(operation.actionRaw) \(operation.resourceRaw)" }
    }

    /// The JSON object of a request's body.
    private func object(of request: RecordedRequest?) throws -> [String: Any] {
        let data = try XCTUnwrap(request?.body)
        return try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
    }

    /// The `finished` a request's body carried: true or false, nil when it was absent.
    private func sentFinished(_ request: RecordedRequest?) throws -> Bool? {
        let body = try object(of: request)
        guard let value = body["finished"] else {
            return nil
        }
        // JSON `true`/`false`, never a number or a string.
        let number = try XCTUnwrap(value as? NSNumber)
        XCTAssertTrue(CFGetTypeID(number) == CFBooleanGetTypeID(), "finished is a JSON boolean")
        return number.boolValue
    }

    private func pull(_ harness: Harness) async throws -> PullReport {
        let result = await Puller(store: harness.store, client: harness.server.client()).pull()
        guard case .completed(let report) = result else {
            XCTFail("pull did not complete: \(result)")
            throw PullDidNotComplete()
        }
        return report
    }

    // MARK: - Comparison helper

    func testAnAbsentFinishedEqualsFalseAndEveryOtherValueStillCounts() throws {
        let absent = try shelfValues(beanID: id(901))
        let explicitFalse = try shelfValues(beanID: id(901), finished: false)
        let finished = try shelfValues(beanID: id(901), finished: true)

        XCTAssertFalse(absent.isFinished)
        XCTAssertFalse(explicitFalse.isFinished)
        XCTAssertTrue(finished.isFinished)
        XCTAssertNotEqual(absent, explicitFalse, "plain == sees a difference")
        XCTAssertTrue(absent.hasSameValues(as: explicitFalse))
        XCTAssertTrue(explicitFalse.hasSameValues(as: absent))
        XCTAssertFalse(absent.hasSameValues(as: finished))
        XCTAssertFalse(finished.hasSameValues(as: explicitFalse))
        XCTAssertTrue(finished.hasSameValues(as: finished))
        // Every other value still counts.
        var otherBag = explicitFalse
        otherBag.bagSize = try StoreFixtures.last(Vocabulary.BagSize.self)
        XCTAssertFalse(otherBag.hasSameValues(as: absent))
        XCTAssertTrue(Puller.sameValues(explicitFalse, absent))
        XCTAssertFalse(Puller.sameValues(nil, absent))
    }

    func testAStoredEntryTakesAndSendsFinished() throws {
        let finished = StoredShelfEntry(try shelfValues(beanID: id(901), finished: true))
        XCTAssertTrue(finished.finished)
        let absent = StoredShelfEntry(try shelfValues(beanID: id(901)))
        XCTAssertFalse(absent.finished)

        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        XCTAssertEqual(try entry.apiInput().finished, false, "false is sent, not left out")
        entry.apply(try shelfValues(beanID: StoreFixtures.beanID, finished: true))
        XCTAssertEqual(try entry.apiInput().finished, true)
        entry.apply(try shelfValues(beanID: StoreFixtures.beanID))
        XCTAssertFalse(entry.finished, "an absent value is false")
        XCTAssertEqual(try entry.apiInput().finished, false)
    }

    // MARK: - The set function and the outbox

    func testSettingFinishedOnASyncedEntryQueuesOneUpdateAndLeavesTheBrews() throws {
        let harness = try makeHarness()
        let entry = try syncedShelfEntry(harness)
        let brew = try StoredBrew(try StoreFixtures.brewInput(), serverID: id(950))
        try harness.store.addBrew(brew, shelfEntry: entry, syncState: .synced)
        XCTAssertEqual(try queue(harness.store), [])

        XCTAssertTrue(try harness.store.setFinished(true, for: entry))

        XCTAssertTrue(entry.finished)
        XCTAssertEqual(entry.syncState, .pendingUpdate)
        XCTAssertEqual(try queue(harness.store), ["update shelf_entry"])
        XCTAssertEqual(try harness.store.outboxOperations().map(\.localID), [entry.localID])
        XCTAssertFalse(harness.store.context.hasChanges, "saved in the same write")
        // On disk, with its operation.
        let other = ModelContext(harness.store.container)
        XCTAssertEqual(try other.fetch(FetchDescriptor<StoredShelfEntry>()).first?.finished, true)
        XCTAssertEqual(try other.fetch(FetchDescriptor<OutboxOperation>()).count, 1)
        // The same value again writes nothing.
        XCTAssertFalse(try harness.store.setFinished(true, for: entry))
        XCTAssertEqual(try queue(harness.store), ["update shelf_entry"])
        // The brew is not touched and nothing is queued for it.
        XCTAssertEqual(entry.liveBrewCount, 1)
        XCTAssertEqual(brew.shelfEntry?.localID, entry.localID)
        XCTAssertEqual(brew.syncState, .synced)
        XCTAssertTrue(try harness.store.outboxOperations(for: brew.localID).isEmpty)
    }

    func testFalseTrueFalseBeforeASyncSharesOneUpdateAndEachSyncSendsTheBoolean() async throws {
        let harness = try makeHarness()
        let entry = try syncedShelfEntry(harness)

        // Back and forth before the next sync: one update, which sends the value of then.
        XCTAssertTrue(try harness.store.setFinished(true, for: entry))
        XCTAssertTrue(try harness.store.setFinished(false, for: entry))
        XCTAssertEqual(try queue(harness.store), ["update shelf_entry"])
        var result = await harness.engine.drain()
        XCTAssertEqual(result, .idle)
        // A plain update reads the server's coffee first (ADR 0064 point 9, M2-T152).
        XCTAssertEqual(harness.server.log, ["GET /shelf/\(id(902))", "PUT /shelf/\(id(902))"])
        XCTAssertEqual(try sentFinished(harness.server.requests.last), false)
        XCTAssertEqual(harness.server.backend.shelfEntries[id(902)]?.finished, false, "stored as sent: false, not absent")
        XCTAssertEqual(entry.syncState, .synced)
        XCTAssertFalse(entry.finished)

        // false -> true, synced.
        try harness.store.setFinished(true, for: entry)
        result = await harness.engine.drain()
        XCTAssertEqual(result, .idle)
        XCTAssertEqual(try sentFinished(harness.server.requests.last), true)
        XCTAssertEqual(harness.server.backend.shelfEntries[id(902)]?.finished, true)
        XCTAssertTrue(entry.finished)
        XCTAssertEqual(entry.syncState, .synced)

        // true -> false, synced: the PUT replaces the stored true with an explicit false.
        try harness.store.setFinished(false, for: entry)
        result = await harness.engine.drain()
        XCTAssertEqual(result, .idle)
        XCTAssertEqual(try sentFinished(harness.server.requests.last), false)
        XCTAssertEqual(harness.server.backend.shelfEntries[id(902)]?.finished, false)
        XCTAssertFalse(entry.finished)
        XCTAssertEqual(harness.server.log.filter { line in line.hasPrefix("PUT") }.count, 3, "one PUT per sync")
        XCTAssertTrue(try harness.store.outboxOperations().isEmpty)

        // A pull afterwards changes nothing.
        let report = try await pull(harness)
        XCTAssertEqual(report.updated, 0)
        XCTAssertFalse(entry.finished)
    }

    func testSettingFinishedOnAnEntryWhoseCreateIsNotSentAddsNoOperationAndTheCreateCarriesIt() async throws {
        let harness = try makeHarness()
        let bean = try syncedBean(harness)
        let entry = StoredShelfEntry(try shelfValues(beanID: id(901)))
        try harness.store.addShelfEntry(entry, bean: bean)
        XCTAssertEqual(try queue(harness.store), ["create shelf_entry"])

        XCTAssertTrue(try harness.store.setFinished(true, for: entry))

        XCTAssertEqual(entry.syncState, .pendingCreate)
        XCTAssertEqual(try queue(harness.store), ["create shelf_entry"])
        let result = await harness.engine.drain()
        XCTAssertEqual(result, .idle)
        XCTAssertEqual(harness.server.log, ["POST /shelf"])
        XCTAssertEqual(try sentFinished(harness.server.requests.first), true)
        XCTAssertEqual(harness.server.backend.shelfEntries[id(1)]?.finished, true)
        XCTAssertEqual(entry.serverID, id(1))
        XCTAssertTrue(entry.finished)
        XCTAssertEqual(entry.syncState, .synced)
    }

    func testARemovedEntryIsNotChanged() throws {
        let harness = try makeHarness()
        let entry = try syncedShelfEntry(harness)
        try harness.store.markDeleted(entry)
        XCTAssertEqual(try queue(harness.store), ["delete shelf_entry"])

        XCTAssertFalse(try harness.store.setFinished(true, for: entry))

        XCTAssertFalse(entry.finished)
        XCTAssertEqual(try queue(harness.store), ["delete shelf_entry"])
    }

    func testAFailedSetChangesNothingAndQueuesNothing() throws {
        let harness = try makeHarness()
        let entry = try syncedShelfEntry(harness)
        harness.store.willSave = { throw WriteFailed() }

        XCTAssertThrowsError(try harness.store.setFinished(true, for: entry))

        harness.store.willSave = nil
        XCTAssertFalse(harness.store.context.hasChanges)
        XCTAssertFalse(entry.finished)
        XCTAssertEqual(entry.syncState, .synced)
        XCTAssertEqual(try queue(harness.store), [])
        let other = ModelContext(harness.store.container)
        XCTAssertEqual(try other.fetch(FetchDescriptor<StoredShelfEntry>()).first?.finished, false)
    }

    // MARK: - Offline

    func testASetWhileOfflineIsKeptThroughAPullAndSentLater() async throws {
        let harness = try makeHarness()
        let entry = try syncedShelfEntry(harness)
        let offline = OfflineSwitch()
        harness.server.backend.setOverride { request in
            if offline.isOn {
                throw URLError(.notConnectedToInternet)
            }
            return nil
        }
        offline.isOn = true

        try harness.store.setFinished(true, for: entry)
        let first = await harness.engine.drain()
        guard case .waiting = first else {
            return XCTFail("expected a backoff, got \(first)")
        }
        XCTAssertTrue(entry.finished)
        XCTAssertEqual(entry.syncState, .pendingUpdate)
        XCTAssertEqual(try queue(harness.store), ["update shelf_entry"])
        XCTAssertNil(harness.server.backend.shelfEntries[id(902)]?.finished)

        // Back online: a pull before the outbox has drained keeps the local value.
        offline.isOn = false
        let report = try await pull(harness)
        XCTAssertEqual(report.keptPending, 1)
        XCTAssertTrue(entry.finished)

        harness.clock.advance(60)
        let second = await harness.engine.drain()
        XCTAssertEqual(second, .idle)
        // Offline the read before the PUT failed, so the only PUT is the one that went through.
        XCTAssertEqual(harness.server.log.filter { line in line.hasPrefix("PUT") }, ["PUT /shelf/\(id(902))"])
        XCTAssertEqual(harness.server.backend.shelfEntries[id(902)]?.finished, true)
        XCTAssertEqual(entry.syncState, .synced)
        XCTAssertTrue(try harness.store.outboxOperations().isEmpty)
    }

    /// A flag the override reads across threads.
    private final class OfflineSwitch: @unchecked Sendable {
        private let lock = NSLock()
        private var value = false

        var isOn: Bool {
            get { lock.withLock { value } }
            set { lock.withLock { value = newValue } }
        }
    }

    // MARK: - Pull

    func testAPullStoresFinishedTrueFalseAndAbsentAndASecondPullChangesNothing() async throws {
        let harness = try makeHarness()
        harness.server.backend.seed(bean: serverBean(id(901)))
        harness.server.backend.seed(shelfEntry: id(910), try shelfValues(beanID: id(901), finished: true))
        harness.server.backend.seed(shelfEntry: id(911), try shelfValues(beanID: id(901), finished: false))
        harness.server.backend.seed(shelfEntry: id(912), try shelfValues(beanID: id(901)))

        let first = try await pull(harness)

        XCTAssertEqual(first.inserted, 3)
        XCTAssertEqual(try harness.store.shelfEntry(serverID: id(910))?.finished, true)
        XCTAssertEqual(try harness.store.shelfEntry(serverID: id(911))?.finished, false)
        XCTAssertEqual(try harness.store.shelfEntry(serverID: id(912))?.finished, false)
        XCTAssertEqual(try harness.store.shelfEntries().map(\.syncState), [.synced, .synced, .synced])

        let saves = SaveCounter(harness.store)
        let second = try await pull(harness)

        XCTAssertEqual(second.updated, 0, "absent equals false, so nothing is rewritten")
        XCTAssertEqual(second.inserted, 0)
        XCTAssertEqual(saves.count, 0, "the merge had nothing to save")
        XCTAssertTrue(try harness.store.outboxOperations().isEmpty)
        XCTAssertFalse(harness.server.log.contains { line in line.hasPrefix("PUT") || line.hasPrefix("POST") })
    }

    /// The old-build case: the server holds `finished: true` and the synced local entry has no
    /// value of its own (it came from a store of version 4, or was pulled before the bag was
    /// marked on another device), so it reads false. The server's value is taken once, and the
    /// next pulls leave it alone; nothing is sent.
    func testAnEntryTheServerHoldsAsFinishedIsTakenOnceNotOnEveryPull() async throws {
        let harness = try makeHarness()
        let entry = try syncedShelfEntry(harness)
        XCTAssertFalse(entry.finished)
        harness.server.backend.seed(shelfEntry: id(902), try shelfValues(beanID: id(901), finished: true))

        let first = try await pull(harness)
        XCTAssertEqual(first.updated, 1)
        XCTAssertTrue(entry.finished)
        XCTAssertEqual(entry.syncState, .synced)

        let saves = SaveCounter(harness.store)
        for _ in 0..<3 {
            let again = try await pull(harness)
            XCTAssertEqual(again.updated, 0)
        }
        XCTAssertEqual(saves.count, 0)
        XCTAssertTrue(entry.finished)
        XCTAssertTrue(try harness.store.outboxOperations().isEmpty)
        XCTAssertFalse(harness.server.log.contains { line in line.hasPrefix("PUT") })
    }

    /// A local `false` against a server entry without the field (an entry never marked, or
    /// one written by an older build) is the same value: never rewritten.
    func testALocalFalseAgainstAnAbsentServerValueIsNotAChange() async throws {
        let harness = try makeHarness()
        let entry = try syncedShelfEntry(harness, serverFinished: nil)
        XCTAssertNil(harness.server.backend.shelfEntries[id(902)]?.finished)
        let saves = SaveCounter(harness.store)

        for _ in 0..<2 {
            let report = try await pull(harness)
            XCTAssertEqual(report.updated, 0)
        }

        XCTAssertEqual(saves.count, 0)
        XCTAssertFalse(entry.finished)
    }

    /// The rule for an older build that edits a finished bag on another device: its PUT has no
    /// `finished`, so the server clears the flag (a full replace, ADR 0038), and this device takes
    /// that like any other edit made elsewhere: the bag is back on the shelf here too.
    func testAnOlderBuildsEditElsewhereThatClearsTheFlagIsTaken() async throws {
        let harness = try makeHarness()
        let entry = try syncedShelfEntry(harness, serverFinished: true)
        XCTAssertTrue(entry.finished)
        var edited = try shelfValues(beanID: id(901))
        edited.bagSize = try StoreFixtures.last(Vocabulary.BagSize.self)
        harness.server.backend.seed(shelfEntry: id(902), edited)

        let report = try await pull(harness)

        XCTAssertEqual(report.updated, 1)
        XCTAssertFalse(entry.finished)
        XCTAssertEqual(entry.bagSize, edited.bagSize)
        let again = try await pull(harness)
        XCTAssertEqual(again.updated, 0)
    }

    /// Counts the store's saves from now on (`AccountStore.didSaveNotification`, posted after
    /// every successful save).
    private final class SaveCounter: @unchecked Sendable {
        private let lock = NSLock()
        private var saves = 0
        private var observer: NSObjectProtocol?

        var count: Int { lock.withLock { saves } }

        init(_ store: AccountStore) {
            observer = NotificationCenter.default.addObserver(forName: AccountStore.didSaveNotification, object: store, queue: nil) { [weak self] _ in
                self?.increment()
            }
        }

        private func increment() {
            lock.withLock { saves += 1 }
        }

        deinit {
            if let observer {
                NotificationCenter.default.removeObserver(observer)
            }
        }
    }

    // MARK: - Adoption after an unanswered create (ADR 0025)

    /// The create was stored on the server and its answer lost. The body sent said
    /// `finished: false`, and the server stored that: the check finds it and adopts it.
    func testAnUnansweredCreateWithAnExplicitFalseIsAdopted() async throws {
        let harness = try makeHarness()
        let bean = try syncedBean(harness)
        let backend = harness.server.backend
        let posts = PostCounter()
        backend.setOverride { request in
            guard request.method == "POST", posts.next() == 0 else {
                return nil
            }
            _ = try backend.respond(request)
            throw URLError(.networkConnectionLost)
        }
        let entry = StoredShelfEntry(try shelfValues(beanID: id(901)))
        try harness.store.addShelfEntry(entry, bean: bean)

        let first = await harness.engine.drain()
        guard case .waiting = first else {
            return XCTFail("expected a backoff, got \(first)")
        }
        XCTAssertEqual(backend.shelfEntries[id(1)]?.finished, false)
        harness.clock.advance(60)
        let second = await harness.engine.drain()

        XCTAssertEqual(second, .idle)
        XCTAssertEqual(harness.server.log, ["POST /shelf", "GET /shelf"])
        XCTAssertEqual(backend.shelfEntries.count, 1)
        XCTAssertEqual(entry.serverID, id(1))
        XCTAssertEqual(entry.syncState, .synced)
    }

    /// The server's entry has no `finished` (the send that made it came from an older build,
    /// whose body is the operation's `sentBody`, or a server left it out) and the body the
    /// device has says `false`: the same entry, adopted, not sent twice.
    func testAnUnansweredCreateIsAdoptedWhenTheServerValueIsAbsent() async throws {
        let harness = try makeHarness()
        let bean = try syncedBean(harness)
        let entry = StoredShelfEntry(try shelfValues(beanID: id(901)))
        try harness.store.addShelfEntry(entry, bean: bean)
        harness.server.backend.seed(shelfEntry: id(980), try shelfValues(beanID: id(901)))
        let operation = try XCTUnwrap(try harness.store.nextOutboxOperation())
        operation.sentWithoutAnswer = true
        try harness.store.save()

        let result = await harness.engine.drain()

        XCTAssertEqual(result, .idle)
        XCTAssertEqual(harness.server.log, ["GET /shelf"])
        XCTAssertEqual(entry.serverID, id(980))
        XCTAssertEqual(entry.syncState, .synced)
        XCTAssertFalse(entry.finished)
        XCTAssertEqual(harness.server.backend.shelfEntries.count, 1)
    }

    /// The same with an older build's sent body (no `finished`) kept on the operation, and the
    /// server's copy of it: both absent, matched.
    func testAnUnansweredCreateWhoseSentBodyHasNoFinishedIsAdopted() async throws {
        let harness = try makeHarness()
        let bean = try syncedBean(harness)
        let entry = StoredShelfEntry(try shelfValues(beanID: id(901)))
        try harness.store.addShelfEntry(entry, bean: bean)
        let oldBody = try shelfValues(beanID: id(901))
        harness.server.backend.seed(shelfEntry: id(980), oldBody)
        let operation = try XCTUnwrap(try harness.store.nextOutboxOperation())
        operation.sentWithoutAnswer = true
        operation.sentBody = try JSONEncoder().encode(oldBody)
        let kept = try XCTUnwrap(JSONSerialization.jsonObject(with: XCTUnwrap(operation.sentBody)) as? [String: Any])
        XCTAssertNil(kept["finished"], "an older build's body")
        try harness.store.save()

        let result = await harness.engine.drain()

        XCTAssertEqual(result, .idle)
        XCTAssertEqual(harness.server.log, ["GET /shelf"])
        XCTAssertEqual(entry.serverID, id(980))
    }

    /// A server entry that differs only in `finished: true` was not made by a send that said
    /// `false`: it is not adopted, and the create goes out.
    func testAnUnansweredCreateIsNotMatchedToAFinishedServerEntry() async throws {
        let harness = try makeHarness()
        let bean = try syncedBean(harness)
        let entry = StoredShelfEntry(try shelfValues(beanID: id(901)))
        try harness.store.addShelfEntry(entry, bean: bean)
        harness.server.backend.seed(shelfEntry: id(980), try shelfValues(beanID: id(901), finished: true))
        let operation = try XCTUnwrap(try harness.store.nextOutboxOperation())
        operation.sentWithoutAnswer = true
        try harness.store.save()

        let result = await harness.engine.drain()

        XCTAssertEqual(result, .idle)
        XCTAssertEqual(harness.server.log, ["GET /shelf", "POST /shelf"])
        XCTAssertEqual(entry.serverID, id(1))
        XCTAssertEqual(try sentFinished(harness.server.requests.last), false)
        XCTAssertEqual(harness.server.backend.shelfEntries.count, 2)
    }

    /// Counts POSTs across threads.
    private final class PostCounter: @unchecked Sendable {
        private let lock = NSLock()
        private var value = 0

        func next() -> Int {
            lock.withLock {
                defer { value += 1 }
                return value
            }
        }
    }

    // MARK: - Conflict rules unchanged (ADR 0025)

    /// A 409 on the PUT (a server without ADR 0064: the bean may not change while brews name the
    /// entry) reverts only the bean; the PUT that follows still carries `finished: true`.
    func testA409OnThePutRevertsTheBeanAndKeepsFinished() async throws {
        let harness = try makeHarness()
        harness.server.backend.setLocksBeanWithBrews(true)
        let entry = try syncedShelfEntry(harness)
        let oldBean = try XCTUnwrap(entry.bean)
        // A brew made on another device names the entry, so its bean may not change (D14).
        var brewValues = try StoreFixtures.brewInput()
        brewValues.shelfEntryId = id(902)
        harness.server.backend.seed(brew: id(950), brewValues)
        let otherBean = StoredBean(serverBean(id(903)))
        harness.server.backend.seed(bean: serverBean(id(903)))
        try harness.store.addBean(otherBean, syncState: .synced)

        try harness.store.write {
            try harness.store.changeCoffee(of: entry, to: otherBean)
            try harness.store.setFinished(true, for: entry)
        }
        XCTAssertEqual(try queue(harness.store), ["change_bean shelf_entry"])

        let result = await harness.engine.drain()

        XCTAssertEqual(result, .idle)
        XCTAssertEqual(harness.server.log, ["PUT /shelf/\(id(902))", "GET /shelf/\(id(902))", "PUT /shelf/\(id(902))"])
        XCTAssertEqual(try sentFinished(harness.server.requests.last), true)
        XCTAssertEqual(entry.bean?.localID, oldBean.localID)
        XCTAssertEqual(entry.syncIssue, .beanChangeReverted)
        XCTAssertTrue(entry.finished)
        XCTAssertEqual(harness.server.backend.shelfEntries[id(902)]?.finished, true)
        XCTAssertEqual(harness.server.backend.shelfEntries[id(902)]?.beanId, id(901))
    }

    // MARK: - A draft-created entry

    func testAnEntryCreatedFromADraftSendsTheBoolean() async throws {
        let harness = try makeHarness()
        let bean = try syncedBean(harness)
        for finished in [false, true] {
            let draft = ShelfEntryDraft(purchaseDate: try StoreFixtures.day("2026-11-20"), finished: finished)
            let entry = StoredShelfEntry(purchaseDate: try XCTUnwrap(draft.purchaseDate))
            draft.apply(to: entry)
            try harness.store.addShelfEntry(entry, bean: bean)

            let result = await harness.engine.drain()

            XCTAssertEqual(result, .idle)
            let request = try XCTUnwrap(harness.server.requests.last)
            XCTAssertEqual(request.method, "POST")
            XCTAssertEqual(try sentFinished(request), finished, "finished is in the body as \(finished)")
            XCTAssertEqual(Set(try object(of: request).keys), ["vocabulary_version", "bean_id", "purchase_date", "finished"])
            XCTAssertEqual(entry.finished, finished)
            XCTAssertNotNil(entry.serverID)
            XCTAssertEqual(entry.syncState, .synced)
        }
    }
}
