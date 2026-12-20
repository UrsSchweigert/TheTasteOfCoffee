import Foundation
import os
import SwiftData
import XCTest
@testable import Cupmark

/// Writes apart (`AccountStore.writeApart`): the write runs in a throwaway context and saves it once. A failure leaves
/// the main context as it was without any discard; a success shows in the models the main context already holds (the
/// changed ones read again, the deleted ones gone), and the screens hear of it only after the throwaway context is
/// gone. Inside another write the write joins it; while the main context has unsaved changes it is refused. The full
/// before-and-after comparison of every family is `RollbackPinTests`.
@MainActor
final class WriteApartTests: XCTestCase {
    private struct WriteFailed: Error {}

    private static let paid = Entitlement(state: .subscribed)

    private func storeWithEntry() throws -> (AccountStore, StoredShelfEntry) {
        let store = try AccountStore.inMemory()
        store.onStoreFault = { fault in XCTFail("store fault \(fault)") }
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        XCTAssertFalse(store.context.hasChanges)
        return (store, entry)
    }

    private func savedRecipe(in store: AccountStore) throws -> StoredRecipe {
        var recipe = StoredRecipe(API.RecipeInput(vocabularyVersion: Vocabulary.version, parameters: try StoreFixtures.parameters()))
        try store.addRecipe(&recipe, syncState: .synced)
        return recipe
    }

    // MARK: - A success shows in the main context

    func testAHeldModelShowsTheWrittenValues() throws {
        let (store, entry) = try storeWithEntry()
        XCTAssertTrue(try store.setFinished(true, for: entry))
        XCTAssertTrue(entry.finished, "the held entry was read again")
        XCTAssertEqual(entry.syncState, .pendingUpdate)
        XCTAssertFalse(store.context.hasChanges)
        XCTAssertTrue(store.context === store.mainContext, "no throwaway context is left")
        XCTAssertEqual(try store.outboxOperations(for: entry.localID).map(\.actionRaw), [OutboxAction.update.rawValue])
        // The next write of the main context stores the entry with the written values.
        try store.update(entry) { item in
            item.roastDateRaw = nil
        }
        let disk = try XCTUnwrap(try ModelContext(store.container).fetch(FetchDescriptor<StoredShelfEntry>()).first)
        XCTAssertTrue(disk.finished)
        XCTAssertNil(disk.roastDateRaw)
    }

    func testAReturnedModelBelongsToTheMainContext() throws {
        let (store, _) = try storeWithEntry()
        let recipe = try store.saveRecipe(try StoreFixtures.parameters())
        XCTAssertTrue(recipe.modelContext === store.mainContext)
        XCTAssertTrue(try store.recipe(localID: recipe.localID) === recipe)

        let note = try store.savePrivateNote("Note", for: .recipe(recipe.localID), entitlement: Self.paid)
        XCTAssertTrue(note.modelContext === store.mainContext)
        XCTAssertTrue(try store.privateNote(for: .recipe(recipe.localID), entitlement: Self.paid) === note)

        let profile = try store.setProfile(API.Profile(locale: VocabularyLanguage.fallback, consent: API.Consent(contributeToAggregates: false)))
        XCTAssertTrue(profile.modelContext === store.mainContext)
        let edited = try store.setProfile(API.Profile(locale: VocabularyLanguage.fallback, consent: API.Consent(contributeToAggregates: true)))
        XCTAssertTrue(edited === profile)
        XCTAssertTrue(profile.contributeToAggregates)
        XCTAssertFalse(store.context.hasChanges)
    }

