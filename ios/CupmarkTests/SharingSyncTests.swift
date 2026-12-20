import SwiftData
import XCTest
@testable import Cupmark

/// The sharing opt-out through the pull and the profile send (ADR 0102 points 2, 3, 4 and 8): when the field travels,
/// the lapse, the conflict rule, the 403 `entitlement_required` and the build and server switches.
@MainActor
final class SharingSyncTests: XCTestCase {
    private struct World {
        let store: AccountStore
        let server: FakeSyncServer
        let engine: SyncEngine
        let puller: Puller
        let sharing: SharingSyncState
    }

    /// A store, a fake server and an engine and a puller on one store, with the build switch `isSwitchOn`.
    private func makeWorld(isSwitchOn: Bool = true) throws -> World {
        let sharing = SharingSyncState(isSwitchOn: isSwitchOn)
        let store = try AccountStore.inMemory(sharing: sharing)
        let server = try FakeSyncServer()
        let tokens = FakeTokenProvider()
        let engine = SyncEngine(store: store, client: server.client(tokens: tokens), jitter: { 1 }, sleep: { _ in })
        let puller = Puller(store: store, client: server.client(tokens: tokens))
        return World(store: store, server: server, engine: engine, puller: puller, sharing: sharing)
    }

    /// The server's profile: the entitlement state and, unless nil, the computed `sharing` object.
    private func serverProfile(
        state: API.EntitlementState,
        sharing: API.Sharing?,
        optOut: Bool? = nil
    ) -> API.Profile {
        API.Profile(
            locale: VocabularyLanguage.fallback,
            consent: API.Consent(contributeToAggregates: false, sharingOptOut: optOut),
            entitlement: API.Entitlement(state: state),
            sharing: sharing
        )
    }

    private let subscribedSharing = API.Sharing(countsInAggregates: true, optOutAvailable: true)
    private let lapsedSharing = API.Sharing(countsInAggregates: true, optOutAvailable: false)

    /// A synced local profile with the given opt-out.
    private func storeProfile(_ store: AccountStore, optOut: Bool?, state: SyncState = .synced) throws {
        try store.writeAndSave {
            let profile = StoredProfile(localeID: VocabularyLanguage.fallback.rawValue, contributeToAggregates: false)
            profile.syncState = state
            profile.sharingOptOut = optOut
            store.context.insert(profile)
            if state != .synced {
                try store.enqueueEdit(of: profile)
            }
        }
    }

    private func pull(_ world: World, file: StaticString = #filePath, line: UInt = #line) async {
        let result = await world.puller.pull()
        guard case .completed = result else {
            return XCTFail("pull did not complete: \(result)", file: file, line: line)
        }
    }

    /// The `sharing_opt_out` of each `PUT /profile` the server saw, in order (nil when the body had none).
    private func sentOptOuts(_ server: FakeSyncServer) throws -> [Bool?] {
        try server.requests.filter { $0.method == "PUT" && $0.path == "/profile" }.map { request in
            let body = try XCTUnwrap(request.body)
            return try JSONDecoder().decode(API.ProfileInput.self, from: body).consent.sharingOptOut
        }
    }

    /// Changes the stored profile as a screen would: a local edit that is queued.
    private func editLocally(_ store: AccountStore, optOut: Bool) throws {
        let profile = try XCTUnwrap(try store.profile())
        try store.update(profile) { $0.isSharingOptedOut = optOut }
    }

    // MARK: - When the field travels

    func testWithTheBuildSwitchOffTheWriteIsAsToday() async throws {
        let world = try makeWorld(isSwitchOn: false)
        world.server.backend.seed(profile: serverProfile(state: .subscribed, sharing: subscribedSharing))
        try storeProfile(world.store, optOut: true)
        await pull(world)
        try editLocally(world.store, optOut: true)

        _ = await world.engine.drain()

        XCTAssertEqual(try sentOptOuts(world.server), [nil])
        XCTAssertNil(world.sharing.serverSharing)
        XCTAssertFalse(world.sharing.isActive)
    }

    func testWithoutASharingObjectFromTheServerTheWriteIsAsToday() async throws {
        let world = try makeWorld()
        world.server.backend.seed(profile: serverProfile(state: .subscribed, sharing: nil))
        try storeProfile(world.store, optOut: true)
        await pull(world)
        try editLocally(world.store, optOut: true)

        _ = await world.engine.drain()

        XCTAssertEqual(try sentOptOuts(world.server), [nil])
        XCTAssertEqual(try world.store.profile()?.sharingOptOut, true, "nothing is read or cleared while inactive")
    }

