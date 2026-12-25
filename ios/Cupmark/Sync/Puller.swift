import Foundation
import SwiftData

/// What one pull did. Holds counts only, never a value or an id (and the paid state).
struct PullReport: Equatable, Sendable {
    /// Server items with no local item, now stored (shelf entries, brews, recipes, the profile).
    var inserted = 0
    /// Synced local items that took the server's values.
    var updated = 0
    /// Synced local items the server no longer has (deleted on another device).
    var removed = 0
    /// Items with a pending or parked operation that kept their local values.
    var keptPending = 0
    /// `GET /beans/{bean_id}` answers that were stored.
    var beansFetched = 0
    /// List items that did not decode, for example with an id from a newer vocabulary.
    var undecodableItems = 0
    /// Items that decoded but name a bean or shelf entry the device could not get, so they
    /// were not stored.
    var unresolvedItems = 0
    /// False when `GET /profile` answered 404: there is no profile yet.
    var profileFound = false
    /// The entitlement of the profile the pull read, so the device needs no second `GET /profile`; nil
    /// when there was no profile or it did not decode. The paid state, not a value of the user's content.
    var entitlement: Entitlement?
    /// When the pull's `GET /profile` started, so an answer that started before a newer one already kept
    /// (the answer to a posted subscription transaction) does not overwrite it.
    var profileRequestedAt: Date?
    /// The pull queued a profile write (the lapse), so the engine is woken to send it.
    var queuedProfileWrite = false

    /// The lists (`SyncList`) read with their change cursor, only what changed; the others were read in full.
    var incrementalLists: Set<SyncList> = []

    /// Everything the pull left out. A screen shows a note when this is above 0.
    var skippedItems: Int { undecodableItems + unresolvedItems }
}

