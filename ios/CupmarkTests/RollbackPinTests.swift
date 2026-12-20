import Foundation
import os
import SQLite3
import SwiftData
import XCTest
@testable import Cupmark

/// The safety net for replacing the hand-built rollback of `AccountStore+Write.swift` (assessment C4 of the quality
/// plan): for every family of local writes, the write fails halfway, at its save, and afterwards every attribute and
/// every relationship of every model of the store is exactly as before, in the store's own context (the instances the
/// screens hold) and on disk, and the next unrelated save stores nothing of the failed write.
///
/// The failure is injected as `FailedWriteTests` does it: the store's `willSave` hook throws inside `save()`, after the
/// write staged all of its changes. Each family runs twice on a fresh copy of one rich store (`RollbackWorld`): once with
/// working saves, which must change something (so a write that never reaches its save cannot pass by accident), and
/// once with failing saves, which must change nothing. The comparison is `StoreSnapshot`, written from the schema and
/// not from the restore code, so these tests keep their meaning when the restore code is replaced.
///
/// The deletion families also run against a failure of `ModelContext.save()` itself, on a copy of the world opened
/// read-only (as `FailedWriteTests.testASaveThatFailsInTheStoreUndoesADeletionWithRelationships` does it).
@MainActor
final class RollbackPinTests: XCTestCase {
    struct WriteFailed: Error {}

    private let root = FileManager.default.temporaryDirectory.appending(
        path: "RollbackPinTests-\(UUID().uuidString)",
        directoryHint: .isDirectory
    )

    override func tearDown() {
        try? FileManager.default.removeItem(at: root)
        super.tearDown()
    }

    // MARK: - The store every family runs on

    /// One store holding every kind of model, all saved: synced and local items, a pending scan with a queued label
    /// photo, parked operations with flags, a brew photo and its file, an orphaned photo record, private notes, own bag
    /// texts, own bag photo files, local-only test data, bag positions and the change cursor of every list.
    struct RollbackWorld {
        let store: AccountStore
        let files: BrewPhotoFileStore
        /// The bags' own photo files: `current`, `finished`, `refused` and `scannedEntry` have one.
        let bagPhotos: BagLabelPhotoStore
        /// The store faults of the store, recorded instead of the app's `assertionFailure`.
        let faults: FaultRecorder
        let profile: StoredProfile
        /// The bean of `current` and `finished` (`StoreFixtures.bean`).
        let beanA: StoredBean
        /// The bean of `refused`.
        let beanB: StoredBean
        /// A synced bean that no bag names.
        let beanC: StoredBean
        /// Synced, position 1, with `syncedBrew` and `localBrew`, its own texts.
        let current: StoredShelfEntry
        /// Synced and finished, no position, no brews.
        let finished: StoredShelfEntry
        /// Synced, position 2, with a parked (refused) update and its flag, and `refusedBrew`.
        let refused: StoredShelfEntry
        /// The bag of the pending scan, made on the device, position 0.
        let scannedEntry: StoredShelfEntry
        /// The pending bean of the scan, with its look-up and a queued label photo.
        let pendingBean: StoredBean
        /// Synced, unrated, with a photo and a private note.
        let syncedBrew: StoredBrew
        /// Made on the device, rated, with its create queued.
        let localBrew: StoredBrew
        /// Synced, with a parked (refused) update and its flag.
        let refusedBrew: StoredBrew
        /// Synced, with a private note.
        let syncedRecipe: StoredRecipe
        /// Made on the device, with its create queued.
        let localRecipe: StoredRecipe
        let photo: StoredBrewPhoto
    }

    final class FaultRecorder {
        var faults: [StoreFault] = []
    }

    static let barcode = "5901234123457"
    static let knownBarcode = "4006381333931"
    static let beanB = "01JD00000000000000000BEAN2"
    static let beanC = "01JD00000000000000000BEAN3"
    static let finishedEntryID = "01JD00000000000000000SHEF2"
    static let refusedEntryID = "01JD00000000000000000SHEF3"
    static let refusedBrewID = "01JD00000000000000000BREW2"
    static let paid = Entitlement(state: .subscribed)
    static let start = BrewPhotoFixtures.start

    /// A new folder under the test's own temporary root (not created yet).
    private func temporaryFolder() -> URL {
        root.appending(path: UUID().uuidString, directoryHint: .isDirectory)
    }

    private static func plainBean(_ beanID: String) throws -> StoredBean {
        StoredBean(API.Bean(
            beanId: beanID,
            vocabularyVersion: Vocabulary.version,
            verified: false,
            barcode: nil,
            openFoodFactsMatch: false,
            openFoodFacts: nil,
            pickedAttributes: API.BeanAttributes(process: try StoreFixtures.first(Vocabulary.Process.self)),
            operatorAttributes: API.BeanAttributes()
        ))
    }

    private static func parameters(dose: Int) throws -> API.BrewParameters {
        var parameters = try StoreFixtures.parameters()
        parameters.doseDg = dose
        return parameters
    }

