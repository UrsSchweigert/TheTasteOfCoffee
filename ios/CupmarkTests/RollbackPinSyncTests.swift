import Foundation
import os
import SwiftData
import XCTest
@testable import Cupmark

/// The safety net for the write families the change cursor and the idempotency key added (assessment C4 of the quality
/// plan): the staging of `StoredSyncCursor` in the pull's merge and `clearSyncCursors`, and the `idempotencyKey` the
/// engine's first send of a create sets. Each save fails through the store's `willSave` hook, as in `FailedWriteTests`;
/// afterwards the store is compared with `StoreSnapshot`, live and on disk. The removal of a cursor by a discarded sync
/// issue is pinned in `RollbackPinTests`.
///
/// The writes the engine and the label photo queue make after an answer are pinned too: the save before the request
/// (the attempt) passes, every later save fails, and the store must then equal what was on disk right before the
/// answer was applied, live and on disk. The same setup with working saves must change the store after that point, so
/// a scenario that never applies its answer cannot pass by accident.
@MainActor
final class RollbackPinSyncTests: XCTestCase {
    private struct WriteFailed: Error {}

    private func failSaves(_ store: AccountStore) {
        store.willSave = { throw WriteFailed() }
    }

    private func recordFaults(_ store: AccountStore) -> () -> [StoreFault] {
        var faults: [StoreFault] = []
        store.onStoreFault = { fault in faults.append(fault) }
        return { faults }
    }

    private func checkUnchanged(
        _ store: AccountStore,
        _ before: [String: StoreSnapshot.Values],
        _ label: String,
        file: StaticString = #filePath,
        line: UInt = #line
    ) throws {
        XCTAssertTrue(store.context.insertedModelsArray.isEmpty, label, file: file, line: line)
        XCTAssertTrue(store.context.deletedModelsArray.isEmpty, label, file: file, line: line)
        StoreSnapshot.assertEqual(try StoreSnapshot.live(store), before, "\(label): live", file: file, line: line)
        StoreSnapshot.assertEqual(try StoreSnapshot.saved(store), before, "\(label): disk", file: file, line: line)
        XCTAssertFalse(store.needsReopening, label, file: file, line: line)
    }

    private func cursors(_ store: AccountStore) throws -> [SyncList: String] {
        var result: [SyncList: String] = [:]
        for list in SyncList.allCases {
            if let record = try store.syncCursor(for: list) {
                result[list] = "\(record.cursor) \(record.fullPullAt.timeIntervalSinceReferenceDate)"
            }
        }
        return result
    }

    private func recipeValues(dose: Int) throws -> API.RecipeInput {
        var parameters = try StoreFixtures.parameters()
        parameters.doseDg = dose
        return API.RecipeInput(vocabularyVersion: Vocabulary.version, parameters: parameters)
    }

    private func cursorServer() throws -> FakeSyncServer {
        let server = try FakeSyncServer()
        server.backend.setServesChangeCursor(true)
        server.backend.seed(recipe: FakeSyncBackend.id(960), try recipeValues(dose: 150))
        server.backend.seed(shelfEntry: FakeSyncBackend.id(962), try StoreFixtures.shelfEntryInput())
        server.backend.seed(bean: try StoreFixtures.bean())
        return server
    }

    // MARK: - StoredSyncCursor in the pull's merge

    /// A first pull whose merge fails stages no cursor: the store has none, so the next pull is full again.
    func testAFailedFirstPullLeavesNoCursor() async throws {
        let store = try AccountStore.inMemory()
        let faults = recordFaults(store)
        let server = try cursorServer()
        let clock = TestClock()
        let before = try StoreSnapshot.live(store)
        failSaves(store)

        let failed = await Puller(store: store, client: server.client(), now: { clock.now }).pull()

        store.willSave = nil
        XCTAssertEqual(failed, .storeFailed)
        try checkUnchanged(store, before, "failed first pull")
        XCTAssertEqual(try cursors(store), [:])
        XCTAssertEqual(try ModelContext(store.container).fetchCount(FetchDescriptor<StoredSyncCursor>()), 0)
        XCTAssertEqual(faults(), [])

        // With saves working, the same pull stores one cursor per list.
        let pulled = await Puller(store: store, client: server.client(), now: { clock.now }).pull()
        guard case .completed = pulled else {
            return XCTFail("pull: \(pulled)")
        }
        XCTAssertEqual(Set(try cursors(store).keys), Set(SyncList.allCases))
        withExtendedLifetime(server) {}
    }

