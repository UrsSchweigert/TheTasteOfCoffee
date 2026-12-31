import Foundation
import SwiftData

/// The local store of one account: a `ModelContainer` on that account's file, and the
/// writes and reads the app makes on it.
///
/// Every write saves at once (autosave is off), so a write that returned is on disk.
/// The outbox (`Store/Outbox.swift`) adds its operation in the same save. Use one
/// `AccountStore` from one actor at a time, the main actor in the app; `ModelContext` is not
/// `Sendable`. Screens edit drafts (plain values) and write them through these methods, never
/// change a model in place and leave it unsaved. Every write runs apart, in a throwaway context
/// that a failure simply drops (`writeApart`, `Store/AccountStore+WriteApart.swift`); nothing is
/// ever put back by hand (`Store/AccountStore+Write.swift`).
///
/// The sync engine and the pull do not use this store's context: each runs in its own actor with
/// a sync store of its own on the same container (`init(syncingFor:)`,
/// `Store/AccountStore+SyncContext.swift`), whose saves this store's main context follows on the
/// main actor as it follows a write apart.
final class AccountStore {
    let container: ModelContainer
    /// The context every screen holds its models from. A sync store (`follower` set) replaces its
    /// own after a failed save or a write of the main store (`resetContext`); the app's store
    /// never replaces it.
    var mainContext: ModelContext
    /// The context the store's writes and reads go to: the throwaway context of a write apart
    /// while one runs (`writeApart`, `Store/AccountStore+WriteApart.swift`), else `mainContext`.
    var context: ModelContext {
        writeApartState?.context ?? mainContext
    }
    /// The write apart under way, nil outside one. Only `writeApart` and its save change it.
    var writeApartState: WriteApartState?
    /// Called after every successful save. `SyncHost` uses it to wake the sync engine.
    var onSave: (@Sendable () -> Void)?
    /// Called before every save, with the changes still unsaved; a throw fails the save as a
    /// failed `ModelContext.save()` would. Nil in the app: tests use it to make a write fail.
    /// Shared with the sync stores of this store (`StoreShared`), so it is called for their saves
    /// too, on their actor; `@Sendable` for that (`StoreSaveHook`).
    var willSave: StoreSaveHook? {
        get { shared.willSave }
        set { shared.willSave = newValue }
    }
    /// Like `willSave`, with the context about to be saved, so a test can fail only a save that
    /// holds a certain change. Nil in the app. Shared with the sync stores like `willSave`.
    var willSaveContext: StoreSaveContextHook? {
        get { shared.willSaveContext }
        set { shared.willSaveContext = newValue }
    }
    /// What this store and its sync stores share: the test hooks above, `needsReopening`, and the
    /// lock and count that keep a sync store's save from landing on a write of this store it has
    /// not seen (`Store/AccountStore+SyncContext.swift`).
    let shared: StoreShared
    /// Set on a sync store only: where its saves go to be followed by the main context of the
    /// store it syncs for (`Store/AccountStore+SyncContext.swift`).
    let follower: StoreFollower?
    /// A sync store's mark of the main store's writes when its current step began
    /// (`beginSyncStep`). Its save is refused when the main store wrote since.
    var syncStepMark = 0
    /// True while a sync store's `saveFollowed()` waits for the main actor.
    var isSavingFollowed = false
    /// Called after a write apart saved, before the main context saves the deletes that follow
    /// it (`Store/AccountStore+WriteApart.swift`); a throw fails that save. Nil in the app: tests
    /// use it to reach the path where the main context cannot follow. Called on the actor that owns
    /// this store's main context; `@Sendable` like `willSave`, so a hook set by a test is never
    /// isolated to the test's actor.
    var willFollowWriteApart: StoreSaveHook?
    /// Called when something that should never happen happened in a write (`StoreFault`), after
    /// the fault was logged. An `assertionFailure` in the app; tests record the fault instead, so
    /// that a test of that path does not stop a Debug run.
    var onStoreFault: (StoreFault) -> Void = { fault in
        assertionFailure(fault.assertionMessage)
    }
    /// True once the main context could not follow a write apart and kept a change after its
    /// rollback (`followInMainContext`). Every later `save()` then throws
    /// `StoreSaveError.storeNeedsReopening`. Only `followInMainContext` sets it (tests set it too);
    /// it is never cleared: a new `AccountStore` on the same file starts without it. Shared with
    /// the sync stores (`StoreShared`), so they refuse their saves too.
    var needsReopening: Bool {
        get { shared.needsReopening }
        set { shared.needsReopening = newValue }
    }
    /// The account's brew photo folder (ADR 0033), nil for a store that has none (an
    /// in-memory store without one, or an account whose id is not an `AccountID`). Without
    /// it no photo can be added; removals of records still work.
    let brewPhotoFiles: BrewPhotoFileStore?
    /// The files of brew photo records deleted in the unsaved changes. `save()` deletes them
    /// once the records are gone from disk; a failed write forgets them, since its records stay
    /// (`Store/AccountStore+BrewPhotos.swift`).
    var brewPhotoFilesToRemove: Set<String> = []
    /// The last application of the device-backup setting to the brew photo folders could not
    /// set every flag; cleared by the next one that does. Set by `SyncHost` at store
    /// open and by `SettingsModel`, shown in Settings.
    var brewPhotoBackupApplyFailed = false
    /// The account's own label photos of its bags (`BagLabelPhotoStore`), nil for a store that has none (an
    /// in-memory store without one, or an account whose id is not an `AccountID`). Without it no bag has an own photo.
    let bagLabelPhotos: BagLabelPhotoStore?
    /// The bags whose own label photo goes after the next successful save: bags removed or put on another bean in the
    /// unsaved changes. A failed write forgets them, since its changes are dropped
    /// (`Store/AccountStore+BagLabelPhotos.swift`).
    var bagLabelPhotosToRemove: Set<UUID> = []
    /// How often each bag's own photo went with a saved change (its coffee changed, or it was removed), counted from
    /// the store's opening; a photo written meanwhile is not kept (`BagLabelPhotoKeeper`).
    var bagLabelPhotoRemovalCounts: [UUID: Int] = [:]
    /// The pictures of the shop kept for bags added from a deal (ADR 0124 point 4, `AccountStore+BagShopPictures.swift`),
    /// nil for a store that has none. They go with their bag exactly as the own photos do.
    let bagShopPictures: BagLabelPhotoStore?
    /// The cache of the pictures made from the bags' photos (`BagLookStore`), nil for a store that has none.
    /// Without it every bag looks as without a photo.
    let bagLooks: BagLookStore?
    /// What the picture work asks of the system; tests and UI tests put a stand-in here before the first use.
    var packageVision = PackageVision.live
    /// Made at the first use (`bagLookLibrary`).
    var lookLibrary: BagLookLibrary?
    /// The kept looks of CoffeeDB pictures, nil unless the app sets one (`SyncHost`): tests keep none, the App
    /// Store build has the switch off.
    var catalogueBagLooks: CatalogueBagLookCache?
    /// CoffeeDB text held for the session only, never in the store (ADR 0067): the roaster
    /// of a bean and the pick lists. It ends with this store.
    let catalogueSession = CatalogueSession()
    /// How the store file was opened: `.reset` when it was of an old schema and its local copy was made new
    /// (`StoreOpening`). Set once by `open(for:in:brewPhotos:labelPhotos:)`.
    private(set) var openOutcome: StoreOpenOutcome = .opened