    func testADeletedModelLeavesTheMainContext() throws {
        let (store, _) = try storeWithEntry()
        let recipe = try savedRecipe(in: store)
        let note = try store.savePrivateNote("Note", for: .recipe(recipe.localID), entitlement: Self.paid)
        try store.writeAndSave {
            try store.stageSyncCursor("c0", fullPullAt: Date(timeIntervalSince1970: 0), for: .recipes)
        }
        let cursor = try XCTUnwrap(try store.syncCursor(for: .recipes))

        try store.deletePrivateNote(for: .recipe(recipe.localID), entitlement: Self.paid)
        try store.clearSyncCursors()

        XCTAssertNil(note.modelContext, "the held note left the main context")
        XCTAssertNil(cursor.modelContext, "the held cursor left the main context")
        XCTAssertNil(try store.privateNote(for: .recipe(recipe.localID), entitlement: Self.paid))
        XCTAssertNil(try store.syncCursor(for: .recipes))
        XCTAssertFalse(store.context.hasChanges)
        XCTAssertTrue(try ModelContext(store.container).fetch(FetchDescriptor<PrivateNote>()).isEmpty)
    }

    /// What the observer of `testTheScreensHearOfTheWriteFromTheMainContext` reads and records, on the main actor (the
    /// notification is posted there), so the observer's `@Sendable` block captures no non-`Sendable` value.
    @MainActor
    private final class SaveListener {
        let store: AccountStore
        let entry: StoredShelfEntry
        var heard: [Bool] = []

        init(store: AccountStore, entry: StoredShelfEntry) {
            self.store = store
            self.entry = entry
        }
    }

    func testTheScreensHearOfTheWriteFromTheMainContext() throws {
        let (store, entry) = try storeWithEntry()
        let listener = SaveListener(store: store, entry: entry)
        let token = NotificationCenter.default.addObserver(forName: AccountStore.didSaveNotification, object: store, queue: nil) { _ in
            MainActor.assumeIsolated {
                listener.heard.append(listener.store.context === listener.store.mainContext && listener.entry.finished)
            }
        }
        defer { NotificationCenter.default.removeObserver(token) }
        let saves = OSAllocatedUnfairLock(initialState: 0)
        store.onSave = { saves.withLock { $0 += 1 } }

        XCTAssertTrue(try store.setFinished(true, for: entry))

        XCTAssertEqual(listener.heard, [true], "once, after the throwaway context is gone, with the new value")
        XCTAssertEqual(saves.withLock { $0 }, 1)
    }

    // MARK: - A failure leaves the main context as it was, with nothing put back

    func testAFailedWriteChangesNothingAndDiscardsNothing() throws {
        let (store, entry) = try storeWithEntry()
        let heard = OSAllocatedUnfairLock(initialState: 0)
        let token = NotificationCenter.default.addObserver(forName: AccountStore.didSaveNotification, object: store, queue: nil) { _ in
            heard.withLock { $0 += 1 }
        }
        defer { NotificationCenter.default.removeObserver(token) }
        store.willSave = { throw WriteFailed() }

        XCTAssertThrowsError(try store.setFinished(true, for: entry)) { error in
            XCTAssertTrue(error is WriteFailed)
        }

        XCTAssertFalse(entry.finished)
        XCTAssertEqual(entry.syncState, .synced)
        XCTAssertFalse(store.context.hasChanges)
        XCTAssertTrue(store.context === store.mainContext)
        XCTAssertEqual(heard.withLock { $0 }, 0)
        store.willSave = nil
        XCTAssertTrue(try store.outboxOperations().isEmpty)
        XCTAssertTrue(try store.setFinished(true, for: entry), "the next try writes")
        XCTAssertTrue(entry.finished)
    }

    func testABodyThatThrowsAfterItsChangesLeavesNothing() throws {
        let (store, entry) = try storeWithEntry()
        XCTAssertThrowsError(try store.writeApart {
            let own = try XCTUnwrap(try store.shelfEntry(localID: entry.localID))
            XCTAssertFalse(own === entry, "the body works on its own copy")
            own.finished = true
            throw WriteFailed()
        })
        XCTAssertFalse(entry.finished)
        XCTAssertFalse(store.context.hasChanges)
        XCTAssertTrue(store.context === store.mainContext)
    }

