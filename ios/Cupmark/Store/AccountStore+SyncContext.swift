import Foundation
import os
import SwiftData

// The sync engine and the pull work off the main actor (ADR 0025 and its addenda).
//
// Each runs in an actor of its own (`SyncEngine`, `Puller`) with a sync store: an `AccountStore`
// on the same container, made in that actor (`init(syncingFor:)`), whose context only that actor
// reads and writes. Every store helper works there unchanged, because they all go through
// `context`. What crosses between that actor and the main actor are values only: persistent
// identifiers, local ids, file names, API answers (`SyncStoreUpdate`), never a model.
//
// A sync store's save (`saveFollowed()`, async: it waits for the main actor once) is a write
// apart as seen from the main context:
// - Before it saves, the main context reads its own instances of the models the save deletes
//   (`StoreFollower.prepare`), by a fetch, while their rows are still there, as a write apart
//   does (`mainContextInstances`): an instance the main context held only as a fault, deleted
//   after its row is gone, stops the app.
// - It saves its own context once. A failure (the `willSave` hook in tests, or
//   `ModelContext.save()` itself) drops that context with everything it held and starts a new
//   one (`resetContext`): nothing is put back by hand, and the main context never saw any of it.
// - After a successful save the main context follows it on the main actor (`followSyncSave`)
//   with the same steps as after a write apart (`followInMainContext`): each changed model it
//   holds is fetched again, the instances read before the save are deleted there too, every
//   changed bag's bean and brew's bag is set to what the disk has (`ToOneLinks`,
//   `relinkInMainContext`), and that is saved; then `onSave` and `didSaveNotification`. The
//   links are read from the disk under the save lock, not from the sync store, so a follow that
//   runs after a later save of the same sync store never puts an older link back.
// - The updates reach the main actor in the order they were made (`StoreFollower`). The engine
//   and the pull wait for them before they return (`flush`), so a caller that awaited a drain or
//   a pull reads the main context as the disk is.
//
// Writes of the user meanwhile: a write of the main store (a write apart, or `save()` on the
// main context) counts itself under the save lock (`StoreShared.saveMainWrite`). A sync store
// notes that count when a step of its actor begins (`beginSyncStep`: after each request, and at
// each turn of the engine's loop and before the pull's merge) and refuses its save when the
// count moved since (`SyncSaveError.mainStoreWroteMeanwhile`): its step read the store before
// that write, so it could store a value the user just changed. The engine and the pull then run
// the step again from what the disk has; nothing was saved. A step that begins after a write of
// the main store also starts from a new context, so the sync store keeps no model a write of the
// main store changed or deleted.
//
// Sign-out: the app closes the store first (`StoreShared.close`, from `SyncHost.switchTo`). A
// sync save checks that under the save lock and throws `storeClosed`, so a step that ends after
// it saves nothing, no data and no cursor.

/// Fixed messages only: no ids, no values, no paths.
private let syncContextLogger = Logger(subsystem: "Cupmark", category: "Store")

/// Why a sync store did not save.
enum SyncSaveError: Error, Equatable {
    /// The main store wrote since the sync store's step began; the step must run again.
    case mainStoreWroteMeanwhile
    /// `save()` was called on a sync store, which saves only through `saveFollowed()`.
    case saveFollowedOnly
    /// The app closed the store (sign-out, another account, an account deletion): a sync step
    /// that ends after that saves nothing, no cursor and no data.
    case storeClosed
}

/// A test hook of the store (`willSave`): called before a save, on the actor of the store that
/// saves. `@Sendable`, so the closure a test sets is never isolated to the test's actor (the main
/// actor): a sync store calls it on its own actor, where a main-actor closure would trap.
typealias StoreSaveHook = @Sendable () throws -> Void

/// Like `StoreSaveHook`, with the context about to be saved (`willSaveContext`). The context is
/// the saving store's own and is used only in the call.
typealias StoreSaveContextHook = @Sendable (ModelContext) throws -> Void