    init(
        container: ModelContainer,
        brewPhotoFiles: BrewPhotoFileStore? = nil,
        bagLabelPhotos: BagLabelPhotoStore? = nil,
        bagLooks: BagLookStore? = nil,
        bagShopPictures: BagLabelPhotoStore? = nil,
        shared: StoreShared = StoreShared(),
        follower: StoreFollower? = nil
    ) {
        self.container = container
        self.mainContext = ModelContext(container)
        self.mainContext.autosaveEnabled = false
        self.brewPhotoFiles = brewPhotoFiles
        self.bagLabelPhotos = bagLabelPhotos
        self.bagShopPictures = bagShopPictures
        self.bagLooks = bagLooks
        self.shared = shared
        self.follower = follower
    }

    // MARK: - Containers

    /// The current schema (`StoreSchemaV19.swift`); `CupmarkMigrationPlan` takes a store of the baseline or of versions 14
    /// to 18 to it.
    static var schema: Schema { Schema(versionedSchema: CupmarkSchemaV19.self) }

    /// The store of `account`: its own file in `directory` (`StoreLocation`). No other
    /// account's file is ever opened. CloudKit is off: data leaves the device only through
    /// our API (invariant 6). Its brew photos live in `brewPhotos`' folder of the account
    /// (`BrewPhotoFolders`, named by the `AccountID` as the label photo folders are); an
    /// account whose stable id is not an `AccountID` gets no photo folder. `previewSwitch` is the lawyer preview's build
    /// switch for the sync (`AgreementsSyncState`): the app passes `LawyerPreviewConsent.live` (`SyncHost.live`); off
    /// when none is given, so a test sees the sync as it was unless it asks.
    static func open(
        for account: some StoreAccount,
        in directory: URL = StoreLocation.defaultDirectory,
        brewPhotos: BrewPhotoFolders = .standard,
        labelPhotos: LabelPhotoFolders = .standard,
        previewSwitch: LawyerPreviewConsent = LawyerPreviewConsent(isOn: false)
    ) throws -> AccountStore {
        let url = try StoreLocation.fileURL(for: account, in: directory)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        let configuration = ModelConfiguration(
            try StoreLocation.fileStem(for: account),
            schema: schema,
            url: url,
            allowsSave: true,
            cloudKitDatabase: .none
        )
        // A file of an old schema the app can no longer read is reset to an empty store (the local copy only; the next
        // pull fetches the server's data again); any other failure is thrown (`StoreOpening`).
        let (container, outcome) = try StoreOpening.container(schema: schema, configuration: configuration, url: url)
        let accountID = AccountID(rawValue: account.stableID)
        let photoFiles = accountID.map { id in brewPhotos.files(for: id) }
        // The bags' own label photos are in the account's label photo folder.
        let bagPhotos = accountID.map { id in labelPhotos.bags(for: id) }
        let looks = accountID.map { id in labelPhotos.looks(for: id) }
        let shopPictures = accountID.map { id in labelPhotos.shopPictures(for: id) }
        let sharing = SharingSyncState(lapseFlag: accountID.map { id in SharingLapseFlag(account: id) })
        let store = AccountStore(container: container, brewPhotoFiles: photoFiles, bagLabelPhotos: bagPhotos, bagLooks: looks, bagShopPictures: shopPictures, shared: StoreShared(sharing: sharing, agreements: AgreementsSyncState(previewSwitch: previewSwitch), accountID: accountID))
        store.openOutcome = outcome
        return store
    }