    func testASecondSaveAfterAFailedOneIsRefused() throws {
        let (store, entry) = try storeWithEntry()
        let saves = OSAllocatedUnfairLock(initialState: 0)
        store.willSave = {
            if saves.withLock({ count in count += 1; return count }) == 1 {
                throw WriteFailed()
            }
        }
        XCTAssertThrowsError(try store.writeApart {
            let own = try XCTUnwrap(try store.shelfEntry(localID: entry.localID))
            own.finished = true
            XCTAssertThrowsError(try store.save())
            try store.save()
        }) { error in
            XCTAssertEqual(error as? WriteApartError, .earlierSaveFailed)
        }
        XCTAssertFalse(entry.finished)
        XCTAssertFalse(try XCTUnwrap(try ModelContext(store.container).fetch(FetchDescriptor<StoredShelfEntry>()).first).finished)
    }

    // MARK: - A write inside another one, and a main context with a change of its own

    func testInsideAnotherWriteTheWriteJoinsIt() throws {
        let (store, entry) = try storeWithEntry()
        let priceBand = entry.priceBandID
        store.willSave = { throw WriteFailed() }
        XCTAssertThrowsError(try store.writeApart {
            try store.sameItem(entry).priceBandID = nil
            _ = try store.setFinished(true, for: entry)
        })
        XCTAssertFalse(entry.finished)
        XCTAssertEqual(entry.priceBandID, priceBand)
        XCTAssertFalse(store.context.hasChanges)
        XCTAssertTrue(store.context === store.mainContext)
        let disk = try XCTUnwrap(try ModelContext(store.container).fetch(FetchDescriptor<StoredShelfEntry>()).first)
        XCTAssertFalse(disk.finished)
        XCTAssertEqual(disk.priceBandID, priceBand)

        // With working saves both are written in the one write.
        store.willSave = nil
        try store.writeApart {
            let outer = store.context
            XCTAssertFalse(outer === store.mainContext)
            try store.sameItem(entry).priceBandID = nil
            _ = try store.setFinished(true, for: entry)
            XCTAssertTrue(store.context === outer, "the inner write ran in the outer write's context")
        }
        XCTAssertTrue(entry.finished)
        XCTAssertNil(entry.priceBandID)
        XCTAssertFalse(store.context.hasChanges)
    }

    func testWithUnsavedChangesInTheMainContextTheWriteIsRefusedAndStoresNothing() throws {
        let store = try AccountStore.inMemory()
        var faults: [StoreFault] = []
        store.onStoreFault = { fault in faults.append(fault) }
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        let recipe = try savedRecipe(in: store)
        recipe.doseDg = 123
        XCTAssertTrue(store.context.hasChanges)

        XCTAssertThrowsError(try store.setFinished(true, for: entry)) { error in
            XCTAssertEqual(error as? WriteApartError, .mainContextHasChanges)
        }

        XCTAssertEqual(faults, [.mainContextChanged], "a programming error, reported")
        XCTAssertFalse(entry.finished)
        let disk = ModelContext(store.container)
        XCTAssertNotEqual(try XCTUnwrap(try disk.fetch(FetchDescriptor<StoredRecipe>()).first).doseDg, 123, "the stray change is not stored")
        XCTAssertFalse(try XCTUnwrap(try disk.fetch(FetchDescriptor<StoredShelfEntry>()).first).finished, "the refused write is not stored")
        XCTAssertTrue(try store.outboxOperations(for: entry.localID).isEmpty)
    }

    // MARK: - Deletes: the main context ends as the disk

    private static let barcode = "5901234123457"
    private static let otherBeanID = "01JD00000000000000000BEAN2"

    private final class FaultRecorder {
        var faults: [StoreFault] = []
    }

