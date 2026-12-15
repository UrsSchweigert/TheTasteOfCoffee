import Foundation
import os
import SwiftData

// Writes in a throwaway context (ADR 0025 and its addenda): every write of the app's store.
//
// A write apart makes a new `ModelContext` on the store's container, runs its body there, and
// saves that context once. The body reads and writes through `context`, which is the throwaway
// context while the write runs, so every helper of the store works unchanged. The main context,
// whose models the screens hold, is not touched by the body:
//
// - When the save fails (the `willSave` hook in tests, or `ModelContext.save()` itself), the
//   throwaway context is dropped with everything it held. Nothing is put back, because nothing
//   in the main context changed. This also holds where `rollback()` is not enough: on iOS 18 it
//   leaves changed attributes, and a failed `ModelContext.save()` has already run the nullify
//   delete rules; both happen only in the throwaway context.
// - When the save succeeds, the main context follows the disk: each model the write changed is
//   fetched again through it (a fetch gives a model the main context holds the stored values;
//   seen on iOS 27.2, and `WriteApartTests` checks it on the pinned iOS 18.6 job), each
//   model the write deleted is deleted there too (its instance read by a fetch before the
//   write's save), every changed bag's bean and brew's bag is set to what the write left (the
//   delete rules run on the deleted instances' old relationships, `followInMainContext`), and
//   that is saved (it writes nothing new: the disk has it already). Only then are
//   `onSave` and `didSaveNotification` sent, after the throwaway context is gone, so a screen
//   that reads again gets models of the main context.
//
// A write apart inside another one joins it: the body runs in the same throwaway context and the
// outer write owns every change (`AccountStore+Write.swift`). While the main context holds a change
// of its own, a write is refused (`refuseWhileMainContextHasChanges`): that is a programming
// error, reported and never stored. A sync store does not write apart: its context is already one
// apart from the main context, and its saves are followed the same way
// (`Store/AccountStore+SyncContext.swift`). The models a caller passes in belong to the main
// context; a body finds the same model in the write's context by its local id before it changes
// it. A body never hands a model of its throwaway context out: that context is gone once the
// write returns, and reading such a model then may stop the app (iOS 17). It returns plain values
// (a local id), and the caller reads the model again through `context` afterwards.
// `scripts/ios-source-rules.test.mjs` refuses a write apart whose body returns a model type.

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
    /// A write that joined this one threw. Every later save of this write and its end are
    /// refused (`WriteNestingError.innerWriteFailed`).
    var innerWriteFailed = false
    /// The photo files and bags staged for removal when the write began, and again after each
    /// of its saves. A body that throws puts the lists back to these: what it staged after its
    /// last save belongs to changes that are dropped with the throwaway context.
    var stagedBrewPhotoFiles: Set<String>
    var stagedBagLabelPhotos: Set<UUID>
}

/// Why a write apart wrote nothing.
enum WriteApartError: Error, Equatable {
    /// A model the caller passed in is not in the store (any more).
    case modelNotFound
    /// An earlier save of the same write failed.
    case earlierSaveFailed
    /// A step that belongs inside a write's body (`markUpdated`), or a save of the main context,
    /// was called outside any write.
    case outsideWrite
    /// The main context held a change of its own when the write began or saved: refused
    /// (`StoreFault.mainContextChanged`).
    case mainContextHasChanges
}

