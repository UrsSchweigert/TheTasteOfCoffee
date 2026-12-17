import CoreData
import Foundation
import SwiftData

// Opening an account's store file with the one baseline schema (M19-T83, ADR 0025 addendum 2026-12-15).
//
// The schema versions 1 to 13 were squashed into one baseline before the public launch. A store written by version 13
// is taken to version 14 by the migration plan (`StoreSchemaV14.swift`), and one of version 14 opens as it is. A store of an older version (only on development and TestFlight devices)
// is first opened as usual: SwiftData migrates it on its own when it can infer the change from the model the store
// file keeps. When that open fails and the file's model is not the baseline's, the file is of an old version the app
// can no longer read: its local copy is reset, nothing else. The store files are removed and a new, empty store is
// made; the server is never asked to change or delete anything, and the next pull fetches the account's data again.
//
// A failure of a file whose model IS the baseline's (a locked device, a full disk) never resets: it is thrown, as
// before, and the screens show the store error (M2-T18).
//
// What a reset loses is what only the device had (docs/04, ADR 0025 addendum): writes still in the outbox, private
// notes (ADR 0044), the bag's own name and maker (ADR 0058), brew photos (ADR 0033) and the bags' own label photos,
// label photos not yet uploaded, local-only test data (ADR 0091) and the change cursors (so the pull is a full one).

/// How a store file was opened.
enum StoreOpenOutcome: Equatable, Sendable {
    /// Opened as it was (or made new, when there was no file).
    case opened
    /// The file was of an old schema the app can no longer read: its local copy was removed and a new, empty store made.
    case reset
}

enum StoreOpening {
    /// The container of the store file at `url`, with `configuration` (whose `url` it is) and `schema`. Resets the local
    /// copy only as described above; throws whatever the open threw otherwise.
    static func container(
        schema: Schema,
        configuration: ModelConfiguration,
        url: URL,
        migrationPlan: (any SchemaMigrationPlan.Type)? = CupmarkMigrationPlan.self,
        models: [any PersistentModel.Type] = CupmarkSchemaV14.models
    ) throws -> (container: ModelContainer, outcome: StoreOpenOutcome) {
        do {
            return (try ModelContainer(for: schema, migrationPlan: migrationPlan, configurations: configuration), .opened)
        } catch {
            // A store of version 13 is taken to version 14 by the plan. A file of an older version the plan does not list
            // (versions 1 to 12) is migrated by SwiftData from the model the file keeps, as before the plan existed.
            if migrationPlan != nil, let migrated = try? ModelContainer(for: schema, configurations: configuration) {
                return (migrated, .opened)
            }
            guard isOfAnotherSchema(url, models: models) else {
                throw error
            }
            try removeStoreFiles(at: url)
            return (try ModelContainer(for: schema, migrationPlan: migrationPlan, configurations: configuration), .reset)
        }
    }

    /// True only when the file at `url` exists, its metadata can be read, and that metadata does not fit the model of
    /// `models`. False for a missing or unreadable file (a locked device), and for a file of the baseline itself.
    static func isOfAnotherSchema(_ url: URL, models: [any PersistentModel.Type] = CupmarkSchemaV14.models) -> Bool {
        guard FileManager.default.fileExists(atPath: url.path(percentEncoded: false)) else {
            return false
        }
        guard
            let metadata = try? NSPersistentStoreCoordinator.metadataForPersistentStore(type: .sqlite, at: url),
            let model = NSManagedObjectModel.makeManagedObjectModel(for: models)
        else {
            return false
        }
        return !model.isConfiguration(withName: nil, compatibleWithStoreMetadata: metadata)
    }

    /// Removes the store file at `url` with SwiftData's `-wal` and `-shm` files (`AccountLocalData.storeFileSuffixes`).
    /// Only these three files: the account's photo folders are swept by the store open that follows, as at every open.
    static func removeStoreFiles(at url: URL) throws {
        // Journal files first, the main file last: a failure part-way never leaves a stale journal beside a new database.
        for suffix in AccountLocalData.storeFileSuffixes.reversed() {
            try AccountLocalData.removeIfPresent(URL(filePath: url.path(percentEncoded: false) + suffix, directoryHint: .notDirectory))
        }
    }
}