    /// A store with a synced bag (and its synced bean), a second synced bean with no bag, a pending scan (its bean and
    /// bag made on the device), a synced brew and a brew made on the device on the first bag, a recipe made on the
    /// device, all saved; faults are recorded.
    private struct World {
        let store: AccountStore
        let faults: FaultRecorder
        let entry: StoredShelfEntry
        let bean: StoredBean
        let otherBean: StoredBean
        let scannedEntry: StoredShelfEntry
        let pendingBean: StoredBean
        let syncedBrew: StoredBrew
        let localBrew: StoredBrew
        let recipe: StoredRecipe
    }

    private func makeWorld(brewPhotoFiles: BrewPhotoFileStore? = nil) throws -> World {
        let store = try AccountStore.inMemory(brewPhotoFiles: brewPhotoFiles)
        let faults = FaultRecorder()
        store.onStoreFault = { fault in faults.faults.append(fault) }
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        let bean = try XCTUnwrap(entry.bean)
        var otherBean = StoredBean(API.Bean(
            beanId: Self.otherBeanID,
            vocabularyVersion: Vocabulary.version,
            verified: false,
            barcode: nil,
            openFoodFactsMatch: false,
            openFoodFacts: nil,
            pickedAttributes: API.BeanAttributes(process: try StoreFixtures.first(Vocabulary.Process.self)),
            operatorAttributes: API.BeanAttributes()
        ))
        try store.addBean(&otherBean, syncState: .synced)
        let scannedID = try XCTUnwrap(ShelfEntryEditorModel(namedBag: .addScanned(try XCTUnwrap(CanonicalBarcode(Self.barcode))), store: store).save())
        let scannedEntry = try XCTUnwrap(try store.shelfEntry(localID: scannedID))
        let pendingBean = try XCTUnwrap(scannedEntry.bean)
        var syncedBrew = try StoredBrew(try StoreFixtures.brewInput(rated: false), serverID: StoreFixtures.brewID)
        try store.addBrew(&syncedBrew, shelfEntry: entry, syncState: .synced)
        var localBrew = try StoredBrew(try StoreFixtures.brewInput(brewedAt: "2026-11-26T09:00:00.000Z"))
        try store.addBrew(&localBrew, shelfEntry: entry)
        var recipe = StoredRecipe(API.RecipeInput(vocabularyVersion: Vocabulary.version, parameters: try StoreFixtures.parameters()))
        try store.addRecipe(&recipe)
        XCTAssertFalse(store.context.hasChanges)
        return World(
            store: store,
            faults: faults,
            entry: entry,
            bean: bean,
            otherBean: otherBean,
            scannedEntry: scannedEntry,
            pendingBean: pendingBean,
            syncedBrew: syncedBrew,
            localBrew: localBrew,
            recipe: recipe
        )
    }

    /// Reads every relationship of every bean, bag and brew of the main context, so the main context holds them as they
    /// are before the write (what a screen that showed them does).
    private func readEveryRelationship(_ store: AccountStore) throws {
        for bean in try store.context.fetch(FetchDescriptor<StoredBean>()) {
            _ = bean.shelfEntries.map(\.localID)
        }
        for entry in try store.context.fetch(FetchDescriptor<StoredShelfEntry>()) {
            _ = entry.bean?.localID
            _ = entry.brews.map(\.localID)
        }
        for brew in try store.context.fetch(FetchDescriptor<StoredBrew>()) {
            _ = brew.shelfEntry?.localID
        }
    }

    /// The main context after a write apart: no change left, and every model and relationship as on disk.
    private func assertMainContextIsTheDisk(_ world: World, _ label: String, file: StaticString = #filePath, line: UInt = #line) throws {
        let store = world.store
        XCTAssertTrue(store.context === store.mainContext, label, file: file, line: line)
        XCTAssertFalse(store.context.hasChanges, "\(label): a change is left in the main context", file: file, line: line)
        StoreSnapshot.assertEqual(try StoreSnapshot.live(store), try StoreSnapshot.saved(store), "\(label): main context and disk", file: file, line: line)
        XCTAssertEqual(world.faults.faults, [], label, file: file, line: line)
        XCTAssertFalse(store.needsReopening, label, file: file, line: line)
    }