extension AccountStore {
    /// Runs `body`, a write that ends with `save()`, in a throwaway context (see above). When it
    /// throws, or its save fails, nothing of it reaches the main context or the disk, and the
    /// error is thrown. Inside another write it joins that one. While the main context holds a
    /// change of its own it is refused (`WriteApartError.mainContextHasChanges`, reported as a
    /// fault) and runs nothing.
    @discardableResult
    func writeApart<Result>(_ body: () throws -> Result) throws -> Result {
        if writeApartState != nil {
            return try joinWrite(body)
        }
        guard follower == nil else {
            assertionFailure("A sync store writes in its own context and saves through saveFollowed().")
            throw SyncSaveError.saveFollowedOnly
        }
        try refuseWhileMainContextHasChanges()
        let throwaway = ModelContext(container)
        throwaway.autosaveEnabled = false
        writeApartState = WriteApartState(
            context: throwaway,
            stagedBrewPhotoFiles: brewPhotoFilesToRemove,
            stagedBagLabelPhotos: bagLabelPhotosToRemove
        )
        defer {
            let saved = writeApartState?.saved == true
            writeApartState = nil
            if saved {
                onSave?()
                NotificationCenter.default.post(name: AccountStore.didSaveNotification, object: self)
            }
        }
        do {
            let result = try body()
            if writeApartState?.innerWriteFailed == true {
                writeApartLogger.error("A write went on after an inner write failed; its changes were dropped.")
                throw WriteNestingError.innerWriteFailed
            }
            return result
        } catch {
            // The files and bags the body staged for removal after its last save (or, without a
            // save, at all) stay: their records are dropped with the throwaway context, so the
            // records stay on disk. What a save of the write removed is gone with that save.
            if let state = writeApartState {
                brewPhotoFilesToRemove = state.stagedBrewPhotoFiles
                bagLabelPhotosToRemove = state.stagedBagLabelPhotos
            }
            throw error
        }
    }

    /// A write apart inside another one: `body` runs in the outer write's context, and an error
    /// marks the outer write as failed before it goes up (see `AccountStore+Write.swift`).
    private func joinWrite<Result>(_ body: () throws -> Result) throws -> Result {
        do {
            return try body()
        } catch {
            writeApartState?.innerWriteFailed = true
            throw error
        }
    }

    /// `save()` inside a write apart: saves the throwaway context, then makes the main context
    /// follow (see above). A failure changes nothing outside the throwaway context. The save and
    /// the follow hold the store's save lock (`StoreShared`), so no sync store's save lands
    /// between them, and the save counts as a write of the main store.
    func saveApart(_ throwaway: ModelContext) throws {
        var changed: [ModelGroup] = []
        var deleted: [any PersistentModel] = []
        var links = ToOneLinks()
        do {
            if writeApartState?.failed == true {
                throw WriteApartError.earlierSaveFailed
            }
            try refuseSaveAfterFailedInnerWrite()
            try refuseSaveWhileNeedsReopening()
            try willSave?()
            try willSaveContext?(throwaway)
            // The body changed a model of the main context in place: a bug of the write. Its save
            // is refused, so the follow below never stores that change.
            try refuseWhileMainContextHasChanges()
            // The inverses of the relationships set and the delete rules are applied now, so
            // every model the save writes is listed.
            throwaway.processPendingChanges()
            changed = groupedByType(throwaway.changedModelsArray)
            links = ToOneLinks(of: throwaway.changedModelsArray)
            // The main context's own instances of the models the save deletes are read now,
            // while their rows are still on disk (see `mainContextInstances`).
            deleted = mainContextInstances(of: groupedByType(throwaway.deletedModelsArray))
            try shared.saveMainWrite {
                try throwaway.save()
                followInMainContext(changed: changed, deleted: deleted, links: links)
            }
        } catch {
            writeApartState?.failed = true
            throw error
        }
        removeBrewPhotoFilesOfSavedDeletes()
        removeBagLabelPhotosOfSavedChanges()
        writeApartState?.saved = true
        writeApartState?.stagedBrewPhotoFiles = brewPhotoFilesToRemove
        writeApartState?.stagedBagLabelPhotos = bagLabelPhotosToRemove
    }

    // MARK: - The main context follows the disk