    /// Parks the only operation of `item` as refused and flags the item, in one write.
    private static func park<Model: PersistentModel & SyncTracked>(_ store: AccountStore, _ item: Model) throws {
        try store.writeAndSave {
            let operations = try store.outboxOperations(for: item.localID)
            XCTAssertEqual(operations.count, 1)
            for operation in operations {
                operation.parked = true
                operation.parkReason = .rejected
                operation.attemptCount = 3
            }
            try store.sameItem(item).syncIssue = .rejected
        }
    }

    /// The photo folders of one world.
    struct Folders {
        let files: BrewPhotoFileStore
        let bagPhotos: BagLabelPhotoStore
    }

    private func makeFolders() -> Folders {
        Folders(files: BrewPhotoFileStore(directory: temporaryFolder()), bagPhotos: BagLabelPhotoStore(directory: temporaryFolder()))
    }

    /// The world in a new in-memory store, or in a store on `container` (a file on disk).
    private func makeWorld(container: ModelContainer? = nil, folders given: Folders? = nil) throws -> RollbackWorld {
        let folders = given ?? makeFolders()
        let files = folders.files
        let bagPhotos = folders.bagPhotos
        let store = try container.map { container in
            AccountStore(container: container, brewPhotoFiles: files, bagLabelPhotos: bagPhotos)
        } ?? AccountStore.inMemory(brewPhotoFiles: files, bagLabelPhotos: bagPhotos)
        let recorder = FaultRecorder()
        store.onStoreFault = { fault in recorder.faults.append(fault) }

        let profile = try store.setProfile(API.Profile(locale: VocabularyLanguage.fallback, consent: API.Consent(contributeToAggregates: false)))
        try store.writeAndSave {
            try store.sameItem(profile).syncState = .synced
            try store.removeOutboxOperations(for: profile.localID)
        }

        let current = try StoreFixtures.syncedShelfEntry(in: store)
        let beanA = try XCTUnwrap(current.bean)
        var beanB = try Self.plainBean(Self.beanB)
        try store.addBean(&beanB, syncState: .synced)
        var beanC = try Self.plainBean(Self.beanC)
        try store.addBean(&beanC, syncState: .synced)
        var finished = StoredShelfEntry(try StoreFixtures.shelfEntryInput(), serverID: Self.finishedEntryID)
        try store.addShelfEntry(&finished, bean: beanA, syncState: .synced)
        var refusedValues = try StoreFixtures.shelfEntryInput(roastDate: nil)
        refusedValues.beanId = Self.beanB
        var refused = StoredShelfEntry(refusedValues, serverID: Self.refusedEntryID)
        try store.addShelfEntry(&refused, bean: beanB, syncState: .synced)

        // The scan first, while no bag has a position: it takes position 0 and queues no position edit.
        let scannedID = try XCTUnwrap(ShelfEntryEditorModel(namedBag: .addScanned(try XCTUnwrap(CanonicalBarcode(Self.barcode))), store: store).save())
        let scannedEntry = try XCTUnwrap(store.shelfEntry(localID: scannedID))
        let pendingBean = try XCTUnwrap(scannedEntry.bean)
        try store.writeAndSave {
            store.queueLabelPhoto(fileName: "label.jpg", beanLocalID: pendingBean.localID)
        }

        var syncedBrew = try StoredBrew(try StoreFixtures.brewInput(rated: false), serverID: StoreFixtures.brewID)
        try store.addBrew(&syncedBrew, shelfEntry: current, syncState: .synced)
        var localBrew = try StoredBrew(try StoreFixtures.brewInput(brewedAt: "2026-11-26T09:00:00.000Z"))
        try store.addBrew(&localBrew, shelfEntry: current)
        var refusedBrewValues = try StoreFixtures.brewInput(brewedAt: "2026-11-24T07:00:00.000Z", rated: false)
        refusedBrewValues.shelfEntryId = Self.refusedEntryID
        var refusedBrew = try StoredBrew(refusedBrewValues, serverID: Self.refusedBrewID)
        try store.addBrew(&refusedBrew, shelfEntry: refused, syncState: .synced)
        try store.update(refusedBrew) { brew in brew.doseDg = 200 }
        try Self.park(store, refusedBrew)
        try store.update(refused) { entry in entry.bagSizeID = try StoreFixtures.last(Vocabulary.BagSize.self).rawValue }
        try Self.park(store, refused)

        var syncedRecipe = StoredRecipe(API.RecipeInput(vocabularyVersion: Vocabulary.version, parameters: try Self.parameters(dose: 160)), serverID: StoreFixtures.recipeID)
        try store.addRecipe(&syncedRecipe, syncState: .synced)
        var localRecipe = StoredRecipe(API.RecipeInput(vocabularyVersion: Vocabulary.version, parameters: try Self.parameters(dose: 150)))
        try store.addRecipe(&localRecipe)

        let photo = try store.addBrewPhoto(to: syncedBrew, jpeg: try BrewPhotoFixtures.photo(), createdAt: Self.start)
        // A record whose brew is gone, for the sweep.
        try store.writeAndSave {
            store.context.insert(StoredBrewPhoto(brewLocalID: UUID(), fileName: "orphan.jpg", createdAt: Self.start))
        }

        try store.savePrivateNote("Recipe note", for: .recipe(syncedRecipe.localID), entitlement: Self.paid, at: Self.start)
        try store.savePrivateNote("Brew note", for: .brew(syncedBrew.localID), entitlement: Self.paid, at: Self.start)
        try store.setOwnTexts(name: "My bag", maker: "My roaster", for: current)
        try store.addTestData(now: Self.start, calendar: try StoreFixtures.calendar("Europe/Berlin"))

        try FileManager.default.createDirectory(at: bagPhotos.directory, withIntermediateDirectories: true)
        for entry in [current, finished, refused, scannedEntry] {
            try Data("bag photo".utf8).write(to: bagPhotos.url(of: entry.localID))
        }
        XCTAssertEqual(bagPhotos.entries().count, 4)

        try store.writeAndSave {
            try store.sameItem(current).position = 1
            try store.sameItem(refused).position = 2
            let finishedBag = try store.sameItem(finished)
            finishedBag.finished = true
            finishedBag.position = nil
            for list in SyncList.allCases {
                try store.stageSyncCursor("c0x\(list.rawValue)", fullPullAt: Self.start, for: list)
            }
        }

        XCTAssertFalse(store.context.hasChanges, "the world is saved")
        XCTAssertEqual(recorder.faults, [])
        return RollbackWorld(
            store: store,
            files: files,
            bagPhotos: bagPhotos,
            faults: recorder,
            profile: profile,
            beanA: beanA,
            beanB: beanB,
            beanC: beanC,
            current: current,
            finished: finished,
            refused: refused,
            scannedEntry: scannedEntry,
            pendingBean: pendingBean,
            syncedBrew: syncedBrew,
            localBrew: localBrew,
            refusedBrew: refusedBrew,
            syncedRecipe: syncedRecipe,
            localRecipe: localRecipe,
            photo: photo
        )
    }

