import Foundation
import SwiftData
import XCTest
@testable import Cupmark

/// Writes apart (`AccountStore.writeApart`): the write runs in a throwaway context and saves it once. A failure leaves
/// the main context as it was without any discard; a success shows in the models the main context already holds (the
/// changed ones read again, the deleted ones gone), and the screens hear of it only after the throwaway context is
/// gone. Inside another write, or while the main context has unsaved changes, the write runs in the main context as
/// before. The full before-and-after comparison of every family is `RollbackPinTests`.
@MainActor
final class WriteApartTests: XCTestCase {
    private struct WriteFailed: Error {}

    private static let paid = Entitlement(state: .subscribed)

    private func storeWithEntry() throws -> (AccountStore, StoredShelfEntry) {
        let store = try AccountStore.inMemory()
        store.onDiscardFault = { fault in XCTFail("discard fault \(fault)") }
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        XCTAssertFalse(store.context.hasChanges)
        return (store, entry)
    }

    private func savedRecipe(in store: AccountStore) throws -> StoredRecipe {
        let recipe = StoredRecipe(API.RecipeInput(vocabularyVersion: Vocabulary.version, parameters: try StoreFixtures.parameters()))
        try store.addRecipe(recipe, syncState: .synced)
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
        entry.roastDateRaw = nil
        try store.markUpdated(entry)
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
        try store.stageSyncCursor("c0", fullPullAt: Date(timeIntervalSince1970: 0), for: .recipes)
        try store.save()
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

    func testTheScreensHearOfTheWriteFromTheMainContext() throws {
        let (store, entry) = try storeWithEntry()
        var heard: [Bool] = []
        let token = NotificationCenter.default.addObserver(forName: AccountStore.didSaveNotification, object: store, queue: nil) { _ in
            MainActor.assumeIsolated {
                heard.append(store.context === store.mainContext && entry.finished)
            }
        }
        defer { NotificationCenter.default.removeObserver(token) }
        var saves = 0
        store.onSave = { saves += 1 }

        XCTAssertTrue(try store.setFinished(true, for: entry))

        XCTAssertEqual(heard, [true], "once, after the throwaway context is gone, with the new value")
        XCTAssertEqual(saves, 1)
    }

    // MARK: - A failure leaves the main context as it was, without a discard

    func testAFailedWriteChangesNothingAndDiscardsNothing() throws {
        let (store, entry) = try storeWithEntry()
        var heard = 0
        let token = NotificationCenter.default.addObserver(forName: AccountStore.didSaveNotification, object: store, queue: nil) { _ in
            heard += 1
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
        XCTAssertNil(store.lastDiscardReport, "nothing was put back: nothing in the main context changed")
        XCTAssertTrue(store.failedSaveCaptures.isEmpty)
        XCTAssertEqual(heard, 0)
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
        XCTAssertNil(store.lastDiscardReport)
    }

    func testASecondSaveAfterAFailedOneIsRefused() throws {
        let (store, entry) = try storeWithEntry()
        var saves = 0
        store.willSave = {
            saves += 1
            if saves == 1 {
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

    // MARK: - When the write runs in the main context

    func testInsideAnotherWriteTheWriteRunsInTheMainContext() throws {
        let (store, entry) = try storeWithEntry()
        store.willSave = { throw WriteFailed() }
        XCTAssertThrowsError(try store.write {
            entry.priceBandID = nil
            _ = try store.setFinished(true, for: entry)
        })
        XCTAssertNotNil(store.lastDiscardReport, "the outer write discarded")
        XCTAssertFalse(entry.finished)
        XCTAssertFalse(store.context.hasChanges)
    }

    func testWithUnsavedChangesInTheMainContextTheWriteRunsThere() throws {
        let (store, entry) = try storeWithEntry()
        let recipe = try savedRecipe(in: store)
        recipe.doseDg = 123
        XCTAssertTrue(store.context.hasChanges)
        XCTAssertTrue(try store.setFinished(true, for: entry))
        // The main context's save stored the unsaved change with the write, as before.
        let disk = try XCTUnwrap(try ModelContext(store.container).fetch(FetchDescriptor<StoredRecipe>()).first)
        XCTAssertEqual(disk.doseDg, 123)
        XCTAssertFalse(store.context.hasChanges)
    }
}
