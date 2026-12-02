import Foundation
import Observation

/// A plan the paywall can offer: StoreKit's listing and the contract's plan it stands for.
struct StoreProduct: Equatable, Sendable, Identifiable {
    /// The App Store product id.
    let id: String
    let plan: API.SubscriptionProduct
    /// Apple's name, description and localised price; the app shows them as they are and never
    /// holds a price of its own (ADR 0046, point 8).
    let displayName: String
    let description: String
    let displayPrice: String
}

/// What a purchase ended in, for the paywall (M4-T22).
enum PurchaseOutcome: Equatable, Sendable {
    /// StoreKit verified the purchase and the API accepted it: the server's entitlement, which
    /// the entitlement provider now holds.
    case purchased(Entitlement)
    /// StoreKit verified the purchase but the API did not accept it yet (offline, signed out, no
    /// profile yet, a server error). The transaction stays unfinished and is sent again.
    case notConfirmed
    /// The API refused the transaction for good: another account owns it (409) or it is not one
    /// the server can accept (400 with a profile). It is finished and not sent again.
    case refused
    /// Waiting for approval (Ask to Buy): nothing changes until StoreKit delivers the approval.
    case pending
    /// The user closed the purchase sheet. Silent: the paywall shows no message for it.
    case cancelled
    /// StoreKit could not verify the transaction. It never counts as paid and is never sent.
    case unverified
    /// The product is unknown to StoreKit or StoreKit failed.
    case failed
}

/// What a restore ended in, for the paywall and the settings row (M4-T22).
enum SubscriptionRestoreOutcome: Equatable, Sendable {
    /// The API accepted a restored transaction: the server's entitlement after the last one.
    case restored(Entitlement)
    /// The App Store has no current subscription for this Apple ID.
    case nothingToRestore
    /// A subscription was found but the API did not accept it yet; it is sent again.
    case notConfirmed
    /// The API refused every transaction found for good (for example another account owns it).
    case refused
    /// The user cancelled the App Store sign-in. Silent.
    case cancelled
    /// StoreKit failed.
    case failed
}

/// Where transactions go: the API route and the entitlement provider of one signed-in account.
struct SubscriptionTransactionSink: Sendable {
    /// The account the sink belongs to. The store sends to one account at a time.
    let account: AccountID
    /// `POST /subscription/transactions` with the signed transaction; answers the entitlement.
    let post: @Sendable (API.SignedTransaction) async throws -> API.Entitlement
    /// Keeps the server's answer with the time it arrived, when the server's write is committed
    /// (`ServerEntitlementProvider.record(_:requestedAt:)`).
    let record: @Sendable (Entitlement, Date) -> Void
    /// Whether the account's profile is on the server. A 400 before that is the backend's
    /// `no_profile` (onboarding not finished yet) and is retried; error bodies are never read.
    let hasServerProfile: @MainActor @Sendable () -> Bool

    /// The real sink of an account: its API client, an entitlement provider of the account and its
    /// local profile's sync state.
    @MainActor
    static func live(account: AccountID, client: APIClient, sync: SyncHost) -> SubscriptionTransactionSink {
        let provider = ServerEntitlementProvider(account: account, client: client)
        return SubscriptionTransactionSink(
            account: account,
            post: { signed in try await client.postSubscriptionTransaction(signed) },
            record: { entitlement, requestedAt in provider.record(entitlement, requestedAt: requestedAt) },
            hasServerProfile: {
                guard sync.account == account, let store = sync.store, let profile = try? store.profile() else {
                    return false
                }
                return profile.syncState == .synced
            }
        )
    }
}

