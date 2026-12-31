import Foundation
import SwiftData

// The outbox (M2-T16, ADR 0025): the local writes that still have to reach the server, in
// the order they were made. `AccountStore` adds an operation in the same save as the item
// change; `SyncEngine` (Sync/) sends them one at a time.

/// The API resource an outbox operation writes.
enum OutboxResource: String, CaseIterable, Sendable {
    /// `POST /beans`. A bean has no update and no delete route.
    case bean = "bean"
    /// `POST /shelf`, `PUT` and `DELETE /shelf/{shelf_entry_id}`.
    case shelfEntry = "shelf_entry"
    /// `POST /brews`, `PUT` and `DELETE /brews/{brew_id}`.
    case brew = "brew"
    /// `POST /recipes`, `PUT` and `DELETE /recipes/{recipe_id}`.
    case recipe = "recipe"
    /// `PUT /profile`, always an update: the API addresses the profile through the token.
    case profile = "profile"

    /// Whether a local edit of an item of this resource is sent. Beans are created and then
    /// only read; the profile is always sent as a whole `PUT`.
    var sendsUpdates: Bool {
        self != .bean
    }

    /// Whether a local delete is sent. Only shelf entries, brews and recipes have a delete route.
    var sendsDeletes: Bool {
        switch self {
        case .shelfEntry, .brew, .recipe: return true
        case .bean, .profile: return false
        }
    }
}

/// What an outbox operation does with its item.
enum OutboxAction: String, CaseIterable, Sendable {
    case create = "create"
    case update = "update"
    case delete = "delete"
    /// A bean scanned while the lookup could not answer (M2-T25): `GET /barcodes/{barcode}`,
    /// then Open Food Facts through the backend. A known bean is used; an Open Food Facts hit
    /// becomes `awaitConfirmation`, a miss `awaitDescription`. While it waits for its next
    /// attempt it does not hold the queue: only the operations that depend on its bean wait.
    case lookUp = "look_up"
    /// A bean with an Open Food Facts hit, waiting for the user's confirmation (M2-T25). Never
    /// sent: Confirm turns it into a `create`, "Not my coffee" into `awaitDescription`. The
    /// operations that depend on the bean wait; every other one goes out.
    case awaitConfirmation = "await_confirmation"
    /// A bean without a catalogue entry or an accepted Open Food Facts hit, waiting for the user
    /// to describe it with pick lists and a label photo, or to skip that (docs/04 F1 step 4,
    /// M2-T25). Never sent: either answer turns it into a `create`. Its dependants wait.
    case awaitDescription = "await_description"
    /// The update of a shelf entry that puts it on another coffee (M2-T152, ADR 0064 point 9). Sent as the same
    /// `PUT /shelf/{shelf_entry_id}` as `update`, but without reading the server's coffee first: this operation is the
    /// change. A plain `update` of a shelf entry first takes the server's `bean_id`, so an edit made on a device that
    /// has not pulled a change made elsewhere does not put the bag back on its old coffee. A new raw value, not a new
    /// stored property: the store schema does not change, and a build that does not know it parks it
    /// (`unknownOperation`).
    case changeBean = "change_bean"
    /// The update of a brew that puts it on another bag (ADR 0104). Sent as the same `PUT /brews/{brew_id}` as
    /// `update`, but without reading the server's bag first: this operation is the move. A plain `update` of a brew
    /// first takes the server's `shelf_entry_id` (ADR 0104 point 4), so an old edit from a device that has not pulled a
    /// move made elsewhere does not put the brew back. Like `changeBean`, a new raw value and not a stored property:
    /// the store schema does not change.
    case moveBrew = "move_brew"

    /// Whether the operation brings its item to the server for the first time: a create, or
    /// the look-up of a pending bean that ends in one.
    var createsItem: Bool {
        switch self {
        case .create, .lookUp, .awaitConfirmation, .awaitDescription: return true
        case .update, .changeBean, .moveBrew, .delete: return false
        }
    }

    /// Whether the operation sends the item's current values as a `PUT`: a plain update, a shelf entry's change of
    /// coffee, or a brew's move to another bag.
    var isReplace: Bool {
        self == .update || self == .changeBean || self == .moveBrew
    }

