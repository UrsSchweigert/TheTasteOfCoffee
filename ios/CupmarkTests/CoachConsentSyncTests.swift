import SwiftData
import XCTest
@testable import Cupmark

/// The two coach consents in sync (ADR 0078 point 10 and its addendum of 2026-12-09 section 7): every profile write
/// carries each flag the person has set and leaves out one never set; the server keeps a flag a write leaves out; a pull
/// with no waiting edit takes each flag the server states and keeps the local value of one it leaves out; a waiting edit
/// keeps the local values; the check of a profile the server never confirmed merges each flag on its own, on only if
/// both sides say so and the other side's word when one side never set it. A withdrawal is a plain queued write.
@MainActor
final class CoachConsentSyncTests: XCTestCase {
    private struct Device {
        let store: AccountStore
        let engine: SyncEngine
        let puller: Puller
        let clock: TestClock
    }

    /// A device on `server`: its own in-memory store, engine and puller.
    private func device(on server: FakeSyncServer) throws -> Device {
        let store = try AccountStore.inMemory()
        let clock = TestClock()
        let tokens = FakeTokenProvider()
        let engine = SyncEngine(store: store, client: server.client(tokens: tokens), now: { clock.now }, jitter: { 1 }, sleep: { _ in })
        let puller = Puller(store: store, client: server.client(tokens: tokens))
        return Device(store: store, engine: engine, puller: puller, clock: clock)
    }

    private func serverProfile(aiCoach: Bool?, coachReview: Bool?, shelfStatistics: Bool? = nil) -> API.Profile {
        API.Profile(
            locale: VocabularyLanguage.fallback,
            consent: API.Consent(
                contributeToAggregates: false,
                aiCoach: aiCoach,
                coachReview: coachReview,
                contributeShelfStatistics: shelfStatistics
            ),
            entitlement: API.Entitlement(state: .free)
        )
    }