    // MARK: - The pin

    /// The models of `world`, the names of the brew photo files and the bags that have an own photo file.
    private func snapshot(_ world: RollbackWorld, saved: Bool) throws -> [String: StoreSnapshot.Values] {
        try snapshot(world.store, Folders(files: world.files, bagPhotos: world.bagPhotos), saved: saved)
    }

    private func snapshot(_ store: AccountStore, _ folders: Folders, saved: Bool) throws -> [String: StoreSnapshot.Values] {
        var result = saved ? try StoreSnapshot.saved(store) : try StoreSnapshot.live(store)
        result["BrewPhotoFiles folder"] = ["names": folders.files.entryNames().sorted().joined(separator: ",")]
        result["BagLabelPhotos folder"] = ["bags": folders.bagPhotos.entries().map(\.uuidString).sorted().joined(separator: ",")]
        return result
    }

    /// Runs `write` on two fresh worlds: with working saves it must change the saved store; with every save failing
    /// it must leave every model, every relationship, the photo files and the queue exactly as before.
    /// `expectsThrow`: whether the family throws the save's error (a screen model or the engine report it instead).
    /// `write` is told whether its saves fail.
    private func pin(
        _ family: String,
        expectsThrow: Bool = true,
        file: StaticString = #filePath,
        line: UInt = #line,
        prepare: (RollbackWorld) throws -> Void = { _ in },
        _ write: @MainActor (RollbackWorld, _ failing: Bool) async throws -> Void
    ) async throws {
        // With working saves: the write reaches its save and changes something.
        let control = try makeWorld()
        try prepare(control)
        XCTAssertFalse(control.store.context.hasChanges, "\(family): prepare saves what it changes", file: file, line: line)
        let controlBefore = try snapshot(control, saved: true)
        try await write(control, false)
        XCTAssertNotEqual(try snapshot(control, saved: true), controlBefore, "\(family) wrote nothing with working saves", file: file, line: line)
        XCTAssertEqual(control.faults.faults, [], family, file: file, line: line)

        // With failing saves: nothing changes.
        let world = try makeWorld()
        try prepare(world)
        let before = try snapshot(world, saved: false)
        StoreSnapshot.assertEqual(try snapshot(world, saved: true), before, "\(family), before: disk", file: file, line: line)
        let saves = OSAllocatedUnfairLock(initialState: 0)
        world.store.willSave = {
            saves.withLock { count in count += 1 }
            throw WriteFailed()
        }
        do {
            try await write(world, true)
            if expectsThrow {
                XCTFail("\(family) did not throw", file: file, line: line)
            }
        } catch {
            XCTAssertTrue(expectsThrow, "\(family) threw \(error)", file: file, line: line)
        }
        world.store.willSave = nil
        XCTAssertGreaterThan(saves.withLock { $0 }, 0, "\(family) did not reach a save", file: file, line: line)
        try checkAsBefore(world, before, family, file: file, line: line)
    }