/// Fetches the account's data from the server and merges it into the local store,
/// so a new device ends with a full copy and an edit or delete made on another device shows
/// here.
///
/// - Each list is read with its change cursor when it has one (ADR 0101): `updated_since`
///   brings only what changed since and the ids deleted since. A list is read in full (no
///   `updated_since`) when it has no stored cursor (first start, after a sign-out or another
///   account, an older server that sends none), when its last full read is a day old or more
///   (`fullPullInterval`; an incremental read carries no curator's publish, `curated_revision`,
///   ADR 0069 point 7), and, in the same pull, when the server answers `full_resync` or 400 to the
///   cursor. The answer's `sync_cursor` is stored with the merge, in the same save; a list whose
///   pull left an item out (it did not decode, or its bean or shelf entry could not be had) keeps
///   no cursor, so its next read is a full one that tries those items again, as before.
/// - A change can arrive twice (the server's cursor overlaps by two minutes): items are upserted by
///   id, so a repeat changes nothing.
/// - It fetches, to the last page, `GET /shelf`, `/brews` and `/recipes`, then `GET /profile`,
///   then `GET /beans/{bean_id}` for every shelf bean that is not cached, for every cached
///   one that is not verified yet, and for every cached one whose shelf entry's `curated_revision`
///   says its published curated entry changed (there while none is kept, gone while one is kept, or
///   higher than the kept revision; ADR 0069 point 7). A cached bean from a catalogue coffee is never read again by
///   the pull, verified or not; one that is not cached yet is read (it needs its name,
///   link and credit). The read when a screen shows it (`CatalogueRoasterReader`) refreshes the
///   kept name and holds the roaster for the session (ADR 0067 point 3).
/// - Nothing is written until every request has answered; then the merge runs in one go and
///   saves once. A failed request writes nothing.
/// - The merge, per item:
///   - a server item with no local item is inserted as synced;
///   - a synced local item the server no longer has is removed: after a full read, one the list
///     does not hold (not when the list had an item that did not decode: it may be that one);
///     after an incremental read, one whose id is in `deleted_ids` (an id the device does not hold
///     is ignored). Never a shelf entry that still has brews on the device;
///   - an item with any operation in the outbox (pending or parked), or not synced, keeps its
///     local values until the operation is answered;
///   - any other local item takes the server's values.
/// - A list item that does not decode is skipped and counted, never fatal. So is an item
///   whose bean or shelf entry the device cannot get.
/// - `GET /profile` 404 means no profile yet: none is created.
/// - The lawyer preview (ADR 0112, 0113, 0114), while its build switch is on: a profile with no waiting edit takes the
///   server's answers, versions and dates; an edit that already waited when `GET /profile` was sent keeps its values
///   but each answer becomes false where the server says false; an edit made after that is kept as it is. The answer
///   also tells `AgreementsSyncState` whether the server's sharing switch is on. The pull reads only the account's own
///   items and profile, never community numbers, and runs in local-only mode too.
///
/// It runs off the main actor, like `SyncEngine`: in its own actor with a sync store, its own
/// context on the app store's container (`Store/AccountStore+SyncContext.swift`), whose save the
/// app store's main context follows before `pull()` returns. It runs only inside the engine's
/// slot (`SyncHost`), so a pull never runs while the outbox drains. A merge whose save would land
/// on a write of the user it did not read (`SyncSaveError.mainStoreWroteMeanwhile`) runs again
/// from the disk, with the same answers.
actor Puller {
    enum Result: Equatable, Sendable {
        case completed(PullReport)
        /// The server refused the token, also after a refresh.
        case signInRequired
        /// A request failed; nothing was written. The next pull tries again.
        case failed(APIError)
        /// The store could not be read or saved; nothing was written.
        case storeFailed
        /// The task was cancelled or another account is signed in now; nothing was written.
        case cancelled
    }

    /// A list is read in full again once its last full read is this old (a day, ADR 0101): an incremental read does
    /// not carry a curator's publish or unpublish, so a curated change reaches the device within a day.
    nonisolated static let fullPullInterval: TimeInterval = 24 * 60 * 60

    /// How often a merge runs at most, when the user wrote while it ran.
    nonisolated static let mergeAttempts = 3

    /// The pull's sync store: its own context, only this actor uses it. Made at its first use, on
    /// this actor, so its context is made there too and never on the main actor.
    private lazy var store = AccountStore(syncingFor: source)
    private let source: SyncStoreSource
    private let client: APIClient
    /// Asked before every request and before the merge; false ends the pull unwritten.
    private let isCurrentAccount: @Sendable () async -> Bool
    /// The device's clock, for the age of the last full read.
    private let now: @Sendable () -> Date

    /// The pull of the app's `store`: it makes its own sync store on the store's container.
    @MainActor
    init(
        store: AccountStore,
        client: APIClient,
        isCurrentAccount: @escaping @Sendable () async -> Bool = { true },
        now: @escaping @Sendable () -> Date = { Date() }
    ) {
        self.init(source: store.syncSource(), client: client, isCurrentAccount: isCurrentAccount, now: now)
    }

    init(
        source: SyncStoreSource,
        client: APIClient,
        isCurrentAccount: @escaping @Sendable () async -> Bool,
        now: @escaping @Sendable () -> Date
    ) {
        self.source = source
        self.client = client
        self.isCurrentAccount = isCurrentAccount
        self.now = now
    }

    /// One pull and merge: each list in full or with its change cursor. Returns once
    /// the app store's main context followed the merge.
    func pull() async -> Result {
        let result = await pullAndMerge()
        await source.follower.flush()
        return result
    }

    private func pullAndMerge() async -> Result {
        // A closed store is not read: no context of this actor is made on it any more.
        guard !source.shared.isClosed else {
            return .cancelled
        }
        // Nothing read before a write of the user is kept.
        store.beginSyncStep()
        let fetched: Fetched
        do {
            fetched = try await fetch()
        } catch let stop as Stop {
            switch stop {
            case .cancelled:
                return .cancelled
            case .store:
                return .storeFailed
            case .failed(.unauthorized):
                return .signInRequired
            case .failed(let error):
                return .failed(error)
            }
        } catch {
            return .cancelled
        }
        for attempt in 1...Puller.mergeAttempts {
            guard !Task.isCancelled, await isCurrentAccount() else {
                return .cancelled
            }
            store.beginSyncStep()
            do {
                // A failed merge is dropped with the sync store's context, the server values it
                // set on synced items too (`resetContext`, `saveFollowed`); nothing of it
                // reached the main context. Screens write through `AccountStore`, which saves at
                // once (ADR 0025), so nothing of the user's is lost.
                let report: PullReport
                do {
                    report = try merge(fetched)
                } catch {
                    store.resetContext()
                    throw error
                }
                if store.context.hasChanges {
                    try await store.saveFollowed()
                }
                return .completed(report)
            } catch SyncSaveError.mainStoreWroteMeanwhile where attempt < Puller.mergeAttempts {
                // The user wrote while the merge ran: it runs again on what the disk has now.
                continue
            } catch SyncSaveError.storeClosed {
                // Signed out meanwhile: nothing of the pull is kept, no cursor either, so the
                // next sign-in reads every list in full.
                return .cancelled
            } catch {
                return .storeFailed
            }
        }
        return .storeFailed
    }

    // MARK: - Fetch

    private enum Stop: Error {
        case cancelled
        case store
        case failed(APIError)
    }

    /// One list as read: every item (`incremental` false) or only the changes since the stored cursor.
    private struct ListRead<Item: Sendable> {
        var pages: AllPages<Item>
        var incremental: Bool
        /// When the read started; stored as the list's last full read when it was a full one.
        var startedAt: Date

        var items: [Item] { pages.items }
        var undecodableItems: [API.UndecodableItem] { pages.undecodableItems }
        /// The ids deleted since the cursor (incremental reads only).
        var deletedIDs: Set<String> { incremental ? Set(pages.deletedIDs) : [] }
    }

    private struct Fetched {
        var shelf: ListRead<API.ShelfEntry>
        var brews: ListRead<API.Brew>
        var recipes: ListRead<API.Recipe>
        var profile: API.Profile?
        /// False when `GET /profile` answered 404.
        var profileFound: Bool
        /// When `GET /profile` started.
        var profileRequestedAt: Date
        /// True when the local profile had an edit waiting (an operation, or never confirmed) just before `GET /profile`
        /// was sent: such an edit meets the answer as a conflict. An edit made later is newer than the answer.
        var profileWaitedAtRead: Bool
        /// The beans `GET /beans/{bean_id}` returned, by bean id.
        var beans: [String: API.Bean]
        /// Single answers (a bean, the profile) that did not decode and were skipped.
        var undecodableItems: Int
    }

    private func fetch() async throws -> Fetched {
        let shelf = try await read(.shelf) { since in try await self.client.allShelfEntries(updatedSince: since) }
        let brews = try await read(.brews) { since in try await self.client.allBrews(updatedSince: since) }
        let recipes = try await read(.recipes) { since in try await self.client.allRecipes(updatedSince: since) }

        var undecodable = 0
        var profile: API.Profile?
        var profileFound = true
        // Read before the request, so an edit made while it is on its way counts as newer than its answer.
        store.beginSyncStep()
        let profileWaitedAtRead: Bool
        do {
            profileWaitedAtRead = try store.profileHasWaitingEdit()
        } catch {
            throw Stop.store
        }
        let profileRequestedAt = Date()
        do {
            profile = try await call { try await self.client.getProfile() }
        } catch Stop.failed(.notFound) {
            // No profile yet (onboarding). Nothing is created.
            profile = nil
            profileFound = false
        } catch Stop.failed(.undecodable) {
            // There is one, but this build cannot read it (for example a newer vocabulary):
            // skipped and counted, the local profile stays as it is.
            profile = nil
            undecodable += 1
        }

        var beans: [String: API.Bean] = [:]
        for beanID in try beansToFetch(shelf: shelf.items) {
            guard let resource = ResourceID(beanID) else {
                // Not a contract id: nothing to ask for. Its entries stay unresolved.
                continue
            }
            do {
                let bean = try await call { try await self.client.getBean(resource) }
                beans[bean.beanId] = bean
                // Held for the session only, never stored.
                store.holdInSession(bean)
            } catch Stop.failed(.notFound) {
                // Gone or not visible to this account: a cached copy stays as it is, an entry
                // without one is not stored.
                continue
            } catch Stop.failed(.undecodable) {
                // This build cannot read it (for example an id from a newer vocabulary): the
                // same as a 404, and counted. Never fails the pull.
                undecodable += 1
                continue
            }
        }
        return Fetched(
            shelf: shelf,
            brews: brews,
            recipes: recipes,
            profile: profile,
            profileFound: profileFound,
            profileRequestedAt: profileRequestedAt,
            profileWaitedAtRead: profileWaitedAtRead,
            beans: beans,
            undecodableItems: undecodable
        )
    }

    /// The stored cursor of `list` to send as `updated_since`, nil for a full read: none stored, one that breaks the
    /// pattern, or a last full read a day old or more (or in the future: the clock was set back).
    private func cursorToSend(for list: SyncList) throws -> API.SyncCursor? {
        let record: StoredSyncCursor?
        do {
            record = try store.syncCursor(for: list)
        } catch {
            throw Stop.store
        }
        guard let record, APIClient.isValidCursor(record.cursor) else {
            return nil
        }
        let age = now().timeIntervalSince(record.fullPullAt)
        guard age >= 0, age < Puller.fullPullInterval else {
            return nil
        }
        return record.cursor
    }

    /// Reads one list: with its cursor when it has a usable one, else in full. `full_resync`, or a 400 to the cursor
    /// (the server no longer accepts it, for example after a key rotation), reads it again in full in the same pull.
    private func read<Item: Sendable>(
        _ list: SyncList,
        _ fetch: @escaping (API.SyncCursor?) async throws -> AllPages<Item>
    ) async throws -> ListRead<Item> {
        if let since = try cursorToSend(for: list) {
            let startedAt = now()
            do {
                let pages = try await call { try await fetch(since) }
                if !pages.fullResync {
                    return ListRead(pages: pages, incremental: true, startedAt: startedAt)
                }
            } catch Stop.failed(.badRequest) {
                // The cursor is not accepted: read the list in full below.
            }
        }
        let startedAt = now()
        var pages = try await call { try await fetch(nil) }
        // `full_resync` answers only a read with a cursor; a server that sends it here breaks the contract.
        if pages.fullResync {
            throw Stop.failed(.invalidResponse)
        }
        pages.deletedIDs = []
        return ListRead(pages: pages, incremental: false, startedAt: startedAt)
    }

    /// The beans of the server's and the device's shelf entries that are not cached, or are
    /// cached, not from a catalogue coffee and not verified yet, in a fixed order. A cached
    /// catalogue coffee's bean is read when shown, not here. A cached bean that is not from a
    /// catalogue coffee is also read when a shelf entry of the answer says its published curated
    /// entry changed (`curatedEntryChanged`).
    private func beansToFetch(shelf: [API.ShelfEntry]) throws -> [String] {
        let localBeans: [StoredBean]
        let localEntries: [StoredShelfEntry]
        do {
            localBeans = try store.context.fetch(FetchDescriptor<StoredBean>())
            localEntries = try store.context.fetch(FetchDescriptor<StoredShelfEntry>())
        } catch {
            throw Stop.store
        }
        // A cached bean is read again only while it is not verified, and never when it is
        // from a catalogue coffee (those stay unverified).
        var settled: [String: Bool] = [:]
        // The kept curated revision of each cached bean that is not from a catalogue coffee (nil: none kept).
        var keptRevisions: [String: Int?] = [:]
        for bean in localBeans {
            if let id = bean.serverID {
                let done = bean.verified || bean.isFromCatalogueCoffee
                settled[id] = (settled[id] ?? false) || done
                if !bean.isFromCatalogueCoffee, keptRevisions[id] == nil {
                    keptRevisions[id] = .some(bean.curated?.revision)
                }
            }
        }
        // What the answer's shelf entries say of each bean's published entry: the highest revision, nil for none.
        var answeredRevisions: [String: Int?] = [:]
        for entry in shelf {
            let beanID = entry.values.beanId
            let answered = entry.curatedRevision
            if let current = answeredRevisions[beanID] {
                answeredRevisions[beanID] = .some([current, answered].compactMap { $0 }.max())
            } else {
                answeredRevisions[beanID] = .some(answered)
            }
        }
        var shelfBeans = Set(shelf.map { entry in entry.values.beanId })
        for entry in localEntries {
            if let id = entry.bean?.serverID {
                shelfBeans.insert(id)
            }
        }
        return shelfBeans
            .filter { id in
                if settled[id] != true {
                    return true
                }
                guard let kept = keptRevisions[id], let answered = answeredRevisions[id] else {
                    return false
                }
                return Puller.curatedEntryChanged(kept: kept, answered: answered)
            }
            .sorted()
    }

    /// Whether a shelf entry's `curated_revision` (`answered`) says the cached bean's curated entry (`kept`, its revision)
    /// is out of date (ADR 0069 point 7): one is there and the other not, or the answer's revision is higher. An equal
    /// or lower revision changes nothing (the revision never goes down; a lower one is an older read).
    nonisolated static func curatedEntryChanged(kept: Int?, answered: Int?) -> Bool {
        switch (kept, answered) {
        case (nil, nil):
            return false
        case (nil, .some), (.some, nil):
            return true
        case let (.some(kept), .some(answered)):
            return answered > kept
        }
    }

    /// Runs one request after checking that the pull's account is still signed in.
    /// `APIClient` throws only `APIError` and `CancellationError`.
    private func call<Value: Sendable>(_ request: () async throws -> Value) async throws -> Value {
        guard !Task.isCancelled, await isCurrentAccount() else {
            throw Stop.cancelled
        }
        do {
            return try await request()
        } catch let error as APIError {
            throw Stop.failed(error)
        } catch {
            if error is CancellationError || Task.isCancelled {
                throw Stop.cancelled
            }
            throw Stop.failed(.invalidResponse)
        }
    }

    // MARK: - Merge

    /// Writes the fetched state into the sync store's context, for one save after it
    /// (`pullAndMerge`). A write of the user that lands before that save makes it run again
    /// (`SyncSaveError.mainStoreWroteMeanwhile`). After an incremental
    /// read only the local items whose server id the answer names are fetched (and the shelf
    /// entries the changed brews name, and the beans of the changed shelf entries); after a full
    /// read every local item is, as the removal of items the list no longer holds needs them all.
    private func merge(_ fetched: Fetched) throws -> PullReport {
        let context = store.context
        var report = PullReport()
        report.undecodableItems = fetched.shelf.undecodableItems.count
            + fetched.brews.undecodableItems.count
            + fetched.recipes.undecodableItems.count
            + fetched.undecodableItems
        if fetched.shelf.incremental {
            report.incrementalLists.insert(.shelf)
        }
        if fetched.brews.incremental {
            report.incrementalLists.insert(.brews)
        }
        if fetched.recipes.incremental {
            report.incrementalLists.insert(.recipes)
        }

        // Every item with an operation in the outbox, parked ones included: those keep their
        // local values until the operation is answered (or the user discards it).
        let queued = Set(try store.outboxOperations().map { operation in operation.localID })
        func isPending<Item: SyncTracked>(_ item: Item) -> Bool {
            item.syncState != .synced || queued.contains(item.localID)
        }

        // What the local side of the merge reads: nil is every local item.
        let serverEntryIDs = Set(fetched.shelf.items.map(\.shelfEntryId))
        let serverBrewIDs = Set(fetched.brews.items.map(\.brewId))
        let serverRecipeIDs = Set(fetched.recipes.items.map(\.recipeId))
        let entryScope: Set<String>? = fetched.shelf.incremental && fetched.brews.incremental
            ? serverEntryIDs.union(fetched.shelf.deletedIDs).union(fetched.brews.items.map(\.values.shelfEntryId))
            : nil
        let brewScope: Set<String>? = fetched.brews.incremental ? serverBrewIDs.union(fetched.brews.deletedIDs) : nil
        let recipeScope: Set<String>? = fetched.recipes.incremental ? serverRecipeIDs.union(fetched.recipes.deletedIDs) : nil
        let beanScope: Set<String>? = fetched.shelf.incremental
            ? Set(fetched.shelf.items.map(\.values.beanId)).union(fetched.beans.keys)
            : nil

        // Beans: a cache of the catalogue, never removed here.
        var beans: [String: StoredBean] = [:]
        for bean in try store.beans(serverIDs: beanScope) {
            if let id = bean.serverID, beans[id] == nil {
                beans[id] = bean
            }
        }
        for (beanID, server) in fetched.beans.sorted(by: { lhs, rhs in lhs.key < rhs.key }) {
            if let local = beans[beanID] {
                // The roaster is not part of what is stored, so it is not a change.
                if !isPending(local), (try? local.apiBean()) != server.storedPart {
                    local.apply(server)
                }
            } else {
                let copy = StoredBean(server)
                copy.syncState = .synced
                context.insert(copy)
                beans[beanID] = copy
            }
            report.beansFetched += 1
        }

        // Shelf entries.
        let localEntries = try store.shelfEntries(serverIDs: entryScope)
        var entries: [String: StoredShelfEntry] = [:]
        for entry in localEntries {
            if let id = entry.serverID, entries[id] == nil {
                entries[id] = entry
            }
        }
        for server in fetched.shelf.items {
            let bean = beans[server.values.beanId]
            if let local = entries[server.shelfEntryId] {
                if isPending(local) {
                    report.keptPending += 1
                    continue
                }
                guard let bean else {
                    report.unresolvedItems += 1
                    continue
                }
                if !Puller.sameValues(try? local.apiInput(), server.values) {
                    local.apply(server.values)
                    if let previous = local.bean, previous.localID != bean.localID {
                        // Put on another bean on another device: the photo of the old package would be wrong.
                        store.stageBagLabelPhotoRemoval(ofShelfEntry: local.localID)
                    }
                    local.bean = bean
                    report.updated += 1
                }
            } else {
                guard let bean else {
                    report.unresolvedItems += 1
                    continue
                }
                let entry = StoredShelfEntry(server.values, serverID: server.shelfEntryId)
                entry.syncState = .synced
                context.insert(entry)
                entry.bean = bean
                entries[server.shelfEntryId] = entry
                report.inserted += 1
            }
        }
        let unresolvedAfterShelf = report.unresolvedItems

        // Brews.
        let localBrews = try store.brews(serverIDs: brewScope)
        var brews: [String: StoredBrew] = [:]
        for brew in localBrews {
            if let id = brew.serverID, brews[id] == nil {
                brews[id] = brew
            }
        }
        for server in fetched.brews.items {
            let entry = entries[server.values.shelfEntryId]
            if let local = brews[server.brewId] {
                if isPending(local) {
                    report.keptPending += 1
                    continue
                }
                guard let entry else {
                    report.unresolvedItems += 1
                    continue
                }
                // Compared without the scale check: a rating of a version this build does not
                // know is compared as it is stored, not taken again at every pull.
                if !Puller.sameValues(try? local.apiInput(checksScale: false), server.values) {
                    do {
                        // Throws before it changes anything.
                        try local.apply(server.values)
                    } catch {
                        report.unresolvedItems += 1
                        continue
                    }
                    local.shelfEntry = entry
                    report.updated += 1
                }
            } else {
                guard let entry, let brew = try? StoredBrew(server.values, serverID: server.brewId) else {
                    report.unresolvedItems += 1
                    continue
                }
                brew.syncState = .synced
                context.insert(brew)
                brew.shelfEntry = entry
                brews[server.brewId] = brew
                report.inserted += 1
            }
        }
        let unresolvedBrews = report.unresolvedItems - unresolvedAfterShelf
        var removedBrews = Set<UUID>()
        if fetched.brews.incremental {
            for id in fetched.brews.deletedIDs.subtracting(serverBrewIDs).sorted() {
                guard let local = brews[id], !isPending(local) else {
                    continue
                }
                removedBrews.insert(local.localID)
                try store.deleteFromDevice(local)
                report.removed += 1
            }
        } else if fetched.brews.undecodableItems.isEmpty {
            for local in localBrews where isGone(local, from: serverBrewIDs) && !isPending(local) {
                removedBrews.insert(local.localID)
                // With its photos, whose files go after the save, and what else is the
                // device's own.
                try store.deleteFromDevice(local)
                report.removed += 1
            }
        }

        // A shelf entry goes only once no brew on the device names it any more, so a brew
        // that is still waiting to be sent is never left without its entry.
        if fetched.shelf.incremental || fetched.shelf.undecodableItems.isEmpty {
            let candidates: [StoredShelfEntry]
            if fetched.shelf.incremental {
                candidates = fetched.shelf.deletedIDs.subtracting(serverEntryIDs).sorted().compactMap { id in entries[id] }
            } else {
                candidates = localEntries.filter { local in isGone(local, from: serverEntryIDs) }
            }
            let entriesWithBrews = fetched.brews.incremental
                ? nil
                : Puller.entriesWithBrews(brews: Array(brews.values), localBrews: localBrews, removed: removedBrews)
            for local in candidates where !isPending(local) {
                let hasBrews = entriesWithBrews?.contains(local.localID)
                    // Only some brews were read: the relationship names every brew of the entry.
                    ?? local.brews.contains { brew in !removedBrews.contains(brew.localID) }
                if hasBrews {
                    continue
                }
                // Through the store, which takes the bag's own label photo with it after the save.
                try store.deleteFromDevice(local)
                report.removed += 1
            }
        }

        // Recipes.
        let localRecipes = try store.recipes(serverIDs: recipeScope)
        var recipes: [String: StoredRecipe] = [:]
        for recipe in localRecipes {
            if let id = recipe.serverID, recipes[id] == nil {
                recipes[id] = recipe
            }
        }
        for server in fetched.recipes.items {
            if let local = recipes[server.recipeId] {
                if isPending(local) {
                    report.keptPending += 1
                    continue
                }
                if (try? local.apiInput()) != server.values {
                    local.apply(server.values)
                    report.updated += 1
                }
            } else {
                let recipe = StoredRecipe(server.values, serverID: server.recipeId)
                recipe.syncState = .synced
                context.insert(recipe)
                recipes[server.recipeId] = recipe
                report.inserted += 1
            }
        }
        if fetched.recipes.incremental {
            for id in fetched.recipes.deletedIDs.subtracting(serverRecipeIDs).sorted() {
                guard let local = recipes[id], !isPending(local) else {
                    continue
                }
                try store.deleteFromDevice(local)
                report.removed += 1
            }
        } else if fetched.recipes.undecodableItems.isEmpty {
            for local in localRecipes where isGone(local, from: serverRecipeIDs) && !isPending(local) {
                // Through the store, which removes what is the device's own with it.
                try store.deleteFromDevice(local)
                report.removed += 1
            }
        }

        // Profile: 404 created nothing; an undecodable one was counted. In both cases a local
        // profile stays as it is.
        report.profileFound = fetched.profileFound
        report.profileRequestedAt = fetched.profileRequestedAt
        if let server = fetched.profile {
            report.entitlement = Entitlement(server.entitlement)
            let sharing = store.shared.sharing
            sharing.learn(from: server)
            // The server's sharing switch (ADR 0112 point 8): a read with `agreements` says on, one without says off.
            let agreements = store.shared.agreements
            agreements.learn(from: server, isRead: true)
            if let local = try store.profile() {
                if isPending(local) {
                    report.keptPending += 1
                    // The lawyer preview's answers (ADR 0025 addendum 2026-12-22): an edit made after the read is newer
                    // than the server's answer and is kept as it is. An edit that already waited meets the server's
                    // answers as a conflict: false wins for each, and the waiting write sends the result.
                    if agreements.carriesAnswers, fetched.profileWaitedAtRead {
                        local.mergeAnswersPrivately(with: server.consent)
                    }
                    // A waiting edit meets the server's opt-out: true if either says true (never off by itself).
                    if sharing.isActive, !sharing.isLapse(localOptOut: local.isSharingOptedOut) {
                        let merged = sharing.mergedOptOut(localOptOut: local.isSharingOptedOut, server: server.consent)
                        if merged != local.isSharingOptedOut {
                            local.isSharingOptedOut = merged
                        }
                    }
                } else {
                    // Locale and consent only: the entitlement is the server's and not stored.
                    var changed = (try? local.apiProfile()).map { stored in !server.hasSameCoreValues(as: stored) } ?? true
                    if changed {
                        local.apply(server)
                    }
                    // The shelf-statistics consent: the server's true or false both ways; none keeps ours. A waiting
                    // edit (above) keeps the local value, which its write sends.
                    if local.adoptShelfStatistics(from: server.consent) {
                        changed = true
                    }
                    // The coach consents the same way, each on its own.
                    if local.adoptCoachConsent(from: server.consent) {
                        changed = true
                    }
                    // The lawyer preview's answers, versions and dates the same way (ADR 0112, 0113, 0114).
                    if agreements.carriesAnswers, local.adoptAgreements(from: server) {
                        changed = true
                    }
                    if sharing.isActive {
                        if sharing.isLapse(localOptOut: local.isSharingOptedOut) {
                            // The subscription ended: the opt-out is gone here and the next write says so.
                            local.isSharingOptedOut = false
                            local.syncState = .pendingUpdate
                            try store.enqueueEdit(of: local)
                            sharing.markLapse()
                            report.queuedProfileWrite = true
                            changed = true
                        } else {
                            let next = sharing.pulledOptOut(localOptOut: local.isSharingOptedOut, server: server.consent)
                            if next != local.isSharingOptedOut {
                                local.isSharingOptedOut = next
                                changed = true
                            }
                        }
                    }
                    if changed {
                        report.updated += 1
                    }
                }
            } else {
                let profile = StoredProfile(server)
                if agreements.carriesAnswers {
                    profile.adoptAgreements(from: server)
                }
                profile.syncState = .synced
                context.insert(profile)
                report.inserted += 1
            }
        }

        // The change cursors, in the same save as the data they stand for. A list that left an item out
        // keeps none, so its next read is a full one that tries the item again.
        try stageCursor(fetched.shelf, list: .shelf, complete: fetched.shelf.undecodableItems.isEmpty && unresolvedAfterShelf == 0)
        try stageCursor(fetched.brews, list: .brews, complete: fetched.brews.undecodableItems.isEmpty && unresolvedBrews == 0)
        try stageCursor(fetched.recipes, list: .recipes, complete: fetched.recipes.undecodableItems.isEmpty)
        return report
    }

    /// Stores the list's new cursor, or removes it when the server sent none (an older server) or the read left an
    /// item out. A full read also stores when it started.
    private func stageCursor<Item>(_ read: ListRead<Item>, list: SyncList, complete: Bool) throws {
        let cursor = complete ? read.pages.syncCursor : nil
        try store.stageSyncCursor(cursor, fullPullAt: read.incremental ? nil : read.startedAt, for: list)
    }

    /// The local ids of the shelf entries a brew on the device names, after a full read of the brews: every brew with
    /// a server id (`brews`) and every brew without one, less the ones the merge removed.
    private static func entriesWithBrews(brews: [StoredBrew], localBrews: [StoredBrew], removed: Set<UUID>) -> Set<UUID> {
        var result = Set<UUID>()
        for brew in brews where !removed.contains(brew.localID) {
            if let entryID = brew.shelfEntry?.localID {
                result.insert(entryID)
            }
        }
        for brew in localBrews where brew.serverID == nil && !removed.contains(brew.localID) {
            if let entryID = brew.shelfEntry?.localID {
                result.insert(entryID)
            }
        }
        return result
    }

    /// Whether a local brew already has the server's values. The order of `flavour_notes`
    /// (the only id list in a brew) does not count, so a server that lists them in another
    /// order causes no rewrite.
    static func sameValues(_ local: API.BrewInput?, _ server: API.BrewInput) -> Bool {
        guard let local else {
            return false
        }
        return unordered(local) == unordered(server)
    }

    /// Whether a local shelf entry already has the server's values, with an absent `finished`
    /// counted as false (`API.ShelfEntryInput.hasSameValues(as:)`). The app always
    /// sends `finished`; an entry an older build wrote, or one never marked, comes back without
    /// it, and must not be rewritten on every pull.
    ///
    /// A finished bag the server holds without a `finished_date` (an older build wrote it) leaves the device's day as
    /// it is (`StoredShelfEntry.apply`), so that difference alone is no change either.
    static func sameValues(_ local: API.ShelfEntryInput?, _ server: API.ShelfEntryInput) -> Bool {
        guard let local else {
            return false
        }
        var server = server
        if server.isFinished, server.finishedDate == nil {
            server.finishedDate = local.finishedDate
        }
        return local.hasSameValues(as: server)
    }

    /// `input` with its flavour notes in a fixed order.
    private static func unordered(_ input: API.BrewInput) -> API.BrewInput {
        var copy = input
        if let notes = copy.rating?.flavourNotes {
            copy.rating?.flavourNotes = notes.sorted { lhs, rhs in lhs.rawValue < rhs.rawValue }
        }
        return copy
    }

    /// True for a local item the server had (it has a server id) and no longer lists.
    private func isGone<Item: ServerIdentified>(_ item: Item, from serverIDs: Set<String>) -> Bool {
        guard let id = item.serverID else {
            return false
        }
        return !serverIDs.contains(id)
    }
}
