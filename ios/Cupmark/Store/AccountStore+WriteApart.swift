import Foundation
import os
import SwiftData

// Writes in a throwaway context (ADR 0025 and its addenda; the hand-built rollback of
// `AccountStore+Write.swift` is being replaced by this one family at a time).
//
// A write apart makes a new `ModelContext` on the store's container, runs its body there, and
// saves that context once. The body reads and writes through `context`, which is the throwaway
// context while the write runs, so every helper of the store works unchanged. The main context,
// whose models the screens, the sync engine and the pull hold, is not touched by the body:
//
// - When the save fails (the `willSave` hook in tests, or `ModelContext.save()` itself), the
//   throwaway context is dropped with everything it held. Nothing is put back, because nothing
//   in the main context changed. This also holds where `rollback()` is not enough: on iOS 18 it
//   leaves changed attributes, and a failed `ModelContext.save()` has already run the nullify
//   delete rules; both happen only in the throwaway context.
// - When the save succeeds, the main context follows the disk: each model the write changed is
//   fetched again through it (a fetch gives a model the main context holds the stored values;
//   seen on iOS 27.2, and `WriteApartTests` checks it on the pinned iOS 18.6 job), and each
//   model the write deleted that the main context holds is deleted there too
//   and that delete saved (it writes nothing new: the row is gone already). Only then are
//   `onSave` and `didSaveNotification` sent, after the throwaway context is gone, so a screen
//   that reads again gets models of the main context.
//
// A write apart runs in the main context instead, exactly as `write { }`, in two cases: inside
// another write (the outer write owns every change and discards them together), and while the
// main context has unsaved changes (they would be clobbered by, or would clobber, the write's
// own rows). The models a caller passes in belong to the main context; a body finds the same
// model in the write's context by its local id before it changes it. A body never hands a model
// of its throwaway context out: that context is gone once the write returns, and reading such a
// model then may stop the app (iOS 17). It returns plain values (a local id), and the caller
// reads the model again through `context` afterwards. `scripts/ios-source-rules.test.mjs`
// refuses a write apart whose body returns a model type.

/// Fixed messages only: no ids, no values, no paths.
private let writeApartLogger = Logger(subsystem: "Cupmark", category: "Store")

/// The write apart under way (`AccountStore.writeApartState`).
struct WriteApartState {
    /// The throwaway context the write reads and writes.
    let context: ModelContext
    /// A save of the write went through: `onSave` and the notification follow at its end.
    var saved = false
    /// A save of the write failed. Its context holds what failed, so every later save of the
    /// same write is refused.
    var failed = false
}

/// Why a write apart wrote nothing.
enum WriteApartError: Error, Equatable {
    /// A model the caller passed in is not in the store (any more).
    case modelNotFound
    /// An earlier save of the same write failed.
    case earlierSaveFailed
}

extension AccountStore {
    /// Runs `body`, a write that ends with `save()`, in a throwaway context (see above). When it
    /// throws, or its save fails, nothing of it reaches the main context or the disk, and the
    /// error is thrown. Inside another write, or while the main context has unsaved changes, it
    /// is `write(body)`.
    @discardableResult
    func writeApart<Result>(_ body: () throws -> Result) throws -> Result {
        guard writeNesting.depth == 0, writeApartState == nil, !mainContext.hasChanges else {
            return try write(body)
        }
        let throwaway = ModelContext(container)
        throwaway.autosaveEnabled = false
        let stagedBrewPhotoFiles = brewPhotoFilesToRemove
        let stagedBagLabelPhotos = bagLabelPhotosToRemove
        writeApartState = WriteApartState(context: throwaway)
        writeNesting = WriteNesting(depth: 1, innerWriteFailed: false)
        defer {
            let saved = writeApartState?.saved == true
            writeApartState = nil
            writeNesting = WriteNesting()
            if saved {
                onSave?()
                NotificationCenter.default.post(name: AccountStore.didSaveNotification, object: self)
            }
        }
        do {
            let result = try body()
            if writeNesting.innerWriteFailed {
                writeApartLogger.error("A write went on after an inner write failed; its changes were dropped.")
                throw WriteNestingError.innerWriteFailed
            }
            return result
        } catch {
            // Without a save, the files the failed body staged for removal stay (their records
            // stay too). After a save the staged removals were done with it and nothing is put
            // back.
            if writeApartState?.saved != true {
                brewPhotoFilesToRemove = stagedBrewPhotoFiles
                bagLabelPhotosToRemove = stagedBagLabelPhotos
            }
            throw error
        }
    }