/// The purchase layer of the paid tier (M4-T21; ADR 0046, point 7; CLAUDE.md invariant 7: Apple's
/// StoreKit only). The paywall and the settings row (M4-T22) use this protocol, never StoreKit.
@MainActor
protocol SubscriptionStore: AnyObject {
    /// The plans StoreKit knows, annual first; empty until `loadProducts()` found them.
    var products: [StoreProduct] { get }
    /// Loads the configured products from StoreKit.
    func loadProducts() async
    /// Buys a plan.
    func purchase(_ product: StoreProduct) async -> PurchaseOutcome
    /// Restore Purchases: `AppStore.sync()`, then sends what the account is entitled to.
    func restore() async -> SubscriptionRestoreOutcome
    /// Binds the store to the signed-in account's sink, nil when no one is signed in. Driven by
    /// the account's lifetime (`CupmarkApp`), never by a screen appearing: the same account again
    /// changes nothing; a new account cancels the running pass and starts one for it (the post
    /// at every launch of ADR 0046).
    func bind(_ sink: SubscriptionTransactionSink?)
    /// Sends what is owed again for the bound account (after onboarding saved the profile).
    func retry() async
}

/// The StoreKit 2 subscription store.
///
/// Rules (M4-T21):
/// - A transaction is finished only after the API answered for good: accepted, or refused for
///   good (409; a 400 once the profile is on the server). A transient failure (offline, signed
///   out, 401, 429, 5xx, a 400 before the profile exists) keeps it unfinished, so StoreKit gives
///   it again (`Transaction.unfinished`), and keeps its id in the app's defaults (`owedKey`, ids
///   only, never the payload) for a transaction StoreKit will not give again (a refund of a
///   finished one) until a send answers for good.
/// - An unverified transaction never counts as paid: it is not sent, not finished, not recorded.
/// - A pending purchase (Ask to Buy) and a user cancel change nothing; a cancel shows nothing.
/// - One send per account and transaction at a time; a second caller waits for its answer.
/// - An answer is recorded only into the account that is still bound.
/// - Nothing is logged: no transaction id, no payload, no token.
@MainActor
@Observable
final class StoreKitSubscriptionStore: SubscriptionStore {
    /// The defaults key of the transaction ids whose send is owed.
    static let owedKey = "subscriptionOwedTransactions"

    private(set) var products: [StoreProduct] = []

    @ObservationIgnored private let service: any StoreKitService
    @ObservationIgnored private let productIDs: SubscriptionProductIDs
    @ObservationIgnored private let defaults: UserDefaults
    @ObservationIgnored private var sink: SubscriptionTransactionSink?
    @ObservationIgnored private var listener: Task<Void, Never>?
    /// The pass started by the last `bind(_:)`; cancelled by the next one.
    @ObservationIgnored private var pass: Task<Void, Never>?
    /// Sends running now, by account and transaction.
    @ObservationIgnored private var inFlight: [SendKey: Task<SendResult, Never>] = [:]
    /// How often a caller waited for a send already running (a test hook; never shown).
    @ObservationIgnored private(set) var sharedSendWaits = 0

    init(
        service: any StoreKitService = LiveStoreKitService(),
        productIDs: SubscriptionProductIDs = .current,
        defaults: UserDefaults = .standard
    ) {
        self.service = service
        self.productIDs = productIDs
        self.defaults = defaults
    }

    // MARK: - Launch and account

    /// Starts the `Transaction.updates` listener. Called once at launch (`CupmarkApp`), before
    /// any account is known: a transaction that arrives without a sink stays owed and goes out
    /// with the next bind.
    func startListening() {
        guard listener == nil else {
            return
        }
        let updates = service.updates()
        listener = Task { [weak self] in
            for await transaction in updates {
                guard let self else {
                    return
                }
                _ = await self.send(transaction)
            }
        }
    }

    /// Stops the listener (tests).
    func stopListening() {
        listener?.cancel()
        listener = nil
    }

    func bind(_ sink: SubscriptionTransactionSink?) {
        guard sink?.account != self.sink?.account else {
            return
        }
        pass?.cancel()
        pass = nil
        self.sink = sink
        guard sink != nil else {
            return
        }
        pass = Task { [weak self] in
            _ = await self?.sendOutstanding()
        }
    }

    /// The account bound now, nil when none.
    var boundAccount: AccountID? {
        sink?.account
    }

