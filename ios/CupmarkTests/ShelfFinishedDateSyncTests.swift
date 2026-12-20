import SwiftData
import XCTest
@testable import Cupmark

/// The day a bag was finished on the wire (ADR 0086 point 3, ADR 0025 note of 2026-12-18): `finished_date` goes out in
/// the create and the replace while the bag is finished, and only then; the pull and the answer of a write take the
/// server's day for a finished bag, keep the device's day when the server holds a finished bag without one, and clear
/// it for a bag on the shelf. Covers the outbox collapse of a create and an edit, the repeat of a create whose answer
/// was lost, the 409 revert of a change of coffee, and two devices against one `FakeSyncServer`, which keeps the day
/// as sent and refuses it with 400 as the server does.
@MainActor
final class ShelfFinishedDateSyncTests: XCTestCase {
    private struct Harness {
        let store: AccountStore
        let server: FakeSyncServer
        let engine: SyncEngine
        let clock: TestClock
    }

    /// 2026-12-17 20:30 UTC: the 17th in Berlin.
    private let evening = Date(timeIntervalSince1970: 1_797_539_400)

    private func berlin() throws -> Calendar {
        try StoreFixtures.calendar("Europe/Berlin")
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
            sleep: { _ in },
            isCurrentAccount: { true }
        )
        return Harness(store: store, server: server, engine: engine, clock: clock)
    }

    /// The bean and the bag on the server, and the same, synced, in `store`.
    private func seedSyncedBag(_ harness: Harness) throws -> StoredShelfEntry {
        harness.server.backend.seed(bean: try StoreFixtures.bean())
        harness.server.backend.seed(shelfEntry: StoreFixtures.shelfEntryID, try StoreFixtures.shelfEntryInput())
        return try StoreFixtures.syncedShelfEntry(in: harness.store)
    }

    private func queue(_ store: AccountStore) throws -> [String] {
        try store.outboxOperations().map { operation in "\(operation.actionRaw) \(operation.resourceRaw)" }
    }

    /// The JSON object of a request's body.
    private func object(of request: RecordedRequest?) throws -> [String: Any] {
        try XCTUnwrap(JSONSerialization.jsonObject(with: XCTUnwrap(request?.body)) as? [String: Any])
    }

    private func requests(_ server: FakeSyncServer, _ method: String, _ path: String) -> [RecordedRequest] {
        server.requests.filter { request in request.method == method && request.path == path }
    }

    /// Counts calls across threads.
    private final class Counter: @unchecked Sendable {
        private let lock = NSLock()
        private var value = 0

        func next() -> Int {
            lock.withLock {
                defer { value += 1 }
                return value
            }
        }
    }

    // MARK: - The body

    func testTheBodySendsTheDayOnlyWhileTheBagIsFinished() throws {
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)

        var wire = try XCTUnwrap(JSONSerialization.jsonObject(with: JSONEncoder().encode(try entry.apiInput())) as? [String: Any])
        XCTAssertNil(wire["finished_date"], "a bag on the shelf sends no day")

        try store.setFinished(true, for: entry, now: evening, calendar: try berlin())
        let input = try entry.apiInput()
        XCTAssertEqual(input.finished, true)
        XCTAssertEqual(input.finishedDate, try StoreFixtures.day("2026-12-17"))
        wire = try XCTUnwrap(JSONSerialization.jsonObject(with: JSONEncoder().encode(input)) as? [String: Any])
        XCTAssertEqual(wire["finished_date"] as? String, "2026-12-17")
        XCTAssertEqual(wire["finished"] as? Bool, true)
    }

    func testAFinishedBagWithoutADaySendsNoneAndNothingIsMadeUp() throws {
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        // Finished before the day was kept.
        entry.finished = true
        entry.finishedDateRaw = nil

        let input = try entry.apiInput()

        XCTAssertEqual(input.finished, true)
        XCTAssertNil(input.finishedDate)
        XCTAssertNil(entry.finishedDateRaw)
    }

    func testADayLeftOnABagOnTheShelfIsNeverSent() throws {
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        // Cannot happen through the store's writes; should it, the server's 400 must not park the bag.
        entry.finishedDateRaw = "2026-12-17"

        XCTAssertNil(try entry.apiInput().finishedDate)
    }

    func testADayLaterThanTomorrowInUTCIsLeftOutAndTheBagStillSends() throws {
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        entry.finished = true
        entry.finishedDateRaw = "2026-12-20"
        // 2026-12-17 20:30 UTC: tomorrow in UTC is the 18th, so the 19th and the 20th are too far ahead.
        let now = Date(timeIntervalSince1970: 1_797_539_400)

        XCTAssertNil(try entry.apiInput(now: now).finishedDate)
        entry.finishedDateRaw = "2026-12-18"
        XCTAssertEqual(try entry.apiInput(now: now).finishedDate?.description, "2026-12-18")
        XCTAssertEqual(try entry.apiInput(now: now).finished, true)
    }

    func testAStoredDayThatIsNoDateIsLeftOutAndTheBagStillSends() throws {
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        entry.finished = true
        entry.finishedDateRaw = "17.12.2026"

        let input = try entry.apiInput()

        XCTAssertEqual(input.finished, true)
        XCTAssertNil(input.finishedDate)
    }

    // MARK: - The fake server keeps the server's rule

    func testTheFakeServerRefusesADayOnABagOnTheShelfOrTooFarAhead() throws {
        let now = evening
        var values = try StoreFixtures.shelfEntryInput()
        XCTAssertTrue(FakeSyncBackend.finishedDateHolds(values, now: now))
        values.finishedDate = try StoreFixtures.day("2026-12-17")
        XCTAssertFalse(FakeSyncBackend.finishedDateHolds(values, now: now), "a day needs finished true")
        values.finished = false
        XCTAssertFalse(FakeSyncBackend.finishedDateHolds(values, now: now))
        values.finished = true
        XCTAssertTrue(FakeSyncBackend.finishedDateHolds(values, now: now))
        values.finishedDate = try StoreFixtures.day("2026-12-18")
        XCTAssertTrue(FakeSyncBackend.finishedDateHolds(values, now: now), "one day ahead of UTC is allowed")
        values.finishedDate = try StoreFixtures.day("2026-12-19")
        XCTAssertFalse(FakeSyncBackend.finishedDateHolds(values, now: now))
    }

    // MARK: - Create

    func testACreateFinishedBeforeItWasSentCarriesTheDayInTheOneCreate() async throws {
        let harness = try makeHarness()
        harness.server.backend.seed(bean: try StoreFixtures.bean())
        var bean = StoredBean(try StoreFixtures.bean())
        try harness.store.addBean(&bean, syncState: .synced)
        var entry = StoredShelfEntry(try StoreFixtures.shelfEntryInput())
        try harness.store.addShelfEntry(&entry, bean: bean)

        try harness.store.setFinished(true, for: entry, now: evening, calendar: try berlin())
        XCTAssertEqual(try queue(harness.store), ["create shelf_entry"], "the create not sent yet carries the edit")

        let result = await harness.engine.drain()

        XCTAssertEqual(result, .idle)
        XCTAssertEqual(harness.server.log, ["POST /shelf"])
        XCTAssertEqual(try object(of: harness.server.requests.first)["finished_date"] as? String, "2026-12-17")
        let serverID = try XCTUnwrap(entry.serverID)
        XCTAssertEqual(harness.server.backend.shelfEntries[serverID]?.finishedDate, try StoreFixtures.day("2026-12-17"))
        XCTAssertEqual(entry.finishedDateRaw, "2026-12-17")
        XCTAssertEqual(entry.syncState, .synced)
    }

    func testACreateOnTheShelfSendsNoDay() async throws {
        let harness = try makeHarness()
        harness.server.backend.seed(bean: try StoreFixtures.bean())
        var bean = StoredBean(try StoreFixtures.bean())
        try harness.store.addBean(&bean, syncState: .synced)
        var entry = StoredShelfEntry(try StoreFixtures.shelfEntryInput())
        try harness.store.addShelfEntry(&entry, bean: bean)

        _ = await harness.engine.drain()

        XCTAssertNil(try object(of: harness.server.requests.first)["finished_date"])
        let serverID = try XCTUnwrap(entry.serverID)
        XCTAssertNil(harness.server.backend.shelfEntries[serverID]?.finishedDate, "absent stays absent")
        XCTAssertNil(entry.finishedDateRaw)
    }

    // MARK: - Replay

    func testARepeatedCreateSendsTheDayItSentFirstAndIsNotDuplicated() async throws {
        let harness = try makeHarness()
        let backend = harness.server.backend
        backend.seed(bean: try StoreFixtures.bean())
        var bean = StoredBean(try StoreFixtures.bean())
        try harness.store.addBean(&bean, syncState: .synced)
        var entry = StoredShelfEntry(try StoreFixtures.shelfEntryInput())
        try harness.store.addShelfEntry(&entry, bean: bean)
        try harness.store.setFinished(true, for: entry, now: evening, calendar: try berlin())
        let posts = Counter()
        backend.setOverride { request in
            guard request.method == "POST", posts.next() == 0 else {
                return nil
            }
            // The server stores the bag, then the answer is lost (as after the app was ended).
            _ = try backend.respond(request)
            throw URLError(.networkConnectionLost)
        }

        _ = await harness.engine.drain()
        XCTAssertEqual(try harness.store.nextOutboxOperation()?.sentWithoutAnswer, true)
        harness.clock.advance(2)
        let result = await harness.engine.drain()

        XCTAssertEqual(result, .idle)
        XCTAssertEqual(harness.server.log, ["POST /shelf", "POST /shelf"])
        let posted = try requests(harness.server, "POST", "/shelf").map { request in try object(of: request)["finished_date"] as? String }
        XCTAssertEqual(posted, ["2026-12-17", "2026-12-17"])
        XCTAssertEqual(backend.shelfEntries.count, 1)
        XCTAssertEqual(backend.shelfEntries.values.first?.finishedDate, try StoreFixtures.day("2026-12-17"))
        XCTAssertEqual(entry.finishedDateRaw, "2026-12-17")
        XCTAssertEqual(entry.syncState, .synced)
    }

    func testABagFinishedWhileACreateAnswerIsLostSendsTheDayInTheUpdateBehindTheRepeat() async throws {
        let harness = try makeHarness()
        let backend = harness.server.backend
        backend.seed(bean: try StoreFixtures.bean())
        var bean = StoredBean(try StoreFixtures.bean())
        try harness.store.addBean(&bean, syncState: .synced)
        var entry = StoredShelfEntry(try StoreFixtures.shelfEntryInput())
        try harness.store.addShelfEntry(&entry, bean: bean)
        let posts = Counter()
        backend.setOverride { request in
            guard request.method == "POST", posts.next() == 0 else {
                return nil
            }
            _ = try backend.respond(request)
            throw URLError(.networkConnectionLost)
        }
        _ = await harness.engine.drain()

        // Finished while the answer is unknown: the repeat sends what was sent then (on the shelf, no day); the
        // update behind it carries the day.
        try harness.store.setFinished(true, for: entry, now: evening, calendar: try berlin())
        XCTAssertEqual(try queue(harness.store), ["create shelf_entry", "update shelf_entry"])
        harness.clock.advance(2)
        let result = await harness.engine.drain()

        XCTAssertEqual(result, .idle)
        let serverID = try XCTUnwrap(entry.serverID)
        XCTAssertEqual(harness.server.log, ["POST /shelf", "POST /shelf", "GET /shelf/\(serverID)", "PUT /shelf/\(serverID)"])
        let posted = try requests(harness.server, "POST", "/shelf").map { request in try object(of: request)["finished_date"] as? String }
        XCTAssertEqual(posted, [nil, nil])
        XCTAssertEqual(try object(of: requests(harness.server, "PUT", "/shelf/\(serverID)").first)["finished_date"] as? String, "2026-12-17")
        XCTAssertEqual(backend.shelfEntries[serverID]?.finishedDate, try StoreFixtures.day("2026-12-17"))
        XCTAssertEqual(entry.finishedDateRaw, "2026-12-17")
        XCTAssertTrue(try harness.store.outboxOperations().isEmpty)
    }

    // MARK: - Replace

    func testFinishingSendsTheDayAndPuttingBackClearsItOnTheServer() async throws {
        let harness = try makeHarness()
        let entry = try seedSyncedBag(harness)
        let path = "/shelf/\(StoreFixtures.shelfEntryID)"

        try harness.store.setFinished(true, for: entry, now: evening, calendar: try berlin())
        var result = await harness.engine.drain()
        XCTAssertEqual(result, .idle)
        XCTAssertEqual(try object(of: requests(harness.server, "PUT", path).last)["finished_date"] as? String, "2026-12-17")
        XCTAssertEqual(harness.server.backend.shelfEntries[StoreFixtures.shelfEntryID]?.finishedDate, try StoreFixtures.day("2026-12-17"))

        try harness.store.setFinished(false, for: entry, now: evening, calendar: try berlin())
        result = await harness.engine.drain()

        XCTAssertEqual(result, .idle)
        XCTAssertEqual(requests(harness.server, "PUT", path).count, 2)
        let last = try object(of: requests(harness.server, "PUT", path).last)
        XCTAssertEqual(last["finished"] as? Bool, false)
        XCTAssertNil(last["finished_date"], "a bag on the shelf sends no day, so the server is not refused")
        XCTAssertNil(harness.server.backend.shelfEntries[StoreFixtures.shelfEntryID]?.finishedDate)
        XCTAssertNil(entry.finishedDateRaw)
        XCTAssertNil(entry.syncIssue)
    }

    func testAnEditOfAFinishedBagSendsItsDayAgainSoTheFullReplaceKeepsIt() async throws {
        let harness = try makeHarness()
        let entry = try seedSyncedBag(harness)
        try harness.store.setFinished(true, for: entry, now: evening, calendar: try berlin())
        _ = await harness.engine.drain()
        let size = try StoreFixtures.last(Vocabulary.BagSize.self)

        try harness.store.update(entry) { stored in stored.bagSize = size }
        let result = await harness.engine.drain()

        XCTAssertEqual(result, .idle)
        let stored = harness.server.backend.shelfEntries[StoreFixtures.shelfEntryID]
        XCTAssertEqual(stored?.bagSize, size)
        XCTAssertEqual(stored?.finishedDate, try StoreFixtures.day("2026-12-17"))
    }

    func testABagFinishedBeforeTheDayWasKeptIsEditedWithoutADay() async throws {
        let harness = try makeHarness()
        var values = try StoreFixtures.shelfEntryInput()
        values.finished = true
        harness.server.backend.seed(bean: try StoreFixtures.bean())
        harness.server.backend.seed(shelfEntry: StoreFixtures.shelfEntryID, values)
        var bean = StoredBean(try StoreFixtures.bean())
        try harness.store.addBean(&bean, syncState: .synced)
        var entry = StoredShelfEntry(values, serverID: StoreFixtures.shelfEntryID)
        try harness.store.addShelfEntry(&entry, bean: bean, syncState: .synced)
        XCTAssertNil(entry.finishedDateRaw)
        let size = try StoreFixtures.last(Vocabulary.BagSize.self)

        try harness.store.update(entry) { stored in stored.bagSize = size }
        let result = await harness.engine.drain()

        XCTAssertEqual(result, .idle)
        XCTAssertNil(try object(of: requests(harness.server, "PUT", "/shelf/\(StoreFixtures.shelfEntryID)").last)["finished_date"])
        XCTAssertEqual(harness.server.backend.shelfEntries[StoreFixtures.shelfEntryID]?.finished, true)
        XCTAssertNil(harness.server.backend.shelfEntries[StoreFixtures.shelfEntryID]?.finishedDate, "no backfill")
        XCTAssertNil(entry.finishedDateRaw)
    }

    // MARK: - The 409 revert

    func testA409RevertOfTheCoffeeKeepsTheDayAndSendsItWithTheOtherValues() async throws {
        let harness = try makeHarness()
        let backend = harness.server.backend
        backend.setLocksBeanWithBrews(true)
        let entry = try seedSyncedBag(harness)
        let oldBean = try XCTUnwrap(entry.bean)
        var brew = try StoreFixtures.brewInput()
        brew.shelfEntryId = StoreFixtures.shelfEntryID
        backend.seed(brew: StoreFixtures.brewID, brew)
        let otherID = "01JD000000000000000000BEA2"
        var other = try StoreFixtures.bean()
        other.beanId = otherID
        backend.seed(bean: other)
        var otherBean = StoredBean(other)
        try harness.store.addBean(&otherBean, syncState: .synced)

        try harness.store.setFinished(true, for: entry, now: evening, calendar: try berlin())
        try harness.store.writeAndSave {
            let same = try harness.store.sameItem(entry)
            try harness.store.stageCoffeeChange(of: same, to: try harness.store.sameItem(otherBean))
        }
        let result = await harness.engine.drain()

        XCTAssertEqual(result, .idle)
        let path = "/shelf/\(StoreFixtures.shelfEntryID)"
        let puts = requests(harness.server, "PUT", path)
        XCTAssertEqual(try puts.map { request in try object(of: request)["finished_date"] as? String }, ["2026-12-17", "2026-12-17"])
        XCTAssertEqual(try puts.map { request in try object(of: request)["bean_id"] as? String }, [otherID, StoreFixtures.beanID])
        XCTAssertEqual(entry.bean?.localID, oldBean.localID)
        XCTAssertEqual(entry.syncIssue, .beanChangeReverted)
        XCTAssertEqual(entry.finishedDateRaw, "2026-12-17")
        XCTAssertEqual(backend.shelfEntries[StoreFixtures.shelfEntryID]?.finishedDate, try StoreFixtures.day("2026-12-17"))
    }

    // MARK: - The pull

    private func pull(_ store: AccountStore, _ server: FakeSyncServer) async throws -> PullReport {
        let result = await Puller(store: store, client: server.client()).pull()
        guard case .completed(let report) = result else {
            XCTFail("pull did not complete: \(result)")
            throw URLError(.unknown)
        }
        return report
    }

    func testThePullTakesTheServersDayForAFinishedBag() async throws {
        let store = try AccountStore.inMemory()
        let server = try FakeSyncServer()
        server.backend.seed(bean: try StoreFixtures.bean())
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        // Synced, finished here on the 17th.
        entry.finished = true
        entry.finishedDateRaw = "2026-12-17"
        try store.context.save()
        var values = try StoreFixtures.shelfEntryInput()
        values.finished = true
        values.finishedDate = try StoreFixtures.day("2026-12-15")
        server.backend.seed(shelfEntry: StoreFixtures.shelfEntryID, values)

        let report = try await pull(store, server)

        XCTAssertEqual(report.updated, 1)
        XCTAssertEqual(entry.finishedDateRaw, "2026-12-15", "the server's day is the last word written")
        XCTAssertTrue(try store.outboxOperations().isEmpty)
    }

    func testThePullOfAFinishedBagWithoutADayKeepsTheLocalDayAndCountsNoChange() async throws {
        let store = try AccountStore.inMemory()
        let server = try FakeSyncServer()
        server.backend.seed(bean: try StoreFixtures.bean())
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        entry.finished = true
        entry.finishedDateRaw = "2026-12-17"
        try store.context.save()
        var values = try StoreFixtures.shelfEntryInput()
        values.finished = true
        server.backend.seed(shelfEntry: StoreFixtures.shelfEntryID, values)

        let report = try await pull(store, server)

        XCTAssertEqual(report.updated, 0, "the missing day alone is no change, so the bag is not rewritten on every pull")
        XCTAssertEqual(entry.finishedDateRaw, "2026-12-17")
        XCTAssertTrue(try store.outboxOperations().isEmpty, "a pull queues nothing")
    }

    func testThePullOfAFinishedBagWithoutADayLeavesALocalBagWithoutOneAsItIs() async throws {
        let store = try AccountStore.inMemory()
        let server = try FakeSyncServer()
        server.backend.seed(bean: try StoreFixtures.bean())
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        var values = try StoreFixtures.shelfEntryInput()
        values.finished = true
        server.backend.seed(shelfEntry: StoreFixtures.shelfEntryID, values)

        let report = try await pull(store, server)

        XCTAssertEqual(report.updated, 1)
        XCTAssertTrue(entry.finished)
        XCTAssertNil(entry.finishedDateRaw, "absent stays absent: no day is made up")
    }

    func testThePullOfANewFinishedBagTakesItsDay() async throws {
        let store = try AccountStore.inMemory()
        let server = try FakeSyncServer()
        server.backend.seed(bean: try StoreFixtures.bean())
        var values = try StoreFixtures.shelfEntryInput()
        values.finished = true
        values.finishedDate = try StoreFixtures.day("2026-12-16")
        server.backend.seed(shelfEntry: StoreFixtures.shelfEntryID, values)

        let report = try await pull(store, server)

        XCTAssertEqual(report.inserted, 1)
        let entry = try XCTUnwrap(try store.context.fetch(FetchDescriptor<StoredShelfEntry>()).first)
        XCTAssertEqual(entry.finishedDateRaw, "2026-12-16")
    }

    func testThePullKeepsAPendingLocalDay() async throws {
        let store = try AccountStore.inMemory()
        let server = try FakeSyncServer()
        server.backend.seed(bean: try StoreFixtures.bean())
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        try store.setFinished(true, for: entry, now: evening, calendar: try berlin())
        var values = try StoreFixtures.shelfEntryInput()
        values.finished = true
        values.finishedDate = try StoreFixtures.day("2026-12-10")
        server.backend.seed(shelfEntry: StoreFixtures.shelfEntryID, values)

        _ = try await pull(store, server)

        XCTAssertEqual(entry.finishedDateRaw, "2026-12-17", "an unsent write on the device is the newer word")
        XCTAssertEqual(try queue(store), ["update shelf_entry"])
    }

    // MARK: - Two devices

    func testABagFinishedOnOneDeviceShowsItsDayOnTheOtherAndPuttingItBackClearsIt() async throws {
        let server = try FakeSyncServer()
        let phone = try makeHarness(server: server)
        let onPhone = try seedSyncedBag(phone)
        let tablet = try AccountStore.inMemory()
        let onTablet = try StoreFixtures.syncedShelfEntry(in: tablet)

        try phone.store.setFinished(true, for: onPhone, now: evening, calendar: try berlin())
        _ = await phone.engine.drain()
        _ = try await pull(tablet, server)

        XCTAssertTrue(onTablet.finished)
        XCTAssertEqual(onTablet.finishedDateRaw, "2026-12-17")
        XCTAssertEqual(onTablet.finishedDate, try StoreFixtures.day("2026-12-17"))

        // Put back on the tablet: the phone's day goes too.
        let tabletEngine = try makeHarness(store: tablet, server: server)
        try tablet.setFinished(false, for: onTablet, now: evening, calendar: try berlin())
        _ = await tabletEngine.engine.drain()
        _ = try await pull(phone.store, server)

        XCTAssertFalse(onPhone.finished)
        XCTAssertNil(onPhone.finishedDateRaw)
        XCTAssertNil(server.backend.shelfEntries[StoreFixtures.shelfEntryID]?.finishedDate)
    }

    func testTheSecondDevicesLaterFinishWinsOnBoth() async throws {
        let server = try FakeSyncServer()
        let phone = try makeHarness(server: server)
        let onPhone = try seedSyncedBag(phone)
        let tablet = try makeHarness(server: server)
        let onTablet = try StoreFixtures.syncedShelfEntry(in: tablet.store)

        // Finished on both, offline, on different days; the tablet's write reaches the server last.
        try phone.store.setFinished(true, for: onPhone, now: evening, calendar: try berlin())
        try tablet.store.setFinished(true, for: onTablet, now: evening.addingTimeInterval(-2 * 86_400), calendar: try berlin())
        _ = await phone.engine.drain()
        _ = await tablet.engine.drain()
        _ = try await pull(phone.store, server)
        _ = try await pull(tablet.store, server)

        XCTAssertEqual(server.backend.shelfEntries[StoreFixtures.shelfEntryID]?.finishedDate, try StoreFixtures.day("2026-12-15"))
        XCTAssertEqual(onPhone.finishedDateRaw, "2026-12-15", "last write wins, the day with it")
        XCTAssertEqual(onTablet.finishedDateRaw, "2026-12-15")
    }
}
