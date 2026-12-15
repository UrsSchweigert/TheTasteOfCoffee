import SwiftData
import XCTest
@testable import Cupmark

/// The order of the bags on the shelf (M2-T78, ADR 0041): the reading order and its repair of
/// duplicates and gaps, a move in one write, new bags at the front, finished bags leaving the
/// order and coming back at the end, the default bag for Add Brew, and the sync of `position`
/// against `FakeSyncServer`, which stores a body as sent and returns it as stored (a PUT is a
/// full replace), as the backend does (M2-T77).
@MainActor
final class ShelfOrderTests: XCTestCase {
    private struct WriteFailed: Error {}
    private struct PullDidNotComplete: Error {}

    private struct Harness {
        let store: AccountStore
        let server: FakeSyncServer
        let engine: SyncEngine
        let clock: TestClock
    }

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

    private let start = Date(timeIntervalSince1970: 1_790_000_000)

    private func values(position: Int? = nil) throws -> API.ShelfEntryInput {
        var values = try StoreFixtures.shelfEntryInput()
        values.position = position
        return values
    }

    /// Synced bags of one bean with these positions (nil: none), the same purchase date, and
    /// made a minute apart with the first one newest, so the shelf's own order is the given one.
    /// With `server`, the server holds each bag with the same values.
    private func shelf(_ positions: [Int?], in store: AccountStore, server: FakeSyncServer? = nil) throws -> [StoredShelfEntry] {
        let apiBean = try StoreFixtures.bean()
        server?.backend.seed(bean: apiBean)
        var bean = StoredBean(apiBean)
        try store.addBean(&bean, syncState: .synced)
        var entries: [StoredShelfEntry] = []
        for (index, position) in positions.enumerated() {
            let serverID = FakeSyncBackend.id(300 + index)
            let input = try values(position: position)
            server?.backend.seed(shelfEntry: serverID, input)
            var entry = StoredShelfEntry(input, serverID: serverID)
            entry.createdAt = start.addingTimeInterval(Double(-60 * index))
            try store.addShelfEntry(&entry, bean: bean, syncState: .synced)
            entries.append(entry)
        }
        return entries
    }

    private func order(_ store: AccountStore) throws -> [UUID] {
        try store.currentShelfEntriesInOrder().map(\.localID)
    }

    private func queue(_ store: AccountStore) throws -> [String] {
        try store.outboxOperations().map { operation in "\(operation.actionRaw) \(operation.resourceRaw)" }
    }

    /// Counts the store's saves from now on.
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

    // MARK: - Reading order

    func testPositionsComeFirstAndDuplicatesAndGapsAreOrderedByTheShelfsOwnOrder() throws {
        let store = try AccountStore.inMemory()
        let e = try shelf([5, nil, 5, 0, nil], in: store)

        // 0, then the two 5s (the newer first), then the bags without a position (the newer first).
        XCTAssertEqual(try order(store), [e[3], e[0], e[2], e[1], e[4]].map(\.localID))

        // The pure rule: a later purchase wins a tie before the creation time, the id last.
        let id = UUID()
        let older = ShelfOrder.Key(position: 1, purchaseDateRaw: "2026-11-20", createdAt: start, localID: id)
        let laterPurchase = ShelfOrder.Key(position: 1, purchaseDateRaw: "2026-11-21", createdAt: start.addingTimeInterval(-60), localID: id)
        XCTAssertTrue(ShelfOrder.areInIncreasingOrder(laterPurchase, older))
        XCTAssertFalse(ShelfOrder.areInIncreasingOrder(older, older), "a strict order")
        let none = ShelfOrder.Key(position: nil, purchaseDateRaw: "2026-11-30", createdAt: start, localID: id)
        XCTAssertTrue(ShelfOrder.areInIncreasingOrder(older, none), "a position before none")
        XCTAssertEqual(ShelfOrder.moving(e[0].localID, to: 9, in: [e[0].localID, e[1].localID]), [e[1].localID, e[0].localID], "clamped")
        XCTAssertNil(ShelfOrder.moving(e[0].localID, to: 0, in: [e[0].localID, e[1].localID]), "no move")
        XCTAssertNil(ShelfOrder.moving(UUID(), to: 0, in: [e[0].localID]), "not in the list")
    }