/// What an `AccountStore` and its sync stores share across actors. The test hooks are nil in the
/// app; a test sets them while no sync work runs, and each store calls them on its own actor
/// (the main actor for the app store, the sync actor for a sync store). They are `@Sendable`, so a
/// hook holds no state of the actor that set it.
final class StoreShared: @unchecked Sendable {
    private let lock = NSLock()
    private var hooks: (willSave: StoreSaveHook?, willSaveContext: StoreSaveContextHook?) = (nil, nil)
    private var reopening = false
    /// The writes of the main store so far. Only read and changed with `lock` held.
    private var mainWrites = 0
    /// Set once the app closed the store (`close()`); never cleared. Only read and changed with
    /// `lock` held.
    private var closed = false
    /// Held while a context of this container saves (and while the main context follows a save):
    /// the main store's writes and the sync stores' saves never interleave.
    private let saveLock = NSLock()
    /// What the sync learned about sharing for this account (ADR 0102): in memory, shared by the pull, the engine and
    /// the screens.
    let sharing: SharingSyncState
    /// The lawyer preview's switches for this account (ADR 0112 point 8): in memory, shared by the pull, the engine and
    /// the screens.
    let agreements: AgreementsSyncState

    /// The signed-in account of this store, nil for a store made for tests or previews.
    let accountID: AccountID?

    /// A store made for tests or previews has the lawyer preview off unless it is given one; the app's stores take the
    /// build's switch (`AccountStore.open`, called by `SyncHost.live`).
    init(
        sharing: SharingSyncState = SharingSyncState(),
        agreements: AgreementsSyncState = AgreementsSyncState(previewSwitch: LawyerPreviewConsent(isOn: false)),
        accountID: AccountID? = nil
    ) {
        self.sharing = sharing
        self.agreements = agreements
        self.accountID = accountID
    }

    var willSave: StoreSaveHook? {
        get { lock.withLock { hooks.willSave } }
        set { lock.withLock { hooks.willSave = newValue } }
    }

    var willSaveContext: StoreSaveContextHook? {
        get { lock.withLock { hooks.willSaveContext } }
        set { lock.withLock { hooks.willSaveContext = newValue } }
    }

    var needsReopening: Bool {
        get { lock.withLock { reopening } }
        set { lock.withLock { reopening = newValue } }
    }

    /// True once the app closed the store.
    var isClosed: Bool {
        lock.withLock { closed }
    }

    /// The app closes the store (`SyncHost.switchTo`): from now on every save of a sync store
    /// throws `storeClosed`. A save that holds the save lock already ends first.
    func close() {
        saveLock.withLock {
            lock.withLock { closed = true }
        }
    }

    /// The number of writes of the main store so far.
    var mainWriteMark: Int {
        lock.withLock { mainWrites }
    }

    /// Runs `save`, a save of the main store, with the save lock held, and counts it when it
    /// succeeded.
    func saveMainWrite(_ save: () throws -> Void) throws {
        try saveLock.withLock {
            try save()
            lock.withLock { mainWrites += 1 }
        }
    }

    /// Runs `save`, a save of a sync store, with the save lock held, unless the store was closed
    /// (`storeClosed`) or the main store wrote since `mark` (`mainStoreWroteMeanwhile`): then it
    /// throws and saves nothing.
    func saveSyncStep(since mark: Int, _ save: () throws -> Void) throws {
        try saveLock.withLock {
            let (isClosed, writes) = lock.withLock { (closed, mainWrites) }
            guard !isClosed else {
                throw SyncSaveError.storeClosed
            }
            guard writes == mark else {
                throw SyncSaveError.mainStoreWroteMeanwhile
            }
            try save()
        }
    }

    /// Runs `body` with the save lock held, without counting a write (the main context's follow
    /// of a sync store's save, which stores nothing new).
    func whileNoOtherSave<Result>(_ body: () throws -> Result) rethrows -> Result {
        try saveLock.withLock(body)
    }
}

