import Foundation
import SwiftData

// The bags' own names and makers in the account's store (M2-T128, ADR 0058). Free for everyone.
// One record per bag. Nothing here queues an outbox operation: the texts never leave the device.
//
// They go with their bag: removing the bag on the device removes them in the same save
// (`markDeleted`, also when the bag stays `pendingDelete`, and `deleteFromDevice` for the sync
// engine, the pull and a discarded sync issue). "Remove Data of Other Accounts" and account
// deletion delete the store file, and the texts with it; a sign-out keeps the store. A bag put on
// another bean keeps them.

extension StoredShelfEntry {
    /// The person's own name for this bag, nil without one (or for a bag that is in no store).
    var ownName: String? {
        ownText?.name
    }

    /// The person's own maker (roaster) for this bag, nil without one.
    var ownMaker: String? {
        ownText?.maker
    }

    private var ownText: OwnBagText? {
        guard let modelContext else {
            return nil
        }
        return (try? modelContext.fetch(AccountStore.ownTextDescriptor(ofShelfEntry: localID)))?.first
    }
}

extension AccountStore {
    fileprivate nonisolated static func ownTextDescriptor(ofShelfEntry entryLocalID: UUID) -> FetchDescriptor<OwnBagText> {
        FetchDescriptor<OwnBagText>(predicate: #Predicate<OwnBagText> { text in text.shelfEntryLocalID == entryLocalID })
    }

    /// Puts the own name and maker of the bag with `entryLocalID` into the context, without
    /// saving: a blank or nil text removes that value. For the add flow, whose one save writes the
    /// bag and its name together. Call it inside a `write { }`. Throws `BagTextError` before
    /// anything changes.
    func stageOwnTexts(name: String?, maker: String?, ofShelfEntry entryLocalID: UUID) throws {
        let new = try OwnBagText.make(shelfEntry: entryLocalID, name: name, maker: maker)
        var existing = try context.fetch(AccountStore.ownTextDescriptor(ofShelfEntry: entryLocalID))
        if let new {
            if existing.isEmpty {
                context.insert(new)
            } else {
                existing.removeFirst().replace(with: new)
            }
        }
        // Without a value the record goes; a second record of one bag should not exist.
        for record in existing {
            context.delete(record)
        }
    }

    /// Saves the own name and maker of the stored bag `entry` (a blank one removes that value):
    /// one write apart (`writeApart`: on failure nothing changes), no outbox operation, the entry
    /// itself unchanged. False, and nothing written, for a bag removed on the device.
    @discardableResult
    func setOwnTexts(name: String?, maker: String?, for entry: StoredShelfEntry) throws -> Bool {
        guard entry.syncState != .pendingDelete else {
            return false
        }
        let localID = entry.localID
        try writeApart {
            try stageOwnTexts(name: name, maker: maker, ofShelfEntry: localID)
            try save()
        }
        return true
    }

    /// Deletes the texts of `item` from the context when `item` is a bag (the user's removal, or
    /// a removal by sync). Does not save.
    func removeOwnTexts<Model: PersistentModel>(ofRemoved item: Model) throws {
        guard let entry = item as? StoredShelfEntry else {
            return
        }
        for record in try context.fetch(AccountStore.ownTextDescriptor(ofShelfEntry: entry.localID)) {
            context.delete(record)
        }
    }
}
