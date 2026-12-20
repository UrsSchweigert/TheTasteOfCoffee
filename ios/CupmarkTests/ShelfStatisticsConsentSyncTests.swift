import SwiftData
import XCTest
@testable import Cupmark

/// The shelf-statistics consent in sync (ADR 0086 point 4, ADR 0025 addendum 2026-12-18): every profile write carries
/// its current value, false when none was set, because the server stores a write without it as false; a pull with no
/// waiting edit takes the server's true or false and keeps the local value when the server has none; a waiting edit
/// keeps the local value; the check of a profile the server never confirmed is on only if both sides say so. A failed
/// write is retried as every profile write, with the value current when it is sent.
@MainActor
final class ShelfStatisticsConsentSyncTests: XCTestCase {
    private struct Device {
        let store: AccountStore
        let engine: SyncEngine
        let puller: Puller
        let clock: TestClock
    }

    private var folders: [URL] = []

    override func tearDown() async throws {
        for folder in folders {
            try? FileManager.default.removeItem(at: folder)
        }
        folders = []
        // No super call: XCTest's own async tearDown only reports success, and calling it from the main actor would
        // send `self` off it, which Swift 6.1 rejects.
    }

    /// A device on `server`: its own store (in memory unless one is given), engine and puller.
    private func device(on server: FakeSyncServer, store: AccountStore? = nil) throws -> Device {
        let store = try store ?? AccountStore.inMemory()
        let clock = TestClock()
        let tokens = FakeTokenProvider()
        let engine = SyncEngine(store: store, client: server.client(tokens: tokens), now: { clock.now }, jitter: { 1 }, sleep: { _ in })
        let puller = Puller(store: store, client: server.client(tokens: tokens))
        return Device(store: store, engine: engine, puller: puller, clock: clock)
    }

    private func serverProfile(aggregates: Bool = false, shelfStatistics: Bool?) -> API.Profile {
        API.Profile(
            locale: VocabularyLanguage.fallback,
            consent: API.Consent(contributeToAggregates: aggregates, contributeShelfStatistics: shelfStatistics),
            entitlement: API.Entitlement(state: .free)
        )
    }

    /// A local profile in `state` with the given consent; a state other than synced has its operation queued.
    private func storeProfile(_ store: AccountStore, shelfStatistics: Bool?, aggregates: Bool = false, state: SyncState = .synced) throws {
        try store.writeAndSave {
            let profile = StoredProfile(localeID: VocabularyLanguage.fallback.rawValue, contributeToAggregates: aggregates)
            profile.syncState = state
            profile.contributeShelfStatistics = shelfStatistics
            store.context.insert(profile)
            if state != .synced {
                try store.enqueueEdit(of: profile)
            }
        }
    }

    /// The person's own change, as the consent screen will make it: a local edit that is queued.
    private func setConsent(_ store: AccountStore, _ value: Bool) throws {
        let profile = try XCTUnwrap(try store.profile())
        try store.update(profile) { $0.isContributingShelfStatistics = value }
    }

    @discardableResult
    private func pull(_ device: Device, file: StaticString = #filePath, line: UInt = #line) async throws -> PullReport {
        let result = await device.puller.pull()
        guard case .completed(let report) = result else {
            XCTFail("pull did not complete: \(result)", file: file, line: line)
            throw CancellationError()
        }
        return report
    }

    /// The `contribute_shelf_statistics` of each `PUT /profile` the server saw, in order (nil when the body had none).
    private func sentValues(_ server: FakeSyncServer) throws -> [Bool?] {
        try server.requests.filter { $0.method == "PUT" && $0.path == "/profile" }.map { request in
            try JSONDecoder().decode(API.ProfileInput.self, from: try XCTUnwrap(request.body)).consent.contributeShelfStatistics
        }
    }

