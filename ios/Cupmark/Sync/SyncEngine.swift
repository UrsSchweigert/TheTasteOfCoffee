import Foundation
import os
import SwiftData

/// The items that have a server id: everything but the profile.
protocol ServerIdentified: SyncTracked {
    var serverID: String? { get set }
}

extension StoredBean: ServerIdentified {}
extension StoredShelfEntry: ServerIdentified {}
extension StoredBrew: ServerIdentified {}
extension StoredRecipe: ServerIdentified {}

/// Sends one account's outbox (M2-T16, ADR 0025).
///
/// - One engine per account store. It sends one operation at a time, lowest sequence first,
///   and never starts the next before the current one has an outcome. A retry holds the
///   queue: later operations wait behind it, so the order of the user's writes is kept (and
///   two brew writes on one shelf entry never race, ADR 0012).
/// - The body of an operation is built from the item when it is sent. A shelf entry names
///   its bean and a brew its shelf entry through the local relationship, so the body carries
///   whatever server id the referenced item has by then. The referenced item's own create is
///   always earlier in the queue; if it was parked, the dependent operation is parked too.
/// - Answers (`APIError`, after `APIClient`'s one refresh and retry on a 401):
///   2xx stores the server id and values; 400 parks and flags the item; a network failure,
///   429, 503 and other 5xx back off (`SyncBackoff`, jitter) and retry; `unauthorized`
///   stops the engine and asks for sign-in, keeping every operation; 404 on a delete is
///   done; 409 on a shelf delete restores the entry;
///   409 on a shelf replace reverts the bean (D14) and sends the rest again. A 404 on a
///   replace is followed by a read of the item: 404 removes the local item, 200 means a
///   reference was refused and parks the operation.
/// - Every create carries an `Idempotency-Key` (M19-T64, ADR 0101): a UUID made when the create
///   is first sent and kept on the operation. A create that was sent without a clear answer
///   (`sentWithoutAnswer`, also after the app was ended mid-request) is sent again with the same
///   key and the same body (`sentBody`), so a server that stored the first one answers it (200)
///   and creates nothing. The engine no longer lists the resource to find it.
/// - A pending bean (M2-T25) is looked up when its `lookUp` operation comes: `GET
///   /barcodes/{barcode}` (a known bean is used), then Open Food Facts through the backend (a
///   miss is created as it is, a hit waits for the user's confirmation). A look-up that cannot
///   run now waits for its next attempt without holding the queue: only the operations of
///   items that name its bean wait with it (`AccountStore.nextOutboxOperation(at:)`).
///
/// - When the outbox is empty the run loop runs `onIdle` in the drain's slot: `SyncHost`
///   pulls there (M2-T17), so a pull never overlaps a drain and local writes go out first.
///
/// It runs off the main actor, in its own actor with a sync store: its own context on the app
/// store's container (`Store/AccountStore+SyncContext.swift`). The screens see its saves through
/// the app store's main context, which follows each of them on the main actor, before `drain()`
/// returns at the latest. Every item and operation is fetched again after a request, since the
/// user may have changed or removed it meanwhile; a step whose save would land on a write of the
/// user it did not read (`SyncSaveError.mainStoreWroteMeanwhile`) is run again from the disk.
/// The run loop's state (`start`, `stop`, `kick` and the callbacks) is reachable from any actor.
actor SyncEngine {
    enum DrainResult: Equatable, Sendable {
        /// Nothing is left to send now: parked operations are not counted, nor a bean look-up
        /// that waits and the operations that wait for its bean (M2-T25).
        case idle
        /// The next operation backs off until then.
        case waiting(until: Date)
        /// The server refused the token, also after a refresh. The operations are kept.
        case signInRequired
        /// `stop()` was called or the task was cancelled.
        case stopped
        /// Another drain is running.
        case busy
    }

    /// The engine's sync store: its own context, only this actor uses it. Made at its first use, on
    /// this actor, so its context is made there too and never on the main actor.
    private lazy var store = AccountStore(syncingFor: source)
    private let source: SyncStoreSource
    private let client: APIClient
    private let backoff: SyncBackoff
    private let now: @Sendable () -> Date
    private let jitter: @Sendable () -> Double
    private let sleep: @Sendable (TimeInterval) async throws -> Void
    /// Whether the engine's account is still the signed-in one. Asked before every request;
    /// false stops the engine, so nothing goes out with another account's token.
    private let isCurrentAccount: @Sendable () async -> Bool
    /// How long the run loop waits with an empty outbox before it looks again by itself.
    private let idleWait: TimeInterval

    /// Called once when the engine stops because the user must sign in again.
    nonisolated var onSignInRequired: (@MainActor @Sendable () -> Void)? {
        get { control.withLock { state in state.onSignInRequired } }
        set { control.withLock { state in state.onSignInRequired = newValue } }
    }

    /// What `onIdle` asks the engine to do next.
    enum IdleOutcome: Equatable, Sendable {
        /// Rest until a `kick()`, the backoff or `idleWait`, as usual.
        case done
        /// The server refused the token: stop like a drain that got `unauthorized`.
        case signInRequired
    }

    /// Work that must not overlap a drain, run by the run loop each time the outbox is empty
    /// (`SyncHost` pulls here, M2-T17). While it runs, `drain()` answers `.busy`; a `kick()`
    /// meanwhile makes the loop drain again as soon as it returns.
    nonisolated var onIdle: (@MainActor @Sendable () async -> IdleOutcome)? {
        get { control.withLock { state in state.onIdle } }
        set { control.withLock { state in state.onIdle = newValue } }
    }

    /// The next moment the idle work wants to run again by itself (`SyncHost`: the label photo
    /// queue's next attempt), nil for none. The run loop rests no longer than that.
    nonisolated var nextIdleWake: (@MainActor @Sendable () -> Date?)? {
        get { control.withLock { state in state.nextIdleWake } }
        set { control.withLock { state in state.nextIdleWake = newValue } }
    }

    /// How long a bean look-up waits after the daily Open Food Facts lookup cap answered 429
    /// (M2-T25). Other operations go out meanwhile.
    nonisolated static let lookUpLimitWait: TimeInterval = 3600

    /// How often a step is run again at once after the user wrote during it
    /// (`SyncSaveError.mainStoreWroteMeanwhile`) before the operation backs off as usual.
    nonisolated static let stepRepeats = 3

    /// How many operations the engine finished (sent, parked or dropped) since it was made.
    /// `SyncHost` pulls again when this has changed since its last pull.
    nonisolated var finishedOperations: Int {
        control.withLock { state in state.finishedOperations }
    }

    nonisolated var isStopped: Bool {
        control.withLock { state in state.isStopped }
    }

    nonisolated var needsSignIn: Bool {
        control.withLock { state in state.needsSignIn }
    }

    /// The run loop's state, reachable from any actor: `SyncHost` starts, stops and wakes the
    /// engine from the main actor.
    private struct Control: Sendable {
        var finishedOperations = 0
        var isStopped = false
        var needsSignIn = false
        var loop: Task<Void, Never>?
        var nap: Task<Void, Never>?
        var kicked = false
        var onSignInRequired: (@MainActor @Sendable () -> Void)?
        var onIdle: (@MainActor @Sendable () async -> IdleOutcome)?
        var nextIdleWake: (@MainActor @Sendable () -> Date?)?
    }

    private nonisolated let control = OSAllocatedUnfairLock(initialState: Control())
    private var isDraining = false

    /// The engine of the app's `store`: it makes its own sync store on the store's container.
    @MainActor
    init(
        store: AccountStore,
        client: APIClient,
        backoff: SyncBackoff = SyncBackoff(),
        now: @escaping @Sendable () -> Date = { Date() },
        jitter: @escaping @Sendable () -> Double = { Double.random(in: 0...1) },
        sleep: @escaping @Sendable (TimeInterval) async throws -> Void = { seconds in try await Task.sleep(for: .seconds(seconds)) },
        idleWait: TimeInterval = 3600,
        isCurrentAccount: @escaping @Sendable () async -> Bool = { true }
    ) {
        self.init(
            source: store.syncSource(),
            client: client,
            backoff: backoff,
            now: now,
            jitter: jitter,
            sleep: sleep,
            idleWait: idleWait,
            isCurrentAccount: isCurrentAccount
        )
    }

    init(
        source: SyncStoreSource,
        client: APIClient,
        backoff: SyncBackoff,
        now: @escaping @Sendable () -> Date,
        jitter: @escaping @Sendable () -> Double,
        sleep: @escaping @Sendable (TimeInterval) async throws -> Void,
        idleWait: TimeInterval,
        isCurrentAccount: @escaping @Sendable () async -> Bool
    ) {
        self.source = source
        self.client = client
        self.backoff = backoff
        self.now = now
        self.jitter = jitter
        self.sleep = sleep
        self.idleWait = idleWait
        self.isCurrentAccount = isCurrentAccount
    }

    // MARK: - Running

    /// Starts the run loop: drain, then wait for the backoff, a `kick()` or `idleWait`.
    nonisolated func start() {
        control.withLock { state in
            guard state.loop == nil, !state.isStopped, !state.needsSignIn else {
                return
            }
            state.loop = Task { [weak self] in
                await self?.run()
            }
        }
    }

    /// Stops for good: the request on its way is cancelled and nothing more is sent. The
    /// operations stay in the store. Sign-out calls this (`SyncHost`).
    nonisolated func stop() {
        control.withLock { state in
            state.isStopped = true
            state.loop?.cancel()
            state.loop = nil
            state.nap?.cancel()
            state.nap = nil
        }
    }

    /// Asks the run loop to look at the outbox now, for example after a local write.
    nonisolated func kick() {
        control.withLock { state in
            state.kicked = true
            state.nap?.cancel()
        }
    }

    /// Marks that the user must sign in again and tells `onSignInRequired`, once.
    private func requireSignIn() async {
        control.withLock { state in state.needsSignIn = true }
        if let onSignInRequired {
            await onSignInRequired()
        }
    }

    private func run() async {
        while !Task.isCancelled, !isStopped {
            switch await drain() {
            case .idle:
                guard await runIdleWork() else {
                    return
                }
                await rest(for: await restAfterIdle())
            case .waiting(let until):
                await rest(for: max(0, until.timeIntervalSince(now())))
            case .busy:
                await rest(for: 1)
            case .signInRequired, .stopped:
                return
            }
        }
    }

    /// Runs `onIdle` in the drain's slot. False when the engine must stop: sign-in required.
    private func runIdleWork() async -> Bool {
        guard let onIdle, !isStopped, !Task.isCancelled, !isDraining else {
            return true
        }
        isDraining = true
        let outcome = await onIdle()
        isDraining = false
        if outcome == .signInRequired, !isStopped {
            await requireSignIn()
            return false
        }
        return true
    }

    /// `idleWait`, or less when a bean look-up or the idle work wants to run again sooner.
    private func restAfterIdle() async -> TimeInterval {
        store.beginSyncStep()
        let current = now()
        var wakes: [Date] = []
        if let lookUp = try? store.nextLookUpAttempt(after: current) {
            wakes.append(lookUp)
        }
        if let nextIdleWake, let idle = await nextIdleWake() {
            wakes.append(idle)
        }
        guard let first = wakes.min() else {
            return idleWait
        }
        return min(idleWait, max(0, first.timeIntervalSince(current)))
    }

    private func rest(for seconds: TimeInterval) async {
        let sleep = self.sleep
        let nap = Task<Void, Never> {
            _ = try? await sleep(seconds)
        }
        // A kick before the nap is stored would find no nap to cancel: the check and the store
        // are one step.
        let started = control.withLock { state -> Bool in
            if state.kicked {
                state.kicked = false
                return false
            }
            state.nap = nap
            return true
        }
        guard started else {
            nap.cancel()
            return
        }
        await nap.value
        control.withLock { state in
            state.nap = nil
            state.kicked = false
        }
    }

    /// Sends operations in order until the outbox is empty, an operation backs off, the
    /// user must sign in, or the engine is stopped. Returns once the app store's main context
    /// followed every save of the drain.
    func drain() async -> DrainResult {
        let result = await drainOutbox()
        await source.follower.flush()
        return result
    }

    private func drainOutbox() async -> DrainResult {
        // A closed store is not read: no context of this actor is made on it any more.
        if isStopped || source.shared.isClosed {
            return .stopped
        }
        if needsSignIn {
            return .signInRequired
        }
        if isDraining {
            return .busy
        }
        isDraining = true
        defer { isDraining = false }
        // Every drain reads from a new context: no model of an earlier drain is kept.
        store.freshSyncContext()
        // The operations deferred in this drain (a bean look-up that waits). They are not picked
        // again before the next drain, so the loop cannot spin on one that keeps deferring.
        var deferred = Set<Int>()
        // Steps run again at once because the user wrote during them, in this drain.
        var repeats = 0

        while true {
            if isStopped || Task.isCancelled {
                return .stopped
            }
            store.beginSyncStep()
            // A discard could not put everything back, so the store refuses every save until
            // it is opened again (ADR 0025 Addendum M2-T37). Nothing can be marked as sent, so
            // nothing is sent; the engine waits instead of retrying every few seconds.
            if store.needsReopening {
                return .waiting(until: now().addingTimeInterval(backoff.maximum))
            }
            let next: OutboxOperation?
            do {
                next = try store.nextOutboxOperation(at: now(), skipping: deferred)
            } catch {
                return .waiting(until: now().addingTimeInterval(backoff.maximum))
            }
            guard let operation = next else {
                return .idle
            }
            if operation.nextAttemptAt > now() {
                return .waiting(until: operation.nextAttemptAt)
            }
            let sequence = operation.sequence
            guard await isCurrentAccount(), !isStopped else {
                stop()
                return .stopped
            }
            store.beginSyncStep()
            // Fetched again: the user may have changed the outbox during the check.
            guard let current = try? store.outboxOperation(sequence: sequence), !current.parked else {
                continue
            }
            let outcome: Outcome
            do {
                outcome = try await process(current)
            } catch {
                // The store failed (fetch or save): try again later. What the operation changed
                // and did not save is dropped first, with the sync store's context
                // (`AccountStore.discardUnsavedChanges()`), so the retry's save below stores none
                // of it.
                store.discardUnsavedChanges()
                if case SyncSaveError.storeClosed = error {
                    // Signed out or deleting the account: nothing more is written.
                    return .stopped
                }
                if case SyncSaveError.mainStoreWroteMeanwhile = error, repeats < SyncEngine.stepRepeats {
                    // The user wrote during the step: it runs again at once, from what the disk
                    // has now. A step after a request sends it again, which the protocol allows
                    // (the operation is marked as sent, so a create repeats with its key).
                    repeats += 1
                    continue
                }
                outcome = .retry
            }
            switch outcome {
            case .next:
                control.withLock { state in state.finishedOperations += 1 }
                continue
            case .deferred:
                // A bean look-up waits (for its next attempt or for the user); the rest goes on.
                deferred.insert(sequence)
                continue
            case .retry:
                guard let result = await backOff(sequence) else {
                    // The operation is gone meanwhile: go on with the next.
                    continue
                }
                return result
            case .signInRequired:
                await requireSignIn()
                return .signInRequired
            case .cancelled:
                return .stopped
            }
        }
    }

    /// Stores when the operation `sequence` is tried again, after the backoff, and returns that
    /// wait. The step begins again first, so the save is not refused for a write of the user the
    /// failed step saw; a write meanwhile repeats it, up to `stepRepeats` times. A wait that could
    /// not be stored still holds for this run loop; the next drain may then send it sooner. Nil
    /// when the operation is gone.
    private func backOff(_ sequence: Int) async -> DrainResult? {
        var until = now().addingTimeInterval(backoff.maximum)
        for _ in 0...SyncEngine.stepRepeats {
            store.beginSyncStep()
            let found: OutboxOperation?
            do {
                found = try store.outboxOperation(sequence: sequence)
            } catch {
                return .waiting(until: until)
            }
            guard let retried = found else {
                return nil
            }
            let wait = backoff.delay(afterAttempt: max(1, retried.attemptCount), jitter: jitter())
            until = now().addingTimeInterval(wait)
            retried.nextAttemptAt = until
            do {
                try await store.saveFollowed()
                return .waiting(until: until)
            } catch SyncSaveError.mainStoreWroteMeanwhile {
                continue
            } catch SyncSaveError.storeClosed {
                return .stopped
            } catch {
                return .waiting(until: until)
            }
        }
        return .waiting(until: until)
    }

    // MARK: - Operations

    private enum Outcome {
        /// Finished (done, parked or dropped): go on with the next operation.
        case next
        /// Back off, then send this one again.
        case retry
        /// The operation waits without holding the queue (a bean look-up, M2-T25): go on with
        /// the next one that does not depend on it.
        case deferred
        case signInRequired
        case cancelled
    }

    private enum Answer<Value> {
        case value(Value)
        case failed(APIError)
        case cancelled
    }

    private func process(_ operation: OutboxOperation) async throws -> Outcome {
        let sequence = operation.sequence
        let localID = operation.localID
        guard let resource = operation.resource, let action = operation.action else {
            return try await park(sequence, .unknownOperation, resource: nil, localID: localID)
        }
        switch (resource, action) {
        case (.bean, .create):
            return try await createBean(sequence, localID)
        case (.bean, .lookUp):
            return try await lookUpBean(sequence, localID)
        case (.bean, .awaitConfirmation), (.bean, .awaitDescription):
            // Never picked (it waits for the user); if it were, it would go on waiting.
            return .deferred
        case (.shelfEntry, .create):
            return try await create(
                sequence, localID, resource: .shelfEntry,
                find: store.shelfEntry(localID:),
                body: { (entry: StoredShelfEntry) in try entry.apiInput() },
                serverID: { (entry: API.ShelfEntry) in entry.shelfEntryId },
                post: { body, key in try await self.client.createShelfEntry(body, idempotencyKey: key) },
                accept: { (entry: StoredShelfEntry, server: API.ShelfEntry) in entry.apply(server.values) }
            )
        case (.shelfEntry, .update):
            // An edit that does not change the coffee sends the server's coffee (ADR 0064 point 9).
            switch try await takeServerBean(sequence, localID) {
            case .proceed(let counted, let serverBeanID):
                return try await replaceShelfEntry(sequence, localID, countsAttempt: !counted, beanID: serverBeanID)
            case .finished(let outcome):
                return outcome
            }
        case (.shelfEntry, .changeBean):
            // The change of coffee itself (M2-T152): sent as it is.
            return try await replaceShelfEntry(sequence, localID)
        case (.shelfEntry, .delete):
            return try await delete(sequence, localID, resource: .shelfEntry, find: store.shelfEntry(localID:)) { id in
                try await self.client.deleteShelfEntry(id)
            }
        case (.brew, .create):
            return try await create(
                sequence, localID, resource: .brew,
                find: store.brew(localID:),
                body: { (brew: StoredBrew) in try brew.apiInput() },
                serverID: { (brew: API.Brew) in brew.brewId },
                post: { body, key in try await self.client.createBrew(body, idempotencyKey: key) },
                accept: { (brew: StoredBrew, server: API.Brew) in _ = try? brew.apply(server.values) }
            )
        case (.brew, .update):
            return try await replace(
                sequence, localID, resource: .brew,
                find: store.brew(localID:),
                body: { (brew: StoredBrew) in try brew.apiInput() },
                put: { id, body in try await self.client.replaceBrew(id, with: body) },
                get: { id in _ = try await self.client.getBrew(id) },
                accept: { (brew: StoredBrew, server: API.Brew) in _ = try? brew.apply(server.values) }
            )
        case (.brew, .delete):
            return try await delete(sequence, localID, resource: .brew, find: store.brew(localID:)) { id in
                try await self.client.deleteBrew(id)
            }
        case (.recipe, .create):
            return try await create(
                sequence, localID, resource: .recipe,
                find: store.recipe(localID:),
                body: { (recipe: StoredRecipe) in try recipe.apiInput() },
                serverID: { (recipe: API.Recipe) in recipe.recipeId },
                post: { body, key in try await self.client.createRecipe(body, idempotencyKey: key) },
                accept: { (recipe: StoredRecipe, server: API.Recipe) in recipe.apply(server.values) }
            )
        case (.recipe, .update):
            return try await replace(
                sequence, localID, resource: .recipe,
                find: store.recipe(localID:),
                body: { (recipe: StoredRecipe) in try recipe.apiInput() },
                put: { id, body in try await self.client.replaceRecipe(id, with: body) },
                get: { id in _ = try await self.client.getRecipe(id) },
                accept: { (recipe: StoredRecipe, server: API.Recipe) in recipe.apply(server.values) }
            )
        case (.recipe, .delete):
            return try await delete(sequence, localID, resource: .recipe, find: store.recipe(localID:)) { id in
                try await self.client.deleteRecipe(id)
            }
        case (.profile, .update):
            return try await putProfile(sequence, localID)
        default:
            return try await park(sequence, .unknownOperation, resource: resource, localID: localID)
        }
    }

    // MARK: - Create

    /// `POST` of a shelf entry, brew or recipe, with the operation's `Idempotency-Key` (M19-T64, ADR 0101).
    /// - A first send builds the body from the item as it is now.
    /// - A repeat after an answer that never came (`sentWithoutAnswer`) sends the body it sent then, with the same key:
    ///   the server answers the first result if it stored it (200), or creates it now (201). The user may have edited
    ///   the item since; that edit is queued as an update behind this create (`enqueueEdit`), and the server would
    ///   answer 409 to the same key with another body.
    /// - 409 (the key was used for another body; it cannot happen while the body is kept) parks the operation: sending
    ///   it again could make a second item.
    private func create<Model: PersistentModel & ServerIdentified, Body: Sendable & Codable, Response: Sendable>(
        _ sequence: Int,
        _ localID: UUID,
        resource: OutboxResource,
        find: (UUID) throws -> Model?,
        body makeBody: (Model) throws -> Body,
        serverID: (Response) -> String,
        post: (Body, API.IdempotencyKey) async throws -> Response,
        accept: (Model, Response) -> Void
    ) async throws -> Outcome {
        guard let item = try find(localID) else {
            return try await drop(sequence)
        }
        if item.serverID != nil {
            // Adopted or created meanwhile.
            let isLast = try complete(sequence, localID: localID)
            settle(item, isLast: isLast)
            try await store.saveFollowed()
            return .next
        }
        let body: Body
        do {
            body = try makeBody(item)
        } catch LocalStoreError.missingServerID {
            return try await park(sequence, .missingReference, resource: resource, localID: localID)
        } catch {
            return try await park(sequence, .notSendable, resource: resource, localID: localID)
        }

        let repeated = try isRepeat(sequence)
        let sent = try bodyToSend(sequence, current: body)
        guard let key = try await markSending(sequence, sentBody: try? JSONEncoder().encode(sent), idempotent: true) else {
            return try await drop(sequence)
        }
        switch await call({ try await post(sent, key) }) {
        case .value(let server):
            return try await created(sequence, localID, serverID: serverID(server), response: server, find: find, accept: accept)
        case .cancelled:
            return .cancelled
        case .failed(.notFound):
            // `POST /shelf`: the bean does not exist or was rejected; `POST /brews`: the
            // shelf entry does not exist. Sending it again cannot help.
            return try await park(sequence, .rejected, resource: resource, localID: localID)
        case .failed(let error):
            // A refusal of a repeat says nothing about the earlier send: the key stays tied to its body.
            return try await failure(error, sequence, resource: resource, localID: localID, answersTheWrite: !repeated)
        }
    }

    /// Whether this send of a create repeats one that may have reached the server (`sentWithoutAnswer`). Then only an
    /// answer that says what the server holds (2xx) ends that: a refusal of the repeat (no connection made, 401, 409,
    /// 429) leaves the flag, so the next send keeps the key with the body sent then, and a delete of the item still
    /// goes to the server (`createMayHaveReachedServer`).
    private func isRepeat(_ sequence: Int) throws -> Bool {
        try store.outboxOperation(sequence: sequence)?.sentWithoutAnswer ?? false
    }

    /// The body of a create: after an answer that never came, the one sent then (so the same key goes with the same
    /// body, ADR 0101); otherwise `current`, the item as it is now.
    private func bodyToSend<Body: Codable>(_ sequence: Int, current: Body) throws -> Body {
        guard let operation = try store.outboxOperation(sequence: sequence), operation.sentWithoutAnswer,
              let data = operation.sentBody, let sent = try? JSONDecoder().decode(Body.self, from: data) else {
            return current
        }
        return sent
    }

    /// Stores the server id and, when no later operation changes the item, the server values.
    private func created<Model: PersistentModel & ServerIdentified, Response>(
        _ sequence: Int,
        _ localID: UUID,
        serverID: String,
        response: Response,
        find: (UUID) throws -> Model?,
        accept: (Model, Response) -> Void
    ) async throws -> Outcome {
        guard let item = try find(localID) else {
            return try await drop(sequence)
        }
        let isLast = try complete(sequence, localID: localID)
        item.serverID = serverID
        if isLast, item.syncState != .pendingDelete {
            accept(item, response)
        }
        settle(item, isLast: isLast)
        try await store.saveFollowed()
        return .next
    }

    /// `POST /beans`. A 409 for a barcode the catalogue already has adopts that bean: the
    /// usual answer to a retried create whose first answer was lost.
    ///
    /// A bean from a catalogue coffee (`catalogue_coffee_id`, M7-T26, ADR 0067) follows the same
    /// rules with the coffee in place of the barcode, and two of its own:
    /// - 409: the coffee already has a bean (another person picked it, or this create's first
    ///   answer was lost). `GET /catalogue_coffees/{id}` names it, and `GET /beans/{bean_id}` gives
    ///   it, adopted like a barcode's (`adoptBean`). Without a `bean_id` (that bean was rejected)
    ///   the create is parked as `rejected`.
    /// - 404 (the lookup is switched off or not set up, or the server no longer knows the coffee):
    ///   parked as `catalogueCoffeeNotFound`, on the sync issues screen, where it can be tried
    ///   again or discarded. What names the bean is parked in turn when it comes (`missing_reference`);
    ///   nothing else waits for it.
    /// - A retryable failure (CoffeeDB down or over its limits is 503 or 429; also no network or
    ///   another 5xx), of the create or of the reads after a 409, backs off with the usual delay
    ///   (ADR 0025) but does not hold the queue: only the operations that need this bean wait
    ///   (`AccountStore.nextOutboxOperation(at:)`), as for a waiting look-up (ADR 0067 point 6).
    ///   A retried create after an answer that never came is safe: it carries the same
    ///   `Idempotency-Key` (M19-T64), so the server answers the first bean (200), or 409 and the
    ///   bean is adopted.
    private func createBean(_ sequence: Int, _ localID: UUID) async throws -> Outcome {
        guard let bean = try store.bean(localID: localID) else {
            return try await drop(sequence)
        }
        if bean.serverID != nil {
            let isLast = try complete(sequence, localID: localID)
            settle(bean, isLast: isLast)
            try await store.saveFollowed()
            return .next
        }
        let body: API.BeanCreate
        do {
            body = try bean.apiCreate()
        } catch {
            return try await park(sequence, .notSendable, resource: .bean, localID: localID)
        }
        let repeated = try isRepeat(sequence)
        let sent = try bodyToSend(sequence, current: body)
        let barcode = bean.barcode.flatMap { code in LookupBarcode(code) }
        let catalogueCoffeeID = sent.catalogueCoffeeId

        guard let key = try await markSending(sequence, sentBody: try? JSONEncoder().encode(sent), idempotent: true) else {
            return try await drop(sequence)
        }
        let answer = await call({ try await self.client.createBean(sent, idempotencyKey: key) })
        if let catalogueCoffeeID {
            return try await createdCatalogueBean(answer, catalogueCoffeeID, sequence, localID, repeated: repeated)
        }
        switch answer {
        case .value(let server):
            return try await adoptBean(server, sequence, localID)
        case .cancelled:
            return .cancelled
        case .failed(.conflict):
            guard let barcode else {
                return try await park(sequence, .rejected, resource: .bean, localID: localID)
            }
            switch await call({ try await self.client.lookupBarcode(barcode) }) {
            case .value(let server):
                return try await adoptBean(server, sequence, localID)
            case .cancelled:
                return .cancelled
            case .failed(.notFound):
                return try await park(sequence, .rejected, resource: .bean, localID: localID)
            case .failed(let error):
                return try await failure(error, sequence, resource: .bean, localID: localID, answersTheWrite: !repeated)
            }
        case .failed(let error):
            // As in `create`: a refused repeat leaves the key tied to the body sent then.
            return try await failure(error, sequence, resource: .bean, localID: localID, answersTheWrite: !repeated)
        }
    }

    /// The answer to `POST /beans` for a bean from a catalogue coffee (M7-T26; see `createBean`).
    private func createdCatalogueBean(
        _ answer: Answer<API.Bean>,
        _ catalogueCoffeeID: API.Id,
        _ sequence: Int,
        _ localID: UUID,
        repeated: Bool
    ) async throws -> Outcome {
        switch answer {
        case .value(let server):
            return try await adoptBean(server, sequence, localID)
        case .cancelled:
            return .cancelled
        case .failed(.conflict):
            // The server wrote nothing; the coffee's bean is read instead.
            if let operation = try store.outboxOperation(sequence: sequence) {
                operation.sentWithoutAnswer = false
                try await store.saveFollowed()
            }
            return try await adoptCatalogueCoffeeBean(catalogueCoffeeID, sequence, localID)
        case .failed(.notFound):
            return try await park(sequence, .catalogueCoffeeNotFound, resource: .bean, localID: localID)
        case .failed(let error):
            return try await catalogueFailure(error, sequence, localID, answersTheWrite: !repeated)
        }
    }

    /// After a 409 for a catalogue coffee: `GET /catalogue_coffees/{id}` names the coffee's bean,
    /// `GET /beans/{bean_id}` reads it, and it is adopted as a barcode's bean is.
    private func adoptCatalogueCoffeeBean(_ catalogueCoffeeID: API.Id, _ sequence: Int, _ localID: UUID) async throws -> Outcome {
        guard let coffeeID = ResourceID(catalogueCoffeeID) else {
            return try await park(sequence, .notSendable, resource: .bean, localID: localID)
        }
        let beanID: ResourceID
        switch await call({ try await self.client.getCatalogueCoffee(coffeeID) }) {
        case .value(let coffee):
            guard let id = coffee.beanId.flatMap({ value in ResourceID(value) }) else {
                // The coffee's bean was rejected: no bean to use, and none can be made.
                return try await park(sequence, .rejected, resource: .bean, localID: localID)
            }
            beanID = id
        case .cancelled:
            return .cancelled
        case .failed(.notFound):
            return try await park(sequence, .catalogueCoffeeNotFound, resource: .bean, localID: localID)
        case .failed(let error):
            return try await catalogueFailure(error, sequence, localID, answersTheWrite: false)
        }
        switch await call({ try await self.client.getBean(beanID) }) {
        case .value(let server):
            return try await adoptBean(server, sequence, localID)
        case .cancelled:
            return .cancelled
        case .failed(.notFound):
            return try await park(sequence, .rejected, resource: .bean, localID: localID)
        case .failed(let error):
            return try await catalogueFailure(error, sequence, localID, answersTheWrite: false)
        }
    }

    /// A failure on the way to a bean from a catalogue coffee: as `failure`, but a retry waits
    /// for its next attempt without holding the queue (`createBean`).
    private func catalogueFailure(_ error: APIError, _ sequence: Int, _ localID: UUID, answersTheWrite: Bool = true) async throws -> Outcome {
        let outcome = try await failure(error, sequence, resource: .bean, localID: localID, answersTheWrite: answersTheWrite)
        guard case .retry = outcome else {
            return outcome
        }
        return try await deferLookUp(sequence, by: backoffDelay(sequence))
    }

    /// Takes the server's bean. If another local bean already stands for it, the shelf
    /// entries move to that one and this copy goes, so one server bean has one local bean.
    /// Its roaster is held for the session only (M7-T26).
    private func adoptBean(_ server: API.Bean, _ sequence: Int, _ localID: UUID) async throws -> Outcome {
        store.holdInSession(server)
        guard let bean = try store.bean(localID: localID) else {
            return try await drop(sequence)
        }
        let isLast = try complete(sequence, localID: localID)
        if let existing = try store.bean(serverID: server.beanId), existing.localID != localID {
            let entries = bean.shelfEntries
            for entry in entries {
                entry.bean = existing
            }
            existing.apply(server)
            try store.moveQueuedLabelPhotos(from: localID, to: existing.localID)
            try store.removeOutboxOperations(for: localID)
            store.context.delete(bean)
        } else {
            bean.apply(server)
            settle(bean, isLast: isLast)
        }
        try await store.saveFollowed()
        return .next
    }

    // MARK: - Pending bean look-up (M2-T25)

    /// A bean scanned while the lookup could not answer: `GET /barcodes/{barcode}`, then
    /// `GET /barcodes/{barcode}/open_food_facts`.
    /// - 200 from the catalogue: that bean is used (`adoptBean`), without asking.
    /// - An Open Food Facts hit: kept on the bean, and the operation waits for the user's
    ///   confirmation (`awaitConfirmation`); what depends on the bean waits with it.
    /// - An Open Food Facts miss (404): the operation waits for the user to describe the bean or
    ///   skip that (`awaitDescription`, docs/04 F1 step 4); what depends on it waits with it.
    /// - A bean with no live shelf entry (its form was never saved, or its entries are gone) is
    ///   dropped without a request.
    /// - 409 from Open Food Facts: the barcode got a bean meanwhile; the next attempt finds it.
    /// - No network, 5xx, 429 (throttling, or the daily lookup cap of the Open Food Facts route):
    ///   the look-up waits for its next attempt (backoff, or `lookUpLimitWait` for the cap)
    ///   without holding the queue.
    private func lookUpBean(_ sequence: Int, _ localID: UUID) async throws -> Outcome {
        guard let bean = try store.bean(localID: localID) else {
            return try await drop(sequence)
        }
        if bean.serverID != nil {
            let isLast = try complete(sequence, localID: localID)
            settle(bean, isLast: isLast)
            try await store.saveFollowed()
            return .next
        }
        if !bean.hasLiveShelfEntries {
            // Nothing on the device needs it: no catalogue bean is made for it.
            try store.dropPendingBean(bean)
            try await store.saveFollowed()
            return .next
        }
        guard let barcode = bean.barcode.flatMap({ code in LookupBarcode(code) }) else {
            // Nothing to look up: created from what it has.
            return try await createAfterLookUp(sequence, localID)
        }
        // A look-up counts as an attempt, so a failing one backs off.
        if let operation = try store.outboxOperation(sequence: sequence) {
            operation.attemptCount += 1
            try await store.saveFollowed()
        }

        switch await call({ try await self.client.lookupBarcode(barcode) }) {
        case .value(let server):
            return try await adoptBean(server, sequence, localID)
        case .cancelled:
            return .cancelled
        case .failed(.notFound):
            break
        case .failed(let error):
            return try await lookUpFailed(error, sequence, localID, openFoodFactsRoute: false)
        }

        switch await call({ try await self.client.lookupOpenFoodFacts(barcode) }) {
        case .value(let product):
            guard let current = try store.bean(localID: localID),
                  let operation = try store.outboxOperation(sequence: sequence) else {
                return try await drop(sequence)
            }
            // A failed save drops these changes with the sync store's context (`saveFollowed`).
            current.holdOpenFoodFactsProduct(product)
            operation.actionRaw = OutboxAction.awaitConfirmation.rawValue
            operation.attemptCount = 0
            operation.nextAttemptAt = Date.distantPast
            try await store.saveFollowed()
            return .deferred
        case .cancelled:
            return .cancelled
        case .failed(.notFound):
            // No product: the user describes the bean, or skips that, next time (F1 step 4).
            return try await askForDescription(sequence)
        case .failed(.conflict):
            // The barcode points to a bean now: the next attempt's catalogue lookup finds it.
            return try await deferLookUp(sequence, by: backoffDelay(sequence))
        case .failed(let error):
            return try await lookUpFailed(error, sequence, localID, openFoodFactsRoute: true)
        }
    }

    /// The look-up found no bean and no product (or had no barcode): the operation becomes the
    /// bean's create and is sent at once.
    private func createAfterLookUp(_ sequence: Int, _ localID: UUID) async throws -> Outcome {
        guard let operation = try store.outboxOperation(sequence: sequence) else {
            return .next
        }
        operation.actionRaw = OutboxAction.create.rawValue
        operation.attemptCount = 0
        operation.nextAttemptAt = Date.distantPast
        try await store.saveFollowed()
        return try await createBean(sequence, localID)
    }

    /// The operation waits for the user's description (`awaitDescription`). When the save
    /// fails the operation stays the look-up it was (the change is dropped with the sync store's
    /// context, `saveFollowed`), so no question is shown that the store does not hold, and the
    /// look-up is tried again.
    private func askForDescription(_ sequence: Int) async throws -> Outcome {
        guard let operation = try store.outboxOperation(sequence: sequence) else {
            return .next
        }
        operation.actionRaw = OutboxAction.awaitDescription.rawValue
        operation.attemptCount = 0
        operation.nextAttemptAt = Date.distantPast
        try await store.saveFollowed()
        return .deferred
    }

    /// A failed catalogue or Open Food Facts lookup. Nothing was written on the server, so
    /// there is nothing to check before the next attempt.
    private func lookUpFailed(_ error: APIError, _ sequence: Int, _ localID: UUID, openFoodFactsRoute: Bool) async throws -> Outcome {
        if openFoodFactsRoute, case .tooManyRequests = error {
            // The daily lookup cap: try again later, and let everything else go meanwhile.
            return try await deferLookUp(sequence, by: SyncEngine.lookUpLimitWait)
        }
        if error.isRetryable {
            return try await deferLookUp(sequence, by: backoffDelay(sequence))
        }
        switch error {
        case .unauthorized:
            return .signInRequired
        case .badRequest:
            return try await park(sequence, .rejected, resource: .bean, localID: localID)
        default:
            return try await park(sequence, .unexpectedResponse, resource: .bean, localID: localID)
        }
    }

    /// The backoff after the operation's attempts so far.
    private func backoffDelay(_ sequence: Int) throws -> TimeInterval {
        let attempts = try store.outboxOperation(sequence: sequence)?.attemptCount ?? 1
        return backoff.delay(afterAttempt: max(1, attempts), jitter: jitter())
    }

    /// The look-up (or the create of a bean from a catalogue coffee, M7-T26) waits `seconds`
    /// without holding the queue.
    private func deferLookUp(_ sequence: Int, by seconds: TimeInterval) async throws -> Outcome {
        if let operation = try store.outboxOperation(sequence: sequence) {
            operation.nextAttemptAt = now().addingTimeInterval(seconds)
            try await store.saveFollowed()
        }
        return .deferred
    }

    // MARK: - Replace

    /// `PUT` of a shelf entry, brew or recipe.
    private func replace<Model: PersistentModel & ServerIdentified, Body: Sendable, Response: Sendable>(
        _ sequence: Int,
        _ localID: UUID,
        resource: OutboxResource,
        countsAttempt: Bool = true,
        find: (UUID) throws -> Model?,
        body makeBody: (Model) throws -> Body,
        put: (ResourceID, Body) async throws -> Response,
        get: (ResourceID) async throws -> Void,
        accept: (Model, Response) -> Void
    ) async throws -> Outcome {
        guard let item = try find(localID) else {
            return try await drop(sequence)
        }
        if item.syncState == .pendingDelete {
            // The delete behind it says the rest.
            return try await drop(sequence)
        }
        guard let serverID = item.serverID else {
            return try await park(sequence, .notOnServer, resource: resource, localID: localID)
        }
        guard let id = ResourceID(serverID) else {
            return try await park(sequence, .unexpectedResponse, resource: resource, localID: localID)
        }
        let body: Body
        do {
            body = try makeBody(item)
        } catch LocalStoreError.missingServerID {
            return try await park(sequence, .missingReference, resource: resource, localID: localID)
        } catch {
            return try await park(sequence, .notSendable, resource: resource, localID: localID)
        }

        try await markSending(sequence, countsAttempt: countsAttempt)
        switch await call({ try await put(id, body) }) {
        case .value(let server):
            guard let current = try find(localID) else {
                return try await drop(sequence)
            }
            let isLast = try complete(sequence, localID: localID)
            if isLast, current.syncState != .pendingDelete {
                accept(current, server)
            }
            settle(current, isLast: isLast)
            try await store.saveFollowed()
            return .next
        case .cancelled:
            return .cancelled
        case .failed(.notFound):
            // The item may be gone, or a reference in the body may be (an unknown or
            // rejected bean, a deleted shelf entry): only a read of the item tells.
            switch await call({ try await get(id) }) {
            case .value:
                return try await park(sequence, .rejected, resource: resource, localID: localID)
            case .failed(.notFound):
                // Gone on the server (deleted on another device): gone here too.
                return try await removeLocally(sequence, localID, find: find)
            case .cancelled:
                return .cancelled
            case .failed(let error):
                return try await failure(error, sequence, resource: resource, localID: localID, answersTheWrite: false)
            }
        case .failed(.conflict) where resource == .shelfEntry:
            return try await revertBean(sequence, localID, id: id)
        case .failed(let error):
            return try await failure(error, sequence, resource: resource, localID: localID)
        }
    }

    /// 409 on `PUT /shelf/{id}` (D14): the bean may not change while brews reference the
    /// entry. The entry gets the server's bean back, is flagged `beanChangeReverted`, and the
    /// same operation goes again at once with the other values.
    private func revertBean(_ sequence: Int, _ localID: UUID, id: ResourceID) async throws -> Outcome {
        let server: API.ShelfEntry
        switch await call({ try await self.client.getShelfEntry(id) }) {
        case .value(let value):
            server = value
        case .cancelled:
            return .cancelled
        case .failed(.notFound):
            return try await removeLocally(sequence, localID, find: store.shelfEntry(localID:))
        case .failed(let error):
            return try await failure(error, sequence, resource: .shelfEntry, localID: localID)
        }

        var bean = try store.bean(serverID: server.values.beanId)
        if bean == nil {
            guard let beanID = ResourceID(server.values.beanId) else {
                return try await park(sequence, .unexpectedResponse, resource: .shelfEntry, localID: localID)
            }
            switch await call({ try await self.client.getBean(beanID) }) {
            case .value(let fetched):
                store.holdInSession(fetched)
                if let cached = try store.bean(serverID: fetched.beanId) {
                    bean = cached
                } else {
                    let copy = StoredBean(fetched)
                    copy.syncState = .synced
                    store.context.insert(copy)
                    bean = copy
                }
            case .cancelled:
                return .cancelled
            case .failed(let error):
                return try await failure(error, sequence, resource: .shelfEntry, localID: localID)
            }
        }
        guard let entry = try store.shelfEntry(localID: localID) else {
            return try await drop(sequence)
        }
        entry.bean = bean
        entry.syncIssue = .beanChangeReverted
        if let operation = try store.outboxOperation(sequence: sequence) {
            operation.nextAttemptAt = Date.distantPast
        }
        try await store.saveFollowed()
        return .next
    }

    /// `PUT /shelf/{id}` of a plain update or of a change of coffee. `beanID`, when given, is sent instead of the
    /// bag's own coffee: the server's, which this device could not read (see `takeServerBean`).
    private func replaceShelfEntry(_ sequence: Int, _ localID: UUID, countsAttempt: Bool = true, beanID: String? = nil) async throws -> Outcome {
        try await replace(
            sequence, localID, resource: .shelfEntry, countsAttempt: countsAttempt,
            find: store.shelfEntry(localID:),
            body: { (entry: StoredShelfEntry) in
                var input = try entry.apiInput()
                if let beanID {
                    input.beanId = beanID
                }
                return input
            },
            put: { id, body in try await self.client.replaceShelfEntry(id, with: body) },
            get: { id in _ = try await self.client.getShelfEntry(id) },
            accept: { (entry: StoredShelfEntry, server: API.ShelfEntry) in entry.apply(server.values) }
        )
    }

    private enum BeanCheck {
        /// Send the `PUT` now; `counted` when the read already counted the attempt. `serverBeanID` is the server's
        /// coffee to send although the bag here could not be put on it (it could not be read); nil sends the bag's.
        case proceed(counted: Bool, serverBeanID: String? = nil)
        /// The operation ended (dropped, removed, parked) or must wait.
        case finished(Outcome)
    }

    /// Whether a change of coffee of the bag is queued now: the operation being sent was turned into one while a read
    /// was on its way (`AccountStore.stageCoffeeChange` turns an unsent `update` into `changeBean`), or another one
    /// waits. Then the coffee on the device is the newer word and must not be replaced by the server's.
    private func coffeeChangeQueued(_ sequence: Int, _ localID: UUID) throws -> Bool {
        if try store.outboxOperation(sequence: sequence)?.action == .changeBean {
            return true
        }
        return try store.outboxOperations(for: localID).contains { operation in
            !operation.parked && operation.action == .changeBean
        }
    }

    /// Before a shelf `PUT` that does not itself change the coffee (ADR 0064 point 9, M2-T152): `GET
    /// /shelf/{shelf_entry_id}`, and when the server's `bean_id` differs from the bag's, the bag takes the server's
    /// coffee (fetched with `GET /beans/{bean_id}` if this device does not have it) before the body is built. A `PUT`
    /// is a full replace and the last write wins, so without this an edit made on a device that has not pulled a
    /// change of coffee made elsewhere (finished, order, dates) would put the bag, with all its brews, back on the old
    /// coffee. The bag's own package photo goes, as with a pull of that change (M2-T129). Nothing is flagged: the
    /// person made the change on the other device.
    /// - The item is gone here, removed, or not on the server yet: nothing to read; `replace` handles it.
    /// - A change of coffee of this bag is queued (`changeBean`), before the read or made while a read was on its way
    ///   (checked again after every answer): the coffee on the device is the newer one; the bag is not touched and
    ///   the `PUT` sends it.
    /// - 404 on the bag: it is gone on the server, so it is removed here (as for a 404 on the `PUT`).
    /// - The server's coffee cannot be read (`GET /beans` 404, an answer this build cannot decode, an id that is not a
    ///   contract id): the bag here stays as it is, as the pull leaves it (`Puller`), and the `PUT` sends the server's
    ///   `bean_id`, so the edit goes out without putting the old coffee back.
    /// - A failed read wrote nothing on the server: it backs off like a send.
    private func takeServerBean(_ sequence: Int, _ localID: UUID) async throws -> BeanCheck {
        guard let entry = try store.shelfEntry(localID: localID), entry.syncState != .pendingDelete,
              let serverID = entry.serverID, let id = ResourceID(serverID) else {
            return .proceed(counted: false)
        }
        if try coffeeChangeQueued(sequence, localID) {
            return .proceed(counted: false)
        }
        // The read counts as an attempt, so a failing one backs off; the `PUT` after it is not counted again.
        if let operation = try store.outboxOperation(sequence: sequence) {
            operation.attemptCount += 1
            try await store.saveFollowed()
        }
        let server: API.ShelfEntry
        switch await call({ try await self.client.getShelfEntry(id) }) {
        case .value(let value):
            server = value
        case .cancelled:
            return .finished(.cancelled)
        case .failed(.notFound):
            return .finished(try await removeLocally(sequence, localID, find: store.shelfEntry(localID:)))
        case .failed(let error):
            return .finished(try await failure(error, sequence, resource: .shelfEntry, localID: localID, answersTheWrite: false))
        }
        guard let current = try store.shelfEntry(localID: localID) else {
            return .finished(try await drop(sequence))
        }
        if try coffeeChangeQueued(sequence, localID) || current.bean?.serverID == server.values.beanId {
            return .proceed(counted: true)
        }
        var bean = try store.bean(serverID: server.values.beanId)
        if bean == nil {
            guard let beanID = ResourceID(server.values.beanId) else {
                return .proceed(counted: true, serverBeanID: server.values.beanId)
            }
            switch await call({ try await self.client.getBean(beanID) }) {
            case .value(let fetched):
                store.holdInSession(fetched)
                bean = try store.bean(serverID: fetched.beanId)
                if bean == nil {
                    let copy = StoredBean(fetched)
                    copy.syncState = .synced
                    bean = copy
                }
            case .cancelled:
                return .finished(.cancelled)
            case .failed(.notFound), .failed(.undecodable), .failed(.invalidResponse):
                // Rejected, or not readable by this build: the bag stays, the server's coffee is still sent.
                if try coffeeChangeQueued(sequence, localID) {
                    return .proceed(counted: true)
                }
                return .proceed(counted: true, serverBeanID: server.values.beanId)
            case .failed(let error):
                return .finished(try await failure(error, sequence, resource: .shelfEntry, localID: localID, answersTheWrite: false))
            }
        }
        guard let serverBean = bean, let entry = try store.shelfEntry(localID: localID), entry.syncState != .pendingDelete else {
            return .finished(try await drop(sequence))
        }
        // A change of coffee made while the bean was fetched wins (nothing awaits from here to the write).
        if try coffeeChangeQueued(sequence, localID) {
            return .proceed(counted: true)
        }
        // A throw or a failed save drops all of this with the sync store's context (`saveFollowed`).
        if serverBean.modelContext == nil {
            store.context.insert(serverBean)
        }
        var orphanedScan: StoredBean?
        if let previous = entry.bean, try store.isOrphanedScan(previous, without: entry) {
            orphanedScan = previous
        }
        entry.bean = serverBean
        store.stageBagLabelPhotoRemoval(ofShelfEntry: entry.localID)
        if let orphanedScan {
            try store.dropPendingBean(orphanedScan)
        }
        try await store.saveFollowed()
        return .proceed(counted: true)
    }

    // MARK: - Delete

    /// `DELETE` of a shelf entry, brew or recipe. 2xx and 404 both mean the server has no
    /// such item any more; 409 (shelf entries only) brings the entry back.
    private func delete<Model: PersistentModel & ServerIdentified>(
        _ sequence: Int,
        _ localID: UUID,
        resource: OutboxResource,
        find: (UUID) throws -> Model?,
        send: (ResourceID) async throws -> Void
    ) async throws -> Outcome {
        guard let item = try find(localID) else {
            return try await drop(sequence)
        }
        guard let serverID = item.serverID else {
            // Its create never reached the server.
            return try await removeLocally(sequence, localID, find: find)
        }
        guard let id = ResourceID(serverID) else {
            return try await park(sequence, .unexpectedResponse, resource: resource, localID: localID)
        }

        try await markSending(sequence)
        switch await call({ try await send(id) }) {
        case .value, .failed(.notFound):
            return try await removeLocally(sequence, localID, find: find)
        case .cancelled:
            return .cancelled
        case .failed(.conflict) where resource == .shelfEntry:
            // Brews the device does not have yet still reference the entry: it stays.
            guard let current = try find(localID) else {
                return try await drop(sequence)
            }
            let isLast = try complete(sequence, localID: localID)
            current.syncState = isLast ? .synced : .pendingUpdate
            current.syncIssue = .deleteRestored
            try await store.saveFollowed()
            return .next
        case .failed(let error):
            return try await failure(error, sequence, resource: resource, localID: localID)
        }
    }

    // MARK: - Profile

    /// `PUT /profile`. The profile has no server id; the token says whose it is.
    ///
    /// A profile made on this device that the server never confirmed (`pendingCreate`, for
    /// example from onboarding while offline, M2-T29) is first checked with `GET /profile`
    /// (ADR 0025 Addendum M2-T29). A 404 sends ours. A 200 is merged with the local profile as
    /// it is after the read (an edit made meanwhile counts): the locale is the server's, and
    /// consent is on only if both say so, so neither a profile made on another device nor the
    /// user's own "no" on this device is undone silently. If that equals the server's
    /// profile it is adopted and nothing is sent; otherwise it is stored, the profile becomes
    /// `pendingUpdate`, and it is sent as the one `PUT` of this operation. In both branches
    /// every other operation of the profile is removed, parked ones included; the profile's
    /// flag stays until the screen's "OK" clears it (ADR 0025 addenda M2-T18 and M2-T37).
    private func putProfile(_ sequence: Int, _ localID: UUID) async throws -> Outcome {
        guard let checked = try store.profile(), checked.localID == localID else {
            return try await drop(sequence)
        }
        var counted = false
        if checked.syncState == .pendingCreate {
            let answer = await call({ try await self.client.getProfile() })
            if case .cancelled = answer {
                return .cancelled
            }
            // The check counts as an attempt, so a failing read backs off like a send.
            if let operation = try store.outboxOperation(sequence: sequence) {
                operation.attemptCount += 1
                try await store.saveFollowed()
                counted = true
            }
            switch answer {
            case .value(let server):
                // Read after the answer: the user may have changed it during the check.
                guard let current = try store.profile(), current.localID == localID else {
                    return try await drop(sequence)
                }
                let resolved = SyncEngine.resolvedProfile(server: server, localConsent: current.contributeToAggregates)
                // A throw or a failed save drops all of this with the sync store's context
                // (`saveFollowed`).
                current.apply(resolved)
                // Locale and consent only: the server's answer also carries the entitlement
                // it computes (ADR 0046), which a client never writes.
                if resolved.input == server.input {
                    try store.removeOutboxOperations(for: localID)
                    current.syncState = .synced
                    try await store.saveFollowed()
                    return .next
                }
                // Ours differs: keep this one operation and send the merged values. Every
                // other operation of the profile goes, parked ones too, as in the adopt
                // branch above (ADR 0025 Addendum M2-T37): the body is built from the
                // profile's current values, so a parked one has nothing else to send, and
                // kept it would stop every later edit from being queued (`enqueueEdit`).
                for operation in try store.outboxOperations(for: localID) where operation.sequence != sequence {
                    store.context.delete(operation)
                }
                current.syncState = .pendingUpdate
                try await store.saveFollowed()
            case .failed(.notFound):
                // None on the server: ours goes out.
                break
            case .cancelled:
                return .cancelled
            case .failed(let error):
                // A read on the way; the PUT has not been sent.
                return try await failure(error, sequence, resource: .profile, localID: localID, answersTheWrite: false)
            }
        }
        // Read again: the user may have changed it during the check.
        guard let profile = try store.profile(), profile.localID == localID else {
            return try await drop(sequence)
        }
        let body: API.ProfileInput
        do {
            body = try profile.apiProfile().input
        } catch {
            return try await park(sequence, .notSendable, resource: .profile, localID: localID)
        }

        try await markSending(sequence, countsAttempt: !counted)
        switch await call({ try await self.client.putProfile(body) }) {
        case .value(let server):
            guard let current = try store.profile(), current.localID == localID else {
                return try await drop(sequence)
            }
            let isLast = try complete(sequence, localID: localID)
            if isLast {
                current.apply(server)
            }
            settle(current, isLast: isLast)
            try await store.saveFollowed()
            return .next
        case .cancelled:
            return .cancelled
        case .failed(let error):
            return try await failure(error, sequence, resource: .profile, localID: localID)
        }
    }

    /// The profile after `GET /profile` found one for a profile the server never confirmed
    /// (ADR 0025 Addendum M2-T29): the server's locale, and consent only if both agree. It has
    /// no entitlement (the server's own, never written by a client), so compare it with the
    /// server's profile by `input` (locale and consent), never as a whole (M4-T18).
    nonisolated static func resolvedProfile(server: API.Profile, localConsent: Bool) -> API.Profile {
        API.Profile(
            locale: server.locale,
            consent: API.Consent(contributeToAggregates: server.consent.contributeToAggregates && localConsent)
        )
    }

    // MARK: - Helpers

    /// Runs one request, after checking that the engine's account is still signed in (if
    /// not, the engine stops and nothing is sent). `APIClient` throws only `APIError` and
    /// `CancellationError`.
    private func call<Value>(_ request: () async throws -> Value) async -> Answer<Value> {
        guard !isStopped, await isCurrentAccount(), !isStopped else {
            stop()
            return .cancelled
        }
        // Whatever the answer, the step that writes it begins now: every item is read again.
        defer { store.beginSyncStep() }
        do {
            return .value(try await request())
        } catch let error as APIError {
            return .failed(error)
        } catch {
            if error is CancellationError || Task.isCancelled {
                return .cancelled
            }
            return .failed(.invalidResponse)
        }
    }

    /// Counts the attempt and marks the operation as possibly on the server, on disk, before
    /// the request leaves. If the app is ended before the answer, the next launch knows.
    /// `sentBody`, when given, is saved on the operation: the encoded body of a create, sent
    /// again after an answer that never came. `countsAttempt` is false right after a read that
    /// was counted already. `idempotent` (a create, M19-T64): the operation's `Idempotency-Key`
    /// is made now if it has none, saved in the same save, and returned; a repeat reuses it.
    /// Returns nil when the operation is gone.
    @discardableResult
    private func markSending(_ sequence: Int, sentBody: Data? = nil, countsAttempt: Bool = true, idempotent: Bool = false) async throws -> API.IdempotencyKey? {
        guard let operation = try store.outboxOperation(sequence: sequence) else {
            return nil
        }
        if countsAttempt {
            operation.attemptCount += 1
        }
        if let sentBody {
            operation.sentBody = sentBody
        }
        if idempotent, operation.idempotencyKey.map(APIClient.isValidIdempotencyKey) != true {
            operation.idempotencyKey = UUID().uuidString.lowercased()
        }
        operation.sentWithoutAnswer = true
        try await store.saveFollowed()
        return idempotent ? operation.idempotencyKey : nil
    }

    /// What an answer without a rule of its own means.
    /// `answersTheWrite` is false for the answer to a read made on the way: it then leaves
    /// `sentWithoutAnswer` as it is.
    private func failure(
        _ error: APIError,
        _ sequence: Int,
        resource: OutboxResource,
        localID: UUID,
        answersTheWrite: Bool = true
    ) async throws -> Outcome {
        if answersTheWrite, !SyncEngine.mayHaveActed(error), let operation = try store.outboxOperation(sequence: sequence) {
            // The server said it did nothing, so no check is needed before the next send.
            operation.sentWithoutAnswer = false
            try await store.saveFollowed()
        }
        if error.isRetryable {
            return .retry
        }
        switch error {
        case .unauthorized:
            // After the client's refresh and retry: sign in again. Also the answer to a
            // write with a token of a deleted account (ADR 0017, Addendum).
            return .signInRequired
        case .badRequest:
            return try await park(sequence, .rejected, resource: resource, localID: localID)
        default:
            return try await park(sequence, .unexpectedResponse, resource: resource, localID: localID)
        }
    }

    /// Whether the server may have done the write although this error came back: the
    /// request was lost on the way back (transport), or the server failed while working
    /// (5xx), or the answer could not be read. 400, 401, 403, 404, 409 and 429 say it did nothing,
    /// and so do the transport failures in `neverSentCodes` (no connection was made).
    nonisolated static let neverSentCodes: Set<URLError.Code> = [
        .notConnectedToInternet, .cannotFindHost, .cannotConnectToHost, .dnsLookupFailed,
    ]

    nonisolated static func mayHaveActed(_ error: APIError) -> Bool {
        switch error {
        case .transport(let code):
            // These fail before a byte reaches the server.
            return !SyncEngine.neverSentCodes.contains(code)
        case .server, .serviceUnavailable, .undecodable, .invalidResponse, .unexpectedStatus:
            return true
        case .badRequest, .unauthorized, .entitlementRequired, .notFound, .conflict, .tooManyRequests, .invalidRequest:
            // A 403 `entitlement_required` is a refusal before the route does anything (ADR 0046).
            return false
        }
    }

    /// Parks the operation for good and flags its item.
    private func park(_ sequence: Int, _ reason: OutboxParkReason, resource: OutboxResource?, localID: UUID) async throws -> Outcome {
        if let operation = try store.outboxOperation(sequence: sequence) {
            operation.parked = true
            operation.parkReason = reason
        }
        if let resource, let item = try trackedItem(resource, localID) {
            item.syncIssue = .rejected
        }
        try await store.saveFollowed()
        return .next
    }

    /// Removes an operation whose item is gone.
    private func drop(_ sequence: Int) async throws -> Outcome {
        if let operation = try store.outboxOperation(sequence: sequence) {
            store.context.delete(operation)
        }
        try await store.saveFollowed()
        return .next
    }

    /// Removes the item and every operation of it; a brew takes its photos with it (M2-T42,
    /// `AccountStore.deleteFromDevice(_:)`).
    private func removeLocally<Model: PersistentModel>(_ sequence: Int, _ localID: UUID, find: (UUID) throws -> Model?) async throws -> Outcome {
        try store.removeOutboxOperations(for: localID)
        if let item = try find(localID) {
            try store.deleteFromDevice(item)
        }
        try await store.saveFollowed()
        return .next
    }

    /// Removes the finished operation. True when the item has no other operation waiting.
    private func complete(_ sequence: Int, localID: UUID) throws -> Bool {
        if let operation = try store.outboxOperation(sequence: sequence) {
            store.context.delete(operation)
        }
        let others = try store.outboxOperations(for: localID).filter { operation in
            operation.sequence != sequence && !operation.parked
        }
        return others.isEmpty
    }

    /// The sync state after a success: synced, unless more is queued or it is being deleted.
    private func settle(_ item: some SyncTracked, isLast: Bool) {
        if item.syncState != .pendingDelete {
            item.syncState = isLast ? .synced : .pendingUpdate
        }
    }

    private func trackedItem(_ resource: OutboxResource, _ localID: UUID) throws -> (any SyncTracked)? {
        switch resource {
        case .bean: return try store.bean(localID: localID)
        case .shelfEntry: return try store.shelfEntry(localID: localID)
        case .brew: return try store.brew(localID: localID)
        case .recipe: return try store.recipe(localID: localID)
        case .profile:
            let profile = try store.profile()
            return profile?.localID == localID ? profile : nil
        }
    }
}
