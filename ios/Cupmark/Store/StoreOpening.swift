import CoreData
import Foundation
import SwiftData

// Opening an account's store file (M19-T83, ADR 0025 addendum 2026-12-15 and 2026-12-17).
//
// The schema versions 1 to 13 were squashed into one baseline before the public launch. A store written by version 13,
// 14, 15, 16, 17 or 18 is taken to version 19 by the migration plan (`StoreSchemaV18.swift`), and one of version 19 opens as
// it is. A store of an older version (only on development and TestFlight devices) is not in the plan: when the open with the plan
// fails it is opened again without the plan, and SwiftData migrates it on its own when it can infer the change from the
// model the store file keeps. When both opens fail and the file's model fits none of the known schemas (versions 13 to
// 19), the file is of an old version the app can no longer read: its local copy is reset, nothing else. The store
// files are removed and a new, empty store is made; the server is never asked to change or delete anything, and the next
// pull fetches the account's data again.
//
// A failure of a file whose model IS one of versions 13 to 19 (a locked device, a full disk, an I/O error during
// the migration) never resets: it is thrown, as before, and the screens show the store error (M2-T18).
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
        knownModels: [[any PersistentModel.Type]] = StoreOpening.knownSchemas,
        open: (Schema, ModelConfiguration, (any SchemaMigrationPlan.Type)?) throws -> ModelContainer = { schema, configuration, plan in
            try ModelContainer(for: schema, migrationPlan: plan, configurations: configuration)
        }
    ) throws -> (container: ModelContainer, outcome: StoreOpenOutcome) {
        do {
            return (try open(schema, configuration, migrationPlan), .opened)
        } catch {
            // A store of version 13 to 18 is taken to version 19 by the plan. A file of an older version the plan does not
            // list (versions 1 to 12) is migrated by SwiftData from the model the file keeps, as before the plan existed.
            if migrationPlan != nil, let migrated = try? open(schema, configuration, nil) {
                return (migrated, .opened)
            }
            guard isOfAnotherSchema(url, knownModels: knownModels) else {
                throw error
            }
            try removeStoreFiles(at: url)
            return (try open(schema, configuration, migrationPlan), .reset)
        }
    }

    /// The models of every schema the app can open as it is: versions 13 to 18 (taken to 19 by the plan) and version 19.
    static var knownSchemas: [[any PersistentModel.Type]] {
        [
            CupmarkSchemaV13.models, CupmarkSchemaV14.models, CupmarkSchemaV15.models, CupmarkSchemaV16.models,
            CupmarkSchemaV17.models, CupmarkSchemaV18.models, CupmarkSchemaV19.models,
        ]
    }

    /// True only when the file at `url` exists, its metadata can be read, and that metadata fits none of `knownModels`.
    /// False for a missing or unreadable file (a locked device), and for a file of version 13 to 19.
    static func isOfAnotherSchema(_ url: URL, knownModels: [[any PersistentModel.Type]] = StoreOpening.knownSchemas) -> Bool {
        guard FileManager.default.fileExists(atPath: url.path(percentEncoded: false)) else {
            return false
        }
        guard
            let metadata = try? NSPersistentStoreCoordinator.metadataForPersistentStore(type: .sqlite, at: url)
        else {
            return false
        }
        let fitsOne = knownModels.contains { models in
            NSManagedObjectModel.makeManagedObjectModel(for: models)?.isConfiguration(withName: nil, compatibleWithStoreMetadata: metadata) ?? false
        }
        return !fitsOne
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