    /// Every model and relationship as `before`, live and on disk; nothing inserted or deleted is left; no store
    /// fault; and the next unrelated save stores only itself.
    private func checkAsBefore(
        _ world: RollbackWorld,
        _ before: [String: StoreSnapshot.Values],
        _ family: String,
        file: StaticString,
        line: UInt
    ) throws {
        let store = world.store
        XCTAssertTrue(store.context.insertedModelsArray.isEmpty, "\(family): an insert is left", file: file, line: line)
        XCTAssertTrue(store.context.deletedModelsArray.isEmpty, "\(family): a delete is left", file: file, line: line)
        StoreSnapshot.assertEqual(try snapshot(world, saved: false), before, "\(family), after: live", file: file, line: line)
        StoreSnapshot.assertEqual(try snapshot(world, saved: true), before, "\(family), after: disk", file: file, line: line)
        XCTAssertEqual(world.faults.faults, [], "\(family): store faults", file: file, line: line)
        XCTAssertFalse(store.needsReopening, family, file: file, line: line)

        // The next unrelated save: a recipe and its create, and nothing else.
        var unrelated = StoredRecipe(API.RecipeInput(vocabularyVersion: Vocabulary.version, parameters: try Self.parameters(dose: 111)))
        try store.addRecipe(&unrelated)
        var after = try snapshot(world, saved: true)
        XCTAssertNotNil(after.removeValue(forKey: "StoredRecipe \(unrelated.localID.uuidString)"), family, file: file, line: line)
        let added = after.keys.filter { name in before[name] == nil }
        XCTAssertEqual(added.count, 1, "\(family): the next save stored \(added)", file: file, line: line)
        XCTAssertTrue(added.allSatisfy { name in name.hasPrefix("OutboxOperation ") && name.hasSuffix(unrelated.localID.uuidString) }, "\(added)", file: file, line: line)
        for name in added {
            after[name] = nil
        }
        StoreSnapshot.assertEqual(after, before, "\(family), after the next save: disk", file: file, line: line)
    }

    private func issue(_ world: RollbackWorld, of localID: UUID) throws -> SyncIssueItem {
        try XCTUnwrap(world.store.syncIssues().first { item in item.localID == localID }, "no sync issue")
    }

    // MARK: - The snapshot itself

    /// The snapshot reads every stored property of every entity of the schema, and nothing else, for every model of
    /// the world.
    func testTheSnapshotReadsEveryStoredProperty() throws {
        let entities = AccountStore.schema.entities
        XCTAssertEqual(Set(entities.map(\.name)), Set(StoreSnapshot.properties.keys))
        for entity in entities {
            let stored = Set(entity.attributes.map(\.name)).union(entity.relationships.map(\.name))
            XCTAssertEqual(StoreSnapshot.properties[entity.name], stored, entity.name)
        }
        let world = try makeWorld()
        let snapshot = try StoreSnapshot.live(world.store)
        var seen = Set<String>()
        for (name, values) in snapshot {
            let entity = String(name.prefix { character in character != " " })
            seen.insert(entity)
            XCTAssertEqual(Set(values.keys), StoreSnapshot.properties[entity], name)
        }
        XCTAssertEqual(seen, Set(StoreSnapshot.properties.keys), "the world holds a model of every entity")
        StoreSnapshot.assertEqual(try StoreSnapshot.saved(world.store), snapshot, "the world on disk")
    }

    // MARK: - AccountStore: items and their operations

    func testAddBean() async throws {
        try await pin("addBean") { world, _ in
            try world.store.addBean { try Self.plainBean(FakeSyncBackend.id(970)) }
        }
    }

    func testAddShelfEntryInFront() async throws {
        try await pin("addShelfEntry, in front") { world, _ in
            try world.store.addShelfEntry(bean: world.beanC, inFront: true) {
                StoredShelfEntry(try StoreFixtures.shelfEntryInput())
            }
        }
    }

    func testAddBrewWithAStagedRecipe() async throws {
        try await pin("addBrew with a staged recipe") { world, _ in
            try world.store.addBrew(shelfEntry: world.refused) {
                try StoredBrew(try StoreFixtures.brewInput(brewedAt: "2026-11-27T10:00:00.000Z"))
            } then: {
                _ = try world.store.stageNewRecipe(try Self.parameters(dose: 222))
            }
        }
    }

    func testAddRecipe() async throws {
        try await pin("addRecipe") { world, _ in
            try world.store.addRecipe { StoredRecipe(API.RecipeInput(vocabularyVersion: Vocabulary.version, parameters: try Self.parameters(dose: 140))) }
        }
    }

    func testSetProfile() async throws {
        try await pin("setProfile") { world, _ in
            try world.store.setProfile(API.Profile(locale: VocabularyLanguage.fallback, consent: API.Consent(contributeToAggregates: true)))
        }
    }

    func testMarkUpdatedAfterAnEdit() async throws {
        try await pin("markUpdated") { world, _ in
            try world.store.update(world.syncedBrew) { brew in
                brew.doseDg = 111
                brew.methodID = try StoreFixtures.last(Vocabulary.Method.self).rawValue
            }
        }
    }