    /// Whether this is the operation of a scanned bean that is not settled yet: a look-up or a
    /// question to the user (M2-T25).
    var isPendingScan: Bool {
        switch self {
        case .lookUp, .awaitConfirmation, .awaitDescription: return true
        case .create, .update, .changeBean, .moveBrew, .delete: return false
        }
    }
}

/// Why an operation was parked. A parked operation is never sent again.
enum OutboxParkReason: String, CaseIterable, Sendable {
    /// The server answered 400 (or 404 on a create: the referenced item does not exist).
    case rejected = "rejected"
    /// The item cannot be turned into a request: a vocabulary id this build does not know, a
    /// date that cannot be sent, an incomplete rating.
    case notSendable = "not_sendable"
    /// An item it references never got a server id (its own create was parked).
    case missingReference = "missing_reference"
    /// The item itself never reached the server, so it cannot be updated there.
    case notOnServer = "not_on_server"
    /// The answer breaks the contract (an undocumented status, a body that does not decode).
    case unexpectedResponse = "unexpected_response"
    /// The stored operation names an unknown resource or action.
    case unknownOperation = "unknown_operation"
    /// The create of a bean from a catalogue coffee was answered 404 (M7-T26): the lookup is
    /// switched off or not set up, or the server no longer knows the coffee. The bean stays on this
    /// device only until the user tries again or discards it.
    case catalogueCoffeeNotFound = "catalogue_coffee_not_found"
}

/// What the user is told about an item after a sync. Stored on the item as `syncIssueRaw`.
enum SyncIssue: String, CaseIterable, Sendable {
    /// The item could not be sent and stays on this device only (a parked operation).
    case rejected = "rejected"
    /// A bean change of a shelf entry with brews was refused (409, D14) and undone. Since ADR 0064 the server
    /// accepts the change; the app keeps the revert for a server without it (point 18).
    case beanChangeReverted = "bean_change_reverted"
    /// A shelf entry delete was refused because brews still reference it (409), so the entry
    /// is back.
    case deleteRestored = "delete_restored"
}

extension StoredBean { static var outboxResource: OutboxResource { .bean } }
extension StoredShelfEntry { static var outboxResource: OutboxResource { .shelfEntry } }
extension StoredBrew { static var outboxResource: OutboxResource { .brew } }
extension StoredRecipe { static var outboxResource: OutboxResource { .recipe } }
extension StoredProfile { static var outboxResource: OutboxResource { .profile } }

extension OutboxOperation {
    /// Nil for a stored value this build does not know; such an operation is parked.
    var resource: OutboxResource? { OutboxResource(rawValue: resourceRaw) }

    var action: OutboxAction? { OutboxAction(rawValue: actionRaw) }

    var parkReason: OutboxParkReason? {
        get { parkReasonRaw.flatMap { raw in OutboxParkReason(rawValue: raw) } }
        set { parkReasonRaw = newValue?.rawValue }
    }
}

// MARK: - Queue

extension AccountStore {
    /// Every operation, parked ones included, in the order they go out.
    func outboxOperations() throws -> [OutboxOperation] {
        try context.fetch(FetchDescriptor<OutboxOperation>(sortBy: [SortDescriptor(\OutboxOperation.sequence)]))
    }