    /// An incremental pull and a daily full pull whose merges fail keep every cursor and its full-pull time, live
    /// and on disk; the items of the merge are as before too.
    func testAFailedPullKeepsEveryCursorAndItsFullPullTime() async throws {
        let store = try AccountStore.inMemory()
        let faults = recordFaults(store)
        let server = try cursorServer()
        let clock = TestClock()
        let first = await Puller(store: store, client: server.client(), now: { clock.now }).pull()
        guard case .completed = first else {
            return XCTFail("first pull: \(first)")
        }
        let stored = try cursors(store)
        XCTAssertEqual(Set(stored.keys), Set(SyncList.allCases))
        server.backend.seed(recipe: FakeSyncBackend.id(960), try recipeValues(dose: 170))
        server.backend.seed(recipe: FakeSyncBackend.id(961), try recipeValues(dose: 180))
        let before = try StoreSnapshot.live(store)

        // Incremental: the cursors would move.
        clock.advance(60)
        failSaves(store)
        let incremental = await Puller(store: store, client: server.client(), now: { clock.now }).pull()
        store.willSave = nil
        XCTAssertEqual(incremental, .storeFailed)
        try checkUnchanged(store, before, "failed incremental pull")
        XCTAssertEqual(try cursors(store), stored)

        // Full, a day later: the cursors and their full-pull time would move.
        clock.advance(Puller.fullPullInterval + 1)
        failSaves(store)
        let full = await Puller(store: store, client: server.client(), now: { clock.now }).pull()
        store.willSave = nil
        XCTAssertEqual(full, .storeFailed)
        try checkUnchanged(store, before, "failed full pull")
        XCTAssertEqual(try cursors(store), stored)
        XCTAssertEqual(faults(), [])

        // With saves working, the full pull moves them.
        let pulled = await Puller(store: store, client: server.client(), now: { clock.now }).pull()
        guard case .completed = pulled else {
            return XCTFail("pull: \(pulled)")
        }
        XCTAssertNotEqual(try cursors(store), stored)
        withExtendedLifetime(server) {}
    }

    // MARK: - clearSyncCursors

    func testAFailedClearKeepsEveryCursor() async throws {
        let store = try AccountStore.inMemory()
        let faults = recordFaults(store)
        let server = try cursorServer()
        let pulled = await Puller(store: store, client: server.client()).pull()
        guard case .completed = pulled else {
            return XCTFail("pull: \(pulled)")
        }
        let stored = try cursors(store)
        XCTAssertEqual(Set(stored.keys), Set(SyncList.allCases))
        let before = try StoreSnapshot.live(store)
        failSaves(store)

        XCTAssertThrowsError(try store.clearSyncCursors())

        store.willSave = nil
        try checkUnchanged(store, before, "failed clear")
        XCTAssertEqual(try cursors(store), stored)
        XCTAssertEqual(faults(), [])
        try store.clearSyncCursors()
        XCTAssertEqual(try cursors(store), [:])
        withExtendedLifetime(server) {}
    }

    // MARK: - OutboxOperation.idempotencyKey, set by the engine's first send of a create

    /// The first send of a create makes the key in the save before the request. When that save fails, the operation
    /// keeps no key, no attempt, no body and is not marked as sent, and nothing is sent.
    func testAFailedFirstSendLeavesTheCreateWithoutAKey() async throws {
        let store = try AccountStore.inMemory()
        let faults = recordFaults(store)
        let server = try FakeSyncServer()
        let clock = TestClock()
        let engine = SyncEngine(store: store, client: server.client(), now: { clock.now }, jitter: { 1 }, sleep: { _ in })
        try store.addRecipe { StoredRecipe(try recipeValues(dose: 150)) }
        let operation = try XCTUnwrap(store.outboxOperations().first)
        XCTAssertNil(operation.idempotencyKey)
        let before = try StoreSnapshot.live(store)
        failSaves(store)

        let failed = await engine.drain()

        store.willSave = nil
        guard case .waiting = failed else {
            return XCTFail("a failed save waits: \(failed)")
        }
        XCTAssertTrue(server.log.isEmpty, "nothing is sent before its attempt is saved")
        try checkUnchanged(store, before, "failed first send")
        XCTAssertNil(operation.idempotencyKey)
        XCTAssertEqual(operation.attemptCount, 0)
        XCTAssertFalse(operation.sentWithoutAnswer)
        XCTAssertNil(operation.sentBody)
        XCTAssertEqual(faults(), [])

        // With saves working, the send carries a key the operation now holds.
        clock.advance(SyncBackoff().maximum + 1)
        let sent = await engine.drain()
        XCTAssertEqual(sent, .idle)
        XCTAssertEqual(server.log, ["POST /recipes"])
        let header = try XCTUnwrap(server.requests.first?.header("Idempotency-Key"))
        XCTAssertTrue(APIClient.isValidIdempotencyKey(header))
        withExtendedLifetime(server) {}
    }

