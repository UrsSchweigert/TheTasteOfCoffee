import Foundation
import StoreKit

/// A product as StoreKit describes it: its name, description and price are Apple's, in the
/// storefront's language and currency. The app holds no price of its own (ADR 0046, point 8).
struct StoreListing: Equatable, Sendable {
    let id: String
    let displayName: String
    let description: String
    let displayPrice: String
}

/// One transaction StoreKit delivered, reduced to what the subscription store needs.
///
/// `signedTransaction` is the JWS StoreKit gives the app, copied unchanged; it is sent only to
/// `POST /subscription/transactions` and never logged. It is empty for an unverified transaction,
/// which is never sent, never finished and never counts as paid.
struct StoreTransaction: Sendable {
    /// StoreKit's transaction id: used to tell transactions apart on the device, never logged.
    let id: UInt64
    let productID: String
    /// StoreKit verified the transaction's signature on the device (`VerificationResult.verified`).
    let isVerified: Bool
    /// The App Store refunded or revoked it.
    let isRevoked: Bool
    let signedTransaction: API.SignedTransaction
    /// Tells StoreKit the transaction is done. Called only after the API accepted it.
    let finish: @Sendable () async -> Void
}

/// What a purchase ended in, as StoreKit reports it.
enum StorePurchaseResult: Sendable {
    /// StoreKit has a transaction (verified or not: check `isVerified`).
    case success(StoreTransaction)
    /// Waiting for approval (Ask to Buy) or for an action outside the app.
    case pending
    /// The user closed the purchase sheet.
    case userCancelled
}

/// The answer of a look-up by id in the account's history.
enum StoreTransactionLookup: Sendable {
    /// StoreKit has it.
    case found(StoreTransaction)
    /// The whole history was read and it is not in it.
    case absent
    /// The history could not be read to its end in time: nothing is known.
    case unknown
}

enum StoreKitServiceError: Error, Equatable, Sendable {
    /// StoreKit does not know the product id.
    case unknownProduct
    /// The user cancelled (for example the App Store sign-in of a restore).
    case userCancelled
}

/// The seam between the subscription store and Apple's StoreKit 2, so the store's rules can be
/// tested with a fake. `LiveStoreKitService` is the only implementation that talks to StoreKit.
protocol StoreKitService: Sendable {
    /// The products StoreKit knows for `ids` (`Product.products(for:)`).
    func products(for ids: [String]) async throws -> [StoreListing]
    /// Buys a product (`Product.purchase()`).
    func purchase(productID: String) async throws -> StorePurchaseResult
    /// Restore: asks the App Store for the account's transactions (`AppStore.sync()`).
    func sync() async throws
    /// The transactions not finished yet (`Transaction.unfinished`).
    func unfinished() async -> [StoreTransaction]
    /// The transactions that entitle the account now (`Transaction.currentEntitlements`).
    func currentEntitlements() async -> [StoreTransaction]
    /// A transaction by id, in its current state, from the account's history (`Transaction.all`).
    func transaction(id: UInt64) async -> StoreTransactionLookup
    /// The transactions StoreKit delivers while the app runs: renewals, refunds, Ask to Buy
    /// approvals, purchases on another device (`Transaction.updates`).
    func updates() -> AsyncStream<StoreTransaction>
}