    /// The operation to send next (M2-T25 on top of ADR 0025): in sequence order, the first
    /// operation that can go now, or the create its item needs first.
    /// - An operation whose item names a bean or shelf entry that has no server id and still
    ///   has its own create (or look-up) queued needs that operation first, whatever the two
    ///   sequences are: a shelf entry made earlier and later moved to a bean scanned offline must
    ///   not go before that bean. That operation is returned instead.
    /// - A bean whose look-up waits (for its next attempt, or for the user's answer) is skipped
    ///   with everything that needs it; everything else keeps its order. So is a bean from a
    ///   catalogue coffee whose create waits for its next attempt (M7-T26): CoffeeDB being down or
    ///   over a limit holds up that bean only (ADR 0067 point 6).
    /// - A delete never waits for its own item: an item the server never had is removed locally by the engine.
    /// - One exception: a shelf entry's delete waits while a brew move queued before it waits (ADR 0104). A bag is
    ///   removed once its brews have moved away, and the server refuses to delete a bag that still has brews (409,
    ///   which would bring the bag back). The device no longer knows which bag a moved brew came from, so any earlier
    ///   move that waits holds the bag deletes behind it; everything else keeps its order.
    /// - `skipping` lists sequences the caller already deferred in this pass (the engine's
    ///   drain), treated as waiting, so a deferred operation is never picked twice in a row.
    /// - `gate` (ADR 0112, `OutboxGate`): `asBefore` is all of the above. `profileFirst` returns a waiting profile write
    ///   first, also while it backs off (the caller then waits for it, so nothing overtakes it). `profileOnly`
    ///   (local-only mode) and `profileAndDeletes` (after a 403 `consent_required`) return a waiting profile write first,
    ///   then the first delete that may go (`firstDelete`), nil when there is neither: every create, edit, move and
    ///   look-up stays queued in its order. Deletes go in local-only mode too (ADR 0126): taking data back is never
    ///   held, and with the server's sharing switch off its nightly rule still counts a rating the person deleted until
    ///   the delete arrives. The profile needs no other operation first, so taking it out of order changes no reference.
    func nextOutboxOperation(at now: Date = Date(), skipping: Set<Int> = [], gate: OutboxGate = .asBefore) throws -> OutboxOperation? {
        let descriptor = FetchDescriptor<OutboxOperation>(
            predicate: #Predicate<OutboxOperation> { operation in operation.parked == false },
            sortBy: [SortDescriptor(\OutboxOperation.sequence)]
        )
        let candidates = try context.fetch(descriptor)
        if gate != .asBefore {
            let profileWrite = candidates.first { operation in
                operation.resource == .profile && !skipping.contains(operation.sequence)
            }
            if let profileWrite {
                return profileWrite
            }
            if gate == .profileOnly || gate == .profileAndDeletes {
                return firstDelete(in: candidates, skipping: skipping)
            }
        }
        let queue = OutboxDependencies(operations: candidates, now: now, catalogueBeans: try catalogueBeansAwaitingCreate())
        var moveWaits = false
        for operation in candidates {
            guard let next = try resolve(operation, in: queue, depth: 0), !skipping.contains(next.sequence) else {
                if operation.action == .moveBrew {
                    moveWaits = true
                }
                continue
            }
            if moveWaits, operation.resource == .shelfEntry, operation.action == .delete {
                continue
            }
            return next
        }
        return nil
    }

    /// The first delete in sequence order, for `OutboxGate.profileOnly` and `.profileAndDeletes`: deletes are never
    /// refused (ADR 0120 point 7) and never held (ADR 0126). Two kinds stay queued behind held operations:
    /// - A delete of an item that has an earlier operation of its own still queued (its create, an edit): the engine
    ///   would remove an item without a server id on the phone only, and a create that went out without an answer may
    ///   have made it on the server, which would then keep it for ever. The delete goes after its own operations.
    /// - A shelf entry's delete behind any other waiting operation: that operation may still name the bag (a brew of it,
    ///   a move away from it), and the server refuses to delete a bag that still has brews.
    private func firstDelete(in candidates: [OutboxOperation], skipping: Set<Int>) -> OutboxOperation? {
        var earlierWaits = false
        var itemsWaiting = Set<UUID>()
        for operation in candidates where operation.resource != .profile {
            guard operation.action == .delete, !skipping.contains(operation.sequence) else {
                earlierWaits = true
                itemsWaiting.insert(operation.localID)
                continue
            }
            if itemsWaiting.contains(operation.localID) || (operation.resource == .shelfEntry && earlierWaits) {
                continue
            }
            return operation
        }
        return nil
    }

    /// The operation to send for `operation`: itself, the create it needs first, or nil when it
    /// waits for a bean.
    private func resolve(_ operation: OutboxOperation, in queue: OutboxDependencies, depth: Int) throws -> OutboxOperation? {
        guard depth < 3 else {
            return operation
        }
        if operation.action == .delete {
            return operation
        }
        switch operation.resource {
        case .bean?:
            return queue.waitingBeans.contains(operation.localID) ? nil : operation
        case .shelfEntry?:
            guard let bean = try shelfEntry(localID: operation.localID)?.bean else {
                return operation
            }
            return try needing(bean.localID, serverID: bean.serverID, create: queue.beanCreates, for: operation, in: queue, depth: depth)
        case .brew?:
            guard let entry = try brew(localID: operation.localID)?.shelfEntry else {
                return operation
            }
            return try needing(entry.localID, serverID: entry.serverID, create: queue.entryCreates, for: operation, in: queue, depth: depth)
        case .recipe?, .profile?, nil:
            return operation
        }
    }