/// Models of one type, by identifier, as values that may cross actors.
struct SyncModelGroup: Sendable {
    let type: ObjectIdentifier
    let ids: [PersistentIdentifier]

    init(_ group: AccountStore.ModelGroup) {
        type = ObjectIdentifier(group.type)
        ids = group.ids
    }

    /// The group again, with its model type, nil for a type the schema does not have.
    var modelGroup: AccountStore.ModelGroup? {
        for model in CupmarkSchemaV19.models where ObjectIdentifier(model) == type {
            return AccountStore.ModelGroup(type: model, ids: ids)
        }
        return nil
    }
}

/// One successful save of a sync store, for the main context to follow.
struct SyncSaveChanges: Sendable {
    /// The models the save changed (not the inserted ones: the main context holds none of those).
    var changed: [SyncModelGroup]
    /// The models the save deleted.
    var deleted: [SyncModelGroup]
    /// The brew photo files whose records the save deleted (`brewPhotoFilesToRemove`).
    var brewPhotoFiles: Set<String>
    /// The bags whose own label photo went with the save (`bagLabelPhotosToRemove`).
    var bagLabelPhotos: Set<UUID>
}

/// What a sync store hands to the main actor, in order.
enum SyncStoreUpdate: Sendable {
    /// A save to follow (`AccountStore.followSyncSave`), with the token of the instances the main
    /// context read before it (`StoreFollower.prepare`), nil when the save deleted nothing.
    case followSave(SyncSaveChanges, prepared: Int?)
    /// A bean answer whose roaster is held for the session (`CatalogueSession.take`):
    /// the session is the app's store's, which the screens read.
    case holdInSession(API.Bean)
}

/// Brings a sync store's updates to the app's store on the main actor, in the order they were
/// sent. Holds the store weakly: once the app closed it, updates are dropped.
@MainActor
final class StoreFollower {
    private weak var store: AccountStore?
    private nonisolated let queue = OSAllocatedUnfairLock<[SyncStoreUpdate]>(initialState: [])
    /// The main context's instances of the models a sync save is about to delete, by token, until
    /// that save is followed or failed.
    private var prepared: [Int: [any PersistentModel]] = [:]
    private var nextToken = 0

    init(store: AccountStore) {
        self.store = store
    }

    /// Reads, through the main context, its instances of the models in `deleted`, before the sync
    /// store's save deletes their rows, and keeps them for that save's follow. Returns its token.
    func prepare(deleting deleted: [SyncModelGroup]) -> Int {
        nextToken += 1
        if let store {
            prepared[nextToken] = store.mainContextInstances(of: deleted.compactMap(\.modelGroup))
        }
        return nextToken
    }

    /// The save of `token` did not happen: its instances are let go.
    func forget(_ token: Int) {
        prepared[token] = nil
    }

    /// Queues `update`; it is applied on the main actor soon, and at the latest by `flush()`.
    nonisolated func send(_ update: SyncStoreUpdate) {
        queue.withLock { updates in updates.append(update) }
        Task { @MainActor in
            self.deliver()
        }
    }

    /// Applies every update sent so far. A sync actor awaits this before it returns its result.
    func flush() {
        deliver()
    }

    private func deliver() {
        let updates = queue.withLock { updates in
            let taken = updates
            updates.removeAll()
            return taken
        }
        for update in updates {
            switch update {
            case .followSave(let changes, let token):
                let deleted = token.flatMap { token in prepared.removeValue(forKey: token) } ?? []
                store?.followSyncSave(changes, deleted: deleted)
            case .holdInSession(let bean):
                store?.catalogueSession.take(bean)
            }
        }
    }
}