    func testAMoveAfterAConflictRepairsDuplicatesAndGapsAs012InOneSave() throws {
        let store = try AccountStore.inMemory()
        let e = try shelf([5, nil, 5, 0, nil], in: store)
        let saves = SaveCounter(store)

        XCTAssertTrue(try store.moveShelfEntry(e[4].localID, by: -1))

        XCTAssertEqual(saves.count, 1, "one store write")
        XCTAssertEqual(try order(store), [e[3], e[0], e[2], e[4], e[1]].map(\.localID))
        XCTAssertEqual(try store.currentShelfEntriesInOrder().map(\.position), [0, 1, 2, 3, 4])
        // The first bag kept its 0: four updates, one per changed bag.
        XCTAssertEqual(try queue(store), Array(repeating: "update shelf_entry", count: 4))
        XCTAssertTrue(try store.outboxOperations(for: e[3].localID).isEmpty)
        XCTAssertEqual(e[3].syncState, .synced)
        // On disk.
        let disk = ModelContext(store.container)
        let saved = try disk.fetch(FetchDescriptor<StoredShelfEntry>())
        XCTAssertEqual(Set(saved.compactMap(\.position)), [0, 1, 2, 3, 4])
    }

    // MARK: - Moves

    func testAMoveRewritesThePositionsAndQueuesOnlyTheChangedBags() throws {
        let store = try AccountStore.inMemory()
        let e = try shelf([0, 1, 2], in: store)

        XCTAssertTrue(try store.moveShelfEntry(e[1].localID, by: 1))
        XCTAssertEqual(try order(store), [e[0], e[2], e[1]].map(\.localID))
        XCTAssertEqual([e[0], e[1], e[2]].map(\.position), [0, 2, 1])
        XCTAssertEqual(Set(try store.outboxOperations().map(\.localID)), [e[1].localID, e[2].localID])

        // Again before a sync: the queued updates carry it, nothing more is queued.
        XCTAssertTrue(try store.moveShelfEntry(e[1].localID, to: 0))
        XCTAssertEqual(try order(store), [e[1], e[0], e[2]].map(\.localID))
        XCTAssertEqual(try queue(store), ["update shelf_entry", "update shelf_entry", "update shelf_entry"])

        // Nothing to do: at the end, an unknown bag, the same place.
        XCTAssertFalse(try store.moveShelfEntry(e[2].localID, by: 1))
        XCTAssertFalse(try store.moveShelfEntry(e[1].localID, by: -1))
        XCTAssertFalse(try store.moveShelfEntry(UUID(), to: 0))
        XCTAssertFalse(try store.moveShelfEntry(e[0].localID, to: 1))
        XCTAssertEqual(try queue(store).count, 3)
    }

    func testAFinishedOrRemovedBagCannotBeMovedAndAFailedMoveChangesNothing() throws {
        let store = try AccountStore.inMemory()
        let e = try shelf([0, 1, 2], in: store)
        try store.setFinished(true, for: e[2])
        XCTAssertFalse(try store.moveShelfEntry(e[2].localID, to: 0), "a finished bag has no place")
        let queued = try queue(store)

        store.willSave = { throw WriteFailed() }
        XCTAssertThrowsError(try store.moveShelfEntry(e[1].localID, to: 0))
        store.willSave = nil

        XCTAssertFalse(store.context.hasChanges)
        XCTAssertEqual([e[0], e[1]].map(\.position), [0, 1])
        XCTAssertEqual([e[0], e[1]].map(\.syncState), [.synced, .synced])
        XCTAssertEqual(try queue(store), queued)
    }

    // MARK: - New bags