    func testASubscribedOptOutIsSentAndAFalseOneIsSentToo() async throws {
        let world = try makeWorld()
        world.server.backend.seed(profile: serverProfile(state: .subscribed, sharing: subscribedSharing))
        try storeProfile(world.store, optOut: false)
        await pull(world)
        XCTAssertEqual(world.sharing.serverSharing, subscribedSharing)
        try editLocally(world.store, optOut: true)
        _ = await world.engine.drain()
        try editLocally(world.store, optOut: false)
        _ = await world.engine.drain()

        XCTAssertEqual(try sentOptOuts(world.server), [true, false])
    }

    func testTrueIsNeverSentWhileTheEntitlementIsNotSubscribed() async throws {
        let world = try makeWorld()
        // A trial counts as free: the server says no opt-out, so the local choice cannot be sent as true.
        world.server.backend.seed(profile: serverProfile(state: .trial, sharing: lapsedSharing))
        try storeProfile(world.store, optOut: false)
        await pull(world)
        try editLocally(world.store, optOut: true)

        _ = await world.engine.drain()

        XCTAssertEqual(try sentOptOuts(world.server), [false])
        XCTAssertEqual(try world.store.profile()?.sharingOptOut, false)
        XCTAssertTrue(world.sharing.isLapseNoticeDue)
    }

    // MARK: - The lapse

    func testALapseSeenByThePullClearsTheOptOutQueuesAFalseAndRaisesTheNotice() async throws {
        let world = try makeWorld()
        world.server.backend.seed(profile: serverProfile(state: .expired, sharing: lapsedSharing, optOut: true))
        try storeProfile(world.store, optOut: true)

        await pull(world)

        let profile = try XCTUnwrap(try world.store.profile())
        XCTAssertEqual(profile.sharingOptOut, false)
        XCTAssertEqual(profile.syncState, .pendingUpdate)
        XCTAssertTrue(world.sharing.isLapseNoticeDue)
        XCTAssertEqual(try world.store.outboxOperations().count, 1)

        _ = await world.engine.drain()

        XCTAssertEqual(try sentOptOuts(world.server), [false])
        XCTAssertTrue(try world.store.outboxOperations().isEmpty)
        XCTAssertEqual(try world.store.profile()?.syncState, .synced)
    }

    func testNoLapseWhileTheOptOutIsAvailableAndNoNoticeForAPersonWhoNeverOptedOut() async throws {
        let world = try makeWorld()
        world.server.backend.seed(profile: serverProfile(state: .subscribed, sharing: API.Sharing(countsInAggregates: false, optOutAvailable: true), optOut: true))
        try storeProfile(world.store, optOut: true)
        await pull(world)
        XCTAssertEqual(try world.store.profile()?.sharingOptOut, true)
        XCTAssertFalse(world.sharing.isLapseNoticeDue)

        let other = try makeWorld()
        other.server.backend.seed(profile: serverProfile(state: .free, sharing: lapsedSharing))
        try storeProfile(other.store, optOut: nil)
        await pull(other)
        XCTAssertFalse(other.sharing.isLapseNoticeDue)
        XCTAssertNil(try other.store.profile()?.sharingOptOut, "an absent value is not rewritten")
        XCTAssertTrue(try other.store.outboxOperations().isEmpty)
    }

    func testASecondDevicesOptOutArrivesByPullAndNothingIsQueued() async throws {
        let world = try makeWorld()
        world.server.backend.seed(profile: serverProfile(state: .subscribed, sharing: API.Sharing(countsInAggregates: false, optOutAvailable: true), optOut: true))
        try storeProfile(world.store, optOut: false)

        await pull(world)

        XCTAssertEqual(try world.store.profile()?.sharingOptOut, true)
        XCTAssertTrue(try world.store.outboxOperations().isEmpty)
    }