    /// The key the first send made and saved stays through a later send whose save fails, with the attempt count, the
    /// body and the sent mark of that first send; the repeat that then goes out carries the same key.
    func testTheKeyOfTheFirstSendSurvivesAFailedRepeat() async throws {
        let store = try AccountStore.inMemory()
        let faults = recordFaults(store)
        let server = try FakeSyncServer()
        let clock = TestClock()
        let engine = SyncEngine(store: store, client: server.client(), now: { clock.now }, jitter: { 1 }, sleep: { _ in })
        try store.addRecipe { StoredRecipe(try recipeValues(dose: 150)) }
        server.backend.setOverride { request in
            request.method == "POST" && request.path == "/recipes" ? StubResponse(status: 503) : nil
        }

        let lost = await engine.drain()

        guard case .waiting = lost else {
            return XCTFail("an unavailable server waits: \(lost)")
        }
        let operation = try XCTUnwrap(store.outboxOperations().first)
        let firstKey = try XCTUnwrap(operation.idempotencyKey)
        XCTAssertTrue(APIClient.isValidIdempotencyKey(firstKey))
        XCTAssertNotNil(operation.sentBody)
        let savedKey = try ModelContext(store.container).fetch(FetchDescriptor<OutboxOperation>()).first?.idempotencyKey
        XCTAssertEqual(savedKey, firstKey, "the key is on disk")
        XCTAssertEqual(server.log, ["POST /recipes"])
        let before = try StoreSnapshot.live(store)

        clock.advance(SyncBackoff().maximum + 1)
        failSaves(store)
        let failed = await engine.drain()

        store.willSave = nil
        guard case .waiting = failed else {
            return XCTFail("a failed save waits: \(failed)")
        }
        XCTAssertEqual(server.log, ["POST /recipes"], "the repeat is not sent before its attempt is saved")
        try checkUnchanged(store, before, "failed repeat")
        XCTAssertEqual(operation.idempotencyKey, firstKey)
        XCTAssertEqual(faults(), [])

        // With saves working and the server back, the repeat carries the first key.
        server.backend.setOverride(nil)
        clock.advance(SyncBackoff().maximum + 1)
        let sent = await engine.drain()
        XCTAssertEqual(sent, .idle)
        XCTAssertEqual(server.requests.map { request in request.header("Idempotency-Key") }, [firstKey, firstKey])
        withExtendedLifetime(server) {}
    }

    // MARK: - The writes after an answer (engine and label photo queue)

    /// Counts the saves; from the second on it records the disk as it is then (once), and throws when `failing`.
    /// Called on the actor of the store that saves (the engine's or the queue's), so its state is behind a lock.
    private final class AnswerProbe: Sendable {
        let failing: Bool
        private let state = OSAllocatedUnfairLock<(saves: Int, beforeAnswer: [String: [String: String]]?)>(initialState: (0, nil))

        init(failing: Bool) {
            self.failing = failing
        }

        /// Counts a save; returns its number.
        func countSave() -> Int {
            state.withLock { state in
                state.saves += 1
                return state.saves
            }
        }

        var beforeAnswer: [String: StoreSnapshot.Values]? {
            state.withLock { state in state.beforeAnswer }
        }

        /// Keeps `snapshot` unless one was kept already.
        func keepBeforeAnswer(_ snapshot: [String: StoreSnapshot.Values]) {
            state.withLock { state in
                if state.beforeAnswer == nil {
                    state.beforeAnswer = snapshot
                }
            }
        }
    }

