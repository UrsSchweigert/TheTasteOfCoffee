import SwiftData
import XCTest
@testable import Cupmark

/// The coach consent in sync (ADR 0078 point 10): every profile write carries the flag once the person has set it and
/// leaves it out while never set; the server keeps a flag a write leaves out; a pull with no waiting edit takes the flag
/// the server states and keeps the local value when it leaves it out; a waiting edit keeps the local value; the check
/// of a profile the server never confirmed merges it, on only if both sides say so and the other side's word when one
/// side never set it. A withdrawal is a plain queued write.
///
/// The session-review consent is gone (ADR 0117 "The old review" point 3): no `PUT /profile` carries
/// `coach_review`, also not a write an older build queued while it stored a value, and neither a pull, a write's answer
/// nor the check reads it; the stored `coachReview` stays in the schema, untouched.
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

    /// The raw JSON of each `PUT /profile` the server saw, in order.
    private func rawBodies(_ server: FakeSyncServer) throws -> [String] {
        try server.requests.filter { $0.method == "PUT" && $0.path == "/profile" }.map { request in
            String(decoding: try XCTUnwrap(request.body), as: UTF8.self)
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

    func testEveryProfileWriteCarriesTheCoachConsentOnceSetAndNeverTheReview() async throws {
        let server = try FakeSyncServer()
        server.backend.seed(profile: serverProfile(aiCoach: nil, coachReview: nil))
        let phone = try device(on: server)
        try storeProfile(phone.store, aiCoach: nil, coachReview: nil)

        // A write of the other values, by a person who never answered: the flag is left out.
        try phone.store.setProfile(API.Profile(locale: VocabularyLanguage.fallback, consent: API.Consent(contributeToAggregates: true)))
        _ = await phone.engine.drain()
        try phone.store.setAICoachConsent(true)
        _ = await phone.engine.drain()
        // The aggregates consent changes again: the coach consent goes with it, unchanged.
        try phone.store.setProfile(API.Profile(locale: VocabularyLanguage.fallback, consent: API.Consent(contributeToAggregates: false)))
        _ = await phone.engine.drain()

        XCTAssertEqual(try sent(server), [[nil, nil], [true, nil], [true, nil]])
        XCTAssertEqual(try rawBodies(server).filter { $0.contains("coach_review") }, [])
        XCTAssertEqual(held(server), [true, nil])
        XCTAssertEqual(try local(phone.store), [true, nil])
        XCTAssertEqual(try phone.store.profile()?.syncState, .synced)
        XCTAssertTrue(try phone.store.outboxOperations().isEmpty)
    }

    func testAWriteQueuedByAnOlderBuildThatStoredTheReviewGoesOutWithoutIt() async throws {
        // An older build stored the review as true and queued a write, which may even have gone out once without an
        // answer before the update. The body is built from the stored values when it is sent: no `coach_review`.
        let server = try FakeSyncServer()
        server.backend.seed(profile: serverProfile(aiCoach: true, coachReview: true))
        let phone = try device(on: server)
        try storeProfile(phone.store, aiCoach: true, coachReview: true, state: .pendingUpdate)
        try phone.store.writeAndSave {
            let operation = try XCTUnwrap(try phone.store.outboxOperations().first)
            operation.attemptCount = 1
            operation.sentWithoutAnswer = true
        }

        _ = await phone.engine.drain()

        XCTAssertEqual(try sent(server), [[true, nil]])
        XCTAssertEqual(try rawBodies(server).filter { $0.contains("coach_review") }, [])
        XCTAssertEqual(try local(phone.store), [true, true], "the stored value is left alone, unused")
        XCTAssertEqual(try phone.store.profile()?.syncState, .synced)
        XCTAssertTrue(try phone.store.outboxOperations().isEmpty)
    }

    func testAnUnconfirmedProfileOfAnOlderBuildIsSentWithoutTheReviewToAServerWithNone() async throws {
        let server = try FakeSyncServer()
        let phone = try device(on: server)
        try storeProfile(phone.store, aiCoach: false, coachReview: true, state: .pendingCreate)

        _ = await phone.engine.drain()

        XCTAssertEqual(server.log, ["GET /profile", "PUT /profile"])
        XCTAssertEqual(try sent(server), [[false, nil]])
        XCTAssertEqual(try rawBodies(server).filter { $0.contains("coach_review") }, [])
        XCTAssertEqual(held(server), [false, nil])
        XCTAssertTrue(try phone.store.outboxOperations().isEmpty)
    }

    func testTheFakeServerKeepsAFlagAWriteLeavesOut() async throws {
        // As the real server: an older build's write without the fields leaves them as they are (ADR 0078).
        let server = try FakeSyncServer()
        server.backend.seed(profile: serverProfile(aiCoach: true, coachReview: true))
        let client = server.client()

        let answer = try await client.putProfile(API.ProfileInput(locale: VocabularyLanguage.fallback, consent: API.Consent(contributeToAggregates: true)))

        XCTAssertEqual(answer.consent.aiCoach, true)
        XCTAssertEqual(held(server), [true, true])
        XCTAssertEqual(answer.consent.contributeShelfStatistics, false, "unlike the shelf-statistics flag")
    }

    func testAWithdrawalIsSentAsAPlainWriteOfFalse() async throws {
        let server = try FakeSyncServer()
        server.backend.seed(profile: serverProfile(aiCoach: true, coachReview: true))
        let phone = try device(on: server)
        try await pull(phone)
        XCTAssertEqual(try local(phone.store), [true, nil], "the server's review value is not read")

        try phone.store.setAICoachConsent(false)
        XCTAssertEqual(try phone.store.outboxOperations().count, 1)
        _ = await phone.engine.drain()

        XCTAssertEqual(try sent(server), [[false, nil]])
        XCTAssertEqual(server.backend.storedProfile?.consent.aiCoach, false)
        XCTAssertEqual(try local(phone.store), [false, nil])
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

    func testADeviceThatNeverSetTheFlagLeavesTheServersYesAlone() async throws {
        // A device that has not pulled since another device said yes: its write of other values says nothing about
        // the coach, so the consent stays on.
        let server = try FakeSyncServer()
        server.backend.seed(profile: serverProfile(aiCoach: true, coachReview: true))
        let stale = try device(on: server)
        try storeProfile(stale.store, aiCoach: nil, coachReview: nil)

        try stale.store.setProfile(API.Profile(locale: VocabularyLanguage.fallback, consent: API.Consent(contributeToAggregates: true)))
        _ = await stale.engine.drain()

        XCTAssertEqual(try sent(server), [[nil, nil]])
        XCTAssertEqual(server.backend.storedProfile?.consent.aiCoach, true)
        XCTAssertEqual(try local(stale.store), [true, nil], "the answer brings the server's coach consent, not its review value")
    }

    func testTheWritesAnswerIsAdoptedForTheCoachConsentOnly() async throws {
        // The server answers what it holds; the answer of the last write is taken for the coach consent, both ways.
        // Its `coach_review` is not read: the stored value stays as it was.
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

        XCTAssertEqual(try local(phone.store), [true, true])
        XCTAssertEqual(try phone.store.profile()?.syncState, .synced)
    }

    // MARK: - The pull and a second device

    func testASecondDeviceShowsTheSameValueByPull() async throws {
        let server = try FakeSyncServer()
        server.backend.seed(profile: serverProfile(aiCoach: nil, coachReview: nil))
        let phone = try device(on: server)
        let tablet = try device(on: server)
        try storeProfile(phone.store, aiCoach: nil, coachReview: nil)
        try storeProfile(tablet.store, aiCoach: nil, coachReview: nil)

        try phone.store.setAICoachConsent(true)
        _ = await phone.engine.drain()
        var report = try await pull(tablet)
        XCTAssertEqual(try local(tablet.store), [true, nil])
        XCTAssertEqual(report.updated, 1)
        XCTAssertTrue(try tablet.store.outboxOperations().isEmpty, "a pull queues no write")

        try phone.store.setAICoachConsent(false)
        _ = await phone.engine.drain()
        report = try await pull(tablet)
        XCTAssertEqual(try local(tablet.store), [false, nil], "a withdrawal arrives too")
        XCTAssertEqual(report.updated, 1)

        report = try await pull(tablet)
        XCTAssertEqual(report.updated, 0, "nothing changes on a pull of the same values")
    }

    func testASecondDeviceWithoutAProfileTakesTheServersCoachConsentButNotItsReview() async throws {
        let server = try FakeSyncServer()
        server.backend.seed(profile: serverProfile(aiCoach: true, coachReview: false))
        let tablet = try device(on: server)

        try await pull(tablet)

        XCTAssertEqual(try local(tablet.store), [true, nil])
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

    func testThePullIgnoresTheServersReviewValue() async throws {
        let server = try FakeSyncServer()
        server.backend.seed(profile: serverProfile(aiCoach: true, coachReview: false))
        let phone = try device(on: server)
        try storeProfile(phone.store, aiCoach: true, coachReview: true)

        var report = try await pull(phone)
        XCTAssertEqual(try local(phone.store), [true, true], "a different review value changes nothing")
        XCTAssertEqual(report.updated, 0)

        server.backend.seed(profile: serverProfile(aiCoach: true, coachReview: true))
        try phone.store.writeAndSave {
            try XCTUnwrap(try phone.store.profile()).coachReview = nil
        }
        report = try await pull(phone)
        XCTAssertEqual(try local(phone.store), [true, nil], "nor does a review value the device never had")
        XCTAssertEqual(report.updated, 0)
        XCTAssertTrue(try phone.store.outboxOperations().isEmpty)
    }

    func testAWaitingEditKeepsTheLocalValueAndSendsIt() async throws {
        let server = try FakeSyncServer()
        server.backend.seed(profile: serverProfile(aiCoach: true, coachReview: true))
        let phone = try device(on: server)
        try storeProfile(phone.store, aiCoach: true, coachReview: true)
        try phone.store.setAICoachConsent(false)

        let report = try await pull(phone)
        XCTAssertEqual(report.keptPending, 1)
        XCTAssertEqual(try local(phone.store), [false, true], "a waiting withdrawal is not undone by the server's true")

        _ = await phone.engine.drain()
        XCTAssertEqual(try sent(server), [[false, nil]])
        XCTAssertEqual(server.backend.storedProfile?.consent.aiCoach, false)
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

    func testAnUnconfirmedProfileThatNeverAnsweredAdoptsTheServersCoachConsentAndSendsNothing() async throws {
        let server = try FakeSyncServer()
        server.backend.seed(profile: serverProfile(aiCoach: true, coachReview: true))
        let phone = try device(on: server)
        try storeProfile(phone.store, aiCoach: nil, coachReview: nil, state: .pendingCreate)

        _ = await phone.engine.drain()

        XCTAssertEqual(server.log, ["GET /profile"])
        XCTAssertEqual(try local(phone.store), [true, nil])
        XCTAssertEqual(try phone.store.profile()?.syncState, .synced)
        XCTAssertTrue(try phone.store.outboxOperations().isEmpty)
    }

    func testAnUnconfirmedProfileWhoseOnlyDifferenceIsTheReviewSendsNothing() async throws {
        let server = try FakeSyncServer()
        server.backend.seed(profile: serverProfile(aiCoach: true, coachReview: false))
        let phone = try device(on: server)
        try storeProfile(phone.store, aiCoach: true, coachReview: true, state: .pendingCreate)

        _ = await phone.engine.drain()

        XCTAssertEqual(server.log, ["GET /profile"])
        XCTAssertEqual(try local(phone.store), [true, true], "the stored review value is left alone")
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
        XCTAssertEqual(try local(phone.store), [false, true])
        XCTAssertEqual(held(server), [false, false])
    }

    func testAnUnconfirmedProfileKeepsItsNoAgainstTheServersYesAndSendsIt() async throws {
        let server = try FakeSyncServer()
        server.backend.seed(profile: serverProfile(aiCoach: true, coachReview: true))
        let phone = try device(on: server)
        try storeProfile(phone.store, aiCoach: false, coachReview: true, state: .pendingCreate)

        _ = await phone.engine.drain()

        XCTAssertEqual(server.log, ["GET /profile", "PUT /profile"])
        XCTAssertEqual(try sent(server), [[false, nil]], "the local no stays and goes out, without the review")
        XCTAssertEqual(server.backend.storedProfile?.consent.aiCoach, false)
        XCTAssertEqual(try local(phone.store), [false, true])
    }

    func testTheMergeOfTheCoachConsentLeavesTheShelfStatisticsMergeAsItWas() async throws {
        let server = try FakeSyncServer()
        server.backend.seed(profile: serverProfile(aiCoach: nil, coachReview: true, shelfStatistics: true))
        let phone = try device(on: server)
        try storeProfile(phone.store, aiCoach: nil, coachReview: nil, shelfStatistics: false, state: .pendingCreate)

        _ = await phone.engine.drain()

        XCTAssertEqual(server.log, ["GET /profile", "PUT /profile"])
        XCTAssertEqual(try sent(server), [[nil, nil]])
        XCTAssertEqual(server.backend.storedProfile?.consent.contributeShelfStatistics, false)
        XCTAssertEqual(try phone.store.profile()?.contributeShelfStatistics, false)
        XCTAssertNil(try phone.store.profile()?.coachReview, "the server's review value is not taken")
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
