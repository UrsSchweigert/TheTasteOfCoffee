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
    /// StoreKit verified the purchase but the API did not accept it yet (offline, signed out, a
    /// server error). The transaction stays unfinished and is sent again at the next launch.
    case notConfirmed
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
enum RestoreOutcome: Equatable, Sendable {
    /// The API accepted a restored transaction: the server's entitlement after the last one.
    case restored(Entitlement)
    /// The App Store has no current subscription for this Apple ID.
    case nothingToRestore
    /// A subscription was found but the API did not accept it yet; it is sent again at the next
    /// launch.
    case notConfirmed
    /// The user cancelled the App Store sign-in. Silent.
    case cancelled
    /// StoreKit failed.
    case failed
}

/// Where an accepted transaction goes: the API route and the entitlement provider of the
/// signed-in account.
struct SubscriptionTransactionSink: Sendable {
    /// `POST /subscription/transactions` with the signed transaction; answers the entitlement.
    let post: @Sendable (API.SignedTransaction) async throws -> API.Entitlement
    /// Keeps the server's answer (`ServerEntitlementProvider.record(_:)`).
    let record: @Sendable (Entitlement) -> Void

    /// The real sink of an account: its API client and its entitlement provider.
    static func live(client: APIClient, provider: ServerEntitlementProvider) -> SubscriptionTransactionSink {
        SubscriptionTransactionSink(
            post: { signed in try await client.postSubscriptionTransaction(signed) },
            record: { entitlement in provider.record(entitlement) }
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
    func restore() async -> RestoreOutcome
    /// Sends transactions to `sink` from now on, and at once everything still owed: the
    /// launch pass of ADR 0046 (the app posts the current transaction at every launch).
    func attach(_ sink: SubscriptionTransactionSink) async
    /// Stops sending (sign-out). Transactions that arrive meanwhile stay owed.
    func detach()
}

/// The StoreKit 2 subscription store.
///
/// Rules (M4-T21):
/// - A transaction is finished only after the API accepted it. Until then StoreKit keeps it
///   unfinished and gives it again (`Transaction.unfinished`), so a failed send is retried at the
///   next launch. A transaction StoreKit will not give again (a refund of a finished one) is kept
///   by id in the app's defaults (`owedKey`, ids only, never the payload) until a send succeeds.
/// - An unverified transaction never counts as paid: it is not sent, not finished, not recorded.
/// - A pending purchase (Ask to Buy) and a user cancel change nothing; a cancel shows nothing.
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
    /// Transactions being sent now, so the listener and a launch pass do not send one twice.
    @ObservationIgnored private var inFlight: Set<UInt64> = []

    init(
        service: any StoreKitService = LiveStoreKitService(),
        productIDs: SubscriptionProductIDs = .current,
        defaults: UserDefaults = .standard
    ) {
        self.service = service
        self.productIDs = productIDs
        self.defaults = defaults
    }

    // MARK: - Launch

    /// Starts the `Transaction.updates` listener. Called once at launch (`CupmarkApp`), before
    /// any account is known: a transaction that arrives without a sink stays owed and goes out
    /// with the next `attach(_:)`.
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
                await self.deliver(transaction)
            }
        }
    }

    /// Stops the listener (tests).
    func stopListening() {
        listener?.cancel()
        listener = nil
    }

    func attach(_ sink: SubscriptionTransactionSink) async {
        self.sink = sink
        _ = await sendOutstanding()
    }

    func detach() {
        sink = nil
    }

    /// Sends what is owed: the unfinished transactions, the current entitlements (every launch,
    /// ADR 0046) and the owed ids. Does nothing without a sink.
    func sendOutstanding() async -> Pass {
        var pass = Pass()
        guard sink != nil else {
            return pass
        }
        var seen = Set<UInt64>()
        let unfinished = await service.unfinished()
        let current = await service.currentEntitlements()
        for transaction in unfinished + current where !seen.contains(transaction.id) {
            seen.insert(transaction.id)
            await send(transaction, into: &pass)
        }
        for id in owedIDs() where !seen.contains(id) {
            seen.insert(id)
            if let transaction = await service.transaction(id: id) {
                await send(transaction, into: &pass)
            } else {
                // StoreKit no longer has it: there is nothing left to send.
                removeOwed(id)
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
        /// Verified transactions the API did not accept.
        var failed = 0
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
            if let entitlement = await deliver(transaction) {
                return .purchased(entitlement)
            }
            return .notConfirmed
        }
    }

    func restore() async -> RestoreOutcome {
        do {
            try await service.sync()
        } catch StoreKitServiceError.userCancelled {
            return .cancelled
        } catch {
            return .failed
        }
        guard sink != nil else {
            // Signed out: nothing can be confirmed; what StoreKit has goes out with the next attach.
            let current = await service.currentEntitlements().filter(\.isVerified)
            return current.isEmpty ? .nothingToRestore : .notConfirmed
        }
        let pass = await sendOutstanding()
        if let entitlement = pass.entitlement {
            return .restored(entitlement)
        }
        return pass.found == 0 ? .nothingToRestore : .notConfirmed
    }

    // MARK: - Sending

    /// Sends one transaction and answers the server's entitlement when the API accepted it.
    @discardableResult
    private func deliver(_ transaction: StoreTransaction) async -> Entitlement? {
        var pass = Pass()
        await send(transaction, into: &pass)
        return pass.entitlement
    }

    /// Sends a verified transaction, records the answer and finishes the transaction, in that
    /// order. A failure keeps it owed and unfinished.
    private func send(_ transaction: StoreTransaction, into pass: inout Pass) async {
        guard transaction.isVerified else {
            // Never paid, never sent, never finished.
            return
        }
        pass.found += 1
        guard let sink else {
            addOwed(transaction.id)
            pass.failed += 1
            return
        }
        guard !inFlight.contains(transaction.id) else {
            // Another path is sending it now and finishes it when the API accepts.
            return
        }
        inFlight.insert(transaction.id)
        defer {
            inFlight.remove(transaction.id)
        }
        let answer: API.Entitlement
        do {
            answer = try await sink.post(transaction.signedTransaction)
        } catch {
            addOwed(transaction.id)
            pass.failed += 1
            return
        }
        let entitlement = Entitlement(answer)
        sink.record(entitlement)
        removeOwed(transaction.id)
        await transaction.finish()
        pass.entitlement = entitlement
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