    /// Binds `sink` and waits for the pass it starts (tests).
    func attach(_ sink: SubscriptionTransactionSink) async {
        bind(sink)
        await pass?.value
    }

    /// Unbinds (tests; the app binds nil on sign-out).
    func detach() {
        bind(nil)
    }

    func retry() async {
        _ = await sendOutstanding()
    }

    /// Sends what is owed to the bound account: the unfinished transactions, the current
    /// entitlements (every launch, ADR 0046) and the owed ids. Does nothing without a sink; stops
    /// when cancelled or when another account is bound.
    func sendOutstanding() async -> Pass {
        var pass = Pass()
        guard let sink else {
            return pass
        }
        var seen = Set<UInt64>()
        let unfinished = await service.unfinished()
        let current = await service.currentEntitlements()
        for transaction in unfinished + current where !seen.contains(transaction.id) {
            guard isBound(sink), !Task.isCancelled else {
                return pass
            }
            seen.insert(transaction.id)
            pass.add(await send(transaction))
        }
        for id in owedIDs() where !seen.contains(id) {
            guard isBound(sink), !Task.isCancelled else {
                return pass
            }
            seen.insert(id)
            switch await service.transaction(id: id) {
            case .found(let transaction):
                pass.add(await send(transaction))
            case .absent:
                // A complete read of the history lacks it: there is nothing left to send. Not when
                // the pass was cancelled meanwhile: the answer may come from a read cut short.
                if !Task.isCancelled {
                    removeOwed(id)
                }
            case .unknown:
                // The history was not read to its end: keep it for the next pass.
                break
            }
        }
        return pass
    }

    /// What one pass sent.
    struct Pass: Equatable, Sendable {
        /// The server's answer to the last accepted transaction.
        var entitlement: Entitlement?
        /// Verified transactions found.
        var found = 0
        /// Verified transactions that failed for now and stay owed.
        var failed = 0
        /// Verified transactions the API refused for good.
        var refused = 0

        mutating func add(_ result: SendResult) {
            switch result {
            case .accepted(let answer):
                found += 1
                entitlement = answer
            case .refused:
                found += 1
                refused += 1
            case .failed:
                found += 1
                failed += 1
            case .skipped:
                break
            }
        }
    }

    /// The end of one send.
    enum SendResult: Equatable, Sendable {
        /// The API accepted it; the transaction is finished.
        case accepted(Entitlement)
        /// The API refused it for good; the transaction is finished.
        case refused
        /// Not sent or failed for now; the transaction stays unfinished and owed.
        case failed
        /// Unverified: never sent.
        case skipped
    }

    // MARK: - SubscriptionStore

    func loadProducts() async {
        guard let listings = try? await service.products(for: productIDs.productIDs) else {
            return
        }
        products = listings
            .compactMap { listing -> StoreProduct? in
                guard let plan = productIDs.plan(for: listing.id) else {
                    return nil
                }
                return StoreProduct(
                    id: listing.id,
                    plan: plan,
                    displayName: listing.displayName,
                    description: listing.description,
                    displayPrice: listing.displayPrice
                )
            }
            .sorted { productIDs.order(of: $0.id) < productIDs.order(of: $1.id) }
    }

    func purchase(_ product: StoreProduct) async -> PurchaseOutcome {
        let result: StorePurchaseResult
        do {
            result = try await service.purchase(productID: product.id)
        } catch StoreKitServiceError.userCancelled {
            return .cancelled
        } catch {
            return .failed
        }
        switch result {
        case .userCancelled:
            return .cancelled
        case .pending:
            return .pending
        case .success(let transaction):
            guard transaction.isVerified else {
                return .unverified
            }
            switch await send(transaction) {
            case .accepted(let entitlement):
                return .purchased(entitlement)
            case .refused:
                return .refused
            case .failed, .skipped:
                return .notConfirmed
            }
        }
    }

