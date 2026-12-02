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
    /// The history could not be read to its end: nothing is known, an owed id is kept. The live
    /// service reads to the end and never answers this; it is the safe answer for any reader that
    /// stops early.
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

    // The sequences are read in the actor, to their end, as StoreKit emits them. A bounded read
    // in detached tasks (b303acb) did not end in the StoreKitTest environment and left readers
    // waiting inside StoreKit, after which every purchase stalled; it was removed.

    func unfinished() async -> [StoreTransaction] {
        var found: [StoreTransaction] = []
        for await result in Transaction.unfinished {
            found.append(StoreTransaction(result))
        }
        return found
    }

    func currentEntitlements() async -> [StoreTransaction] {
        var found: [StoreTransaction] = []
        for await result in Transaction.currentEntitlements {
            found.append(StoreTransaction(result))
        }
        return found
    }

    func transaction(id: UInt64) async -> StoreTransactionLookup {
        for await result in Transaction.all where result.unsafePayloadValue.id == id {
            return .found(StoreTransaction(result))
        }
        // A loop left because the task was cancelled (a new bind cancels the pass) did not see
        // the end of the history: nothing is known. Otherwise StoreKit does not have it.
        return Task.isCancelled ? .unknown : .absent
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