    private func addBagFromTheEditor(_ store: AccountStore) throws -> StoredShelfEntry {
        let id = try XCTUnwrap(ShelfEntryEditorModel(mode: .add(try StoreFixtures.bean()), store: store).save())
        return try XCTUnwrap(try store.shelfEntry(localID: id))
    }

    func testANewBagJoinsAtTheFront() throws {
        // An empty shelf: position 0, the create carries it.
        let empty = try AccountStore.inMemory()
        let first = try addBagFromTheEditor(empty)
        XCTAssertEqual(first.position, 0)
        XCTAssertEqual(try queue(empty), ["create shelf_entry"])
        XCTAssertEqual(try first.apiInput().position, 0)

        // A shelf never ordered: in front of it, the other bags untouched.
        let unordered = try AccountStore.inMemory()
        let old = try shelf([nil, nil], in: unordered)
        let new = try addBagFromTheEditor(unordered)
        XCTAssertEqual(try order(unordered), [new, old[0], old[1]].map(\.localID))
        XCTAssertEqual(old.map(\.position), [nil, nil])
        XCTAssertEqual(try queue(unordered), ["create shelf_entry"])

        // Room in front: one below the lowest, the other bags untouched.
        let room = try AccountStore.inMemory()
        let spaced = try shelf([3, 4], in: room)
        let front = try addBagFromTheEditor(room)
        XCTAssertEqual(front.position, 2)
        XCTAssertEqual(try order(room).first, front.localID)
        XCTAssertEqual(try queue(room), ["create shelf_entry"])
        XCTAssertEqual(spaced.map(\.position), [3, 4])

        // No room: the others move back, in the same save, each queued once.
        let full = try AccountStore.inMemory()
        let packed = try shelf([0, 1], in: full)
        let saves = SaveCounter(full)
        let joined = try addBagFromTheEditor(full)
        XCTAssertEqual(saves.count, 1)
        XCTAssertEqual(try order(full), [joined, packed[0], packed[1]].map(\.localID))
        XCTAssertEqual(try full.currentShelfEntriesInOrder().map(\.position), [0, 1, 2])
        XCTAssertEqual(try queue(full), ["create shelf_entry", "update shelf_entry", "update shelf_entry"])
    }

    // MARK: - Finished bags

    func testAFinishedBagLeavesTheOrderAndComesBackAtTheEnd() throws {
        let store = try AccountStore.inMemory()
        let e = try shelf([0, 1, 2], in: store)

        XCTAssertTrue(try store.setFinished(true, for: e[0]))
        XCTAssertNil(e[0].position)
        XCTAssertNil(try e[0].apiInput().position, "a finished bag sends no position")
        XCTAssertEqual(try order(store), [e[1], e[2]].map(\.localID))
        XCTAssertEqual(try queue(store), ["update shelf_entry"])

        XCTAssertTrue(try store.setFinished(false, for: e[0]))
        XCTAssertEqual(e[0].position, 3)
        XCTAssertEqual(try order(store), [e[1], e[2], e[0]].map(\.localID))
        XCTAssertEqual(try queue(store), ["update shelf_entry"], "the update not sent yet carries it")
    }

    func testABagPutBackOnAShelfNeverOrderedComesAfterEveryBag() throws {
        let store = try AccountStore.inMemory()
        let e = try shelf([nil, nil, nil], in: store)
        try store.setFinished(true, for: e[0])

        try store.setFinished(false, for: e[0])

        // Without positions the others would sort after it, so all three are numbered.
        XCTAssertEqual(try order(store), [e[1], e[2], e[0]].map(\.localID))
        XCTAssertEqual([e[1], e[2], e[0]].map(\.position), [0, 1, 2])
        XCTAssertEqual(Set(try store.outboxOperations().map(\.localID)), Set(e.map(\.localID)))
    }

    // MARK: - The default bag for Add Brew