    func testMarkUpdatedOfABagAfterAnEdit() async throws {
        try await pin("markUpdated, bag") { world, _ in
            try world.store.update(world.current) { entry in
                entry.bagSizeID = try StoreFixtures.last(Vocabulary.BagSize.self).rawValue
                entry.roastDateRaw = nil
            }
        }
    }

    func testMarkDeletedOfAFinishedSyncedBag() async throws {
        try await pin("markDeleted, synced bag kept as pending delete") { world, _ in
            try world.store.markDeleted(world.finished)
        }
    }

    func testMarkDeletedOfASyncedBrewWithAPhotoAndANote() async throws {
        try await pin("markDeleted, synced brew with photo and note") { world, _ in
            try world.store.markDeleted(world.syncedBrew)
        }
    }

    func testMarkDeletedOfABrewMadeOnTheDevice() async throws {
        try await pin("markDeleted, local brew removed at once") { world, _ in
            try world.store.markDeleted(world.localBrew)
        }
    }

    func testMarkDeletedOfABean() async throws {
        try await pin("markDeleted, bean") { world, _ in
            try world.store.markDeleted(world.beanC)
        }
    }

    func testMarkDeletedOfAScannedBagDropsItsPendingBean() async throws {
        try await pin("markDeleted, scanned bag and its pending bean") { world, _ in
            try world.store.markDeleted(world.scannedEntry)
        }
    }

    // MARK: - AccountStore+Recipes

    func testSaveRecipe() async throws {
        try await pin("saveRecipe") { world, _ in
            try world.store.saveRecipe(try Self.parameters(dose: 123))
        }
    }

    func testReplaceRecipe() async throws {
        try await pin("replaceRecipe") { world, _ in
            let replacement = try world.store.replaceRecipe(world.syncedRecipe, with: try Self.parameters(dose: 124))
            XCTAssertEqual(replacement, .replaced)
        }
    }

    func testDeleteRecipeWithItsNote() async throws {
        try await pin("deleteRecipe") { world, _ in
            try world.store.deleteRecipe(world.syncedRecipe)
        }
    }

    func testMarkDeletedOfARecipeMadeOnTheDevice() async throws {
        try await pin("markDeleted, local recipe removed at once") { world, _ in
            try world.store.markDeleted(world.localRecipe)
        }
    }

    // MARK: - AccountStore+Rating

    func testRateBrew() async throws {
        try await pin("rateBrew") { world, _ in
            try world.store.rateBrew(world.syncedBrew, rating: RatingValues(try StoreFixtures.rating()))
        }
    }

    // MARK: - AccountStore+Shelf and +ShelfOrder

    func testSetFinished() async throws {
        try await pin("setFinished true") { world, _ in
            let written = try world.store.setFinished(true, for: world.current)
            XCTAssertTrue(written)
        }
    }

    func testPutABagBackOnTheShelf() async throws {
        try await pin("setFinished false, placed at the end") { world, _ in
            let written = try world.store.setFinished(false, for: world.finished)
            XCTAssertTrue(written)
        }
    }

    func testChangeCoffee() async throws {
        try await pin("changeCoffee") { world, _ in
            let written = try world.store.changeCoffee(of: world.current, to: world.beanC)
            XCTAssertTrue(written)
        }
    }

    func testChangeCoffeeOffAPendingBean() async throws {
        try await pin("changeCoffee, the last bag of a pending scan") { world, _ in
            let written = try world.store.changeCoffee(of: world.scannedEntry, to: world.beanC)
            XCTAssertTrue(written)
        }
    }

    func testMoveShelfEntry() async throws {
        try await pin("moveShelfEntry") { world, _ in
            let written = try world.store.moveShelfEntry(world.refused.localID, to: 0)
            XCTAssertTrue(written)
        }
    }

    // MARK: - AccountStore+ShownBean

    func testTakeShownBean() async throws {
        try await pin("takeShownBean") { world, _ in
            var shown = try StoreFixtures.bean()
            shown.operatorAttributes = API.BeanAttributes(origin: try StoreFixtures.first(Vocabulary.Origin.self))
            let written = try world.store.takeShownBean(shown)
            XCTAssertTrue(written)
        }
    }

    // MARK: - AccountStore+BrewPhotos

    func testAddBrewPhoto() async throws {
        try await pin("addBrewPhoto") { world, _ in
            try world.store.addBrewPhoto(to: world.localBrew, jpeg: try BrewPhotoFixtures.photo(), createdAt: Self.start)
        }
    }

    func testAddOneBrewPhotoToSeveralBrews() async throws {
        try await pin("addBrewPhoto to several brews") { world, _ in
            try world.store.addBrewPhoto(
                toBrewsWithLocalIDs: [world.syncedBrew.localID, world.localBrew.localID],
                jpeg: try BrewPhotoFixtures.photo(),
                createdAt: Self.start
            )
        }
    }

    func testDeleteBrewPhotoKeepsItsFile() async throws {
        try await pin("deleteBrewPhoto") { world, _ in
            try world.store.deleteBrewPhoto(world.photo)
        }
    }

    func testSweepBrewPhotos() async throws {
        try await pin("sweepBrewPhotos", expectsThrow: false) { world, _ in
            _ = world.store.sweepBrewPhotos()
        }
    }