    func testALocaleWriteFromTheOtherDeviceDoesNotUndoTheOptOut() async throws {
        let world = try makeWorld()
        world.server.backend.seed(profile: serverProfile(state: .subscribed, sharing: API.Sharing(countsInAggregates: false, optOutAvailable: true), optOut: true))
        try storeProfile(world.store, optOut: false)
        await pull(world)
        let profile = try XCTUnwrap(try world.store.profile())
        try world.store.update(profile) { $0.localeID = VocabularyLanguage.allCases.first { $0 != VocabularyLanguage.fallback }?.rawValue ?? $0.localeID }

        _ = await world.engine.drain()

        XCTAssertEqual(try sentOptOuts(world.server), [true])
        XCTAssertEqual(world.server.backend.storedProfile?.consent.sharingOptOut, true)
    }

    func testAWaitingEditMeetingTheServersOptOutKeepsItOn() async throws {
        let world = try makeWorld()
        world.server.backend.seed(profile: serverProfile(state: .subscribed, sharing: API.Sharing(countsInAggregates: false, optOutAvailable: true), optOut: true))
        try storeProfile(world.store, optOut: false, state: .pendingUpdate)

        await pull(world)
        XCTAssertEqual(try world.store.profile()?.sharingOptOut, true, "either side true wins")
        XCTAssertFalse(world.sharing.isLapseNoticeDue)
        _ = await world.engine.drain()

        XCTAssertEqual(try sentOptOuts(world.server), [true])
        XCTAssertEqual(world.server.backend.storedProfile?.consent.sharingOptOut, true)
    }

    func testAConflictOfAnUnconfirmedProfileKeepsAnOptOutFromEitherSide() async throws {
        let theirs = try makeWorld()
        theirs.server.backend.seed(profile: serverProfile(state: .subscribed, sharing: API.Sharing(countsInAggregates: false, optOutAvailable: true), optOut: true))
        try storeProfile(theirs.store, optOut: false, state: .pendingCreate)
        _ = await theirs.engine.drain()
        XCTAssertEqual(try theirs.store.profile()?.sharingOptOut, true)
        XCTAssertEqual(theirs.server.backend.storedProfile?.consent.sharingOptOut, true)
        XCTAssertTrue(try sentOptOuts(theirs.server).allSatisfy { $0 != false })
        XCTAssertFalse(theirs.sharing.isLapseNoticeDue, "turning an opt-out on is not a lapse")
    }

    func testADeliberateOptInAgainFromOneDeviceReachesTheServerAndTheOther() async throws {
        let b = try makeWorld()
        b.server.backend.seed(profile: serverProfile(state: .subscribed, sharing: API.Sharing(countsInAggregates: false, optOutAvailable: true), optOut: true))
        try storeProfile(b.store, optOut: false)
        await pull(b)
        XCTAssertEqual(try b.store.profile()?.sharingOptOut, true)
        try editLocally(b.store, optOut: false)
        _ = await b.engine.drain()
        XCTAssertEqual(try sentOptOuts(b.server), [false])
        XCTAssertEqual(b.server.backend.storedProfile?.consent.sharingOptOut, false)

        // Device A held true and now pulls the server's false.
        let a = try AccountStore.inMemory(sharing: SharingSyncState(isSwitchOn: true))
        try storeProfile(a, optOut: true)
        let result = await Puller(store: a, client: b.server.client()).pull()
        guard case .completed = result else { return XCTFail("pull did not complete") }
        XCTAssertEqual(try a.profile()?.sharingOptOut, false)
    }

    /// This field is the one exception to "a pending item keeps its local values": a waiting or parked edit meets the
    /// server's opt-out as either-true, so a person's own opt-out is never undone by a sync (one more tap undoes it).
    func testAWaitingEditThatSwitchesTheOptOutOffMeetsTheServersTrueAndTheOptOutStays() async throws {
        let world = try makeWorld()
        world.server.backend.seed(profile: serverProfile(state: .subscribed, sharing: API.Sharing(countsInAggregates: false, optOutAvailable: true), optOut: true))
        try storeProfile(world.store, optOut: true)
        try editLocally(world.store, optOut: false)

        await pull(world)

        XCTAssertEqual(try world.store.profile()?.sharingOptOut, true)
        XCTAssertEqual(try world.store.profile()?.syncState, .pendingUpdate)
        XCTAssertFalse(world.sharing.isLapseNoticeDue)
    }