    /// `operation` names the item `localID`: without a server id and with its create queued,
    /// that create (resolved in turn) goes first.
    private func needing(
        _ localID: UUID,
        serverID: String?,
        create: [UUID: OutboxOperation],
        for operation: OutboxOperation,
        in queue: OutboxDependencies,
        depth: Int
    ) throws -> OutboxOperation? {
        guard serverID == nil, let first = create[localID], first.sequence != operation.sequence else {
            return operation
        }
        return try resolve(first, in: queue, depth: depth + 1)
    }

    /// The local ids of the beans whose look-up waits at `now`: for the user's answer, or until
    /// its `nextAttemptAt` (M2-T25). Also the beans in `catalogueBeans` (from a catalogue coffee,
    /// with no server id yet) whose create waits until its `nextAttemptAt` (M7-T26).
    static func waitingBeanIDs(in operations: [OutboxOperation], at now: Date, catalogueBeans: Set<UUID> = []) -> Set<UUID> {
        var waiting = Set<UUID>()
        for operation in operations where !operation.parked && operation.resource == .bean {
            switch operation.action {
            case .awaitConfirmation?, .awaitDescription?:
                waiting.insert(operation.localID)
            case .lookUp? where operation.nextAttemptAt > now:
                waiting.insert(operation.localID)
            case .create? where operation.nextAttemptAt > now && catalogueBeans.contains(operation.localID):
                waiting.insert(operation.localID)
            default:
                break
            }
        }
        return waiting
    }

    /// The local ids of the beans from a catalogue coffee that the server does not have yet
    /// (M7-T26): a create of theirs that waits for its next attempt does not hold the queue.
    func catalogueBeansAwaitingCreate() throws -> Set<UUID> {
        let descriptor = FetchDescriptor<StoredBean>(
            predicate: #Predicate<StoredBean> { bean in bean.catalogueCoffeeID != nil && bean.serverID == nil }
        )
        return Set(try context.fetch(descriptor).map(\.localID))
    }