    // MARK: - AccountStore+PendingBeans

    /// Turns the pending scan's look-up into `action`, holding the Open Food Facts hit for a confirmation, saved.
    private func ask(_ action: OutboxAction) -> (RollbackWorld) throws -> Void {
        { world in
            try world.store.writeAndSave {
                let operation = try XCTUnwrap(world.store.pendingScanOperation(of: world.pendingBean.localID))
                operation.actionRaw = action.rawValue
                if action == .awaitConfirmation {
                    try world.store.sameItem(world.pendingBean).holdOpenFoodFactsProduct(API.OpenFoodFactsProduct(name: "Test Roast", brand: "Test Roastery", imageId: FakeSyncBackend.id(990)))
                }
            }
        }
    }

    func testAddOfflineBean() async throws {
        try await pin("addOfflineBean", prepare: ask(.awaitConfirmation)) { world, _ in
            let create = API.BeanCreate(
                vocabularyVersion: Vocabulary.version,
                barcode: Self.barcode,
                openFoodFactsConfirmed: nil,
                attributes: API.BeanAttributes(process: try StoreFixtures.first(Vocabulary.Process.self))
            )
            try world.store.addOfflineBean(create, labelPhotoFiles: ["offline.jpg"])
        }
    }

    func testConfirmOpenFoodFacts() async throws {
        try await pin("confirmOpenFoodFacts", prepare: ask(.awaitConfirmation)) { world, _ in
            let picks = API.BeanAttributes(process: try StoreFixtures.first(Vocabulary.Process.self))
            let written = try world.store.confirmOpenFoodFacts(beanLocalID: world.pendingBean.localID, picks: picks)
            XCTAssertTrue(written)
        }
    }

    func testRejectOpenFoodFacts() async throws {
        try await pin("rejectOpenFoodFacts", prepare: ask(.awaitConfirmation)) { world, _ in
            let written = try world.store.rejectOpenFoodFacts(beanLocalID: world.pendingBean.localID)
            XCTAssertTrue(written)
        }
    }

    func testDescribePendingBean() async throws {
        try await pin("describePendingBean", prepare: ask(.awaitDescription)) { world, _ in
            let picks = API.BeanAttributes(process: try StoreFixtures.last(Vocabulary.Process.self))
            let written = try world.store.describePendingBean(beanLocalID: world.pendingBean.localID, picks: picks, labelPhotoFiles: ["described.jpg"])
            XCTAssertTrue(written)
        }
    }

    func testSkipDescription() async throws {
        try await pin("skipDescription", prepare: ask(.awaitDescription)) { world, _ in
            let written = try world.store.skipDescription(beanLocalID: world.pendingBean.localID)
            XCTAssertTrue(written)
        }
    }

    // MARK: - AccountStore+PrivateNotes

    func testSavePrivateNoteOverAnExistingOne() async throws {
        try await pin("savePrivateNote, edit") { world, _ in
            try world.store.savePrivateNote("Changed note", for: .recipe(world.syncedRecipe.localID), entitlement: Self.paid, at: Self.start.addingTimeInterval(60))
        }
    }

    func testSaveANewPrivateNote() async throws {
        try await pin("savePrivateNote, new") { world, _ in
            try world.store.savePrivateNote("New note", for: .brew(world.localBrew.localID), entitlement: Self.paid, at: Self.start.addingTimeInterval(60))
        }
    }

    func testDeletePrivateNote() async throws {
        try await pin("deletePrivateNote") { world, _ in
            try world.store.deletePrivateNote(for: .recipe(world.syncedRecipe.localID), entitlement: Self.paid)
        }
    }

    // MARK: - AccountStore+BagTexts

    func testSetOwnTexts() async throws {
        try await pin("setOwnTexts, change") { world, _ in
            let written = try world.store.setOwnTexts(name: "Other bag", maker: nil, for: world.current)
            XCTAssertTrue(written)
        }
    }

    func testSetOwnTextsOnABagWithoutThem() async throws {
        try await pin("setOwnTexts, new") { world, _ in
            let written = try world.store.setOwnTexts(name: "Refused bag", maker: "Someone", for: world.refused)
            XCTAssertTrue(written)
        }
    }

    func testRemoveOwnTexts() async throws {
        try await pin("setOwnTexts, remove") { world, _ in
            let written = try world.store.setOwnTexts(name: nil, maker: nil, for: world.current)
            XCTAssertTrue(written)
        }
    }

    // MARK: - SyncIssues (the cursor removal of a discard included)

    func testRedoAParkedUpdate() async throws {
        try await pin("redo") { world, _ in
            try world.store.redo(try self.issue(world, of: world.refused.localID))
        }
    }

    func testDiscardAParkedBrewUpdateWithItsCursors() async throws {
        try await pin("discard, brew update: brews and shelf cursors") { world, _ in
            try world.store.discard(try self.issue(world, of: world.refusedBrew.localID))
            XCTAssertNil(try world.store.syncCursor(for: .brews))
            XCTAssertNil(try world.store.syncCursor(for: .shelf))
        }
    }