    /// A store that lives in memory only, for tests and previews. Each call is a new, empty
    /// store. Its brew photos go to `brewPhotoFiles`; without one no photo can be added. The
    /// same for the bags' own label photos (`bagLabelPhotos`).
    static func inMemory(
        brewPhotoFiles: BrewPhotoFileStore? = nil,
        bagLabelPhotos: BagLabelPhotoStore? = nil,
        bagLooks: BagLookStore? = nil,
        bagShopPictures: BagLabelPhotoStore? = nil,
        sharing: SharingSyncState = SharingSyncState(),
        previewSwitch: LawyerPreviewConsent = LawyerPreviewConsent(isOn: false),
        accountID: AccountID? = nil
    ) throws -> AccountStore {
        let configuration = ModelConfiguration(
            UUID().uuidString,
            schema: schema,
            isStoredInMemoryOnly: true,
            allowsSave: true,
            groupContainer: .none,
            cloudKitDatabase: .none
        )
        let container = try ModelContainer(for: schema, configurations: configuration)
        return AccountStore(container: container, brewPhotoFiles: brewPhotoFiles, bagLabelPhotos: bagLabelPhotos, bagLooks: bagLooks, bagShopPictures: bagShopPictures, shared: StoreShared(sharing: sharing, agreements: AgreementsSyncState(previewSwitch: previewSwitch), accountID: accountID))
    }