    func restore() async -> SubscriptionRestoreOutcome {
        do {
            try await service.sync()
        } catch StoreKitServiceError.userCancelled {
            return .cancelled
        } catch {
            return .failed
        }
        guard sink != nil else {
            // Signed out: nothing can be confirmed; what StoreKit has goes out with the next bind.
            let current = await service.currentEntitlements().filter(\.isVerified)
            return current.isEmpty ? .nothingToRestore : .notConfirmed
        }
        let pass = await sendOutstanding()
        if let entitlement = pass.entitlement {
            return .restored(entitlement)
        }
        if pass.found == 0 {
            return .nothingToRestore
        }
        if pass.failed == 0 {
            return .refused
        }
        return .notConfirmed
    }

    // MARK: - Sending

    private struct SendKey: Hashable {
        let account: AccountID
        let transaction: UInt64
    }

    /// Sends a verified transaction to the bound account. A send of the same transaction to the
    /// same account that is already running is waited for and its result shared.
    private func send(_ transaction: StoreTransaction) async -> SendResult {
        guard transaction.isVerified else {
            // Never paid, never sent, never finished.
            return .skipped
        }
        guard let sink else {
            addOwed(transaction.id)
            return .failed
        }
        let key = SendKey(account: sink.account, transaction: transaction.id)
        if let running = inFlight[key] {
            sharedSendWaits += 1
            return await running.value
        }
        let task = Task { await self.perform(transaction, sink: sink) }
        inFlight[key] = task
        let result = await task.value
        inFlight[key] = nil
        return result
    }

    /// Posts, records the answer if the account is still bound, then finishes, in that order.
    private func perform(_ transaction: StoreTransaction, sink: SubscriptionTransactionSink) async -> SendResult {
        guard isBound(sink) else {
            addOwed(transaction.id)
            return .failed
        }
        // Read before the post: a profile written while the post is out must not make its 400 final.
        let profileKnown = sink.hasServerProfile()
        let answer: API.Entitlement
        do {
            answer = try await sink.post(transaction.signedTransaction)
        } catch {
            if StoreKitSubscriptionStore.isRefusedForGood(error, hasServerProfile: profileKnown) {
                removeOwed(transaction.id)
                await transaction.finish()
                return .refused
            }
            addOwed(transaction.id)
            return .failed
        }
        // The server's write is committed when the answer arrives: a `GET /profile` that started
        // before this instant may predate it, one that started after sees it.
        let answeredAt = Date()
        let entitlement = Entitlement(answer)
        if isBound(sink) {
            // Another account bound meanwhile: its cache never takes this answer.
            sink.record(entitlement, answeredAt)
        }
        removeOwed(transaction.id)
        await transaction.finish()
        return .accepted(entitlement)
    }

    private func isBound(_ sink: SubscriptionTransactionSink) -> Bool {
        self.sink?.account == sink.account
    }

    /// A refusal that sending again cannot change: 409 (another account owns the original
    /// transaction), or 400 once the profile is on the server (before, a 400 is `no_profile`).
    nonisolated static func isRefusedForGood(_ error: any Error, hasServerProfile: Bool) -> Bool {
        guard let apiError = error as? APIError else {
            return false
        }
        switch apiError {
        case .conflict:
            return true
        case .badRequest:
            return hasServerProfile
        default:
            return false
        }
    }

    // MARK: - Owed ids

    /// The owed transaction ids, as decimal strings (a `UInt64` does not fit a property-list
    /// integer).
    func owedIDs() -> [UInt64] {
        let stored = defaults.stringArray(forKey: StoreKitSubscriptionStore.owedKey) ?? []
        return stored.compactMap { UInt64($0) }
    }

    private func addOwed(_ id: UInt64) {
        var ids = owedIDs()
        guard !ids.contains(id) else {
            return
        }
        ids.append(id)
        defaults.set(ids.map { String($0) }, forKey: StoreKitSubscriptionStore.owedKey)
    }

    private func removeOwed(_ id: UInt64) {
        let ids = owedIDs()
        guard ids.contains(id) else {
            return
        }
        defaults.set(ids.filter { $0 != id }.map { String($0) }, forKey: StoreKitSubscriptionStore.owedKey)
    }
}