    func testAParkedEditMeetsTheServersOptOutTheSameWay() async throws {
        let world = try makeWorld()
        world.server.backend.seed(profile: serverProfile(state: .subscribed, sharing: API.Sharing(countsInAggregates: false, optOutAvailable: true), optOut: true))
        try storeProfile(world.store, optOut: true)
        try editLocally(world.store, optOut: false)
        try world.store.writeAndSave {
            for operation in try world.store.outboxOperations() {
                operation.parked = true
            }
        }

        await pull(world)

        XCTAssertEqual(try world.store.profile()?.sharingOptOut, true)
        XCTAssertFalse(world.sharing.isLapseNoticeDue)
    }

    func testAnActiveWriteAlwaysCarriesTheFieldAndAnInactiveOneLeavesTheServersValue() async throws {
        let active = try makeWorld()
        active.server.backend.seed(profile: serverProfile(state: .subscribed, sharing: subscribedSharing, optOut: false))
        try storeProfile(active.store, optOut: false)
        await pull(active)
        let profile = try XCTUnwrap(try active.store.profile())
        try active.store.update(profile) { $0.localeID = VocabularyLanguage.allCases.first { $0 != VocabularyLanguage.fallback }?.rawValue ?? $0.localeID }
        _ = await active.engine.drain()
        XCTAssertEqual(try sentOptOuts(active.server), [false], "a write while active never leaves the field out")

        let inactive = try makeWorld(isSwitchOn: false)
        inactive.server.backend.seed(profile: serverProfile(state: .subscribed, sharing: subscribedSharing, optOut: true))
        try storeProfile(inactive.store, optOut: false)
        try editLocally(inactive.store, optOut: false)
        _ = await inactive.engine.drain()
        XCTAssertEqual(try sentOptOuts(inactive.server), [nil])
        XCTAssertEqual(inactive.server.backend.storedProfile?.consent.sharingOptOut, true, "the server keeps what a write leaves out")
    }

    func testTheLapseNoticeFlagSurvivesANewStateAndANewStoreAndIsForgotten() async throws {
        let suite = "SharingSyncTests-\(UUID().uuidString)"
        let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
        defer { defaults.removePersistentDomain(forName: suite) }
        let account = AccountID(subject: AuthFixtures.subject)
        let flag = SharingLapseFlag(defaults: defaults, account: account)

        let first = SharingSyncState(isSwitchOn: true, lapseFlag: flag)
        let store = try AccountStore.inMemory(sharing: first)
        let server = try FakeSyncServer()
        server.backend.seed(profile: serverProfile(state: .expired, sharing: lapsedSharing, optOut: true))
        try storeProfile(store, optOut: true)
        let result = await Puller(store: store, client: server.client()).pull()
        guard case .completed(let report) = result else { return XCTFail("pull did not complete") }
        XCTAssertTrue(report.queuedProfileWrite)
        XCTAssertTrue(first.isLapseNoticeDue)

        let second = SharingSyncState(isSwitchOn: true, lapseFlag: SharingLapseFlag(defaults: defaults, account: account))
        XCTAssertTrue(second.isLapseNoticeDue, "a new state, as after a restart")
        let other = SharingSyncState(isSwitchOn: true, lapseFlag: SharingLapseFlag(defaults: defaults, account: AccountID(subject: "another-subject")))
        XCTAssertFalse(other.isLapseNoticeDue, "per account")

        SharingNoticeMarker(defaults: defaults).forget()
        XCTAssertFalse(second.isLapseNoticeDue)
        second.markLapse()
        second.clearLapseNotice()
        XCTAssertFalse(flag.isSet)
    }

    func testAPullWithTheSwitchOffLeavesTheOptOutAlone() async throws {
        let world = try makeWorld(isSwitchOn: false)
        world.server.backend.seed(profile: serverProfile(state: .expired, sharing: lapsedSharing, optOut: true))
        try storeProfile(world.store, optOut: true)

        await pull(world)

        XCTAssertEqual(try world.store.profile()?.sharingOptOut, true)
        XCTAssertTrue(try world.store.outboxOperations().isEmpty)
        XCTAssertFalse(world.sharing.isLapseNoticeDue)
    }

    // MARK: - The conflict of a profile the server never confirmed