    func testMakeDefaultMovesTheBagToTheFirstPlaceAndTheOthersWriteNothing() throws {
        let store = try AccountStore.inMemory()
        let e = try shelf([0, 1, 2], in: store)
        let model = ShelfModel(store: store)
        model.reload()

        XCTAssertEqual(model.makeDefault(e[2].localID), .moved)
        model.reload()
        XCTAssertEqual(model.sceneRows.map(\.id), [e[2], e[0], e[1]].map(\.localID))
        XCTAssertEqual(model.defaultBagID, e[2].localID)

        XCTAssertEqual(model.makeDefault(e[2].localID), .nothingToMove, "already first")
        XCTAssertEqual(model.makeDefault(UUID()), .nothingToMove, "unknown bag")
        model.reload()
        XCTAssertEqual(model.sceneRows.map(\.id), [e[2], e[0], e[1]].map(\.localID))
    }

    /// The whole path of "Set as primary" (M2-T153): the store's order, then the first page of the shelf.
    func testMakeDefaultFromTheSecondPageShowsTheFirstPageWithTheBag() throws {
        let store = try AccountStore.inMemory()
        let e = try shelf([0, 1, 2, 3], in: store)
        let model = ShelfModel(store: store)
        model.reload()
        let carousel = HomeCarouselModel(bagIDs: model.sceneRows.map(\.id))
        carousel.tilesPerPage = 3
        carousel.goNext()
        XCTAssertEqual(carousel.selectedPage, 1)

        XCTAssertTrue(carousel.makePrimary(e[3].localID) { model.makeDefault($0) == .moved })
        model.reload()
        carousel.update(bagIDs: model.sceneRows.map(\.id))

        XCTAssertEqual(carousel.selectedPage, 0)
        XCTAssertEqual(carousel.items[1], .bag(e[3].localID))
        XCTAssertEqual(carousel.brewTargetBagID, e[3].localID)
    }

    func testTheDefaultBagIsTheFirstOfTheOrderAndTheListKeepsItsOwnOrder() throws {
        let store = try AccountStore.inMemory()
        let e = try shelf([1, 0, nil], in: store)
        let model = ShelfModel(store: store)
        model.reload()

        XCTAssertEqual(model.sceneRows.map(\.id), [e[1], e[0], e[2]].map(\.localID))
        XCTAssertEqual(model.defaultBagID, e[1].localID)
        XCTAssertEqual(try store.defaultBrewBag()?.localID, e[1].localID)
        XCTAssertEqual(model.currentRows.map(\.id), e.map(\.localID), "the shelf list keeps the store's order")
        // Add Brew on the title screen, with the scan tile selected (as at launch).
        let carousel = HomeCarouselModel(bagIDs: model.sceneRows.map(\.id))
        XCTAssertEqual(carousel.selection, .scan)
        XCTAssertEqual(carousel.brewTargetBagID, e[1].localID)

        // "Move up" on the second bag makes it the default.
        XCTAssertEqual(model.moveBag(e[0].localID, by: -1), .moved)
        model.reload()
        carousel.update(bagIDs: model.sceneRows.map(\.id))
        XCTAssertEqual(model.defaultBagID, e[0].localID)
        XCTAssertEqual(carousel.brewTargetBagID, e[0].localID)
        XCTAssertEqual(model.currentRows.map(\.id), e.map(\.localID))

        // A drop of the last bag on the first one.
        XCTAssertEqual(model.moveBag(e[2].localID, to: e[0].localID), .moved)
        model.reload()
        XCTAssertEqual(model.defaultBagID, e[2].localID)
        XCTAssertEqual(model.moveBag(e[2].localID, by: -1), .nothingToMove, "already first")

        // A failed write: reported, and the scene keeps the store's order.
        let before = model.sceneRows.map(\.id)
        store.willSave = { throw WriteFailed() }
        XCTAssertEqual(model.moveBag(e[2].localID, by: 1), .failed)
        store.willSave = nil
        XCTAssertEqual(model.sceneRows.map(\.id), before)
        XCTAssertEqual(try order(store), before)

        // The default bag finished: the next one is the default.
        try store.setFinished(true, for: e[2])
        model.reload()
        XCTAssertEqual(model.defaultBagID, e[0].localID)
        try store.setFinished(true, for: e[0])
        try store.setFinished(true, for: e[1])
        model.reload()
        XCTAssertNil(model.defaultBagID)
    }