    // MARK: - Writes

    // Each write that the server has to learn about adds its outbox operation (ADR 0025)
    // before the one save, so the item change and the operation are on disk
    // together or not at all. Items read from the server (`syncState: .synced`) add none.

    // The adds make the new model in the write's body (`make`) and return its local id. Each is a
    // write apart (`writeApart`): the model is inserted into the write's own context, and a failure
    // drops it with that context, the other end of its relationship and every other model of the
    // main context untouched. The caller reads the new model again by its local id, through
    // `context` (the main context once the write returned); a model of the throwaway context is
    // never read after the write. Inside a caller's write apart they run in that write's context
    // (the brew form, the bag screen), whose models the caller then reads before its body ends.

    /// Adds the bean `make` makes. `syncState` is `pendingCreate` for a bean made on the device
    /// and `synced` for one read from the server. Returns the bean's local id.
    @discardableResult
    func addBean(syncState: SyncState = .pendingCreate, _ make: () throws -> StoredBean) throws -> UUID {
        try writeApart {
            let bean = try make()
            bean.syncState = syncState
            context.insert(bean)
            try enqueueCreate(of: bean)
            try save()
            return bean.localID
        }
    }

    /// Adds the shelf entry `make` makes for `bean`, which must be in this store (it is found
    /// again in the write's context by its local id). `inFront`: a new bag the user puts on the
    /// shelf joins the order of the current bags at the front (ADR 0041, `placeInFront`),
    /// in the same save; other callers (fixtures, tests) add the entry with the position it has.
    /// Returns the entry's local id.
    @discardableResult
    func addShelfEntry(
        bean: StoredBean,
        syncState: SyncState = .pendingCreate,
        inFront: Bool = false,
        _ make: () throws -> StoredShelfEntry
    ) throws -> UUID {
        try writeApart {
            let bean = try sameItem(bean)
            let entry = try make()
            entry.syncState = syncState
            // Insert first, then link: both ends are then in the same context.
            context.insert(entry)
            entry.bean = bean
            try enqueueCreate(of: entry)
            if inFront, !entry.finished {
                try placeInFront(entry)
            }
            try save()
            return entry.localID
        }
    }

    /// Adds the brew `make` makes on `shelfEntry`, which must be in this store (found again in the
    /// write's context by its local id). `stageMore` runs after the brew's create is queued and
    /// before the one save, so a write staged there (the recipe kept with a brew) is saved
    /// with it and queued after it; when it or the save throws, nothing of the write is kept.
    /// Returns the brew's local id.
    @discardableResult
    func addBrew(
        shelfEntry: StoredShelfEntry,
        syncState: SyncState = .pendingCreate,
        _ make: () throws -> StoredBrew,
        then stageMore: () throws -> Void = {}
    ) throws -> UUID {
        try writeApart {
            let entry = try sameItem(shelfEntry)
            let brew = try make()
            brew.syncState = syncState
            context.insert(brew)
            brew.shelfEntry = entry
            try enqueueCreate(of: brew)
            try stageMore()
            try save()
            return brew.localID
        }
    }

    /// Adds the recipe `make` makes. Returns the recipe's local id.
    @discardableResult
    func addRecipe(syncState: SyncState = .pendingCreate, _ make: () throws -> StoredRecipe) throws -> UUID {
        try writeApart {
            let recipe = try make()
            recipe.syncState = syncState
            context.insert(recipe)
            try enqueueCreate(of: recipe)
            try save()
            return recipe.localID
        }
    }

