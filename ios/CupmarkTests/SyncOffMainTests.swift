import Foundation
import os
import SwiftData
import XCTest
@testable import Cupmark

/// The sync engine and the pull work off the main actor, in actors of their own with their own context
/// (`Store/AccountStore+SyncContext.swift`): the main actor stays free while they read, merge and save, their saves
/// reach the app store's main context only through its follow, and a write of the user during one of their steps is
/// not overwritten.
@MainActor
final class SyncOffMainTests: XCTestCase {
    private let labelPhotoRoot = LabelPhotoFixtures.temporaryDirectory()

    override func tearDown() {
        try? FileManager.default.removeItem(at: labelPhotoRoot)
        super.tearDown()
    }

    /// What the sync store's saves saw, recorded from the actor they run on.
    private final class SaveProbe: Sendable {
        private let threads = OSAllocatedUnfairLock<[Bool]>(initialState: [])

        func record() {
            let onMain = Thread.isMainThread
            threads.withLock { threads in threads.append(onMain) }
        }

        var saves: Int { threads.withLock { threads in threads.count } }
        var onMainThread: Int { threads.withLock { threads in threads.filter { onMain in onMain }.count } }
    }

    /// A value set on the main actor by a task the test waits for.
    private final class Outcome<Value> {
        var value: Value?
    }

    /// A count changed from any thread.
    private final class Counter: Sendable {
        private let count = OSAllocatedUnfairLock(initialState: 0)

        /// Adds one; returns the new count.
        @discardableResult
        func increment() -> Int {
            count.withLock { count in
                count += 1
                return count
            }
        }

        var value: Int { count.withLock { count in count } }
    }

    /// A store and a model of it, held for a store hook (`@Sendable`, called on the sync actor) that writes as the user
    /// would, on the main actor: the hook reaches them only there (`DispatchQueue.main.sync`, then
    /// `MainActor.assumeIsolated`).
    @MainActor
    private final class UserSide: Sendable {
        let store: AccountStore
        let recipe: StoredRecipe

        init(_ store: AccountStore, _ recipe: StoredRecipe) {
            self.store = store
            self.recipe = recipe
        }

        /// The user's edit of the recipe's dose, on the main actor, from the hook's thread.
        nonisolated func setDose(_ dose: Int) throws {
            try DispatchQueue.main.sync {
                try MainActor.assumeIsolated {
                    try store.update(recipe) { item in item.doseDg = dose }
                }
            }
        }
    }

    /// Ticks on the main actor every 10 ms while `work` runs, and returns the longest gap between two ticks: how
    /// long the main actor was kept from running.
    private func longestMainActorGap(during work: @escaping @MainActor () async -> Void) async -> TimeInterval {
        let finished = Outcome<Bool>()
        let task = Task { @MainActor in
            await work()
            finished.value = true
        }
        var last = Date()
        var longest: TimeInterval = 0
        while finished.value != true {
            try? await Task.sleep(for: .milliseconds(10))
            let now = Date()
            longest = max(longest, now.timeIntervalSince(last))
            last = now
        }
        await task.value
        return longest
    }

    private func recipeValues(dose: Int) throws -> API.RecipeInput {
        var parameters = try StoreFixtures.parameters()
        parameters.doseDg = dose
        return API.RecipeInput(vocabularyVersion: Vocabulary.version, parameters: parameters)
    }

    /// Every request is answered after `seconds`, as by a slow server.
    private func slow(_ server: FakeSyncServer, _ seconds: TimeInterval) {
        server.backend.setOverride { _ in
            Thread.sleep(forTimeInterval: seconds)
            return nil
        }
    }

    // MARK: - The main actor is free