    // MARK: - The bag screen's buttons

    func testTheBagScreenMovesTheBagWithTheSameRuleAsTheScene() throws {
        let store = try AccountStore.inMemory()
        let e = try shelf([0, 1, nil], in: store)
        let editor = ShelfEntryEditorModel(mode: .edit(e[0].localID), store: store)
        XCTAssertEqual(editor.shelfPlace, ShelfOrder.Place(canMoveUp: false, canMoveDown: true, isFirst: true))
        XCTAssertEqual(editor.shelfPlace, ShelfOrder.place(of: e[0].localID, in: try order(store)))

        XCTAssertEqual(editor.moveOnShelf(by: -1), .nothingToMove, "the first bag cannot move up")
        XCTAssertEqual(editor.moveOnShelf(by: 1), .moved)
        XCTAssertEqual(try order(store), [e[1], e[0], e[2]].map(\.localID))
        XCTAssertEqual(editor.shelfPlace, ShelfOrder.Place(canMoveUp: true, canMoveDown: true, isFirst: false))
        XCTAssertNil(editor.failure)

        // A failed write says so and changes nothing.
        store.willSave = { throw WriteFailed() }
        XCTAssertEqual(editor.moveOnShelf(by: -1), .failed)
        store.willSave = nil
        XCTAssertEqual(editor.failure, .saveFailed)
        XCTAssertEqual(try order(store), [e[1], e[0], e[2]].map(\.localID))

        // Not offered for a finished bag, or for a bag alone on the shelf.
        try store.setFinished(true, for: e[2])
        XCTAssertEqual(ShelfEntryEditorModel(mode: .edit(e[2].localID), store: store).shelfPlace, .none)
        try store.setFinished(true, for: e[1])
        let alone = ShelfEntryEditorModel(mode: .edit(e[0].localID), store: store)
        XCTAssertFalse(alone.shelfPlace.isOffered)
    }

    func testMakePrimaryMovesTheBagToPlaceZeroAndTheOthersShift() throws {
        let store = try AccountStore.inMemory()
        let e = try shelf([0, 1, 2], in: store)
        let editor = ShelfEntryEditorModel(mode: .edit(e[2].localID), store: store)
        XCTAssertTrue(editor.canMakePrimary)
        XCTAssertFalse(editor.isPrimary)

        let saves = SaveCounter(store)
        XCTAssertEqual(editor.makePrimary(), .moved)
        XCTAssertEqual(saves.count, 1, "one store write")
        XCTAssertEqual(try order(store), [e[2], e[0], e[1]].map(\.localID))
        XCTAssertFalse(editor.canMakePrimary)
        XCTAssertTrue(editor.isPrimary, "the button turns into the label")
        XCTAssertNil(editor.failure)

        // Idempotent: the first bag writes nothing.
        XCTAssertEqual(editor.makePrimary(), .nothingToMove)
        XCTAssertEqual(saves.count, 1)
        XCTAssertEqual(try order(store), [e[2], e[0], e[1]].map(\.localID))
    }

    func testAFailedMakePrimaryLeavesTheOrderAndSaysSo() throws {
        let store = try AccountStore.inMemory()
        let e = try shelf([0, 1], in: store)
        let editor = ShelfEntryEditorModel(mode: .edit(e[1].localID), store: store)
        store.willSave = { throw WriteFailed() }
        XCTAssertEqual(editor.makePrimary(), .failed)
        store.willSave = nil
        XCTAssertEqual(editor.failure, .saveFailed)
        XCTAssertEqual(try order(store), [e[0], e[1]].map(\.localID))
        XCTAssertTrue(editor.canMakePrimary, "still offered")
    }