    /// Adds the profile as the server has it (`synced`, nothing queued) to a store that has none:
    /// a store filled on the device for a signed-in person (the UI test fixtures). A write apart.
    /// Does nothing when the store has a profile.
    func addSyncedProfile(_ values: API.Profile) throws {
        try writeApart {
            guard try profile() == nil else {
                return
            }
            let created = StoredProfile(values)
            created.syncState = .synced
            context.insert(created)
            try save()
        }
    }

    /// Sets the profile, the one per store. A new profile is `pendingCreate`; an edit of a
    /// profile the server has is `pendingUpdate`. Either is sent as `PUT /profile`. A write
    /// apart (`writeApart`): on failure nothing changes.
    @discardableResult
    func setProfile(_ values: API.Profile) throws -> StoredProfile {
        try setProfile(values, adjusting: { _ in })
    }

    /// `setProfile(_:)` with `adjust` applied to the stored profile in the same save, so a field the API values do not
    /// carry (the lawyer preview's answers) is on the profile before it is queued and the first write already holds it.
    @discardableResult
    func setProfile(_ values: API.Profile, adjusting adjust: (StoredProfile) -> Void) throws -> StoredProfile {
        // The body returns nothing: a model of the throwaway context is never read after the
        // write (`writeApart`). The profile is the one per store, read again afterwards.
        try writeApart {
            if let existing = try profile() {
                existing.apply(values)
                adjust(existing)
                existing.syncState = existing.syncState.afterLocalEdit
                try enqueueEdit(of: existing)
                try save()
                return
            }
            let created = StoredProfile(values)
            adjust(created)
            created.syncState = .pendingCreate
            context.insert(created)
            try enqueueEdit(of: created)
            try save()
        }
        guard let profile = try profile() else {
            throw WriteApartError.modelNotFound
        }
        return profile
    }

    /// Edits `item` and queues the edit, in one write apart (`writeApart`): `edit` gets the item
    /// as the write's own context has it (found again by its local id) and changes that one, and
    /// `markUpdated` queues it. A bean edit is not sent: the API has no bean update. On failure
    /// nothing changes: neither the caller's item nor anything else of the main context.
    func update<Model: PersistentModel & SyncTracked>(_ item: Model, _ edit: (Model) throws -> Void) throws {
        try writeApart {
            let same = try sameItem(item)
            try edit(same)
            try markUpdated(same)
        }
    }

    /// Records a local edit of `item`, made inside the same write, and queues it
    /// (`enqueueEdit(of:)`). Only inside a write's body, on the item of that write's context
    /// (`update`, `rateBrew`, `setFinished`): the main context is never edited in place, so a call
    /// outside a write throws `WriteApartError.outsideWrite` and changes nothing.
    func markUpdated<Model: PersistentModel & SyncTracked>(_ item: Model) throws {
        guard writeApartState != nil else {
            throw WriteApartError.outsideWrite
        }
        item.syncState = item.syncState.afterLocalEdit
        try enqueueEdit(of: item)
        try save()
    }

    /// Removes `item` on the device. Only `LocalDeletable` models can be removed: the profile
    /// cannot (the API has no delete for it; account deletion is a flow of its own).
    /// - Brew, shelf entry, recipe: an item the server never had is deleted at once, with its
    ///   operations; any other is kept as `pendingDelete`, hidden, and a delete is queued.
    ///   An item whose create may already have reached the server (sent without an answer,
    ///   or on its way) counts as one the server has.
    /// - A shelf entry with brews that are not removed throws `shelfEntryHasBrews` (ADR 0012).
    /// - A bean is only a local copy (the API has no bean delete), so it is deleted at once,
    ///   with any queued create, but never while any shelf entry still names it:
    ///   `beanHasShelfEntries`.
    ///
    /// A write apart (`writeApart`): the item is found again in the write's own context, so a
    /// failure leaves the item, its photos, notes, own texts and operations as they were. After the
    /// save the main context drops the deleted models it holds (`Store/AccountStore+WriteApart.swift`).
    func markDeleted<Model: PersistentModel & LocalDeletable>(_ item: Model) throws {
        try writeApart {
            try removeLocally(try sameItem(item))
        }
    }