    /// The value the server holds.
    private func storedOnServer(_ server: FakeSyncServer) -> Bool? {
        server.backend.storedProfile?.consent.contributeShelfStatistics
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

    // MARK: - The write

    func testEveryProfileWriteCarriesTheCurrentValue() async throws {
        let server = try FakeSyncServer()
        server.backend.seed(profile: serverProfile(shelfStatistics: nil))
        let phone = try device(on: server)
        try storeProfile(phone.store, shelfStatistics: nil)

        // A write of the other values, by a person who never answered: false, so nothing is set on the server.
        try phone.store.setProfile(API.Profile(locale: VocabularyLanguage.fallback, consent: API.Consent(contributeToAggregates: true)))
        _ = await phone.engine.drain()
        try setConsent(phone.store, true)
        _ = await phone.engine.drain()
        // The aggregates consent changes again: the shelf consent goes with it, unchanged, so the server keeps it.
        try phone.store.setProfile(API.Profile(locale: VocabularyLanguage.fallback, consent: API.Consent(contributeToAggregates: false)))
        _ = await phone.engine.drain()
        XCTAssertEqual(storedOnServer(server), true)
        try setConsent(phone.store, false)
        _ = await phone.engine.drain()

        XCTAssertEqual(try sentValues(server), [false, true, true, false])
        XCTAssertEqual(storedOnServer(server), false)
        XCTAssertEqual(try phone.store.profile()?.contributeShelfStatistics, false)
        XCTAssertEqual(try phone.store.profile()?.contributeToAggregates, false)
        XCTAssertEqual(try phone.store.profile()?.syncState, .synced)
        XCTAssertTrue(try phone.store.outboxOperations().isEmpty)
    }

    func testTheFakeServerStoresAWriteWithoutTheFlagAsFalse() async throws {
        // As the real server: an older build's write without the field withdraws it (ADR 0086 point 4).
        let server = try FakeSyncServer()
        server.backend.seed(profile: serverProfile(shelfStatistics: true))
        let client = server.client()

        let answer = try await client.putProfile(API.ProfileInput(locale: VocabularyLanguage.fallback, consent: API.Consent(contributeToAggregates: true)))

        XCTAssertEqual(answer.consent.contributeShelfStatistics, false)
        XCTAssertEqual(storedOnServer(server), false)
    }

    // MARK: - A failed write

    func testAFailedWriteIsRetriedWithTheValueCurrentWhenItIsSent() async throws {
        let server = try FakeSyncServer()
        server.backend.seed(profile: serverProfile(shelfStatistics: nil))
        let puts = Counter()
        server.backend.setOverride { request in
            guard request.method == "PUT" else {
                return nil
            }
            switch puts.next() {
            case 0: return StubResponse(status: 503)
            case 1: throw URLError(.networkConnectionLost)
            default: return nil
            }
        }
        let phone = try device(on: server)
        try storeProfile(phone.store, shelfStatistics: nil)
        try setConsent(phone.store, true)

        var result = await phone.engine.drain()
        XCTAssertEqual(result, .waiting(until: phone.clock.now.addingTimeInterval(2)))
        XCTAssertEqual(try phone.store.profile()?.contributeShelfStatistics, true, "a failure keeps the person's choice")
        phone.clock.advance(2)
        result = await phone.engine.drain()
        XCTAssertEqual(result, .waiting(until: phone.clock.now.addingTimeInterval(4)))
        XCTAssertEqual(try phone.store.nextOutboxOperation()?.sentWithoutAnswer, true)
        phone.clock.advance(4)
        result = await phone.engine.drain()

        XCTAssertEqual(result, .idle)
        XCTAssertEqual(try sentValues(server), [true, true, true])
        XCTAssertEqual(storedOnServer(server), true)
        XCTAssertEqual(try phone.store.profile()?.syncState, .synced)
        XCTAssertTrue(try phone.store.outboxOperations().isEmpty)
    }

    func testAWithdrawalWhileAWriteWaitsIsWhatTheServerEndsWith() async throws {
        let server = try FakeSyncServer()
        server.backend.seed(profile: serverProfile(shelfStatistics: nil))
        let puts = Counter()
        server.backend.setOverride { request in
            request.method == "PUT" && puts.next() == 0 ? StubResponse(status: 503) : nil
        }
        let phone = try device(on: server)
        try storeProfile(phone.store, shelfStatistics: nil)
        try setConsent(phone.store, true)
        _ = await phone.engine.drain()

        try setConsent(phone.store, false)
        phone.clock.advance(2)
        let result = await phone.engine.drain()

        XCTAssertEqual(result, .idle)
        XCTAssertEqual(try sentValues(server).first, true)
        XCTAssertEqual(try sentValues(server).last, false)
        XCTAssertEqual(storedOnServer(server), false)
        XCTAssertEqual(try phone.store.profile()?.contributeShelfStatistics, false)
        XCTAssertTrue(try phone.store.outboxOperations().isEmpty)
    }

    func testAWriteWhoseAnswerWasLostIsSentAgainAfterARestart() async throws {
        let folder = FileManager.default.temporaryDirectory
            .appending(path: "ShelfStatisticsConsentSyncTests-\(UUID().uuidString)", directoryHint: .isDirectory)
        folders.append(folder)
        let account = StoreAccountID(stableID: "shelf-statistics-restart")
        do {
            let store = try AccountStore.open(for: account, in: folder)
            try storeProfile(store, shelfStatistics: nil)
            try setConsent(store, true)
            // Ended while the write was on its way.
            try store.writeAndSave {
                let operation = try XCTUnwrap(try store.nextOutboxOperation())
                operation.attemptCount = 1
                operation.sentWithoutAnswer = true
            }
        }

        let reopened = try AccountStore.open(for: account, in: folder)
        XCTAssertEqual(try reopened.profile()?.contributeShelfStatistics, true)
        XCTAssertEqual(try reopened.outboxOperations().count, 1)
        let server = try FakeSyncServer()
        server.backend.seed(profile: serverProfile(shelfStatistics: nil))
        let phone = try device(on: server, store: reopened)
        let result = await phone.engine.drain()

        XCTAssertEqual(result, .idle)
        XCTAssertEqual(try sentValues(server), [true])
        XCTAssertEqual(storedOnServer(server), true)
        XCTAssertEqual(try reopened.profile()?.syncState, .synced)
        XCTAssertTrue(try reopened.outboxOperations().isEmpty)
    }

    // MARK: - The pull and a second device

    func testASecondDeviceShowsTheSameValueByPull() async throws {
        let server = try FakeSyncServer()
        server.backend.seed(profile: serverProfile(shelfStatistics: nil))
        let phone = try device(on: server)
        let tablet = try device(on: server)
        try storeProfile(phone.store, shelfStatistics: nil)
        try storeProfile(tablet.store, shelfStatistics: nil)

        try setConsent(phone.store, true)
        _ = await phone.engine.drain()
        var report = try await pull(tablet)
        XCTAssertEqual(try tablet.store.profile()?.contributeShelfStatistics, true)
        XCTAssertEqual(report.updated, 1)
        XCTAssertTrue(try tablet.store.outboxOperations().isEmpty, "a pull queues no write")

        try setConsent(phone.store, false)
        _ = await phone.engine.drain()
        report = try await pull(tablet)
        XCTAssertEqual(try tablet.store.profile()?.contributeShelfStatistics, false, "a withdrawal arrives too")
        XCTAssertEqual(report.updated, 1)

        report = try await pull(tablet)
        XCTAssertEqual(report.updated, 0, "nothing changes on a pull of the same value")
    }

    func testASecondDeviceWithoutAProfileTakesTheServersValue() async throws {
        let server = try FakeSyncServer()
        server.backend.seed(profile: serverProfile(shelfStatistics: true))
        let tablet = try device(on: server)

        try await pull(tablet)

        XCTAssertEqual(try tablet.store.profile()?.contributeShelfStatistics, true)
        XCTAssertEqual(try tablet.store.profile()?.syncState, .synced)
    }

    func testADeviceThatHasNeverSeenTheFlagReadsFalse() async throws {
        // A server profile without the field (written before it existed), with the aggregates consent on.
        let server = try FakeSyncServer()
        server.backend.seed(profile: serverProfile(aggregates: true, shelfStatistics: nil))
        let fresh = try device(on: server)
        try await pull(fresh)
        let profile = try XCTUnwrap(try fresh.store.profile())
        XCTAssertNil(profile.contributeShelfStatistics)
        XCTAssertFalse(profile.isContributingShelfStatistics, "never taken from the aggregates consent")
        XCTAssertTrue(profile.contributeToAggregates)

        let older = try device(on: server)
        try storeProfile(older.store, shelfStatistics: nil, aggregates: true)
        let report = try await pull(older)
        XCTAssertNil(try older.store.profile()?.contributeShelfStatistics)
        XCTAssertEqual(report.updated, 0)

        // Its first write sends false, which the server now holds; the local value reads the same.
        try older.store.setProfile(API.Profile(locale: VocabularyLanguage.fallback, consent: API.Consent(contributeToAggregates: false)))
        _ = await older.engine.drain()
        XCTAssertEqual(try sentValues(server), [false])
        XCTAssertFalse(try XCTUnwrap(try older.store.profile()).isContributingShelfStatistics)
    }

    func testThePullTurnsALocalTrueOffOnlyWhenTheServerSaysFalse() async throws {
        let server = try FakeSyncServer()
        server.backend.seed(profile: serverProfile(shelfStatistics: nil))
        let phone = try device(on: server)
        try storeProfile(phone.store, shelfStatistics: true)

        var report = try await pull(phone)
        XCTAssertEqual(try phone.store.profile()?.contributeShelfStatistics, true, "a server without the field says nothing")
        XCTAssertEqual(report.updated, 0)

        server.backend.seed(profile: serverProfile(shelfStatistics: false))
        report = try await pull(phone)
        XCTAssertEqual(try phone.store.profile()?.contributeShelfStatistics, false, "the server's false, with no waiting edit, wins")
        XCTAssertEqual(report.updated, 1)
        XCTAssertTrue(try phone.store.outboxOperations().isEmpty)
    }

    func testAWaitingEditKeepsTheLocalValueAndSendsIt() async throws {
        let server = try FakeSyncServer()
        server.backend.seed(profile: serverProfile(shelfStatistics: false))
        let phone = try device(on: server)
        try storeProfile(phone.store, shelfStatistics: nil)
        try setConsent(phone.store, true)

        let report = try await pull(phone)
        XCTAssertEqual(report.keptPending, 1)
        XCTAssertEqual(try phone.store.profile()?.contributeShelfStatistics, true)

        _ = await phone.engine.drain()
        XCTAssertEqual(try sentValues(server), [true])
        XCTAssertEqual(storedOnServer(server), true)

        // And the other way: a waiting withdrawal is not undone by the server's true.
        try setConsent(phone.store, false)
        _ = try await pull(phone)
        XCTAssertEqual(try phone.store.profile()?.contributeShelfStatistics, false)
        _ = await phone.engine.drain()
        XCTAssertEqual(storedOnServer(server), false)
    }

    // MARK: - A profile the server never confirmed

    func testTheMergeIsOnOnlyIfBothSaySoAndTakesTheOtherSidesWordWhenOneHasNone() {
        XCTAssertEqual(SyncEngine.mergedShelfStatistics(local: true, server: true), true)
        XCTAssertEqual(SyncEngine.mergedShelfStatistics(local: true, server: false), false)
        XCTAssertEqual(SyncEngine.mergedShelfStatistics(local: false, server: true), false)
        XCTAssertEqual(SyncEngine.mergedShelfStatistics(local: false, server: false), false)
        XCTAssertEqual(SyncEngine.mergedShelfStatistics(local: nil, server: true), true)
        XCTAssertEqual(SyncEngine.mergedShelfStatistics(local: nil, server: false), false)
        XCTAssertEqual(SyncEngine.mergedShelfStatistics(local: true, server: nil), true)
        XCTAssertEqual(SyncEngine.mergedShelfStatistics(local: false, server: nil), false)
        XCTAssertNil(SyncEngine.mergedShelfStatistics(local: nil, server: nil))
    }

    func testAnUnconfirmedProfileThatNeverAnsweredAdoptsTheServersTrueAndSendsNothing() async throws {
        let server = try FakeSyncServer()
        server.backend.seed(profile: serverProfile(shelfStatistics: true))
        let phone = try device(on: server)
        try storeProfile(phone.store, shelfStatistics: nil, state: .pendingCreate)

        _ = await phone.engine.drain()

        XCTAssertEqual(server.log, ["GET /profile"])
        XCTAssertEqual(try phone.store.profile()?.contributeShelfStatistics, true)
        XCTAssertEqual(try phone.store.profile()?.syncState, .synced)
    }

    func testAnUnconfirmedProfileSendsItsTrueToAServerWithout() async throws {
        let server = try FakeSyncServer()
        server.backend.seed(profile: serverProfile(shelfStatistics: nil))
        let phone = try device(on: server)
        try storeProfile(phone.store, shelfStatistics: true, state: .pendingCreate)

        _ = await phone.engine.drain()

        XCTAssertEqual(server.log, ["GET /profile", "PUT /profile"])
        XCTAssertEqual(try sentValues(server), [true])
        XCTAssertEqual(storedOnServer(server), true)
    }

    func testAnUnconfirmedProfileMeetingTheServersNoEndsOffAndSendsNothing() async throws {
        let server = try FakeSyncServer()
        server.backend.seed(profile: serverProfile(shelfStatistics: false))
        let phone = try device(on: server)
        try storeProfile(phone.store, shelfStatistics: true, state: .pendingCreate)

        _ = await phone.engine.drain()

        XCTAssertEqual(server.log, ["GET /profile"])
        XCTAssertEqual(try phone.store.profile()?.contributeShelfStatistics, false)
        XCTAssertEqual(storedOnServer(server), false)
    }

    func testAnUnconfirmedProfileWhoseNoMeetsTheServersYesSendsTheNo() async throws {
        let server = try FakeSyncServer()
        server.backend.seed(profile: serverProfile(shelfStatistics: true))
        let phone = try device(on: server)
        try storeProfile(phone.store, shelfStatistics: false, state: .pendingCreate)

        _ = await phone.engine.drain()

        XCTAssertEqual(server.log, ["GET /profile", "PUT /profile"])
        XCTAssertEqual(try sentValues(server), [false])
        XCTAssertEqual(storedOnServer(server), false)
        XCTAssertEqual(try phone.store.profile()?.contributeShelfStatistics, false)
    }
}