    func testNeitherControlForAFinishedBagOrABagAlone() throws {
        let store = try AccountStore.inMemory()
        let e = try shelf([0, 1], in: store)
        try store.setFinished(true, for: e[1])
        let alone = ShelfEntryEditorModel(mode: .edit(e[0].localID), store: store)
        XCTAssertFalse(alone.canMakePrimary)
        XCTAssertFalse(alone.isPrimary, "a bag alone is not labelled")
        let finished = ShelfEntryEditorModel(mode: .edit(e[1].localID), store: store)
        XCTAssertFalse(finished.canMakePrimary)
        XCTAssertFalse(finished.isPrimary)
        XCTAssertEqual(finished.makePrimary(), .nothingToMove)
    }

    // MARK: - Sync

    private func pull(_ harness: Harness) async throws -> PullReport {
        let result = await Puller(store: harness.store, client: harness.server.client()).pull()
        guard case .completed(let report) = result else {
            XCTFail("pull did not complete: \(result)")
            throw PullDidNotComplete()
        }
        return report
    }

    /// The `position` of a request's body, nil when the body has none.
    private func sentPosition(_ request: RecordedRequest) throws -> Int? {
        let body = try XCTUnwrap(JSONSerialization.jsonObject(with: XCTUnwrap(request.body)) as? [String: Any])
        return body["position"] as? Int
    }

    func testEveryReplaceSendsTheCurrentPositionAndAFinishedBagSendsNone() async throws {
        let harness = try makeHarness()
        let e = try shelf([nil, nil], in: harness.store, server: harness.server)

        try harness.store.moveShelfEntry(e[1].localID, to: 0)
        var result = await harness.engine.drain()

        XCTAssertEqual(result, .idle)
        // Each plain update reads the server's coffee first (ADR 0064 point 9, M2-T152).
        XCTAssertEqual(harness.server.log.filter { line in line.hasPrefix("PUT") }.sorted(), ["PUT /shelf/\(e[0].serverID ?? "")", "PUT /shelf/\(e[1].serverID ?? "")"].sorted())
        XCTAssertEqual(harness.server.log.filter { line in line.hasPrefix("GET") }.count, 2)
        XCTAssertEqual(harness.server.backend.shelfEntries[e[1].serverID ?? ""]?.position, 0)
        XCTAssertEqual(harness.server.backend.shelfEntries[e[0].serverID ?? ""]?.position, 1)

        // Another edit of a bag sends its position again (a PUT is a full replace).
        try harness.store.update(e[1]) { item in
            item.bagSize = try StoreFixtures.last(Vocabulary.BagSize.self)
        }
        result = await harness.engine.drain()
        XCTAssertEqual(result, .idle)
        XCTAssertEqual(try sentPosition(try XCTUnwrap(harness.server.requests.last)), 0)
        XCTAssertEqual(harness.server.backend.shelfEntries[e[1].serverID ?? ""]?.position, 0, "not erased")

        // Finished: the body has no position, so the server's is cleared.
        try harness.store.setFinished(true, for: e[1])
        result = await harness.engine.drain()
        XCTAssertEqual(result, .idle)
        XCTAssertNil(try sentPosition(try XCTUnwrap(harness.server.requests.last)))
        XCTAssertNil(harness.server.backend.shelfEntries[e[1].serverID ?? ""]?.position)
        XCTAssertTrue(try harness.store.outboxOperations().isEmpty)
    }