    /// `save()` inside a write apart: saves the throwaway context, then makes the main context
    /// follow (see above). A failure changes nothing outside the throwaway context.
    func saveApart(_ throwaway: ModelContext) throws {
        var changed: [ModelGroup] = []
        var deleted: [ModelGroup] = []
        do {
            if writeApartState?.failed == true {
                throw WriteApartError.earlierSaveFailed
            }
            try refuseSaveAfterFailedInnerWrite()
            try refuseSaveWhileNeedsReopening()
            try willSave?()
            if mainContext.hasChanges {
                // The body changed a model of the main context in place: a bug of the write.
                writeApartLogger.fault("A write apart changed a model of the main context.")
                assertionFailure("A write apart changed a model of the main context.")
            }
            // The inverses of the relationships set and the delete rules are applied now, so
            // every model the save writes is listed.
            throwaway.processPendingChanges()
            changed = groupedByType(throwaway.changedModelsArray)
            deleted = groupedByType(throwaway.deletedModelsArray)
            try throwaway.save()
        } catch {
            writeApartState?.failed = true
            throw error
        }
        followInMainContext(changed: changed, deleted: deleted)
        dropStaleFailedSaveCaptures()
        removeBrewPhotoFilesOfSavedDeletes()
        removeBagLabelPhotosOfSavedChanges()
        writeApartState?.saved = true
    }

    // MARK: - The main context follows the disk

    /// Fetches again, through the main context, each model of `changed` it holds, then deletes
    /// there each model of `deleted` it holds and saves that delete.
    private func followInMainContext(changed: [ModelGroup], deleted: [ModelGroup]) {
        for group in changed {
            refetchInMainContext(group.type, group.ids)
        }
        var evicted = false
        for group in deleted {
            evicted = deleteInMainContext(group.type, group.ids) || evicted
        }
        guard evicted else {
            return
        }
        do {
            try mainContext.save()
        } catch {
            // The rows are gone from the disk; a fetch does not find them. The main context
            // keeps the deleted models until it is opened again.
            mainContext.rollback()
            writeApartLogger.error("The main context could not drop the models a write apart deleted.")
        }
    }

    /// Models of one type, by identifier.
    struct ModelGroup {
        let type: any PersistentModel.Type
        var ids: [PersistentIdentifier]
    }

    private func groupedByType(_ models: [any PersistentModel]) -> [ModelGroup] {
        var groups: [ObjectIdentifier: ModelGroup] = [:]
        for model in models {
            let type = Swift.type(of: model)
            groups[ObjectIdentifier(type), default: ModelGroup(type: type, ids: [])].ids.append(model.persistentModelID)
        }
        return Array(groups.values)
    }

    /// Every changed model is fetched, not only those `registeredModel(for:)` finds: on iOS 17 a
    /// model inserted and saved in the main context could keep a temporary identifier there
    /// (ADR 0025), so that lookup may miss a model the main context holds. The fetch finds it by
    /// its row and gives it the stored values.
    private func refetchInMainContext<Model: PersistentModel>(_ type: Model.Type, _ ids: [PersistentIdentifier]) {
        let descriptor = FetchDescriptor<Model>(predicate: #Predicate<Model> { model in ids.contains(model.persistentModelID) })
        do {
            _ = try mainContext.fetch(descriptor)
        } catch {
            writeApartLogger.error("The main context could not read the models a write apart changed.")
        }
    }

    /// True when the main context held one of the models.
    ///
    /// Unlike `refetchInMainContext`, this cannot fetch: the rows are gone, so a fetch finds
    /// nothing. `registeredModel(for:)` is the only way to reach the held model. On iOS 17 a model
    /// inserted and saved in the main context could keep a temporary identifier (ADR 0025), so this
    /// may miss it; it then stays registered there, but no fetch finds it (the screens read by
    /// fetch), and deleting it here is only tidying.
    private func deleteInMainContext<Model: PersistentModel>(_ type: Model.Type, _ ids: [PersistentIdentifier]) -> Bool {
        var held = false
        for id in ids {
            if let model: Model = mainContext.registeredModel(for: id) {
                mainContext.delete(model)
                held = true
            }
        }
        return held
    }
}
