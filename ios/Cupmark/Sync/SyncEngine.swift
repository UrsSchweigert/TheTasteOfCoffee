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

/// Sends one account's outbox (ADR 0025).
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
/// - Every create carries an `Idempotency-Key` (ADR 0101): a UUID made when the create
///   is first sent and kept on the operation. A create that was sent without a clear answer
///   (`sentWithoutAnswer`, also after the app was ended mid-request) is sent again with the same
///   key and the same body (`sentBody`), so a server that stored the first one answers it (200)
///   and creates nothing. The engine no longer lists the resource to find it.
/// - A pending bean is looked up when its `lookUp` operation comes: `GET
///   /barcodes/{barcode}` (a known bean is used), then Open Food Facts through the backend (a
///   miss is created as it is, a hit waits for the user's confirmation). A look-up that cannot
///   run now waits for its next attempt without holding the queue: only the operations of
///   items that name its bean wait with it (`AccountStore.nextOutboxOperation(at:)`).
///
/// - When the outbox is empty the run loop runs `onIdle` in the drain's slot: `SyncHost`
///   pulls there, so a pull never overlaps a drain and local writes go out first.
/// - The consent screens (ADR 0112, 0124, `OutboxGate`): in local-only mode only the profile write goes and every other
///   operation stays queued, in its order, until the mode is community; in community mode a waiting profile write goes
///   first and holds the rest while it backs off. The server's sharing switch opens nothing. With the build switch off
///   (a UI-test launch only) the order is as above.
/// - A 403 `consent_required` (ADR 0120), whatever the switches: the operation is neither parked nor counted as sent and
///   stays queued as it was; uploads are held (only the profile write and deletes go) and the profile is read again,
///   until a profile answer of the server has all three sharing answers true (`AgreementsSyncState`). So one refused
///   request, not one per drain.
///
/// It runs off the main actor, in its own actor with a sync store: its own context on the app
/// store's container (`Store/AccountStore+SyncContext.swift`). The screens see its saves through
/// the app store's main context, which follows each of them on the main actor, before `drain()`
/// returns at the latest. Every item and operation is fetched again after a request, since the
/// user may have changed or removed it meanwhile; a step whose save would land on a write of the
/// user it did not read (`SyncSaveError.mainStoreWroteMeanwhile`) is run again from the disk.
/// The run loop's state (`start`, `stop`, `kick` and the callbacks) is reachable from any actor.
///
/// This file holds the run loop, the drain and the dispatch of each operation (`process`). The
/// steps live in extensions: `SyncEngine+Create.swift` (creates and the bean's create),
/// `SyncEngine+LookUp.swift` (the pending bean look-up), `SyncEngine+Replace.swift`,
/// `SyncEngine+BrewBag.swift` (a brew's bag before its `PUT`), `SyncEngine+Delete.swift`, `SyncEngine+Profile.swift` and `SyncEngine+Helpers.swift` (what every
/// step shares). They all run on this actor, with its one sync store.
actor SyncEngine {
    enum DrainResult: Equatable, Sendable {
        /// Nothing is left to send now: parked operations are not counted, nor a bean look-up
        /// that waits and the operations that wait for its bean.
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
    lazy var store = AccountStore(syncingFor: source)
    private let source: SyncStoreSource
    let client: APIClient
    let backoff: SyncBackoff
    let now: @Sendable () -> Date
    let jitter: @Sendable () -> Double
    private let sleep: @Sendable (TimeInterval) async throws -> Void
    /// Whether the engine's account is still the signed-in one. Asked before every request;
    /// false stops the engine, so nothing goes out with another account's token.
    let isCurrentAccount: @Sendable () async -> Bool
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
    /// (`SyncHost` pulls here). While it runs, `drain()` answers `.busy`; a `kick()`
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

    /// How long a bean look-up waits after the daily Open Food Facts lookup cap answered 429.
    /// Other operations go out meanwhile.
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
    ///
    /// Returns the run loop, which may still be in a step (a cancelled request, a check that
    /// does not end at once) and keeps the store's files open until it ends: account deletion
    /// waits for it before it removes them (`SyncHost.waitUntilClosedStoresEnded`, ADR 0031).
    /// Nil when no loop ran or it was already handed out.
    @discardableResult
    nonisolated func stop() -> Task<Void, Never>? {
        control.withLock { state in
            let loop = state.loop
            state.isStopped = true
            state.loop?.cancel()
            state.loop = nil
            state.nap?.cancel()
            state.nap = nil
            return loop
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
                let held = holdsUploads()
                guard await runIdleWork() else {
                    return
                }
                // The idle work (the pull) may have freed what the outbox held: another device's answers, or the
                // server's word that its switch is off. Then the outbox goes at once, not after the rest.
                let stillHeld = holdsUploads()
                if held, !stillHeld {
                    continue
                }
                await rest(for: await restAfterIdle(holdingUploads: stillHeld))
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

    /// True while the outbox sends nothing but a profile write (`OutboxGate.profileOnly`, local-only mode). Read from a
    /// new context: a pull's save does not count as a write of the main store, and must be seen here.
    func holdsUploads() -> Bool {
        if isDraining {
            // A drain (or the idle work) is on its way: its context is not swapped under it.
            store.beginSyncStep()
        } else {
            store.freshSyncContext()
        }
        return store.outboxGate().holdsUploads
    }

    /// `idleWait`, or less when a bean look-up or the idle work wants to run again sooner. A look-up that the
    /// local-only mode holds wakes nothing.
    private func restAfterIdle(holdingUploads: Bool) async -> TimeInterval {
        store.beginSyncStep()
        let current = now()
        var wakes: [Date] = []
        if !holdingUploads, let lookUp = try? store.nextLookUpAttempt(after: current) {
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
        // are one step. The same for a stop: a nap stored after `stop()` would hold the stopped
        // loop, and with it the store's files, for up to `idleWait` (ADR 0031).
        let started = control.withLock { state -> Bool in
            if state.kicked || state.isStopped {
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
            // The main context could not follow a write and kept a change, so the store refuses
            // every save until it is opened again (ADR 0025). Nothing can be marked as sent, so
            // nothing is sent; the engine waits instead of retrying every few seconds.
            if store.needsReopening {
                return .waiting(until: now().addingTimeInterval(backoff.maximum))
            }
            let next: OutboxOperation?
            do {
                // Asked before every operation: an answer turned off holds the next upload at once (ADR 0112).
                next = try store.nextOutboxOperation(at: now(), skipping: deferred, gate: store.outboxGate())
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
                // (`AccountStore.resetContext()`), so the retry's save below stores none of it.
                store.resetContext()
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
            case .held:
                // Refused for missing sharing answers: the gate now holds it with every other upload, and nothing is
                // counted as finished.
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

    enum Outcome {
        /// Finished (done, parked or dropped): go on with the next operation.
        case next
        /// Back off, then send this one again.
        case retry
        /// The operation waits without holding the queue (a bean look-up): go on with
        /// the next one that does not depend on it.
        case deferred
        /// The server refused it with 403 `consent_required` (ADR 0120): it stays queued as it was, uploads are held
        /// (`OutboxGate.profileAndDeletes`) and the profile is read again; go on with what the gate still lets out.
        case held
        case signInRequired
        case cancelled
    }

    enum Answer<Value> {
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
            // The change of coffee itself: sent as it is.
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
            // An edit that does not move the brew sends the server's bag (ADR 0104 point 4).
            switch try await takeServerBag(sequence, localID) {
            case .proceed(let counted, let serverShelfEntryID):
                return try await replaceBrew(sequence, localID, countsAttempt: !counted, shelfEntryID: serverShelfEntryID)
            case .finished(let outcome):
                return outcome
            }
        case (.brew, .moveBrew):
            // The move itself: sent as it is.
            return try await replaceBrew(sequence, localID)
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
}