    func testDiscardAParkedCreateRemovesTheItemAndItsCursor() async throws {
        let parkCreate: (RollbackWorld) throws -> Void = { world in
            try Self.park(world.store, world.localRecipe)
        }
        try await pin("discard, recipe create: item and recipes cursor", prepare: parkCreate) { world, _ in
            try world.store.discard(try self.issue(world, of: world.localRecipe.localID))
            XCTAssertNil(try world.store.syncCursor(for: .recipes))
        }
    }

    // MARK: - SyncCursorModel

    func testClearSyncCursors() async throws {
        try await pin("clearSyncCursors") { world, _ in
            try world.store.clearSyncCursors()
        }
    }

    // MARK: - TestDataSeeder (local-only marks)

    func testRemoveTestData() async throws {
        try await pin("removeTestData") { world, _ in
            try world.store.removeTestData()
        }
    }

    func testAddTestData() async throws {
        let removeFirst: (RollbackWorld) throws -> Void = { world in
            try world.store.removeTestData()
        }
        try await pin("addTestData", prepare: removeFirst) { world, _ in
            try world.store.addTestData(now: Self.start, calendar: try StoreFixtures.calendar("Europe/Berlin"))
        }
    }

    // MARK: - The screens' own writes

    func testBrewFormSave() async throws {
        try await pin("BrewFormModel.save", expectsThrow: false) { world, _ in
            let model = BrewFormModel(shelfEntry: world.current.localID, store: world.store)
            model.draft.method = try StoreFixtures.last(Vocabulary.Method.self)
            _ = model.save()
        }
    }

    func testShelfEntryEditorSaveOfAKnownBarcode() async throws {
        try await pin("ShelfEntryEditorModel.save, scanned", expectsThrow: false) { world, _ in
            let editor = ShelfEntryEditorModel(namedBag: .addScanned(try XCTUnwrap(CanonicalBarcode(Self.knownBarcode))), store: world.store)
            _ = editor.save()
        }
    }

    // MARK: - Sync: the pull's merge and the engine's sends

    func testPullerMerge() async throws {
        try await pin("Puller merge (cursors staged with it)", expectsThrow: false) { world, failing in
            let server = try FakeSyncServer()
            server.backend.setServesChangeCursor(true)
            var values = API.RecipeInput(vocabularyVersion: Vocabulary.version, parameters: try Self.parameters(dose: 190))
            server.backend.seed(recipe: StoreFixtures.recipeID, values)
            values.parameters.doseDg = 191
            server.backend.seed(recipe: FakeSyncBackend.id(971), values)
            let later = Self.start.addingTimeInterval(3600)
            let result = await Puller(store: world.store, client: server.client(), now: { later }).pull()
            if failing {
                XCTAssertEqual(result, .storeFailed)
            }
            withExtendedLifetime(server) {}
        }
    }

    func testSyncEngineDrain() async throws {
        try await pin("SyncEngine drain (first send)", expectsThrow: false) { world, failing in
            let server = try FakeSyncServer()
            let clock = TestClock()
            let engine = SyncEngine(store: world.store, client: server.client(), now: { clock.now }, jitter: { 1 }, sleep: { _ in })
            let result = await engine.drain()
            if failing {
                guard case .waiting = result else {
                    return XCTFail("a failed save waits: \(result)")
                }
                XCTAssertTrue(server.log.isEmpty, "nothing is sent before its attempt is saved")
                let written = try world.store.outboxOperations().allSatisfy { operation in operation.idempotencyKey == nil }
                XCTAssertTrue(written)
            }
            withExtendedLifetime(server) {}
        }
    }

    // MARK: - A failure of ModelContext.save() itself, for the deletion families

    /// The local ids the real-failure writes find their models by.
    struct WorldIDs {
        let scannedEntry: UUID
        let syncedBrew: UUID
        let beanC: UUID
    }

    private enum StoreCopyError: Error {
        case open
        case checkpoint
    }

    private func openContainer(in directory: URL, allowsSave: Bool) throws -> ModelContainer {
        let schema = AccountStore.schema
        let url = directory.appending(path: "account.store", directoryHint: .notDirectory)
        let configuration = ModelConfiguration("RollbackPinTests", schema: schema, url: url, allowsSave: allowsSave, cloudKitDatabase: .none)
        return try ModelContainer(for: schema, configurations: configuration)
    }

    /// Spins the run loop for up to 5 s while `isAlive` holds; true once it no longer does.
    private func waitUntilReleased(_ isAlive: () -> Bool) -> Bool {
        let deadline = Date().addingTimeInterval(5)
        while isAlive(), Date() < deadline {
            RunLoop.current.run(until: Date().addingTimeInterval(0.05))
        }
        return !isAlive()
    }