    /// Fetches again, through the main context, each model of `changed` it holds, then deletes
    /// there the instances of the deleted models (`deleted`), puts the to-one relationships of the
    /// changed models where the write left them (`links`), and saves.
    ///
    /// Why the last step: a fetch gives a held model its stored values, relationships too (seen on
    /// iOS 27.2), but a deleted model cannot be fetched, so its instance keeps the relationships it
    /// had before the write. Deleting it runs the delete rule (nullify) on them, on every model it
    /// was linked to then, also one the write had moved away: a bag whose coffee changed off a
    /// pending scan lost its new bean that way, and the save after it would have stored that. So
    /// every changed bag's bean and brew's bag is set again, after the deletes, to the model the
    /// write's own context had (each one read from that context before its save, so no value of the
    /// throwaway context is read after it). Every model that the stale relationships name was
    /// changed by the write too (moved away or nullified there), so it is among them. The save that
    /// follows then writes only what is on disk already. `WriteApartTests` checks this against the
    /// disk for every family that deletes.
    ///
    /// A sync store's save is followed through here too (`followSyncSave`,
    /// `Store/AccountStore+SyncContext.swift`), with the deleted instances and the links it reads
    /// itself.
    func followInMainContext(changed: [ModelGroup], deleted: [any PersistentModel], links: ToOneLinks) {
        for group in changed {
            refetchInMainContext(group.type, group.ids)
        }
        for model in deleted where !model.isDeleted {
            mainContext.delete(model)
        }
        mainContext.processPendingChanges()
        relinkInMainContext(links)
        guard mainContext.hasChanges else {
            return
        }
        do {
            try willFollowWriteApart?()
            try mainContext.save()
        } catch {
            // The write is on disk; only the main context could not drop the deleted models.
            // It must not go on as if it had: the fault is reported (an assertion in the app),
            // and if the rollback leaves a change in the main context, no later save may store
            // it (`needsReopening`).
            mainContext.rollback()
            // What the rollback put back is read again from the disk, where a fetch reaches it.
            for group in changed {
                refetchInMainContext(group.type, group.ids)
            }
            if mainContext.hasChanges {
                writeApartLogger.fault("The store refuses every save until it is opened again.")
                needsReopening = true
            }
            reportStoreFault(.writeApartNotFollowed)
        }
    }

    /// Models of one type, by identifier.
    struct ModelGroup {
        let type: any PersistentModel.Type
        var ids: [PersistentIdentifier]
    }