    /// A local profile in `state` with the given consents; a state other than synced has its operation queued.
    private func storeProfile(
        _ store: AccountStore,
        aiCoach: Bool?,
        coachReview: Bool?,
        shelfStatistics: Bool? = nil,
        state: SyncState = .synced
    ) throws {
        try store.writeAndSave {
            let profile = StoredProfile(localeID: VocabularyLanguage.fallback.rawValue, contributeToAggregates: false)
            profile.syncState = state
            profile.aiCoach = aiCoach
            profile.coachReview = coachReview
            profile.contributeShelfStatistics = shelfStatistics
            store.context.insert(profile)
            if state != .synced {
                try store.enqueueEdit(of: profile)
            }
        }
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

    /// The `ai_coach` and `coach_review` of each `PUT /profile` the server saw, in order (nil when the body had none).
    private func sent(_ server: FakeSyncServer) throws -> [[Bool?]] {
        try server.requests.filter { $0.method == "PUT" && $0.path == "/profile" }.map { request in
            let consent = try JSONDecoder().decode(API.ProfileInput.self, from: try XCTUnwrap(request.body)).consent
            return [consent.aiCoach, consent.coachReview]
        }
    }

    /// The two flags the server holds.
    private func held(_ server: FakeSyncServer) -> [Bool?] {
        [server.backend.storedProfile?.consent.aiCoach, server.backend.storedProfile?.consent.coachReview]
    }

    private func local(_ store: AccountStore) throws -> [Bool?] {
        let profile = try XCTUnwrap(try store.profile())
        return [profile.aiCoach, profile.coachReview]
    }

    // MARK: - The write

    func testEveryProfileWriteCarriesEachFlagThePersonSet() async throws {
        let server = try FakeSyncServer()
        server.backend.seed(profile: serverProfile(aiCoach: nil, coachReview: nil))
        let phone = try device(on: server)
        try storeProfile(phone.store, aiCoach: nil, coachReview: nil)

        // A write of the other values, by a person who never answered: both left out.
        try phone.store.setProfile(API.Profile(locale: VocabularyLanguage.fallback, consent: API.Consent(contributeToAggregates: true)))
        _ = await phone.engine.drain()
        try phone.store.setAICoachConsent(true)
        _ = await phone.engine.drain()
        try phone.store.setCoachReviewConsent(true)
        _ = await phone.engine.drain()
        // The aggregates consent changes again: both coach consents go with it, unchanged.
        try phone.store.setProfile(API.Profile(locale: VocabularyLanguage.fallback, consent: API.Consent(contributeToAggregates: false)))
        _ = await phone.engine.drain()

        XCTAssertEqual(try sent(server), [[nil, nil], [true, nil], [true, true], [true, true]])
        XCTAssertEqual(held(server), [true, true])
        XCTAssertEqual(try local(phone.store), [true, true])
        XCTAssertEqual(try phone.store.profile()?.syncState, .synced)
        XCTAssertTrue(try phone.store.outboxOperations().isEmpty)
    }

    func testTheFakeServerKeepsAFlagAWriteLeavesOut() async throws {
        // As the real server: an older build's write without the fields leaves them as they are (ADR 0078).
        let server = try FakeSyncServer()
        server.backend.seed(profile: serverProfile(aiCoach: true, coachReview: true))
        let client = server.client()

        let answer = try await client.putProfile(API.ProfileInput(locale: VocabularyLanguage.fallback, consent: API.Consent(contributeToAggregates: true)))

        XCTAssertEqual(answer.consent.aiCoach, true)
        XCTAssertEqual(answer.consent.coachReview, true)
        XCTAssertEqual(held(server), [true, true])
        XCTAssertEqual(answer.consent.contributeShelfStatistics, false, "unlike the shelf-statistics flag")
    }

    func testAWithdrawalIsSentAsAPlainWriteOfFalse() async throws {
        let server = try FakeSyncServer()
        server.backend.seed(profile: serverProfile(aiCoach: true, coachReview: true))
        let phone = try device(on: server)
        try await pull(phone)
        XCTAssertEqual(try local(phone.store), [true, true])

        try phone.store.setCoachReviewConsent(false)
        XCTAssertEqual(try phone.store.outboxOperations().count, 1)
        _ = await phone.engine.drain()
        try phone.store.setAICoachConsent(false)
        _ = await phone.engine.drain()

        XCTAssertEqual(try sent(server), [[true, false], [false, false]])
        XCTAssertEqual(held(server), [false, false])
        XCTAssertEqual(try local(phone.store), [false, false])
        XCTAssertTrue(try phone.store.outboxOperations().isEmpty)
    }

    func testAFailedWithdrawalIsRetriedAndIsWhatTheServerEndsWith() async throws {
        let server = try FakeSyncServer()
        server.backend.seed(profile: serverProfile(aiCoach: true, coachReview: nil))
        let failedOnce = LockedFlag()
        server.backend.setOverride { request in
            request.method == "PUT" && failedOnce.setIfUnset() ? StubResponse(status: 503) : nil
        }
        let phone = try device(on: server)
        try await pull(phone)

        try phone.store.setAICoachConsent(false)
        var result = await phone.engine.drain()
        XCTAssertEqual(result, .waiting(until: phone.clock.now.addingTimeInterval(2)))
        XCTAssertEqual(try phone.store.profile()?.aiCoach, false, "a failure keeps the person's choice")
        XCTAssertEqual(held(server), [true, nil])
        phone.clock.advance(2)
        result = await phone.engine.drain()

        XCTAssertEqual(result, .idle)
        XCTAssertEqual(try sent(server), [[false, nil], [false, nil]])
        XCTAssertEqual(held(server), [false, nil])
        XCTAssertTrue(try phone.store.outboxOperations().isEmpty)
    }

    func testADeviceThatNeverSetTheFlagsLeavesTheServersYesAlone() async throws {
        // A device that has not pulled since another device said yes: its write of other values says nothing about
        // the coach, so the review stays on and its records stay.
        let server = try FakeSyncServer()
        server.backend.seed(profile: serverProfile(aiCoach: true, coachReview: true))
        let stale = try device(on: server)
        try storeProfile(stale.store, aiCoach: nil, coachReview: nil)

        try stale.store.setProfile(API.Profile(locale: VocabularyLanguage.fallback, consent: API.Consent(contributeToAggregates: true)))
        _ = await stale.engine.drain()

        XCTAssertEqual(try sent(server), [[nil, nil]])
        XCTAssertEqual(held(server), [true, true])
        XCTAssertEqual(try local(stale.store), [true, true], "the answer brings the server's values")
    }

    func testTheWritesAnswerIsAdopted() async throws {
        // The server answers what it holds; the answer of the last write is taken, both ways.
        let server = try FakeSyncServer()
        server.backend.seed(profile: serverProfile(aiCoach: nil, coachReview: nil))
        server.backend.setOverride { request in
            guard request.method == "PUT" else {
                return nil
            }
            let answer = API.Profile(
                locale: VocabularyLanguage.fallback,
                consent: API.Consent(contributeToAggregates: false, aiCoach: true, coachReview: false)
            )
            return StubResponse(status: 200, body: try JSONEncoder().encode(answer))
        }
        let phone = try device(on: server)
        try storeProfile(phone.store, aiCoach: nil, coachReview: true, state: .pendingUpdate)

        _ = await phone.engine.drain()

        XCTAssertEqual(try local(phone.store), [true, false])
        XCTAssertEqual(try phone.store.profile()?.syncState, .synced)
    }

    // MARK: - The pull and a second device

    func testASecondDeviceShowsTheSameValuesByPull() async throws {
        let server = try FakeSyncServer()
        server.backend.seed(profile: serverProfile(aiCoach: nil, coachReview: nil))
        let phone = try device(on: server)
        let tablet = try device(on: server)
        try storeProfile(phone.store, aiCoach: nil, coachReview: nil)
        try storeProfile(tablet.store, aiCoach: nil, coachReview: nil)

        try phone.store.setAICoachConsent(true)
        try phone.store.setCoachReviewConsent(true)
        _ = await phone.engine.drain()
        var report = try await pull(tablet)
        XCTAssertEqual(try local(tablet.store), [true, true])
        XCTAssertEqual(report.updated, 1)
        XCTAssertTrue(try tablet.store.outboxOperations().isEmpty, "a pull queues no write")

        try phone.store.setCoachReviewConsent(false)
        _ = await phone.engine.drain()
        report = try await pull(tablet)
        XCTAssertEqual(try local(tablet.store), [true, false], "a withdrawal arrives too")
        XCTAssertEqual(report.updated, 1)

        report = try await pull(tablet)
        XCTAssertEqual(report.updated, 0, "nothing changes on a pull of the same values")
    }

    func testASecondDeviceWithoutAProfileTakesTheServersValues() async throws {
        let server = try FakeSyncServer()
        server.backend.seed(profile: serverProfile(aiCoach: true, coachReview: false))
        let tablet = try device(on: server)

        try await pull(tablet)

        XCTAssertEqual(try local(tablet.store), [true, false])
        XCTAssertEqual(try tablet.store.profile()?.syncState, .synced)
    }

    func testThePullKeepsALocalValueTheServerLeavesOut() async throws {
        let server = try FakeSyncServer()
        server.backend.seed(profile: serverProfile(aiCoach: nil, coachReview: nil))
        let phone = try device(on: server)
        try storeProfile(phone.store, aiCoach: true, coachReview: true)

        var report = try await pull(phone)
        XCTAssertEqual(try local(phone.store), [true, true], "a server without the fields says nothing")
        XCTAssertEqual(report.updated, 0)

        server.backend.seed(profile: serverProfile(aiCoach: false, coachReview: nil))
        report = try await pull(phone)
        XCTAssertEqual(try local(phone.store), [false, true], "the server's false, with no waiting edit, wins for that flag")
        XCTAssertEqual(report.updated, 1)
        XCTAssertTrue(try phone.store.outboxOperations().isEmpty)
    }

    func testAWaitingEditKeepsTheLocalValuesAndSendsThem() async throws {
        let server = try FakeSyncServer()
        server.backend.seed(profile: serverProfile(aiCoach: true, coachReview: true))
        let phone = try device(on: server)
        try storeProfile(phone.store, aiCoach: true, coachReview: true)
        try phone.store.setCoachReviewConsent(false)

        let report = try await pull(phone)
        XCTAssertEqual(report.keptPending, 1)
        XCTAssertEqual(try local(phone.store), [true, false], "a waiting withdrawal is not undone by the server's true")

        _ = await phone.engine.drain()
        XCTAssertEqual(try sent(server), [[true, false]])
        XCTAssertEqual(held(server), [true, false])
    }

    // MARK: - A profile the server never confirmed

    func testTheMergeIsOnOnlyIfBothSaySoAndTakesTheOtherSidesWordWhenOneHasNone() {
        XCTAssertEqual(SyncEngine.mergedOptIn(local: true, server: true), true)
        XCTAssertEqual(SyncEngine.mergedOptIn(local: true, server: false), false)
        XCTAssertEqual(SyncEngine.mergedOptIn(local: false, server: true), false)
        XCTAssertEqual(SyncEngine.mergedOptIn(local: false, server: false), false)
        XCTAssertEqual(SyncEngine.mergedOptIn(local: nil, server: true), true)
        XCTAssertEqual(SyncEngine.mergedOptIn(local: nil, server: false), false)
        XCTAssertEqual(SyncEngine.mergedOptIn(local: true, server: nil), true)
        XCTAssertEqual(SyncEngine.mergedOptIn(local: false, server: nil), false)
        XCTAssertNil(SyncEngine.mergedOptIn(local: nil, server: nil))
    }

    func testAnUnconfirmedProfileThatNeverAnsweredAdoptsTheServersValuesAndSendsNothing() async throws {
        let server = try FakeSyncServer()
        server.backend.seed(profile: serverProfile(aiCoach: true, coachReview: true))
        let phone = try device(on: server)
        try storeProfile(phone.store, aiCoach: nil, coachReview: nil, state: .pendingCreate)

        _ = await phone.engine.drain()

        XCTAssertEqual(server.log, ["GET /profile"])
        XCTAssertEqual(try local(phone.store), [true, true])
        XCTAssertEqual(try phone.store.profile()?.syncState, .synced)
        XCTAssertTrue(try phone.store.outboxOperations().isEmpty)
    }

    func testAnUnconfirmedProfileSendsItsYesToAServerWithout() async throws {
        let server = try FakeSyncServer()
        server.backend.seed(profile: serverProfile(aiCoach: nil, coachReview: nil))
        let phone = try device(on: server)
        try storeProfile(phone.store, aiCoach: true, coachReview: nil, state: .pendingCreate)

        _ = await phone.engine.drain()

        XCTAssertEqual(server.log, ["GET /profile", "PUT /profile"])
        XCTAssertEqual(try sent(server), [[true, nil]])
        XCTAssertEqual(held(server), [true, nil])
    }

    func testAnUnconfirmedProfileMeetingTheServersNoEndsOffAndSendsNothing() async throws {
        let server = try FakeSyncServer()
        server.backend.seed(profile: serverProfile(aiCoach: false, coachReview: false))
        let phone = try device(on: server)
        try storeProfile(phone.store, aiCoach: true, coachReview: true, state: .pendingCreate)

        _ = await phone.engine.drain()

        XCTAssertEqual(server.log, ["GET /profile"])
        XCTAssertEqual(try local(phone.store), [false, false])
        XCTAssertEqual(held(server), [false, false])
    }

    func testAnUnconfirmedProfileKeepsItsNoAgainstTheServersYesAndSendsIt() async throws {
        let server = try FakeSyncServer()
        server.backend.seed(profile: serverProfile(aiCoach: true, coachReview: true))
        let phone = try device(on: server)
        try storeProfile(phone.store, aiCoach: nil, coachReview: false, state: .pendingCreate)

        _ = await phone.engine.drain()

        XCTAssertEqual(server.log, ["GET /profile", "PUT /profile"])
        XCTAssertEqual(try sent(server), [[true, false]], "the flag never set takes the server's yes, the local no stays")
        XCTAssertEqual(held(server), [true, false])
        XCTAssertEqual(try local(phone.store), [true, false])
    }

    func testTheMergeOfTheCoachConsentsLeavesTheShelfStatisticsMergeAsItWas() async throws {
        let server = try FakeSyncServer()
        server.backend.seed(profile: serverProfile(aiCoach: nil, coachReview: true, shelfStatistics: true))
        let phone = try device(on: server)
        try storeProfile(phone.store, aiCoach: nil, coachReview: nil, shelfStatistics: false, state: .pendingCreate)

        _ = await phone.engine.drain()

        XCTAssertEqual(server.log, ["GET /profile", "PUT /profile"])
        XCTAssertEqual(try sent(server), [[nil, true]])
        XCTAssertEqual(server.backend.storedProfile?.consent.contributeShelfStatistics, false)
        XCTAssertEqual(try phone.store.profile()?.contributeShelfStatistics, false)
        XCTAssertEqual(try phone.store.profile()?.coachReview, true)
    }

    // MARK: - The Debug UI profile stub

    #if DEBUG
    private func stubPut(aiCoach: Bool?, coachReview: Bool?, arguments: [String]) throws -> API.Profile {
        let body = try JSONEncoder().encode(API.ProfileInput(
            locale: VocabularyLanguage.current,
            consent: API.Consent(contributeToAggregates: false, aiCoach: aiCoach, coachReview: coachReview)
        ))
        let answer = try XCTUnwrap(UITestSharingNetwork.answer(method: "PUT", path: "/profile", body: { body }, arguments: arguments))
        XCTAssertEqual(answer.status, 200)
        return try JSONDecoder().decode(API.Profile.self, from: answer.body)
    }

    func testTheUIStubKeepsTheFlagsItIsSentAndLeavesThemOutUntilOneIsSent() throws {
        UITestSharingNetwork.reset()
        defer { UITestSharingNetwork.reset() }
        let arguments = [UITestSharingNetwork.argument, "existing"]
        let first = try XCTUnwrap(UITestSharingNetwork.answer(method: "GET", path: "/profile", body: { nil }, arguments: arguments))
        let initial = try JSONDecoder().decode(API.Profile.self, from: first.body)
        XCTAssertNil(initial.consent.aiCoach)
        XCTAssertNil(initial.consent.coachReview)

        var answer = try stubPut(aiCoach: nil, coachReview: nil, arguments: arguments)
        XCTAssertEqual([answer.consent.aiCoach, answer.consent.coachReview], [nil, nil], "omitted: still left out")
        answer = try stubPut(aiCoach: true, coachReview: true, arguments: arguments)
        XCTAssertEqual([answer.consent.aiCoach, answer.consent.coachReview], [true, true])
        answer = try stubPut(aiCoach: nil, coachReview: nil, arguments: arguments)
        XCTAssertEqual([answer.consent.aiCoach, answer.consent.coachReview], [true, true], "omitted: kept, as the server does")
        answer = try stubPut(aiCoach: true, coachReview: false, arguments: arguments)
        XCTAssertEqual([answer.consent.aiCoach, answer.consent.coachReview], [true, false])
    }
    #endif
}

/// One flag set once across threads.
private final class LockedFlag: @unchecked Sendable {
    private let lock = NSLock()
    private var isSet = false

    /// True on the first call only.
    func setIfUnset() -> Bool {
        lock.withLock {
            defer { isSet = true }
            return !isSet
        }
    }
}