    func testTheSchemaHasOnlyTheToOneRelationshipsTheFollowSetsAgain() {
        // `ToOneLinks` sets a bag's bean and a brew's bag again after the deletes of a write apart; a new relationship
        // needs the same, or a delete in the main context could nullify it where the disk does not.
        var relationships: [String] = []
        for entity in AccountStore.schema.entities {
            for relationship in entity.relationships {
                relationships.append("\(entity.name).\(relationship.name)")
            }
        }
        XCTAssertEqual(relationships.sorted(), ["StoredBean.shelfEntries", "StoredBrew.shelfEntry", "StoredShelfEntry.bean", "StoredShelfEntry.brews"])
    }

    func testRemovingABrewMadeOnTheDeviceLeavesItsBagAsOnDisk() throws {
        let world = try makeWorld()
        try readEveryRelationship(world.store)
        try world.store.markDeleted(world.localBrew)
        XCTAssertNil(world.localBrew.modelContext, "the held brew left the main context")
        XCTAssertEqual(world.entry.brews.map(\.localID), [world.syncedBrew.localID])
        try assertMainContextIsTheDisk(world, "local brew")
    }

    func testRemovingASyncedBrewKeepsItHiddenWithItsBag() throws {
        let world = try makeWorld()
        try readEveryRelationship(world.store)
        try world.store.markDeleted(world.syncedBrew)
        XCTAssertEqual(world.syncedBrew.syncState, .pendingDelete, "the held brew shows the write")
        XCTAssertTrue(world.syncedBrew.shelfEntry === world.entry)
        XCTAssertEqual(try world.store.outboxOperations(for: world.syncedBrew.localID).map(\.actionRaw), [OutboxAction.delete.rawValue])
        try assertMainContextIsTheDisk(world, "synced brew")
    }

    func testRemovingAScannedBagTakesItsPendingBeanAlong() throws {
        let world = try makeWorld()
        try readEveryRelationship(world.store)
        try world.store.markDeleted(world.scannedEntry)
        XCTAssertNil(world.scannedEntry.modelContext)
        XCTAssertNil(world.pendingBean.modelContext)
        XCTAssertNil(try world.store.bean(localID: world.pendingBean.localID))
        try assertMainContextIsTheDisk(world, "scanned bag")
    }

    func testRemovingABeanWithoutBags() throws {
        let world = try makeWorld()
        try readEveryRelationship(world.store)
        try world.store.markDeleted(world.otherBean)
        XCTAssertNil(world.otherBean.modelContext)
        try assertMainContextIsTheDisk(world, "bean")
    }

    func testRemovingABagWithBrewsIsRefusedAndChangesNothing() throws {
        let world = try makeWorld()
        try readEveryRelationship(world.store)
        XCTAssertThrowsError(try world.store.markDeleted(world.entry)) { error in
            XCTAssertEqual(error as? LocalStoreError, .shelfEntryHasBrews)
        }
        XCTAssertEqual(world.entry.syncState, .synced)
        try assertMainContextIsTheDisk(world, "bag with brews")
    }

    func testRemovingARecipe() throws {
        let world = try makeWorld()
        try world.store.deleteRecipe(world.recipe)
        XCTAssertNil(world.recipe.modelContext)
        XCTAssertTrue(try world.store.recipes().isEmpty)
        try assertMainContextIsTheDisk(world, "recipe")
    }