    func testThePullReadsMergesAndSavesOffTheMainActor() async throws {
        let store = try AccountStore.inMemory()
        let server = try FakeSyncServer()
        for n in 0..<20 {
            server.backend.seed(recipe: FakeSyncBackend.id(700 + n), try recipeValues(dose: 150 + n))
        }
        slow(server, 0.05)
        let probe = SaveProbe()
        // A slow save: with the merge on the main actor this would stop the main actor for its whole length.
        store.willSave = {
            probe.record()
            Thread.sleep(forTimeInterval: 2.0)
        }
        let puller = Puller(store: store, client: server.client())
        let result = Outcome<Puller.Result>()

        let gap = await longestMainActorGap {
            result.value = await puller.pull()
        }

        store.willSave = nil
        guard case .completed(let report) = result.value else {
            return XCTFail("pull: \(String(describing: result.value))")
        }
        XCTAssertEqual(report.inserted, 20)
        XCTAssertEqual(probe.saves, 1)
        XCTAssertEqual(probe.onMainThread, 0, "the merge saves on the pull's actor")
        XCTAssertLessThan(gap, 1.0, "the main actor ran while the pull merged and saved")
        // Followed before the pull returned: the main context reads what the disk has.
        XCTAssertEqual(try store.recipes().count, 20)
        StoreSnapshot.assertEqual(try StoreSnapshot.live(store), try StoreSnapshot.saved(store), "followed")
        XCTAssertFalse(store.context.hasChanges)
        withExtendedLifetime(server) {}
    }

    func testTheEngineSendsAndSavesOffTheMainActor() async throws {
        let store = try AccountStore.inMemory()
        let server = try FakeSyncServer()
        try store.addRecipe { StoredRecipe(try recipeValues(dose: 150)) }
        let recipe = try XCTUnwrap(store.recipes().first)
        slow(server, 0.2)
        let probe = SaveProbe()
        store.willSave = {
            probe.record()
            Thread.sleep(forTimeInterval: 2.0)
        }
        let engine = SyncEngine(store: store, client: server.client(), jitter: { 1 }, sleep: { _ in })
        let result = Outcome<SyncEngine.DrainResult>()

        let gap = await longestMainActorGap {
            result.value = await engine.drain()
        }

        store.willSave = nil
        XCTAssertEqual(result.value, .idle)
        XCTAssertEqual(server.log, ["POST /recipes"])
        XCTAssertEqual(probe.saves, 2, "the attempt and the answer")
        XCTAssertEqual(probe.onMainThread, 0, "the engine saves on its actor")
        XCTAssertLessThan(gap, 1.0, "the main actor ran while the engine saved")
        // The model the screen holds shows the answer.
        XCTAssertEqual(recipe.syncState, .synced)
        XCTAssertNotNil(recipe.serverID)
        XCTAssertTrue(try store.outboxOperations().isEmpty)
        StoreSnapshot.assertEqual(try StoreSnapshot.live(store), try StoreSnapshot.saved(store), "followed")
        withExtendedLifetime(server) {}
    }

    // MARK: - The main context follows

    /// The engine merges a scanned bean into the bean the device already has for it: the bag moves to that bean and
    /// the scanned copy is deleted. The main context, which holds both, follows: the copy is gone there too, and the
    /// bag names the kept bean (not nil, which deleting the copy's stale instance would leave).
    func testTheMainContextFollowsADeleteAndKeepsTheMovedBagOnItsBean() async throws {
        let store = try AccountStore.inMemory()
        let server = try FakeSyncServer()
        let kept = try XCTUnwrap(StoreFixtures.syncedShelfEntry(in: store).bean)
        let scanned = try XCTUnwrap(CanonicalBarcode("5901234123457"))
        let bagID = try XCTUnwrap(ShelfEntryEditorModel(namedBag: .addScanned(scanned), store: store).save())
        let bag = try XCTUnwrap(store.shelfEntry(localID: bagID))
        let copy = try XCTUnwrap(bag.bean)
        XCTAssertNotEqual(copy.localID, kept.localID)
        // The server knows the scanned barcode as the bean the device already has.
        var known = try StoreFixtures.bean()
        known.barcode = "5901234123457"
        server.backend.seed(bean: known)
        let engine = SyncEngine(store: store, client: server.client(), jitter: { 1 }, sleep: { _ in })

        let result = await engine.drain()

        XCTAssertEqual(result, .idle)
        XCTAssertTrue(copy.isDeleted || copy.modelContext == nil, "the copy is gone from the main context")
        XCTAssertNil(try store.bean(localID: copy.localID))
        XCTAssertEqual(bag.bean?.localID, kept.localID)
        XCTAssertTrue(kept.shelfEntries.contains { entry in entry.localID == bagID })
        XCTAssertFalse(store.context.hasChanges)
        StoreSnapshot.assertEqual(try StoreSnapshot.live(store), try StoreSnapshot.saved(store), "followed")
        withExtendedLifetime(server) {}
    }

