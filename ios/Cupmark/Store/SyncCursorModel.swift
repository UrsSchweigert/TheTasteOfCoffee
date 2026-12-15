import Foundation
import SwiftData

// The change cursor of one list (M19-T61, ADR 0101). `GET /shelf`, `/brews` and `/recipes` answer a `sync_cursor`; sent
// back as `updated_since`, the next answer holds only what changed since and the ids deleted since. The cursor is the
// server's opaque, signed value (the contract's closed pattern), never typed and never shown. One record per list, in
// the account's own store, so it goes with the store; `SyncHost` removes the records when the account is left (sign-out,
// another account), so the next sign-in pulls in full. The record also says when the list was last pulled in full: an
// incremental pull carries no curator's publish (`curated_revision`, ADR 0069 point 7), so `Puller` pulls a list in full
// again once that is a day old.

/// The three lists the pull reads (`Puller`), as stored in `StoredSyncCursor.listRaw`.
enum SyncList: String, CaseIterable, Sendable {
    case shelf = "shelf"
    case brews = "brews"
    case recipes = "recipes"
}

extension CupmarkSchemaV13 {
    /// The change cursor of one list (schema version 13).
    @Model
    final class StoredSyncCursor {
        /// A `SyncList` raw value: one record per list.
        @Attribute(.unique) var listRaw: String = ""
        /// The `sync_cursor` of the last pull of the list that left nothing out.
        var cursor: String = ""
        /// When the list was last pulled in full (without `updated_since`), by the device's clock.
        var fullPullAt: Date = Date.distantPast

        init(list: SyncList, cursor: String, fullPullAt: Date) {
            self.listRaw = list.rawValue
            self.cursor = cursor
            self.fullPullAt = fullPullAt
        }
    }
}

extension StoredSyncCursor: SavedValuesRestorable {
    static func savedCopy(of model: StoredSyncCursor, in context: ModelContext) throws -> StoredSyncCursor? {
        let raw = model.listRaw
        var descriptor = FetchDescriptor<StoredSyncCursor>(predicate: #Predicate<StoredSyncCursor> { record in record.listRaw == raw })
        descriptor.fetchLimit = 1
        return try context.fetch(descriptor).first
    }

    static var restoredProperties: [RestoredProperty<StoredSyncCursor>] {
        [
            .attribute("cursor", \.cursor),
            .attribute("fullPullAt", \.fullPullAt),
        ]
    }
}

extension AccountStore {
    /// The stored cursor of `list`, nil when there is none.
    func syncCursor(for list: SyncList) throws -> StoredSyncCursor? {
        let raw = list.rawValue
        var descriptor = FetchDescriptor<StoredSyncCursor>(predicate: #Predicate<StoredSyncCursor> { record in record.listRaw == raw })
        descriptor.fetchLimit = 1
        return try context.fetch(descriptor).first
    }

    /// Sets the cursor of `list` (nil removes it) and, when `fullPullAt` is given, the time of its last full pull; a
    /// cursor of an incremental pull keeps the time it had. Does not save: the pull saves it with its merge, so the
    /// cursor never moves past changes the store does not hold.
    func stageSyncCursor(_ cursor: API.SyncCursor?, fullPullAt: Date?, for list: SyncList) throws {
        let existing = try syncCursor(for: list)
        guard let cursor else {
            if let existing {
                context.delete(existing)
            }
            return
        }
        if let existing {
            existing.cursor = cursor
            if let fullPullAt {
                existing.fullPullAt = fullPullAt
            }
        } else {
            // An incremental pull always starts from a stored record, so a new one comes from a full pull.
            context.insert(StoredSyncCursor(list: list, cursor: cursor, fullPullAt: fullPullAt ?? Date.distantPast))
        }
    }

    /// Removes every list's cursor and saves, so the next pull of this store is a full one (sign-out or another
    /// account, `SyncHost.switchTo(_:)`).
    /// A write apart (`writeApart`): on failure every cursor stays.
    func clearSyncCursors() throws {
        guard try !context.fetch(FetchDescriptor<StoredSyncCursor>()).isEmpty else {
            return
        }
        try writeApart {
            for record in try context.fetch(FetchDescriptor<StoredSyncCursor>()) {
                context.delete(record)
            }
            try save()
        }
    }
}