/// What a sync actor needs to make its sync store: values only.
struct SyncStoreSource: Sendable {
    let container: ModelContainer
    let brewPhotoFiles: BrewPhotoFileStore?
    let bagLabelPhotos: BagLabelPhotoStore?
    let bagLooks: BagLookStore?
    let bagShopPictures: BagLabelPhotoStore?
    let shared: StoreShared
    let follower: StoreFollower
}

extension AccountStore {
    /// What a sync actor (`SyncEngine`, `Puller`) needs to make a sync store for this store.
    @MainActor
    func syncSource() -> SyncStoreSource {
        SyncStoreSource(
            container: container,
            brewPhotoFiles: brewPhotoFiles,
            bagLabelPhotos: bagLabelPhotos,
            bagLooks: bagLooks,
            bagShopPictures: bagShopPictures,
            shared: shared,
            follower: StoreFollower(store: self)
        )
    }

    /// A sync store: its own context on `source`'s container, for the actor that makes it. Its
    /// saves are followed by the main context of the store `source` came from.
    convenience init(syncingFor source: SyncStoreSource) {
        self.init(
            container: source.container,
            brewPhotoFiles: source.brewPhotoFiles,
            bagLabelPhotos: source.bagLabelPhotos,
            bagLooks: source.bagLooks,
            bagShopPictures: source.bagShopPictures,
            shared: source.shared,
            follower: source.follower
        )
    }

    // MARK: - The sync store's side

    /// A step of the sync actor begins (see above): notes the main store's writes, and starts a
    /// new context when the main store wrote since the last step, so no model of an older read is
    /// kept. Call it only where the actor holds no model it reads afterwards: after a request, at
    /// a turn of the engine's loop, before the pull's merge.
    func beginSyncStep() {
        // A save of this store waits for the main actor; a step of another caller of the actor
        // that begins meanwhile keeps the context and the mark of that save.
        guard !isSavingFollowed else {
            return
        }
        // A step that staged a change keeps the mark it read under: its save is then refused
        // when the main store wrote since, rather than storing a change made from an older read.
        guard !mainContext.hasChanges else {
            return
        }
        let mark = shared.mainWriteMark
        if mark != syncStepMark {
            resetContext()
        }
        syncStepMark = mark
    }

    /// The context is dropped and made again on the calling actor, unless a save is under way or
    /// a change is staged. A sync actor calls it at the start of a drain: no model of an earlier
    /// read is kept, whether or not a fetch would have refreshed it.
    func freshSyncContext() {
        guard !isSavingFollowed, !mainContext.hasChanges else {
            return
        }
        resetContext()
    }

    /// A new, empty context in place of the current one, with nothing staged. Every model of the
    /// old one is dropped with it; the caller reads again what it needs.
    func resetContext() {
        let fresh = ModelContext(container)
        fresh.autosaveEnabled = false
        mainContext = fresh
        brewPhotoFilesToRemove.removeAll()
        bagLabelPhotosToRemove.removeAll()
    }

    /// The save of a sync store: saves its context once and sends the save to the main context to
    /// follow (see above). A failure, or a write of the main store since the step began, drops the
    /// context (`resetContext`) and throws. Outside a sync store it is `save()`. It runs on the
    /// caller's actor (`isolation`), the one that owns this store.
    func saveFollowed(isolation: isolated (any Actor)? = #isolation) async throws {
        guard let follower else {
            try save()
            return
        }
        var token: Int?
        let changes: SyncSaveChanges
        isSavingFollowed = true
        defer { isSavingFollowed = false }
        do {
            try refuseSaveWhileNeedsReopening()
            try willSave?()
            try willSaveContext?(mainContext)
            // The inverses and the delete rules are applied now, so every model the save writes
            // is listed.
            mainContext.processPendingChanges()
            changes = SyncSaveChanges(
                changed: groupedByType(mainContext.changedModelsArray).map(SyncModelGroup.init),
                deleted: groupedByType(mainContext.deletedModelsArray).map(SyncModelGroup.init),
                brewPhotoFiles: brewPhotoFilesToRemove,
                bagLabelPhotos: bagLabelPhotosToRemove
            )
            if !changes.deleted.isEmpty {
                token = await follower.prepare(deleting: changes.deleted)
            }
            let context = mainContext
            try shared.saveSyncStep(since: syncStepMark) {
                try context.save()
            }
        } catch {
            if let token {
                await follower.forget(token)
            }
            resetContext()
            throw error
        }
        brewPhotoFilesToRemove.removeAll()
        bagLabelPhotosToRemove.removeAll()
        follower.send(.followSave(changes, prepared: token))
    }

