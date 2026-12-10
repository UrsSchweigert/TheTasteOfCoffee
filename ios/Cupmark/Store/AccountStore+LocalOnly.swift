import Foundation
import SwiftData

// Local-only items (M7-T144, ADR 0091). A bean, shelf entry or brew with a `LocalOnlyMark` stays on this device: no
// create, update, coffee change or delete is ever queued for it, and a delete removes it at once. A brew on a marked
// shelf entry counts as marked too, so a brew the person adds to a test bag stays local as well.
//
// Nothing here changes what a normal item does: every other item takes the same path as before.

extension AccountStore {
    /// The mark of the item with `localID`, nil for a normal item.
    func localOnlyMark(for localID: UUID) throws -> LocalOnlyMark? {
        var descriptor = FetchDescriptor<LocalOnlyMark>(predicate: #Predicate<LocalOnlyMark> { mark in mark.localID == localID })
        descriptor.fetchLimit = 1
        return try context.fetch(descriptor).first
    }

    /// Every mark with `tag`.
    func localOnlyMarks(tag: LocalOnlyTag) throws -> [LocalOnlyMark] {
        let raw = tag.rawValue
        return try context.fetch(FetchDescriptor<LocalOnlyMark>(predicate: #Predicate<LocalOnlyMark> { mark in mark.tagRaw == raw }))
    }

    /// Whether nothing about `item` may be queued for the server: it is marked itself, or it is a brew of a marked bag.
    func isLocalOnly<Model: SyncTracked>(_ item: Model) throws -> Bool {
        if try localOnlyMark(for: item.localID) != nil {
            return true
        }
        if let brew = item as? StoredBrew, let entryID = brew.shelfEntry?.localID {
            return try localOnlyMark(for: entryID) != nil
        }
        return false
    }

    /// Flags the item with `localID` as local-only. Does not save: the caller saves it with the item, so both are on
    /// disk together or not at all. Flags an item once.
    func stageLocalOnlyMark(for localID: UUID, tag: LocalOnlyTag) throws {
        if try localOnlyMark(for: localID) == nil {
            context.insert(LocalOnlyMark(itemLocalID: localID, tag: tag))
        }
    }

    /// Deletes the mark of a removed item. Does not save.
    func removeLocalOnlyMark(ofRemoved localID: UUID) throws {
        if let mark = try localOnlyMark(for: localID) {
            context.delete(mark)
        }
    }
}