    func testChangingTheCoffeeOffAPendingScanKeepsTheNewBeanInTheMainContext() throws {
        // The pending bean goes with the write; its instance in the main context still named the bag, and deleting it
        // there nullified the bag's new bean before the follow set it again.
        let world = try makeWorld()
        try readEveryRelationship(world.store)
        XCTAssertTrue(try world.store.changeCoffee(of: world.scannedEntry, to: world.otherBean))
        XCTAssertTrue(world.scannedEntry.bean === world.otherBean)
        XCTAssertEqual(world.otherBean.shelfEntries.map(\.localID), [world.scannedEntry.localID])
        XCTAssertNil(world.pendingBean.modelContext)
        let disk = try ModelContext(world.store.container).fetch(FetchDescriptor<StoredShelfEntry>())
        XCTAssertEqual(disk.first { entry in entry.localID == world.scannedEntry.localID }?.bean?.localID, world.otherBean.localID)
        try assertMainContextIsTheDisk(world, "coffee change off a pending scan")
    }

    func testChangingTheCoffeeOfABagWithBrews() throws {
        let world = try makeWorld()
        try readEveryRelationship(world.store)
        XCTAssertTrue(try world.store.changeCoffee(of: world.entry, to: world.otherBean))
        XCTAssertTrue(world.entry.bean === world.otherBean)
        XCTAssertTrue(world.bean.shelfEntries.isEmpty)
        XCTAssertEqual(Set(world.entry.brews.map(\.localID)), [world.syncedBrew.localID, world.localBrew.localID])
        try assertMainContextIsTheDisk(world, "coffee change")
    }

    func testDiscardingAParkedCreateRemovesTheItemFromTheMainContext() throws {
        let world = try makeWorld()
        try world.store.writeAndSave {
            let operation = try XCTUnwrap(try world.store.outboxOperations(for: world.localBrew.localID).first)
            operation.parked = true
            operation.parkReason = .rejected
            try world.store.sameItem(world.localBrew).syncIssue = .rejected
        }
        try readEveryRelationship(world.store)
        let issue = try XCTUnwrap(try world.store.syncIssues().first { item in item.localID == world.localBrew.localID })

        try world.store.discard(issue)

        XCTAssertNil(world.localBrew.modelContext)
        XCTAssertEqual(world.entry.brews.map(\.localID), [world.syncedBrew.localID])
        try assertMainContextIsTheDisk(world, "discard")
    }

    func testAddingAndRemovingTestData() throws {
        let world = try makeWorld()
        try readEveryRelationship(world.store)
        XCTAssertEqual(try world.store.addTestData(now: BrewPhotoFixtures.start, calendar: try StoreFixtures.calendar("Europe/Berlin")), .added(bags: TestDataPlan.bags.count, brews: TestDataPlan.bags.map(\.brewDaysAgo.count).reduce(0, +)))
        try assertMainContextIsTheDisk(world, "test data added")
        try readEveryRelationship(world.store)
        let removed = try world.store.removeTestData()
        XCTAssertEqual(removed.bags, TestDataPlan.bags.count)
        XCTAssertFalse(try world.store.hasTestData())
        try assertMainContextIsTheDisk(world, "test data removed")
    }

    // MARK: - New models: the caller reads them from the main context

    func testABrewSavedByTheFormBelongsToTheMainContextAndItsBag() throws {
        let world = try makeWorld()
        try readEveryRelationship(world.store)
        let model = BrewFormModel(shelfEntry: world.entry.localID, store: world.store)
        model.draft.method = try StoreFixtures.last(Vocabulary.Method.self)
        let brewID = try XCTUnwrap(model.save())
        let brew = try XCTUnwrap(try world.store.brew(localID: brewID))
        XCTAssertTrue(brew.modelContext === world.store.mainContext)
        XCTAssertTrue(brew.shelfEntry === world.entry)
        XCTAssertTrue(world.entry.brews.contains { held in held === brew })
        try assertMainContextIsTheDisk(world, "brew form")
    }