    /// Holds `bean`'s roaster for the session (`CatalogueSession`): in the app's store's
    /// session when this is a sync store, else in this store's own.
    func holdInSession(_ bean: API.Bean) {
        if let follower {
            follower.send(.holdInSession(bean))
        } else {
            catalogueSession.take(bean)
        }
    }

    // MARK: - The main context's side

    /// The main context follows a sync store's save (see above), then the files the save let go
    /// are removed and `onSave` and `didSaveNotification` follow, as after a save of this store.
    /// While this store refuses saves, or its main context holds a change of its own (neither
    /// happens in the app), the changed models are only fetched again: the follow's save would
    /// store that change too.
    func followSyncSave(_ changes: SyncSaveChanges, deleted: [any PersistentModel]) {
        let changed = changes.changed.compactMap(\.modelGroup)
        if needsReopening || mainContext.hasChanges {
            syncContextLogger.error("The main context only read again what a sync save changed.")
            for group in changed {
                refetchInMainContext(group.type, group.ids)
            }
        } else {
            shared.whileNoOtherSave {
                let links = ToOneLinks(onDiskOf: changed, in: container)
                followInMainContext(changed: changed, deleted: deleted, links: links)
            }
        }
        brewPhotoFilesToRemove.formUnion(changes.brewPhotoFiles)
        removeBrewPhotoFilesOfSavedDeletes()
        bagLabelPhotosToRemove.formUnion(changes.bagLabelPhotos)
        removeBagLabelPhotosOfSavedChanges()
        onSave?()
        NotificationCenter.default.post(name: AccountStore.didSaveNotification, object: self)
    }
}

extension AccountStore.ToOneLinks {
    /// The links of the bags and brews among `groups` as the disk has them now, read through a
    /// new context on `container`. A failed read gives no links: the relink then changes nothing.
    init(onDiskOf groups: [AccountStore.ModelGroup], in container: ModelContainer) {
        self = Self.onDisk(of: groups, in: container)
    }

    private static func onDisk(of groups: [AccountStore.ModelGroup], in container: ModelContainer) -> Self {
        let entryIDs = groups.filter { group in ObjectIdentifier(group.type) == ObjectIdentifier(StoredShelfEntry.self) }.flatMap(\.ids)
        let brewIDs = groups.filter { group in ObjectIdentifier(group.type) == ObjectIdentifier(StoredBrew.self) }.flatMap(\.ids)
        guard !entryIDs.isEmpty || !brewIDs.isEmpty else {
            return Self()
        }
        let disk = ModelContext(container)
        disk.autosaveEnabled = false
        do {
            var models: [any PersistentModel] = []
            if !entryIDs.isEmpty {
                models += try disk.fetch(FetchDescriptor<StoredShelfEntry>(predicate: #Predicate<StoredShelfEntry> { entry in entryIDs.contains(entry.persistentModelID) }))
            }
            if !brewIDs.isEmpty {
                models += try disk.fetch(FetchDescriptor<StoredBrew>(predicate: #Predicate<StoredBrew> { brew in brewIDs.contains(brew.persistentModelID) }))
            }
            // Read while the context is alive: no model of it is used afterwards.
            return withExtendedLifetime(disk) { Self(of: models) }
        } catch {
            syncContextLogger.error("The bags and brews a sync save changed could not be read from the disk.")
            return Self()
        }
    }
}
