import Foundation
import SwiftData
import XCTest
@testable import Cupmark

/// The adds that make their model in the write's body (`addBean`, `addShelfEntry`, `addBrew`,
/// `addRecipe`), the edit inside a write (`update`), and `markUpdated`, which belongs inside a
/// write: each runs apart, returns plain values, and leaves the main context equal to the disk;
/// a failure leaves the main context untouched.
@MainActor
final class WriteApartAddsTests: XCTestCase {
    private struct WriteFailed: Error {}

    private func store() throws -> AccountStore {
        let store = try AccountStore.inMemory()
        store.onDiscardFault = { fault in XCTFail("discard fault \(fault)") }
        return store
    }

    private func disk(_ store: AccountStore) -> ModelContext {
        ModelContext(store.container)
    }

    // MARK: - The adds

    func testAnAddReturnsTheLocalIDOfAModelTheMainContextHolds() throws {
        let store = try store()
        let beanID = try store.addBean(syncState: .synced) { StoredBean(try StoreFixtures.bean()) }
        let bean = try XCTUnwrap(try store.bean(localID: beanID))
        XCTAssertTrue(bean.modelContext === store.mainContext)

        let entryID = try store.addShelfEntry(bean: bean) { StoredShelfEntry(try StoreFixtures.shelfEntryInput()) }
        let entry = try XCTUnwrap(try store.shelfEntry(localID: entryID))
        XCTAssertTrue(entry.modelContext === store.mainContext)
        XCTAssertTrue(entry.bean === bean)
        XCTAssertEqual(bean.shelfEntries.map(\.localID), [entryID], "the held bean shows its new bag")

        let brewID = try store.addBrew(shelfEntry: entry) { try StoredBrew(try StoreFixtures.brewInput()) }
        let brew = try XCTUnwrap(try store.brew(localID: brewID))
        XCTAssertTrue(brew.shelfEntry === entry)
        XCTAssertEqual(entry.brews.map(\.localID), [brewID], "the held bag shows its new brew")

        let recipeID = try store.addRecipe { StoredRecipe(API.RecipeInput(vocabularyVersion: Vocabulary.version, parameters: try StoreFixtures.parameters())) }
        XCTAssertNotNil(try store.recipe(localID: recipeID))

        XCTAssertFalse(store.context.hasChanges)
        XCTAssertTrue(store.context === store.mainContext, "no throwaway context is left")
        XCTAssertEqual(try store.outboxOperations().map(\.localID), [entryID, brewID, recipeID], "each create is queued")
        XCTAssertEqual(try disk(store).fetch(FetchDescriptor<StoredBrew>()).first?.shelfEntry?.localID, entryID)
    }

    func testAFailedAddInFrontLeavesTheMainContextUntouched() throws {
        let store = try store()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        let bean = try XCTUnwrap(entry.bean)
        let position = entry.position
        let queued = try store.outboxOperations().count
        store.willSave = { throw WriteFailed() }

        XCTAssertThrowsError(try store.addShelfEntry(bean: bean, inFront: true) { StoredShelfEntry(try StoreFixtures.shelfEntryInput()) })

        store.willSave = nil
        XCTAssertFalse(store.context.hasChanges)
        XCTAssertEqual(entry.position, position, "the bag already there keeps its place")
        XCTAssertEqual(bean.shelfEntries.map(\.localID), [entry.localID])
        XCTAssertEqual(try store.shelfEntries().map(\.localID), [entry.localID])
        XCTAssertEqual(try store.outboxOperations().count, queued)
        XCTAssertEqual(try disk(store).fetch(FetchDescriptor<StoredShelfEntry>()).count, 1)
    }

    func testAMakeThatThrowsAddsNothing() throws {
        let store = try store()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)

        XCTAssertThrowsError(try store.addBrew(shelfEntry: entry) { throw WriteFailed() })

        XCTAssertFalse(store.context.hasChanges)
        XCTAssertTrue(entry.brews.isEmpty)
        XCTAssertTrue(try store.outboxOperations().isEmpty)
    }

    func testAnAddForAModelTheStoreDoesNotHaveAddsNothing() throws {
        let store = try store()
        let stray = StoredBean(try StoreFixtures.bean())

        XCTAssertThrowsError(try store.addShelfEntry(bean: stray) { StoredShelfEntry(try StoreFixtures.shelfEntryInput()) }) { error in
            XCTAssertEqual(error as? WriteApartError, .modelNotFound)
        }

        XCTAssertFalse(store.context.hasChanges)
        XCTAssertTrue(try store.shelfEntries().isEmpty)
    }

    func testASyncedProfileIsAddedOnceAndQueuesNothing() throws {
        let store = try store()
        let values = API.Profile(locale: VocabularyLanguage.fallback, consent: API.Consent(contributeToAggregates: false))
        try store.addSyncedProfile(values)
        try store.addSyncedProfile(values)

        XCTAssertEqual(try disk(store).fetch(FetchDescriptor<StoredProfile>()).count, 1)
        XCTAssertEqual(try store.profile()?.syncState, .synced)
        XCTAssertTrue(try store.outboxOperations().isEmpty)
        XCTAssertFalse(store.context.hasChanges)
    }

    // MARK: - An edit inside the write

    func testAnUpdateEditsTheWritesCopyAndQueuesTheEdit() throws {
        let store = try store()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        let bagSize = try StoreFixtures.last(Vocabulary.BagSize.self).rawValue

        try store.update(entry) { item in
            XCTAssertFalse(item === entry, "the edit goes to the write's own copy")
            item.bagSizeID = bagSize
        }

        XCTAssertEqual(entry.bagSizeID, bagSize, "the held bag was read again")
        XCTAssertEqual(entry.syncState, .pendingUpdate)
        XCTAssertFalse(store.context.hasChanges)
        XCTAssertEqual(try store.outboxOperations(for: entry.localID).map(\.actionRaw), [OutboxAction.update.rawValue])
        XCTAssertEqual(try disk(store).fetch(FetchDescriptor<StoredShelfEntry>()).first?.bagSizeID, bagSize)
    }

    func testAFailedUpdateLeavesTheItemAsItWas() throws {
        let store = try store()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        let before = try entry.apiInput()
        store.willSave = { throw WriteFailed() }

        XCTAssertThrowsError(try store.update(entry) { item in
            item.bagSizeID = try StoreFixtures.last(Vocabulary.BagSize.self).rawValue
            item.roastDateRaw = nil
        })

        store.willSave = nil
        XCTAssertFalse(store.context.hasChanges)
        XCTAssertEqual(try entry.apiInput(), before)
        XCTAssertEqual(entry.syncState, .synced)
        XCTAssertTrue(try store.outboxOperations().isEmpty)
    }

    func testMarkUpdatedOutsideAWriteThrowsAndQueuesNothing() throws {
        let store = try store()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)

        XCTAssertThrowsError(try store.markUpdated(entry)) { error in
            XCTAssertEqual(error as? WriteApartError, .outsideWrite)
        }

        XCTAssertEqual(entry.syncState, .synced)
        XCTAssertTrue(try store.outboxOperations().isEmpty)
        XCTAssertFalse(store.context.hasChanges)
    }
}