    /// Runs `run` twice on what `setup` makes: once with every save working, where the store must change after the
    /// first save; once with the first save working and every later one failing, where the store must end exactly as
    /// it was on disk right before the second save (the one that applies the answer).
    private func pinAnswer(
        _ label: String,
        file: StaticString = #filePath,
        line: UInt = #line,
        setup: @MainActor () throws -> (AccountStore, FakeSyncServer),
        run: @MainActor (AccountStore, FakeSyncServer) async throws -> Void
    ) async throws {
        for failing in [false, true] {
            let (store, server) = try setup()
            let faults = recordFaults(store)
            let probe = AnswerProbe(failing: failing)
            let container = store.container
            store.willSave = {
                guard probe.countSave() > 1 else {
                    return
                }
                if probe.beforeAnswer == nil {
                    probe.keepBeforeAnswer(try StoreSnapshot.saved(container))
                }
                if probe.failing {
                    throw WriteFailed()
                }
            }

            try await run(store, server)

            store.willSave = nil
            let mode = failing ? "failing" : "working"
            let beforeAnswer = try XCTUnwrap(probe.beforeAnswer, "\(label), \(mode): no save after the first", file: file, line: line)
            if failing {
                try checkUnchanged(store, beforeAnswer, "\(label), after the failed answer write", file: file, line: line)
            } else {
                XCTAssertNotEqual(try StoreSnapshot.saved(store), beforeAnswer, "\(label): the answer changed nothing", file: file, line: line)
            }
            XCTAssertEqual(faults(), [], "\(label), \(mode)", file: file, line: line)
            withExtendedLifetime(server) {}
        }
    }

    private func drain(_ store: AccountStore, _ server: FakeSyncServer) async {
        let clock = TestClock()
        let engine = SyncEngine(store: store, client: server.client(), now: { clock.now }, jitter: { 1 }, sleep: { _ in })
        _ = await engine.drain()
    }

    private func override(_ server: FakeSyncServer, _ method: String, _ path: String, status: Int) {
        server.backend.setOverride { request in
            request.method == method && request.path == path ? StubResponse(status: status) : nil
        }
    }

    /// A recipe made on the device, with a synced one beside it.
    private func localRecipe() throws -> (AccountStore, FakeSyncServer) {
        let store = try AccountStore.inMemory()
        try store.addRecipe(syncState: .synced) { StoredRecipe(try recipeValues(dose: 140), serverID: StoreFixtures.recipeID) }
        try store.addRecipe { StoredRecipe(try recipeValues(dose: 150)) }
        return (store, try FakeSyncServer())
    }

    func testAFailedWriteOfACreatedRecipeLeavesTheStoreAsBeforeTheAnswer() async throws {
        try await pinAnswer("engine: recipe created", setup: { try self.localRecipe() }) { store, server in
            await self.drain(store, server)
        }
    }

    func testAFailedWriteOfACreatedBeanWithItsBagLeavesTheStoreAsBeforeTheAnswer() async throws {
        try await pinAnswer("engine: bean created, its bag waiting") {
            let store = try AccountStore.inMemory()
            var bean = StoredBean(serverID: nil, barcode: nil)
            bean.pickedProcessID = try StoreFixtures.first(Vocabulary.Process.self).rawValue
            try store.addBean(&bean)
            try store.addShelfEntry(bean: bean) { StoredShelfEntry(try StoreFixtures.shelfEntryInput()) }
            return (store, try FakeSyncServer())
        } run: { store, server in
            await self.drain(store, server)
        }
    }

    func testAFailedWriteOfACreatedBagLeavesTheStoreAsBeforeTheAnswer() async throws {
        try await pinAnswer("engine: bag created") {
            let store = try AccountStore.inMemory()
            let server = try FakeSyncServer()
            var bean = StoredBean(try StoreFixtures.bean())
            try store.addBean(&bean, syncState: .synced)
            server.backend.seed(bean: try StoreFixtures.bean())
            try store.addShelfEntry(bean: bean, inFront: true) { StoredShelfEntry(try StoreFixtures.shelfEntryInput()) }
            return (store, server)
        } run: { store, server in
            await self.drain(store, server)
        }
    }

    func testAFailedWriteOfADeleteAnswerLeavesTheBrewAsBeforeTheAnswer() async throws {
        try await pinAnswer("engine: brew deleted") {
            let store = try AccountStore.inMemory()
            let server = try FakeSyncServer()
            let entry = try StoreFixtures.syncedShelfEntry(in: store)
            var brew = try StoredBrew(try StoreFixtures.brewInput(), serverID: StoreFixtures.brewID)
            try store.addBrew(&brew, shelfEntry: entry, syncState: .synced)
            server.backend.seed(brew: StoreFixtures.brewID, try StoreFixtures.brewInput())
            try store.markDeleted(brew)
            return (store, server)
        } run: { store, server in
            await self.drain(store, server)
        }
    }