    func testABagSavedByTheEditorBelongsToTheMainContextAndItsBean() throws {
        let world = try makeWorld()
        try readEveryRelationship(world.store)
        let editor = ShelfEntryEditorModel(mode: .addStored(world.otherBean.localID), store: world.store)
        // A bean without a catalogue name: the bag gets the person's own name in the same write.
        editor.nameInput = "My bag"
        let entryID = try XCTUnwrap(editor.save())
        let entry = try XCTUnwrap(try world.store.shelfEntry(localID: entryID))
        XCTAssertTrue(entry.modelContext === world.store.mainContext)
        XCTAssertTrue(entry.bean === world.otherBean)
        XCTAssertTrue(world.otherBean.shelfEntries.contains { held in held === entry })
        XCTAssertEqual(entry.ownName, "My bag")
        try assertMainContextIsTheDisk(world, "bag editor")
    }

    func testAnOfflineBeanBelongsToTheMainContext() throws {
        let world = try makeWorld()
        let create = API.BeanCreate(
            vocabularyVersion: Vocabulary.version,
            barcode: nil,
            openFoodFactsConfirmed: nil,
            attributes: API.BeanAttributes(process: try StoreFixtures.first(Vocabulary.Process.self))
        )
        let result = try world.store.addOfflineBean(create)
        XCTAssertTrue(result.bean.modelContext === world.store.mainContext)
        XCTAssertTrue(result.picksKept)
        try assertMainContextIsTheDisk(world, "offline bean")
    }

    func testBrewPhotosBelongToTheMainContextAndTheirFilesFollowTheRecords() throws {
        let files = BrewPhotoFileStore(directory: BrewPhotoFixtures.temporaryDirectory())
        let world = try makeWorld(brewPhotoFiles: files)
        let photo = try world.store.addBrewPhoto(to: world.syncedBrew, jpeg: try BrewPhotoFixtures.photo(), createdAt: BrewPhotoFixtures.start)
        XCTAssertTrue(photo.modelContext === world.store.mainContext)
        let shared = try world.store.addBrewPhoto(
            toBrewsWithLocalIDs: [world.syncedBrew.localID, world.localBrew.localID],
            jpeg: try BrewPhotoFixtures.photo(),
            createdAt: BrewPhotoFixtures.start
        )
        XCTAssertEqual(shared.map(\.brewLocalID), [world.syncedBrew.localID, world.localBrew.localID])
        XCTAssertTrue(shared.allSatisfy { record in record.modelContext === world.store.mainContext })
        XCTAssertEqual(BrewPhotoFixtures.names(in: files).count, 2)

        try world.store.deleteBrewPhoto(photo)
        XCTAssertNil(photo.modelContext)
        XCTAssertEqual(BrewPhotoFixtures.names(in: files).count, 1, "the file went after the save")
        try world.store.markDeleted(world.localBrew)
        XCTAssertEqual(BrewPhotoFixtures.names(in: files).count, 1, "the shared file stays for the other brew")
        XCTAssertEqual(world.store.sweepBrewPhotos(), BrewPhotoSweep())
        try assertMainContextIsTheDisk(world, "brew photos")
    }

    // MARK: - The edge paths

    func testRemovalsStagedAfterASaveOfAFailedBodyAreNotDone() throws {
        // A body that saved, staged a file removal and then threw: its record is dropped with the throwaway context, so
        // the record stays on disk, and the file must stay too.
        let files = BrewPhotoFileStore(directory: BrewPhotoFixtures.temporaryDirectory())
        let world = try makeWorld(brewPhotoFiles: files)
        let photo = try world.store.addBrewPhoto(to: world.syncedBrew, jpeg: try BrewPhotoFixtures.photo(), createdAt: BrewPhotoFixtures.start)
        let brewID = world.syncedBrew.localID
        XCTAssertThrowsError(try world.store.writeApart {
            try world.store.save()
            try world.store.removeBrewPhotos(ofBrewLocalID: brewID)
            XCTAssertFalse(world.store.brewPhotoFilesToRemove.isEmpty)
            throw WriteFailed()
        })
        XCTAssertTrue(world.store.brewPhotoFilesToRemove.isEmpty)
        try world.store.addRecipe { StoredRecipe(API.RecipeInput(vocabularyVersion: Vocabulary.version, parameters: try StoreFixtures.parameters())) }
        XCTAssertNotNil(photo.modelContext)
        XCTAssertEqual(BrewPhotoFixtures.names(in: files), [photo.fileName], "the next save left the file of the kept record")
        try assertMainContextIsTheDisk(world, "failed body after a save")
    }