    // MARK: - A write of the user during a step

    /// The user edits a synced recipe while the pull's merge runs (between its read and its save): the merge's save
    /// is refused, the merge runs again from the disk, and the user's edit stays, queued, with the server's other
    /// changes merged.
    func testAWriteOfTheUserDuringTheMergeIsKept() async throws {
        let store = try AccountStore.inMemory()
        let server = try FakeSyncServer()
        try store.addRecipe(syncState: .synced) { StoredRecipe(try recipeValues(dose: 140), serverID: StoreFixtures.recipeID) }
        let recipe = try XCTUnwrap(store.recipes().first)
        // On the server: the same recipe changed on another device, and one more.
        server.backend.seed(recipe: StoreFixtures.recipeID, try recipeValues(dose: 145))
        server.backend.seed(recipe: FakeSyncBackend.id(701), try recipeValues(dose: 170))
        let userWrote = Counter()
        let user = UserSide(store, recipe)
        store.willSaveContext = { _ in
            guard userWrote.increment() == 1 else {
                return
            }
            // The user's write lands on the main actor while the merge waits to save.
            try user.setDose(160)
        }
        let puller = Puller(store: store, client: server.client())

        let result = await puller.pull()

        store.willSaveContext = nil
        guard case .completed(let report) = result else {
            return XCTFail("pull: \(result)")
        }
        XCTAssertGreaterThan(userWrote.value, 0, "the user wrote")
        XCTAssertEqual(report.keptPending, 1, "the second merge saw the user's queued edit")
        XCTAssertEqual(report.inserted, 1)
        XCTAssertEqual(recipe.doseDg, 160, "the user's edit is not overwritten by the server's value")
        XCTAssertEqual(recipe.syncState, .pendingUpdate)
        XCTAssertEqual(try store.outboxOperations().map(\.localID), [recipe.localID])
        XCTAssertEqual(try store.recipes().count, 2)
        StoreSnapshot.assertEqual(try StoreSnapshot.live(store), try StoreSnapshot.saved(store), "followed")
        withExtendedLifetime(server) {}
    }

    /// The user edits a recipe while the engine writes the answer to its create: that write is refused, the step runs
    /// again (the create goes again with the same key, and the server answers the first recipe), and the user's
    /// edit stays, queued behind the create, with no second recipe on the server.
    func testAWriteOfTheUserDuringTheEnginesAnswerIsKept() async throws {
        let store = try AccountStore.inMemory()
        let server = try FakeSyncServer()
        try store.addRecipe { StoredRecipe(try recipeValues(dose: 150)) }
        let recipe = try XCTUnwrap(store.recipes().first)
        let saves = Counter()
        let user = UserSide(store, recipe)
        store.willSaveContext = { _ in
            // The first save marks the create as sent; the second writes its answer.
            guard saves.increment() == 2 else {
                return
            }
            try user.setDose(165)
        }
        let engine = SyncEngine(store: store, client: server.client(), jitter: { 1 }, sleep: { _ in })

        let result = await engine.drain()

        store.willSaveContext = nil
        XCTAssertEqual(result, .idle)
        XCTAssertEqual(server.log, ["POST /recipes", "POST /recipes", "PUT /recipes/\(try XCTUnwrap(recipe.serverID))"])
        let keys = server.requests.prefix(2).map { request in request.header("Idempotency-Key") }
        XCTAssertEqual(keys[0], keys[1], "the repeat carries the first key")
        XCTAssertEqual(server.backend.storedRecipes.count, 1, "no second recipe")
        XCTAssertEqual(server.backend.storedRecipes.values.first?.parameters.doseDg, 165, "the user's edit reached the server")
        XCTAssertEqual(recipe.doseDg, 165)
        XCTAssertEqual(recipe.syncState, .synced)
        XCTAssertTrue(try store.outboxOperations().isEmpty)
        StoreSnapshot.assertEqual(try StoreSnapshot.live(store), try StoreSnapshot.saved(store), "followed")
        withExtendedLifetime(server) {}
    }