    private func removeLocally<Model: PersistentModel & LocalDeletable>(_ item: Model) throws {
        if let entry = item as? StoredShelfEntry, !entry.liveBrewsNewestFirst.isEmpty {
            throw LocalStoreError.shelfEntryHasBrews
        }
        if let bean = item as? StoredBean {
            guard bean.shelfEntries.isEmpty else {
                throw LocalStoreError.beanHasShelfEntries
            }
            try removeOutboxOperations(for: bean.localID)
            try removeLocalOnlyMark(ofRemoved: bean.localID)
            context.delete(bean)
            try save()
            return
        }
        if item.syncState == .pendingDelete {
            return
        }
        // A pending scan lives for its shelf entries: removing the last one removes it.
        var orphanedScan: StoredBean?
        if let entry = item as? StoredShelfEntry, let bean = entry.bean, try isOrphanedScan(bean, without: entry) {
            orphanedScan = bean
        }
        var decision = item.syncState.localDelete
        if decision == .removeNow, try createMayHaveReachedServer(item.localID) {
            decision = .markPendingDelete
        }
        // A local-only item was never sent and never will be: it goes at once, whatever its state says.
        if try isLocalOnly(item) {
            decision = .removeNow
        }
        // A brew's photos (ADR 0033) go with the user's delete in both cases: they are
        // on the device only, so nothing waits for the server's answer. Their files go after
        // the save below.
        if item is StoredBrew {
            try removeBrewPhotos(ofBrewLocalID: item.localID)
        }
        // A bag's own label photo goes with the user's removal of the bag, in both cases, after the save.
        if item is StoredShelfEntry {
            stageBagLabelPhotoRemoval(ofShelfEntry: item.localID)
        }
        // So does the note of a brew or a recipe (ADR 0044), in the same save.
        try removePrivateNote(ofRemoved: item)
        // And a bag's own name and maker (ADR 0058), in the same save.
        try removeOwnTexts(ofRemoved: item)
        switch decision {
        case .removeNow:
            try removeOutboxOperations(for: item.localID)
            try removeLocalOnlyMark(ofRemoved: item.localID)
            context.delete(item)
            if let orphanedScan {
                try dropPendingBean(orphanedScan)
            }
        case .markPendingDelete:
            // Updates that have not been sent are dropped; one that may be on its way stays
            // and goes out before the delete.
            for operation in try outboxOperations(for: item.localID)
            where operation.parked || (operation.action?.isReplace == true && !operation.sentWithoutAnswer) {
                context.delete(operation)
            }
            item.syncState = .pendingDelete
            if Model.outboxResource.sendsDeletes {
                try enqueue(.delete, Model.outboxResource, localID: item.localID)
            }
        }
        try save()
    }

    /// Queues the create of an item made on the device. A brew whose rating is not on the scale
    /// of its `vocabularyVersion` throws instead (`checkRatingScale`).
    private func enqueueCreate<Model: SyncTracked>(of item: Model) throws {
        if item.syncState == .pendingCreate, try !isLocalOnly(item) {
            if let brew = item as? StoredBrew {
                try brew.checkRatingScale()
            }
            try enqueue(.create, Model.outboxResource, localID: item.localID)
        }
    }

    /// Saves the write under way, in a write apart only (`saveApart`): a failure leaves the main
    /// context as it was, so nothing is put back. After the save the main context follows, then
    /// `onSave` is called, so the sync engine can look at the outbox, and `didSaveNotification`
    /// is posted with this store as its object, so screens read again (at the end of the write).
    /// Once the main context could not follow a write (`needsReopening`) every save is refused
    /// with `StoreSaveError.storeNeedsReopening`. The files of brew photo records the save
    /// deleted are deleted right after it (`brewPhotoFilesToRemove`); a file left by an app ended
    /// in between goes at the next sweep (`sweepBrewPhotos()`).
    ///
    /// Outside a write the main context is never saved: that is a programming error, reported
    /// (`StoreFault.saveOutsideWrite`) and refused with `WriteApartError.outsideWrite`, nothing
    /// saved (`Store/AccountStore+Write.swift`). A sync store saves only through
    /// `saveFollowed()`, which waits for the main actor: here it throws
    /// `SyncSaveError.saveFollowedOnly` and saves nothing.
    func save() throws {
        if let apart = writeApartState {
            try saveApart(apart.context)
            return
        }
        if follower != nil {
            assertionFailure("A sync store saves through saveFollowed().")
            throw SyncSaveError.saveFollowedOnly
        }
        reportStoreFault(.saveOutsideWrite)
        throw WriteApartError.outsideWrite
    }