    /// Writes every frame of the SQLite write-ahead log at `url` into the main file and closes the connection, so a
    /// read-only connection reads one self-contained file.
    private func checkpointAndCloseWriteAheadLog(of url: URL) throws {
        var database: OpaquePointer?
        guard sqlite3_open_v2(url.path(percentEncoded: false), &database, SQLITE_OPEN_READWRITE, nil) == SQLITE_OK, let database else {
            sqlite3_close(database)
            throw StoreCopyError.open
        }
        defer { sqlite3_close(database) }
        var logFrames: Int32 = 0
        var checkpointed: Int32 = 0
        guard sqlite3_wal_checkpoint_v2(database, nil, SQLITE_CHECKPOINT_TRUNCATE, &logFrames, &checkpointed) == SQLITE_OK else {
            throw StoreCopyError.checkpoint
        }
        XCTAssertEqual(logFrames, checkpointed, "every log frame is in the main file")
    }

    /// Builds the world in a writable store on disk, closes it, copies its file and opens the copy read-only, so
    /// `ModelContext.save()` itself fails; then `write` must throw and leave every model, relationship and photo file
    /// exactly as before, live and on disk, with no store fault.
    private func pinRealFailure(
        _ family: String,
        file: StaticString = #filePath,
        line: UInt = #line,
        _ write: (AccountStore, WorldIDs) throws -> Void
    ) throws {
        let base = temporaryFolder()
        let written = base.appending(path: "written", directoryHint: .isDirectory)
        let readOnly = base.appending(path: "read-only", directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: written, withIntermediateDirectories: true)
        try FileManager.default.createDirectory(at: readOnly, withIntermediateDirectories: true)
        let folders = makeFolders()
        var ids: WorldIDs?
        weak var writableContainer: ModelContainer?
        try autoreleasepool {
            let container = try openContainer(in: written, allowsSave: true)
            writableContainer = container
            let world = try makeWorld(container: container, folders: folders)
            ids = WorldIDs(scannedEntry: world.scannedEntry.localID, syncedBrew: world.syncedBrew.localID, beanC: world.beanC.localID)
        }
        XCTAssertTrue(waitUntilReleased { writableContainer != nil }, "the writable container is still open", file: file, line: line)
        for name in ["account.store", "account.store-wal"] {
            let source = written.appending(path: name, directoryHint: .notDirectory)
            if FileManager.default.fileExists(atPath: source.path(percentEncoded: false)) {
                try FileManager.default.copyItem(at: source, to: readOnly.appending(path: name, directoryHint: .notDirectory))
            }
        }
        try checkpointAndCloseWriteAheadLog(of: readOnly.appending(path: "account.store", directoryHint: .notDirectory))
        let worldIDs = try XCTUnwrap(ids)
        weak var readOnlyContainer: ModelContainer?
        defer {
            _ = waitUntilReleased { readOnlyContainer != nil }
        }
        try autoreleasepool {
            let container = try openContainer(in: readOnly, allowsSave: false)
            readOnlyContainer = container
            let store = AccountStore(container: container, brewPhotoFiles: folders.files, bagLabelPhotos: folders.bagPhotos)
            let recorder = FaultRecorder()
            store.onStoreFault = { fault in recorder.faults.append(fault) }
            let before = try snapshot(store, folders, saved: false)
            StoreSnapshot.assertEqual(try snapshot(store, folders, saved: true), before, "\(family), before: disk", file: file, line: line)
            XCTAssertNil(store.willSave, "the store itself fails, not the hook", file: file, line: line)

            XCTAssertThrowsError(try write(store, worldIDs), "\(family) did not throw", file: file, line: line)

            XCTAssertTrue(store.context.insertedModelsArray.isEmpty, "\(family): an insert is left", file: file, line: line)
            XCTAssertTrue(store.context.deletedModelsArray.isEmpty, "\(family): a delete is left", file: file, line: line)
            StoreSnapshot.assertEqual(try snapshot(store, folders, saved: false), before, "\(family), after: live", file: file, line: line)
            StoreSnapshot.assertEqual(try snapshot(store, folders, saved: true), before, "\(family), after: disk", file: file, line: line)
            XCTAssertEqual(recorder.faults, [], "\(family): store faults", file: file, line: line)
            XCTAssertFalse(store.needsReopening, family, file: file, line: line)
        }
    }

    func testMarkDeletedOfAScannedBagWhenTheStoreFails() throws {
        try pinRealFailure("markDeleted, scanned bag, store fails") { store, ids in
            try store.markDeleted(try XCTUnwrap(store.shelfEntry(localID: ids.scannedEntry)))
        }
    }

    func testMarkDeletedOfASyncedBrewWithAPhotoAndANoteWhenTheStoreFails() throws {
        try pinRealFailure("markDeleted, synced brew, store fails") { store, ids in
            try store.markDeleted(try XCTUnwrap(store.brew(localID: ids.syncedBrew)))
        }
    }

    func testChangeCoffeeOffAPendingBeanWhenTheStoreFails() throws {
        try pinRealFailure("changeCoffee off a pending bean, store fails") { store, ids in
            let entry = try XCTUnwrap(store.shelfEntry(localID: ids.scannedEntry))
            let bean = try XCTUnwrap(store.bean(localID: ids.beanC))
            let changed = try store.changeCoffee(of: entry, to: bean)
            XCTAssertTrue(changed)
        }
    }
}