    // MARK: - Repeats that run out

    /// The user writes during every try of the engine's step: after the repeats the operation backs off, and that
    /// wait is stored (the step begins again before it is saved). Nothing was sent, and the user's last edit stays.
    func testWhenTheEnginesRepeatsRunOutTheBackOffIsStoredAndNothingIsLost() async throws {
        let store = try AccountStore.inMemory()
        let server = try FakeSyncServer()
        try store.addRecipe { StoredRecipe(try recipeValues(dose: 150)) }
        let recipe = try XCTUnwrap(store.recipes().first)
        let tries = SyncEngine.stepRepeats + 1
        let saves = Counter()
        let user = UserSide(store, recipe)
        store.willSaveContext = { _ in
            // The user's own writes call the hook too, on the main thread.
            guard !Thread.isMainThread else {
                return
            }
            let save = saves.increment()
            guard save <= tries else {
                return
            }
            try user.setDose(150 + save)
        }
        let engine = SyncEngine(store: store, client: server.client(), jitter: { 1 }, sleep: { _ in })

        let result = await engine.drain()

        store.willSaveContext = nil
        guard case .waiting(let until) = result else {
            return XCTFail("the operation backs off: \(result)")
        }
        XCTAssertEqual(saves.value, tries + 1, "every try, then the backoff")
        XCTAssertTrue(server.log.isEmpty, "no try was marked as sent, so none went out")
        let operation = try XCTUnwrap(store.outboxOperations().first)
        XCTAssertEqual(try store.outboxOperations().count, 1)
        XCTAssertEqual(operation.nextAttemptAt.timeIntervalSince1970, until.timeIntervalSince1970, accuracy: 0.001, "the wait is stored")
        XCTAssertEqual(operation.attemptCount, 0)
        XCTAssertEqual(recipe.doseDg, 150 + tries, "the user's last edit stays")
        XCTAssertEqual(recipe.syncState, .pendingCreate)
        StoreSnapshot.assertEqual(try StoreSnapshot.live(store), try StoreSnapshot.saved(store), "followed")
        withExtendedLifetime(server) {}
    }

    /// The user writes during every try of the merge: after the last one the pull ends unwritten. The user's edit
    /// stays, queued; the server's other recipe and the change cursors wait for the next pull.
    func testWhenTheMergesTriesRunOutThePullEndsUnwrittenAndNothingIsLost() async throws {
        let store = try AccountStore.inMemory()
        let server = try FakeSyncServer()
        try store.addRecipe(syncState: .synced) { StoredRecipe(try recipeValues(dose: 140), serverID: StoreFixtures.recipeID) }
        let recipe = try XCTUnwrap(store.recipes().first)
        server.backend.seed(recipe: StoreFixtures.recipeID, try recipeValues(dose: 145))
        server.backend.seed(recipe: FakeSyncBackend.id(703), try recipeValues(dose: 170))
        let saves = Counter()
        let user = UserSide(store, recipe)
        store.willSaveContext = { _ in
            guard !Thread.isMainThread else {
                return
            }
            try user.setDose(160 + saves.increment())
        }
        let puller = Puller(store: store, client: server.client())

        let result = await puller.pull()

        store.willSaveContext = nil
        XCTAssertEqual(result, .storeFailed)
        XCTAssertEqual(saves.value, Puller.mergeAttempts)
        XCTAssertEqual(recipe.doseDg, 160 + Puller.mergeAttempts, "the user's last edit stays")
        XCTAssertEqual(recipe.syncState, .pendingUpdate)
        XCTAssertEqual(try store.outboxOperations().map(\.localID), [recipe.localID])
        XCTAssertEqual(try store.recipes().count, 1, "the server's other recipe comes with the next pull")
        for list in SyncList.allCases {
            XCTAssertNil(try store.syncCursor(for: list), "no cursor of an unwritten pull: \(list)")
        }
        StoreSnapshot.assertEqual(try StoreSnapshot.live(store), try StoreSnapshot.saved(store), "followed")
        withExtendedLifetime(server) {}
    }

    // MARK: - Sign-out during a step