    func testAConflictKeepsAnOptOutOnlyWhileItIsAvailable() async throws {
        let kept = try makeWorld()
        kept.server.backend.seed(profile: serverProfile(state: .subscribed, sharing: subscribedSharing))
        try storeProfile(kept.store, optOut: true, state: .pendingCreate)
        _ = await kept.engine.drain()
        XCTAssertEqual(try sentOptOuts(kept.server), [true])

        let gone = try makeWorld()
        gone.server.backend.seed(profile: serverProfile(state: .free, sharing: lapsedSharing))
        try storeProfile(gone.store, optOut: true, state: .pendingCreate)
        _ = await gone.engine.drain()
        XCTAssertEqual(try gone.store.profile()?.sharingOptOut, false)
        XCTAssertEqual(try gone.store.profile()?.syncState, .synced)
        XCTAssertTrue(try sentOptOuts(gone.server).isEmpty, "the merged profile equals the server's, so nothing is sent")
    }

    // MARK: - A refused write

    func testASubscribersOptOutKeepsTravelingAsTrueAfterAWritesAnswerWithoutAnEntitlement() async throws {
        let world = try makeWorld()
        world.server.backend.seed(profile: serverProfile(state: .subscribed, sharing: subscribedSharing))
        try storeProfile(world.store, optOut: true)
        await pull(world)
        // Edits that leave the opt-out as it is: the answer of the first write carries no entitlement.
        try world.store.update(try XCTUnwrap(try world.store.profile())) { $0.localeID = VocabularyLanguage.fallback.rawValue }
        _ = await world.engine.drain()
        XCTAssertTrue(world.sharing.isSubscribed, "a write's answer does not reset the remembered entitlement")
        try world.store.update(try XCTUnwrap(try world.store.profile())) { $0.localeID = VocabularyLanguage.fallback.rawValue }
        _ = await world.engine.drain()

        XCTAssertEqual(try sentOptOuts(world.server), [true, true])
        XCTAssertEqual(try world.store.profile()?.sharingOptOut, true)
    }

    func testA403EntitlementRequiredClearsTheOptOutAndSendsFalseOnce() async throws {
        let world = try makeWorld()
        // The device still believes the person is subscribed: the pull says so, then the server's view changes.
        world.server.backend.seed(profile: serverProfile(state: .subscribed, sharing: subscribedSharing))
        try storeProfile(world.store, optOut: false)
        await pull(world)
        world.server.backend.setOverride { request in
            guard request.method == "PUT", request.path == "/profile", let body = request.body,
                  let input = try? JSONDecoder().decode(API.ProfileInput.self, from: body),
                  input.consent.sharingOptOut == true else {
                return nil
            }
            return StubResponse(status: 403, body: Data(#"{"error":"entitlement_required"}"#.utf8))
        }
        try editLocally(world.store, optOut: true)

        let result = await world.engine.drain()

        XCTAssertEqual(result, .idle)
        XCTAssertEqual(try sentOptOuts(world.server), [true, false])
        let profile = try XCTUnwrap(try world.store.profile())
        XCTAssertEqual(profile.sharingOptOut, false)
        XCTAssertEqual(profile.syncState, .synced)
        XCTAssertNil(profile.syncIssue)
        XCTAssertTrue(try world.store.outboxOperations().isEmpty, "nothing is left to queue or retry")
        XCTAssertTrue(world.sharing.isLapseNoticeDue)
    }

    func testARepeatedRefusalOfAFalseWriteIsParkedNotLooped() async throws {
        let world = try makeWorld()
        world.server.backend.seed(profile: serverProfile(state: .subscribed, sharing: subscribedSharing))
        try storeProfile(world.store, optOut: false)
        await pull(world)
        world.server.backend.setOverride { request in
            request.method == "PUT" && request.path == "/profile" ? StubResponse(status: 403) : nil
        }
        try editLocally(world.store, optOut: true)

        let result = await world.engine.drain()

        XCTAssertEqual(result, .idle)
        XCTAssertEqual(try sentOptOuts(world.server), [true, false])
        XCTAssertEqual(try world.store.outboxOperations().filter { $0.parked }.count, 1)
    }

    func testTheOutboxSurvivesARestartWithTheLapseUnsent() async throws {
        let world = try makeWorld()
        world.server.backend.seed(profile: serverProfile(state: .expired, sharing: lapsedSharing, optOut: true))
        try storeProfile(world.store, optOut: true)
        await pull(world)

        // A new engine on the same store (the app was closed): the queued false is still there and goes out.
        let again = SyncEngine(store: world.store, client: world.server.client(), jitter: { 1 }, sleep: { _ in })
        _ = await again.drain()

        XCTAssertEqual(try sentOptOuts(world.server), [false])
    }
}