    func testAFailedWriteOfARefusedBagDeleteLeavesTheBagAsBeforeTheAnswer() async throws {
        try await pinAnswer("engine: bag delete refused (409), the bag stays") {
            let store = try AccountStore.inMemory()
            let server = try FakeSyncServer()
            let entry = try StoreFixtures.syncedShelfEntry(in: store)
            try store.markDeleted(entry)
            self.override(server, "DELETE", "/shelf/\(StoreFixtures.shelfEntryID)", status: 409)
            return (store, server)
        } run: { store, server in
            await self.drain(store, server)
            XCTAssertEqual(server.log, ["DELETE /shelf/\(StoreFixtures.shelfEntryID)"])
        }
    }

    func testAFailedWriteOfAParkOn400LeavesTheCreateAsBeforeTheAnswer() async throws {
        try await pinAnswer("engine: create refused (400), parked") {
            let (store, server) = try self.localRecipe()
            self.override(server, "POST", "/recipes", status: 400)
            return (store, server)
        } run: { store, server in
            await self.drain(store, server)
        }
    }

    func testAFailedWriteOfAParkOn409LeavesTheCreateAsBeforeTheAnswer() async throws {
        try await pinAnswer("engine: create answered 409, parked") {
            let (store, server) = try self.localRecipe()
            self.override(server, "POST", "/recipes", status: 409)
            return (store, server)
        } run: { store, server in
            await self.drain(store, server)
        }
    }

    func testAFailedWriteOfAnAdoptedProfileLeavesTheProfileAsBeforeTheAnswer() async throws {
        try await pinAnswer("engine: profile adopted from the server") {
            let store = try AccountStore.inMemory()
            let server = try FakeSyncServer()
            try store.setProfile(API.Profile(locale: VocabularyLanguage.fallback, consent: API.Consent(contributeToAggregates: true)))
            server.backend.seed(profile: API.Profile(locale: VocabularyLanguage.fallback, consent: API.Consent(contributeToAggregates: false)))
            return (store, server)
        } run: { store, server in
            await self.drain(store, server)
        }
    }

    // The label photo queue: its attempt is saved before the upload, its outcome after.

    private actor ScriptedUploader: LabelPhotoUploading {
        let outcome: LabelPhotoUploadOutcome

        init(_ outcome: LabelPhotoUploadOutcome) {
            self.outcome = outcome
        }

        func run(_ job: LabelPhotoUploadJob) async -> LabelPhotoUploadResult {
            var next = job
            if outcome == .failed, let photoID = ResourceID(LabelPhotoFixtures.photoID(1)) {
                next.stage = .uploaded(photoID: photoID, completionUnconfirmed: true)
            }
            return LabelPhotoUploadResult(outcome: outcome, job: next)
        }
    }

    private func pinLabelPhoto(_ outcome: LabelPhotoUploadOutcome, file: StaticString = #filePath, line: UInt = #line) async throws {
        let root = LabelPhotoFixtures.temporaryDirectory()
        addTeardownBlock {
            try? FileManager.default.removeItem(at: root)
        }
        let files = LabelPhotoFolders(root: root).queue(for: LabelPhotoFixtures.account)
        try await pinAnswer("label photo queue: \(outcome)", file: file, line: line) {
            let store = try AccountStore.inMemory()
            var bean = StoredBean(serverID: LabelPhotoFixtures.beanID, barcode: nil)
            try store.addBean(&bean, syncState: .synced)
            let photoFile = try files.write(LabelPhotoFixtures.jpeg)
            try store.writeAndSave {
                store.queueLabelPhoto(fileName: photoFile.lastPathComponent, beanLocalID: bean.localID)
            }
            return (store, try FakeSyncServer())
        } run: { store, _ in
            let queue = LabelPhotoQueue(
                store: store,
                account: LabelPhotoFixtures.account,
                files: files,
                uploader: ScriptedUploader(outcome),
                now: { Date(timeIntervalSince1970: 1_800_000_000) },
                jitter: { 1 }
            )
            _ = await queue.run()
        }
    }

    func testAFailedWriteOfAFailedUploadLeavesThePhotoAsBeforeTheAnswer() async throws {
        try await pinLabelPhoto(.failed)
    }

    func testAFailedWriteOfACompletedUploadLeavesThePhotoAsBeforeTheAnswer() async throws {
        try await pinLabelPhoto(.completed)
    }
}