    func groupedByType(_ models: [any PersistentModel]) -> [ModelGroup] {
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
    func refetchInMainContext<Model: PersistentModel>(_ type: Model.Type, _ ids: [PersistentIdentifier]) {
        let descriptor = FetchDescriptor<Model>(predicate: #Predicate<Model> { model in ids.contains(model.persistentModelID) })
        do {
            _ = try mainContext.fetch(descriptor)
        } catch {
            writeApartLogger.error("The main context could not read the models a write apart changed.")
        }
    }

    /// The main context's instances of the models in `groups`, read by a fetch before the write's
    /// save, while the rows are still there: for the same reason as `refetchInMainContext`, a
    /// fetch, not `registeredModel(for:)`, which on iOS 17 may miss a model the main context holds
    /// under a temporary identifier. The fetch also gives instances the main context did not hold;
    /// deleting those there too is only tidying. When a fetch fails, the models the main context
    /// holds under the same identifier are taken instead.
    func mainContextInstances(of groups: [ModelGroup]) -> [any PersistentModel] {
        groups.flatMap { group in mainContextInstances(group.type, group.ids) }
    }

    private func mainContextInstances<Model: PersistentModel>(_ type: Model.Type, _ ids: [PersistentIdentifier]) -> [any PersistentModel] {
        let descriptor = FetchDescriptor<Model>(predicate: #Predicate<Model> { model in ids.contains(model.persistentModelID) })
        do {
            return try mainContext.fetch(descriptor)
        } catch {
            writeApartLogger.error("The main context could not read the models a write apart deletes.")
            return ids.compactMap { id in
                let model: Model? = mainContext.registeredModel(for: id)
                return model
            }
        }
    }

    /// The to-one relationships of the changed bags and brews as the write left them, by local id
    /// (nil: none). The schema has these two to-one relationships and their inverses only
    /// (`StoreSchema.swift`); `WriteApartTests` fails when another one is added.
    struct ToOneLinks {
        var beanOfShelfEntry: [UUID: UUID?] = [:]
        var shelfEntryOfBrew: [UUID: UUID?] = [:]

        init() {}

        init(of models: [any PersistentModel]) {
            for model in models {
                if let entry = model as? StoredShelfEntry {
                    beanOfShelfEntry[entry.localID] = .some(entry.bean?.localID)
                } else if let brew = model as? StoredBrew {
                    shelfEntryOfBrew[brew.localID] = .some(brew.shelfEntry?.localID)
                }
            }
        }
    }

    /// Sets each bag's bean and each brew's bag in the main context to what `links` says, where it
    /// differs (see `followInMainContext`). A target the main context does not find is left alone:
    /// a relationship is never set to nil in place of a model that could not be read.
    func relinkInMainContext(_ links: ToOneLinks) {
        do {
            if !links.beanOfShelfEntry.isEmpty {
                let entryIDs = Array(links.beanOfShelfEntry.keys)
                let beanIDs = Array(Set(links.beanOfShelfEntry.values.compactMap { id in id }))
                let entries = try mainContext.fetch(FetchDescriptor<StoredShelfEntry>(predicate: #Predicate<StoredShelfEntry> { entry in entryIDs.contains(entry.localID) }))
                let beans = try mainContext.fetch(FetchDescriptor<StoredBean>(predicate: #Predicate<StoredBean> { bean in beanIDs.contains(bean.localID) }))
                let beansByID = Dictionary(beans.map { bean in (bean.localID, bean) }, uniquingKeysWith: { first, _ in first })
                for entry in entries {
                    guard let target = links.beanOfShelfEntry[entry.localID], entry.bean?.localID != target else {
                        continue
                    }
                    if let target {
                        guard let bean = beansByID[target] else {
                            writeApartLogger.error("The main context could not read a bag's bean after a write apart.")
                            continue
                        }
                        entry.bean = bean
                    } else {
                        entry.bean = nil
                    }
                }
            }
            if !links.shelfEntryOfBrew.isEmpty {
                let brewIDs = Array(links.shelfEntryOfBrew.keys)
                let entryIDs = Array(Set(links.shelfEntryOfBrew.values.compactMap { id in id }))
                let brews = try mainContext.fetch(FetchDescriptor<StoredBrew>(predicate: #Predicate<StoredBrew> { brew in brewIDs.contains(brew.localID) }))
                let entries = try mainContext.fetch(FetchDescriptor<StoredShelfEntry>(predicate: #Predicate<StoredShelfEntry> { entry in entryIDs.contains(entry.localID) }))
                let entriesByID = Dictionary(entries.map { entry in (entry.localID, entry) }, uniquingKeysWith: { first, _ in first })
                for brew in brews {
                    guard let target = links.shelfEntryOfBrew[brew.localID], brew.shelfEntry?.localID != target else {
                        continue
                    }
                    if let target {
                        guard let entry = entriesByID[target] else {
                            writeApartLogger.error("The main context could not read a brew's bag after a write apart.")
                            continue
                        }
                        brew.shelfEntry = entry
                    } else {
                        brew.shelfEntry = nil
                    }
                }
            }
        } catch {
            writeApartLogger.error("The main context could not read the bags and brews a write apart changed.")
        }
    }

    // MARK: - The caller's item in the write's context

    /// `item`, a model the caller holds, as the context the write runs in has it: `item` itself
    /// when it belongs to that context (made or read in the same write), else the model with the same
    /// local id there, read by a fetch. Throws `modelNotFound` when the store does not have it.
    func sameItem<Model: PersistentModel & SyncTracked>(_ item: Model) throws -> Model {
        if item.modelContext === context {
            return item
        }
        let localID = item.localID
        let found: (any PersistentModel)?
        switch item {
        case is StoredBean: found = try bean(localID: localID)
        case is StoredShelfEntry: found = try shelfEntry(localID: localID)
        case is StoredBrew: found = try brew(localID: localID)
        case is StoredRecipe: found = try recipe(localID: localID)
        case is StoredProfile: found = try profile().flatMap { profile in profile.localID == localID ? profile : nil }
        default: found = nil
        }
        guard let model = found as? Model else {
            throw WriteApartError.modelNotFound
        }
        return model
    }
}