    func testAPullReadsAnAbsentPositionAsNoneAndASecondPullChangesNothing() async throws {
        let harness = try makeHarness()
        harness.server.backend.seed(bean: try StoreFixtures.bean())
        harness.server.backend.seed(shelfEntry: FakeSyncBackend.id(910), try values(position: 3))
        harness.server.backend.seed(shelfEntry: FakeSyncBackend.id(911), try values())
        // A duplicate left by two devices.
        harness.server.backend.seed(shelfEntry: FakeSyncBackend.id(912), try values(position: 3))

        let first = try await pull(harness)

        XCTAssertEqual(first.inserted, 3)
        XCTAssertEqual(try harness.store.shelfEntry(serverID: FakeSyncBackend.id(910))?.position, 3)
        XCTAssertNil(try harness.store.shelfEntry(serverID: FakeSyncBackend.id(911))?.position)
        XCTAssertEqual(try harness.store.currentShelfEntriesInOrder().map(\.position), [3, 3, nil])
        let saves = SaveCounter(harness.store)
        let second = try await pull(harness)
        XCTAssertEqual(second.updated, 0)
        XCTAssertEqual(saves.count, 0)
        XCTAssertTrue(try harness.store.outboxOperations().isEmpty, "nothing is written back to repair it")
    }

    /// ADR 0025: a local move that is not sent yet keeps its positions through a pull and is the
    /// last write when it is sent; a synced bag takes a position changed on another device.
    func testALocalMoveWinsWhenSentLastAndAMoveElsewhereIsTakenWhenSynced() async throws {
        let harness = try makeHarness()
        let e = try shelf([0, 1], in: harness.store, server: harness.server)
        let ids = e.map { entry in entry.serverID ?? "" }

        // Moved here, and differently on another device, before the next sync.
        try harness.store.moveShelfEntry(e[1].localID, to: 0)
        harness.server.backend.seed(shelfEntry: ids[0], try values(position: 7))
        let kept = try await pull(harness)
        XCTAssertEqual(kept.keptPending, 2)
        XCTAssertEqual([e[0], e[1]].map(\.position), [1, 0])
        let result = await harness.engine.drain()
        XCTAssertEqual(result, .idle)
        XCTAssertEqual(ids.map { id in harness.server.backend.shelfEntries[id]?.position }, [1, 0])

        // Then another device moves them back: taken, nothing sent.
        harness.server.backend.seed(shelfEntry: ids[0], try values(position: 0))
        harness.server.backend.seed(shelfEntry: ids[1], try values(position: 1))
        let taken = try await pull(harness)
        XCTAssertEqual(taken.updated, 2)
        XCTAssertEqual(try order(harness.store), e.map(\.localID))
        XCTAssertTrue(try harness.store.outboxOperations().isEmpty)
    }

    /// A create repeated after a lost answer (ADR 0025, M19-T64) sends the body it sent then, position included, with
    /// the same key: the server answers the entry it stored and keeps one, in front.
    func testAnUnansweredCreateIsAnsweredByItsKeyWithItsPosition() async throws {
        let harness = try makeHarness()
        let apiBean = try StoreFixtures.bean()
        harness.server.backend.seed(bean: apiBean)
        var bean = StoredBean(apiBean)
        try harness.store.addBean(&bean, syncState: .synced)
        let backend = harness.server.backend
        let posts = Counter()
        backend.setOverride { request in
            guard request.method == "POST", posts.next() == 0 else {
                return nil
            }
            _ = try backend.respond(request)
            throw URLError(.networkConnectionLost)
        }
        var entry = StoredShelfEntry(try values())
        try harness.store.addShelfEntry(&entry, bean: bean, inFront: true)
        XCTAssertEqual(entry.position, 0)

        _ = await harness.engine.drain()
        harness.clock.advance(60)
        let result = await harness.engine.drain()

        XCTAssertEqual(result, .idle)
        XCTAssertEqual(harness.server.log, ["POST /shelf", "POST /shelf"])
        XCTAssertEqual(try harness.server.requests.map { request in try sentPosition(request) }, [0, 0])
        XCTAssertEqual(backend.shelfEntries.count, 1)
        XCTAssertEqual(entry.serverID, backend.shelfEntries.keys.first)
        XCTAssertEqual(entry.position, 0)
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
}