/// StoreKit 2. Products are kept after the first load, so a purchase needs no second request.
actor LiveStoreKitService: StoreKitService {
    private var loaded: [String: Product] = [:]

    func products(for ids: [String]) async throws -> [StoreListing] {
        let found = try await Product.products(for: ids)
        for product in found {
            loaded[product.id] = product
        }
        return found.map { product in
            StoreListing(
                id: product.id,
                displayName: product.displayName,
                description: product.description,
                displayPrice: product.displayPrice
            )
        }
    }

    func purchase(productID: String) async throws -> StorePurchaseResult {
        let product = try await product(for: productID)
        let result: Product.PurchaseResult
        do {
            result = try await product.purchase()
        } catch StoreKitError.userCancelled {
            return .userCancelled
        }
        switch result {
        case .success(let verification):
            return .success(StoreTransaction(verification))
        case .pending:
            return .pending
        case .userCancelled:
            return .userCancelled
        @unknown default:
            // A result this SDK does not know: nothing was bought that the app can see, so the
            // state stays as it is, like a pending purchase.
            return .pending
        }
    }

    func sync() async throws {
        do {
            try await AppStore.sync()
        } catch StoreKitError.userCancelled {
            throw StoreKitServiceError.userCancelled
        }
    }

    func unfinished() async -> [StoreTransaction] {
        await LiveStoreKitService.collect { Transaction.unfinished }.items
    }

    func currentEntitlements() async -> [StoreTransaction] {
        await LiveStoreKitService.collect { Transaction.currentEntitlements }.items
    }

    func transaction(id: UInt64) async -> StoreTransactionLookup {
        let read = await LiveStoreKitService.collect { Transaction.all }
        if let transaction = read.items.first(where: { $0.id == id }) {
            return .found(transaction)
        }
        // Absent only after a complete read; a read cut short knows nothing.
        return read.complete ? .absent : .unknown
    }

    /// What one bounded read of a transaction sequence got.
    struct Read: Sendable {
        let items: [StoreTransaction]
        /// The sequence ended within the limit, so `items` is all of it.
        let complete: Bool
    }

    /// How long one read of a transaction sequence may take.
    static let readLimitNanoseconds: UInt64 = 5_000_000_000

    /// Reads a StoreKit transaction sequence to its end, or for at most `readLimitNanoseconds`.
    /// The sequences end once they emitted what StoreKit has; the bound keeps a launch pass (and
    /// a test) from waiting for ever if one does not end, which was seen as a hang of a test
    /// with an unfinished transaction (M4-T21). What was emitted until then is returned.
    static func collect(_ makeSequence: @escaping @Sendable () -> Transaction.Transactions) async -> Read {
        let box = CollectedTransactions()
        _ = try? await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Void, any Error>) in
            let once = ResumeOnce(continuation)
            let timer = Task.detached {
                try? await Task.sleep(nanoseconds: LiveStoreKitService.readLimitNanoseconds)
                once.resume(.success(()))
            }
            let reader = Task.detached {
                for await result in makeSequence() {
                    box.append(StoreTransaction(result))
                }
                // A loop left because the read was cancelled (the limit) did not see the end.
                if !Task.isCancelled {
                    box.markComplete()
                }
                timer.cancel()
                once.resume(.success(()))
            }
            box.setReader(reader)
        }
        box.cancelReader()
        return box.snapshot()
    }

    nonisolated func updates() -> AsyncStream<StoreTransaction> {
        AsyncStream { continuation in
            let task = Task.detached {
                for await result in Transaction.updates {
                    continuation.yield(StoreTransaction(result))
                }
                continuation.finish()
            }
            continuation.onTermination = { _ in
                task.cancel()
            }
        }
    }

    private func product(for productID: String) async throws -> Product {
        if let product = loaded[productID] {
            return product
        }
        guard let product = try await Product.products(for: [productID]).first else {
            throw StoreKitServiceError.unknownProduct
        }
        loaded[productID] = product
        return product
    }
}

extension StoreTransaction {
    /// A transaction from StoreKit's verification result. An unverified one keeps no signed
    /// payload and cannot be finished from here, so no path can send or finish it.
    init(_ result: VerificationResult<Transaction>) {
        switch result {
        case .verified(let transaction):
            self.init(
                id: transaction.id,
                productID: transaction.productID,
                isVerified: true,
                isRevoked: transaction.revocationDate != nil,
                signedTransaction: result.jwsRepresentation,
                finish: { await transaction.finish() }
            )
        case .unverified(let transaction, _):
            self.init(
                id: transaction.id,
                productID: transaction.productID,
                isVerified: false,
                isRevoked: transaction.revocationDate != nil,
                signedTransaction: "",
                finish: {}
            )
        }
    }
}

/// The transactions one `collect` read so far; written by the reading task, read by the caller.
private final class CollectedTransactions: @unchecked Sendable {
    // Every property is guarded by `lock`.
    private let lock = NSLock()
    private var collected: [StoreTransaction] = []
    private var complete = false
    private var reader: Task<Void, Never>?

    /// The items and whether the sequence ended, read together: `complete` is set only after
    /// the last item was added.
    func snapshot() -> LiveStoreKitService.Read {
        lock.withLock { LiveStoreKitService.Read(items: collected, complete: complete) }
    }

    func markComplete() {
        lock.withLock { complete = true }
    }

    func append(_ transaction: StoreTransaction) {
        lock.withLock { collected.append(transaction) }
    }

    func setReader(_ task: Task<Void, Never>) {
        lock.withLock { reader = task }
    }

    /// Stops a reader that is still waiting on a sequence that did not end.
    func cancelReader() {
        let task = lock.withLock { reader }
        task?.cancel()
    }
}