    /// The earliest moment after `now` at which a waiting bean look-up, or a waiting create of a
    /// bean from a catalogue coffee (M7-T26), may be tried again, nil when none waits for a moment.
    /// The engine rests no longer than that.
    func nextLookUpAttempt(after now: Date) throws -> Date? {
        let lookUpRaw = OutboxAction.lookUp.rawValue
        let createRaw = OutboxAction.create.rawValue
        let beanRaw = OutboxResource.bean.rawValue
        let descriptor = FetchDescriptor<OutboxOperation>(
            predicate: #Predicate<OutboxOperation> { operation in
                operation.parked == false && operation.resourceRaw == beanRaw
            }
        )
        let catalogueBeans = try catalogueBeansAwaitingCreate()
        var dates: [Date] = []
        for operation in try context.fetch(descriptor) where operation.nextAttemptAt > now {
            let isLookUp = operation.actionRaw == lookUpRaw
            let isCatalogueCreate = operation.actionRaw == createRaw && catalogueBeans.contains(operation.localID)
            if isLookUp || isCatalogueCreate {
                dates.append(operation.nextAttemptAt)
            }
        }
        return dates.min()
    }

    /// The operation with this sequence number, if it is still queued.
    func outboxOperation(sequence: Int) throws -> OutboxOperation? {
        var descriptor = FetchDescriptor<OutboxOperation>(
            predicate: #Predicate<OutboxOperation> { operation in operation.sequence == sequence }
        )
        descriptor.fetchLimit = 1
        return try context.fetch(descriptor).first
    }

    /// The operations of one item, in order, parked ones included.
    func outboxOperations(for localID: UUID) throws -> [OutboxOperation] {
        let descriptor = FetchDescriptor<OutboxOperation>(
            predicate: #Predicate<OutboxOperation> { operation in operation.localID == localID },
            sortBy: [SortDescriptor(\OutboxOperation.sequence)]
        )
        return try context.fetch(descriptor)
    }

    /// Adds an operation after every other one. Does not save: the caller saves it together
    /// with the item change.
    @discardableResult
    func enqueue(_ action: OutboxAction, _ resource: OutboxResource, localID: UUID) throws -> OutboxOperation {
        // Every operation, inserted-but-unsaved ones included, and the highest sequence among
        // them. A fetch with `fetchLimit` does not reliably see unsaved inserts (seen in the macOS
        // `ios` job): two operations queued before one save then got the same sequence, and the
        // engine, which finds an operation again by its sequence, picked the wrong one forever.
        // Queues are short, so reading them all is cheap.
        let last = try context.fetch(FetchDescriptor<OutboxOperation>()).map(\.sequence).max() ?? 0
        let operation = OutboxOperation(
            sequence: last + 1,
            resourceRaw: resource.rawValue,
            actionRaw: action.rawValue,
            localID: localID
        )
        context.insert(operation)
        return operation
    }

    /// Removes every operation of one item. Does not save.
    func removeOutboxOperations(for localID: UUID) throws {
        for operation in try outboxOperations(for: localID) {
            context.delete(operation)
        }
    }

    /// Queues an update after a local edit, unless an operation that has not been sent yet
    /// already carries it: the body is built when an operation is sent, so a create or an
    /// update that is still waiting sends the new values too. Nothing is queued for an item
    /// with a parked operation (it stays on the device, flagged) or one being deleted.
    ///
    /// A brew whose rating is not on the scale of its `vocabularyVersion` throws first
    /// (`checkRatingScale`, M2-T137), so such a rating never reaches the outbox: the caller's
    /// write is then undone.
    func enqueueEdit<Model: SyncTracked>(of item: Model) throws {
        if let brew = item as? StoredBrew {
            try brew.checkRatingScale()
        }
        let resource = Model.outboxResource
        guard resource.sendsUpdates, item.syncState != .pendingDelete else {
            return
        }
        // A local-only item (M7-T144) is never sent: its edits stay on the device.
        if try isLocalOnly(item) {
            return
        }
        let operations = try outboxOperations(for: item.localID)
        if operations.contains(where: { operation in operation.parked }) {
            return
        }
        let carried = operations.contains { operation in
            (operation.action == .create || operation.action?.isReplace == true) && !operation.sentWithoutAnswer
        }
        if !carried {
            try enqueue(.update, resource, localID: item.localID)
        }
    }

    /// Whether the profile has an edit that waits: it was never confirmed by the server, or it has an operation (parked
    /// ones included). False when there is no profile.
    func profileHasWaitingEdit() throws -> Bool {
        guard let profile = try profile() else {
            return false
        }
        if profile.syncState != .synced {
            return true
        }
        return try !outboxOperations(for: profile.localID).isEmpty
    }

    /// Whether the server may already have an item that is still `pendingCreate`: its create
    /// was sent at least once without a clear answer, or is on its way.
    func createMayHaveReachedServer(_ localID: UUID) throws -> Bool {
        try outboxOperations(for: localID).contains { operation in
            operation.action == .create && operation.sentWithoutAnswer && !operation.parked
        }
    }

    // MARK: - Items by local id (the engine finds items this way)

    func bean(localID: UUID) throws -> StoredBean? {
        var descriptor = FetchDescriptor<StoredBean>(predicate: #Predicate<StoredBean> { bean in bean.localID == localID })
        descriptor.fetchLimit = 1
        return try context.fetch(descriptor).first
    }

    func shelfEntry(localID: UUID) throws -> StoredShelfEntry? {
        var descriptor = FetchDescriptor<StoredShelfEntry>(predicate: #Predicate<StoredShelfEntry> { entry in entry.localID == localID })
        descriptor.fetchLimit = 1
        return try context.fetch(descriptor).first
    }

    func brew(localID: UUID) throws -> StoredBrew? {
        var descriptor = FetchDescriptor<StoredBrew>(predicate: #Predicate<StoredBrew> { brew in brew.localID == localID })
        descriptor.fetchLimit = 1
        return try context.fetch(descriptor).first
    }

    func recipe(localID: UUID) throws -> StoredRecipe? {
        var descriptor = FetchDescriptor<StoredRecipe>(predicate: #Predicate<StoredRecipe> { recipe in recipe.localID == localID })
        descriptor.fetchLimit = 1
        return try context.fetch(descriptor).first
    }

    // MARK: - Items by server id, removed ones included

    func shelfEntry(serverID: String) throws -> StoredShelfEntry? {
        let id: String? = serverID
        var descriptor = FetchDescriptor<StoredShelfEntry>(predicate: #Predicate<StoredShelfEntry> { entry in entry.serverID == id })
        descriptor.fetchLimit = 1
        return try context.fetch(descriptor).first
    }

    func brew(serverID: String) throws -> StoredBrew? {
        let id: String? = serverID
        var descriptor = FetchDescriptor<StoredBrew>(predicate: #Predicate<StoredBrew> { brew in brew.serverID == id })
        descriptor.fetchLimit = 1
        return try context.fetch(descriptor).first
    }

    func recipe(serverID: String) throws -> StoredRecipe? {
        let id: String? = serverID
        var descriptor = FetchDescriptor<StoredRecipe>(predicate: #Predicate<StoredRecipe> { recipe in recipe.serverID == id })
        descriptor.fetchLimit = 1
        return try context.fetch(descriptor).first
    }

    // MARK: - Items by a set of server ids (the pull's merge, M19-T61)

    // nil reads every item of the model, removed ones included; a set reads the items whose server id is in it. An
    // incremental pull reads only the items its answer names.

    func beans(serverIDs: Set<String>?) throws -> [StoredBean] {
        guard let serverIDs else {
            return try context.fetch(FetchDescriptor<StoredBean>())
        }
        // Optional elements, so the predicate compares the optional column as it is (SQL `IN`); a `??` is not
        // translated to SQL.
        let ids: [String?] = serverIDs.map { id in id }
        return ids.isEmpty ? [] : try context.fetch(FetchDescriptor<StoredBean>(
            predicate: #Predicate<StoredBean> { bean in ids.contains(bean.serverID) }
        ))
    }

    func shelfEntries(serverIDs: Set<String>?) throws -> [StoredShelfEntry] {
        guard let serverIDs else {
            return try context.fetch(FetchDescriptor<StoredShelfEntry>())
        }
        // Optional elements, so the predicate compares the optional column as it is (SQL `IN`); a `??` is not
        // translated to SQL.
        let ids: [String?] = serverIDs.map { id in id }
        return ids.isEmpty ? [] : try context.fetch(FetchDescriptor<StoredShelfEntry>(
            predicate: #Predicate<StoredShelfEntry> { entry in ids.contains(entry.serverID) }
        ))
    }

    func brews(serverIDs: Set<String>?) throws -> [StoredBrew] {
        guard let serverIDs else {
            return try context.fetch(FetchDescriptor<StoredBrew>())
        }
        // Optional elements, so the predicate compares the optional column as it is (SQL `IN`); a `??` is not
        // translated to SQL.
        let ids: [String?] = serverIDs.map { id in id }
        return ids.isEmpty ? [] : try context.fetch(FetchDescriptor<StoredBrew>(
            predicate: #Predicate<StoredBrew> { brew in ids.contains(brew.serverID) }
        ))
    }

    func recipes(serverIDs: Set<String>?) throws -> [StoredRecipe] {
        guard let serverIDs else {
            return try context.fetch(FetchDescriptor<StoredRecipe>())
        }
        // Optional elements, so the predicate compares the optional column as it is (SQL `IN`); a `??` is not
        // translated to SQL.
        let ids: [String?] = serverIDs.map { id in id }
        return ids.isEmpty ? [] : try context.fetch(FetchDescriptor<StoredRecipe>(
            predicate: #Predicate<StoredRecipe> { recipe in ids.contains(recipe.serverID) }
        ))
    }
}

/// The unparked creates of beans and shelf entries, and the beans that wait, read once per
/// `nextOutboxOperation(at:)`.
struct OutboxDependencies {
    /// The first unparked create (or look-up) of each bean, by local id.
    let beanCreates: [UUID: OutboxOperation]
    /// The first unparked create of each shelf entry, by local id.
    let entryCreates: [UUID: OutboxOperation]
    let waitingBeans: Set<UUID>

    init(operations: [OutboxOperation], now: Date, catalogueBeans: Set<UUID> = []) {
        var beans: [UUID: OutboxOperation] = [:]
        var entries: [UUID: OutboxOperation] = [:]
        for operation in operations where !operation.parked && operation.action?.createsItem == true {
            switch operation.resource {
            case .bean?:
                if beans[operation.localID] == nil {
                    beans[operation.localID] = operation
                }
            case .shelfEntry?:
                if entries[operation.localID] == nil {
                    entries[operation.localID] = operation
                }
            default:
                break
            }
        }
        beanCreates = beans
        entryCreates = entries
        waitingBeans = AccountStore.waitingBeanIDs(in: operations, at: now, catalogueBeans: catalogueBeans)
    }
}