    /// What the host made for the account, for the test to reach. Main-actor bound, so the store hook reaches it
    /// only on the main actor.
    @MainActor
    private final class HostParts: Sendable {
        weak var host: SyncHost?
        var store: AccountStore?
        var puller: Puller?
    }

    /// The first pull after a sign-in (no change cursor yet) merges; the user signs out before its save. The host
    /// closes the store first thing, so the merge saves nothing: no recipe and no cursor, and the next sign-in reads
    /// every list in full.
    func testASignOutDuringTheFirstPullsMergeSavesNothing() async throws {
        let server = try FakeSyncServer()
        server.backend.seed(recipe: FakeSyncBackend.id(704), try recipeValues(dose: 150))
        let client = server.client()
        let parts = HostParts()
        let signedOut = Counter()
        let host = SyncHost(
            makeStore: { _ in
                let store = try AccountStore.inMemory()
                parts.store = store
                // The outbox is empty, so the first save of a sync store is the pull's merge.
                store.willSaveContext = { _ in
                    // The main store's own saves (the sign-out's) call the hook too, on the main thread.
                    guard !Thread.isMainThread, signedOut.value == 0 else {
                        return
                    }
                    signedOut.increment()
                    DispatchQueue.main.sync {
                        MainActor.assumeIsolated {
                            parts.host?.switchTo(nil)
                        }
                    }
                }
                return store
            },
            makeEngine: { _, store in SyncEngine(store: store, client: client) },
            makePuller: { _, store in
                let puller = Puller(store: store, client: client)
                parts.puller = puller
                return puller
            },
            labelPhotos: LabelPhotoFolders(root: labelPhotoRoot),
            brewPhotos: nil
        )
        parts.host = host
        defer { host.switchTo(nil) }

        host.switchTo(AccountID(subject: AuthFixtures.subject))
        let store = try XCTUnwrap(parts.store)
        let puller = try XCTUnwrap(parts.puller)
        let deadline = Date().addingTimeInterval(10)
        while signedOut.value == 0, Date() < deadline {
            try await Task.sleep(for: .milliseconds(10))
        }
        XCTAssertEqual(signedOut.value, 1, "the merge reached its save")
        // The merge's save comes before the pull's next wait, so a pull after it on the same actor finds it done.
        let again = await puller.pull()

        store.willSaveContext = nil
        XCTAssertEqual(again, .cancelled, "a closed store is not read")
        XCTAssertNil(host.store)
        XCTAssertTrue(store.shared.isClosed)
        XCTAssertTrue(server.log.contains("GET /recipes"), "the pull read the server")
        XCTAssertTrue(try store.recipes().isEmpty, "nothing of the merge was saved")
        for list in SyncList.allCases {
            XCTAssertNil(try store.syncCursor(for: list), "no cursor after the sign-out: \(list)")
        }
        withExtendedLifetime(server) {}
    }

    // MARK: - Values only across the actors

    /// A failed save of the engine leaves the main context as it was and the engine's next step reads the disk
    /// again: the attempt that failed to save is not counted, and nothing is sent.
    func testAFailedSyncSaveNeverReachesTheMainContext() async throws {
        let store = try AccountStore.inMemory()
        let server = try FakeSyncServer()
        try store.addRecipe { StoredRecipe(try recipeValues(dose: 150)) }
        let operation = try XCTUnwrap(store.outboxOperations().first)
        let notified = Counter()
        let observer = NotificationCenter.default.addObserver(forName: AccountStore.didSaveNotification, object: store, queue: nil) { _ in
            notified.increment()
        }
        defer { NotificationCenter.default.removeObserver(observer) }
        store.willSave = { throw CocoaError(.fileWriteNoPermission) }
        let engine = SyncEngine(store: store, client: server.client(), jitter: { 1 }, sleep: { _ in })

        let result = await engine.drain()

        store.willSave = nil
        guard case .waiting = result else {
            return XCTFail("a failed save waits: \(result)")
        }
        XCTAssertTrue(server.log.isEmpty)
        XCTAssertEqual(operation.attemptCount, 0)
        XCTAssertFalse(operation.sentWithoutAnswer)
        XCTAssertEqual(notified.value, 0, "no save to follow, no notification")
        XCTAssertFalse(store.context.hasChanges)
        withExtendedLifetime(server) {}
    }
}