    /// Posted on the main actor after every successful `save()`, by screen writes, the sync
    /// engine and the pull alike (a sync store's save once the main context followed it).
    /// The object is the app's `AccountStore`.
    static let didSaveNotification = Notification.Name("app.cupmark.AccountStore.didSave")

    // MARK: - Reads (items removed on the device are left out)

    /// Every brew, newest `brewed_at` first.
    func brewsNewestFirst() throws -> [StoredBrew] {
        let removed = SyncState.pendingDelete.rawValue
        let descriptor = FetchDescriptor<StoredBrew>(
            predicate: #Predicate<StoredBrew> { brew in brew.syncStateRaw != removed },
            sortBy: [SortDescriptor(\StoredBrew.brewedAtMilliseconds, order: .reverse)]
        )
        return try context.fetch(descriptor)
    }

    /// Every shelf entry, latest purchase first, then latest made on the device.
    func shelfEntries() throws -> [StoredShelfEntry] {
        let removed = SyncState.pendingDelete.rawValue
        let descriptor = FetchDescriptor<StoredShelfEntry>(
            predicate: #Predicate<StoredShelfEntry> { entry in entry.syncStateRaw != removed },
            sortBy: [
                SortDescriptor(\StoredShelfEntry.purchaseDateRaw, order: .reverse),
                SortDescriptor(\StoredShelfEntry.createdAt, order: .reverse),
            ]
        )
        return try context.fetch(descriptor)
    }

    /// The mean overall score of each of `entries` and of each bean with more than one of them
    /// (`StatisticsRules.shelfAverages`). One read of the brews for the whole list, not
    /// one per row; reads only.
    func shelfAverages(of entries: [StoredShelfEntry]) throws -> [UUID: ShelfAverages] {
        let brews = try brewsNewestFirst().map { brew in StatisticsBrew(brew, bean: nil) }
        let bags = entries.map { entry in ShelfBag(entryID: entry.localID, beanID: entry.bean?.localID) }
        return StatisticsRules.shelfAverages(of: brews, bags: bags)
    }

    /// Every recipe, newest first.
    func recipes() throws -> [StoredRecipe] {
        let removed = SyncState.pendingDelete.rawValue
        let descriptor = FetchDescriptor<StoredRecipe>(
            predicate: #Predicate<StoredRecipe> { recipe in recipe.syncStateRaw != removed },
            sortBy: [SortDescriptor(\StoredRecipe.createdAt, order: .reverse)]
        )
        return try context.fetch(descriptor)
    }

    /// The cached bean with this 13-digit barcode, if any.
    func bean(barcode: String) throws -> StoredBean? {
        let code: String? = barcode
        var descriptor = FetchDescriptor<StoredBean>(
            predicate: #Predicate<StoredBean> { bean in bean.barcode == code }
        )
        descriptor.fetchLimit = 1
        return try context.fetch(descriptor).first
    }

    /// The cached bean with this server id, if any.
    func bean(serverID: String) throws -> StoredBean? {
        let id: String? = serverID
        var descriptor = FetchDescriptor<StoredBean>(
            predicate: #Predicate<StoredBean> { bean in bean.serverID == id }
        )
        descriptor.fetchLimit = 1
        return try context.fetch(descriptor).first
    }

    /// The profile, nil before it was set.
    func profile() throws -> StoredProfile? {
        var descriptor = FetchDescriptor<StoredProfile>()
        descriptor.fetchLimit = 1
        return try context.fetch(descriptor).first
    }
}
