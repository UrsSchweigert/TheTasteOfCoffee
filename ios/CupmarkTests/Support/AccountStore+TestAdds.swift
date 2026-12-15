import Foundation
import XCTest
@testable import Cupmark

/// The adds as the tests use them: the test makes the model and sets what it needs, the store's
/// add (a write apart, `AccountStore.addBean` and the others) inserts it in its body, and the
/// variable is then the store's own instance, read again by its local id. The model the test
/// made belonged to the write's throwaway context and is not read again; a test that expects the
/// add to fail reads the store, not that model.
extension AccountStore {
    func addBean(_ bean: inout StoredBean, syncState: SyncState = .pendingCreate) throws {
        let made = bean
        let localID = try addBean(syncState: syncState) { made }
        bean = try XCTUnwrap(try self.bean(localID: localID), "the added bean is in the store")
    }

    func addShelfEntry(_ entry: inout StoredShelfEntry, bean: StoredBean, syncState: SyncState = .pendingCreate, inFront: Bool = false) throws {
        let made = entry
        let localID = try addShelfEntry(bean: bean, syncState: syncState, inFront: inFront) { made }
        entry = try XCTUnwrap(try shelfEntry(localID: localID), "the added shelf entry is in the store")
    }

    func addBrew(
        _ brew: inout StoredBrew,
        shelfEntry: StoredShelfEntry,
        syncState: SyncState = .pendingCreate,
        then stageMore: () throws -> Void = {}
    ) throws {
        let made = brew
        let localID = try addBrew(shelfEntry: shelfEntry, syncState: syncState, { made }, then: stageMore)
        brew = try XCTUnwrap(try self.brew(localID: localID), "the added brew is in the store")
    }

    func addRecipe(_ recipe: inout StoredRecipe, syncState: SyncState = .pendingCreate) throws {
        let made = recipe
        let localID = try addRecipe(syncState: syncState) { made }
        recipe = try XCTUnwrap(try self.recipe(localID: localID), "the added recipe is in the store")
    }

    /// A test's own set-up write: `body` changes models of the write's context (read inside it, or
    /// found again with `sameItem`) and the write saves them, apart, as every write of the store
    /// does. The main context's models the test holds show the result afterwards; a model read
    /// inside `body` is not read after it.
    func writeAndSave(_ body: () throws -> Void) throws {
        try writeApart {
            try body()
            try save()
        }
    }
}