    func testAMainContextThatCannotFollowADeleteIsReportedAndTheNextWriteSavesOnlyItself() throws {
        let world = try makeWorld()
        try readEveryRelationship(world.store)
        struct FollowFailed: Error {}
        world.store.willFollowWriteApart = { throw FollowFailed() }
        let removedID = world.localBrew.localID

        try world.store.markDeleted(world.localBrew)

        world.store.willFollowWriteApart = nil
        XCTAssertEqual(world.faults.faults, [.writeApartNotFollowed], "not silent")
        XCTAssertNil(try world.store.brew(localID: removedID), "a fetch does not find the removed brew")
        let afterWrite = try StoreSnapshot.saved(world.store)
        XCTAssertFalse(afterWrite.keys.contains("StoredBrew \(removedID.uuidString)"), "the write is on disk")

        // The next unrelated write: a recipe and its create, and nothing else; the removed brew does not come back.
        var unrelated = StoredRecipe(API.RecipeInput(vocabularyVersion: Vocabulary.version, parameters: try StoreFixtures.parameters()))
        try world.store.addRecipe(&unrelated)
        var after = try StoreSnapshot.saved(world.store)
        XCTAssertNotNil(after.removeValue(forKey: "StoredRecipe \(unrelated.localID.uuidString)"))
        let added = after.keys.filter { name in afterWrite[name] == nil }
        XCTAssertEqual(added.count, 1, "the next save stored \(added)")
        XCTAssertTrue(added.allSatisfy { name in name.hasPrefix("OutboxOperation ") && name.hasSuffix(unrelated.localID.uuidString) }, "\(added)")
        for name in added {
            after[name] = nil
        }
        StoreSnapshot.assertEqual(after, afterWrite, "after the next save: disk")
        XCTAssertNil(try world.store.brew(localID: removedID))
    }

    func testRemovingABagWhoseRemovedBrewsStayLeavesThoseBrewsWithoutABag() throws {
        // The bag goes at once (made on the device); its brew waits as a removal for the server and loses its bag: the
        // write leaves the brew's bag as none, and the follow keeps it so in the main context.
        let world = try makeWorld()
        let values = try StoreFixtures.brewInput(brewedAt: "2026-11-27T10:00:00.000Z", rated: false)
        var brew = try StoredBrew(values, serverID: FakeSyncBackend.id(960))
        try world.store.addBrew(&brew, shelfEntry: world.scannedEntry, syncState: .synced)
        try world.store.markDeleted(brew)
        XCTAssertEqual(brew.syncState, .pendingDelete)
        XCTAssertTrue(brew.shelfEntry === world.scannedEntry)
        try readEveryRelationship(world.store)

        try world.store.markDeleted(world.scannedEntry)

        XCTAssertNil(world.scannedEntry.modelContext)
        XCTAssertNotNil(brew.modelContext, "the removed brew stays for its delete")
        XCTAssertNil(brew.shelfEntry)
        let disk = try ModelContext(world.store.container).fetch(FetchDescriptor<StoredBrew>())
        let stored = try XCTUnwrap(disk.first { candidate in candidate.localID == brew.localID })
        XCTAssertNil(stored.shelfEntry)
        try assertMainContextIsTheDisk(world, "bag with a removed brew")
    }
}
