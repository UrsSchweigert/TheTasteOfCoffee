import Foundation
import XCTest
@testable import Cupmark

/// A StoreKit stand-in for the subscription store's tests (M4-T21). It keeps the unfinished
/// transactions across "launches" (several stores on one fake), like StoreKit does, and delivers
/// `Transaction.updates` through `yield(_:)`.
final class FakeStoreKitService: StoreKitService, @unchecked Sendable {
    // Every property is guarded by `lock`.
    private let lock = NSLock()
    private var listings: [StoreListing] = []
    private var purchaseResults: [String: Result<StorePurchaseResult, any Error>] = [:]
    private var syncError: (any Error)?
    private var syncCalls = 0
    private var unfinishedIDs: [UInt64] = []
    private var current: [UInt64] = []
    private var history: [UInt64: Stored] = [:]
    private var finishedIDs: [UInt64] = []
    private var historyUnreadable = false
    private var lookupHook: (@Sendable () async -> Void)?
    private var continuations: [AsyncStream<StoreTransaction>.Continuation] = []

    /// A transaction as the fake keeps it.
    struct Stored {
        var productID: String
        var isVerified: Bool
        var isRevoked: Bool
    }

    // MARK: - Set-up

    func setListings(_ listings: [StoreListing]) {
        lock.withLock { self.listings = listings }
    }

    /// The next purchase of `productID` ends in `result`; a `.success` adds the transaction to the
    /// fake's history and its unfinished list, as StoreKit does.
    func setPurchaseResult(_ result: Result<StorePurchaseResult, any Error>, for productID: String) {
        lock.withLock { purchaseResults[productID] = result }
    }

    func setSyncError(_ error: (any Error)?) {
        lock.withLock { syncError = error }
    }

    /// Adds a transaction to the history; unfinished and current as asked.
    @discardableResult
    func add(
        id: UInt64,
        productID: String = "placeholder.explore.annual",
        verified: Bool = true,
        revoked: Bool = false,
        unfinished: Bool = true,
        current: Bool = true
    ) -> StoreTransaction {
        lock.withLock {
            history[id] = Stored(productID: productID, isVerified: verified, isRevoked: revoked)
            if unfinished, !unfinishedIDs.contains(id) {
                unfinishedIDs.append(id)
            }
            if current, !self.current.contains(id) {
                self.current.append(id)
            }
            if !current {
                self.current.removeAll { $0 == id }
            }
        }
        return transaction(for: id)
    }

    /// StoreKit delivers `transaction` to every `Transaction.updates` listener.
    func yield(_ transaction: StoreTransaction) {
        let listeners = lock.withLock { continuations }
        for continuation in listeners {
            continuation.yield(transaction)
        }
    }

    // MARK: - Observations

    var finished: [UInt64] {
        lock.withLock { finishedIDs }
    }

    var unfinishedNow: [UInt64] {
        lock.withLock { unfinishedIDs }
    }

    var syncCount: Int {
        lock.withLock { syncCalls }
    }

    var listenerCount: Int {
        lock.withLock { continuations.count }
    }

    /// The made-up signed payload of a transaction: three base64url parts like a JWS, not one.
    static func signed(_ id: UInt64) -> String {
        "eyJhbGciOiJFUzI1NiJ9.dHJhbnNhY3Rpb24t\(id).c2lnbmF0dXJl"
    }

    // MARK: - StoreKitService

    func products(for ids: [String]) async throws -> [StoreListing] {
        lock.withLock { listings.filter { ids.contains($0.id) } }
    }

    func purchase(productID: String) async throws -> StorePurchaseResult {
        let result = lock.withLock { purchaseResults[productID] }
        guard let result else {
            throw StoreKitServiceError.unknownProduct
        }
        let value = try result.get()
        if case .success(let transaction) = value {
            add(id: transaction.id, productID: transaction.productID, verified: transaction.isVerified, revoked: transaction.isRevoked)
            return .success(self.transaction(for: transaction.id))
        }
        return value
    }

    func sync() async throws {
        let error: (any Error)? = lock.withLock {
            syncCalls += 1
            return syncError
        }
        if let error {
            throw error
        }
    }

    func unfinished() async -> [StoreTransaction] {
        let ids = lock.withLock { unfinishedIDs }
        return ids.map { transaction(for: $0) }
    }

    func currentEntitlements() async -> [StoreTransaction] {
        let ids = lock.withLock { current }
        return ids.map { transaction(for: $0) }
    }

    func transaction(id: UInt64) async -> StoreTransactionLookup {
        // The answer is taken first, then the hook runs: like a read that finished its loop just as
        // its task was cancelled.
        let (known, unreadable, hook) = lock.withLock { (history[id] != nil, historyUnreadable, lookupHook) }
        if let hook {
            await hook()
        }
        if unreadable {
            // Like a read of `Transaction.all` cut short by the time limit.
            return .unknown
        }
        return known ? .found(transaction(for: id)) : .absent
    }

    /// Runs inside each look-up by id, after its answer is taken (to switch accounts while a pass
    /// reads).
    func setLookupHook(_ hook: (@Sendable () async -> Void)?) {
        lock.withLock { lookupHook = hook }
    }

    /// Reads of the history are cut short (`unknown`) while true.
    func setHistoryUnreadable(_ value: Bool) {
        lock.withLock { historyUnreadable = value }
    }

    /// StoreKit forgets a transaction (for example a test session cleared).
    func forget(_ id: UInt64) {
        lock.withLock {
            history[id] = nil
            unfinishedIDs.removeAll { $0 == id }
            current.removeAll { $0 == id }
        }
    }

    func updates() -> AsyncStream<StoreTransaction> {
        AsyncStream { continuation in
            lock.withLock { continuations.append(continuation) }
        }
    }

    // MARK: - Private

    /// The transaction `id` as StoreKit would give it now; finishing it takes it off the
    /// unfinished list.
    func transaction(for id: UInt64) -> StoreTransaction {
        let stored = lock.withLock { history[id] } ?? Stored(productID: "", isVerified: false, isRevoked: false)
        return StoreTransaction(
            id: id,
            productID: stored.productID,
            isVerified: stored.isVerified,
            isRevoked: stored.isRevoked,
            signedTransaction: stored.isVerified ? FakeStoreKitService.signed(id) : "",
            finish: { [weak self] in
                self?.markFinished(id)
            }
        )
    }

    private func markFinished(_ id: UInt64) {
        lock.withLock {
            finishedIDs.append(id)
            unfinishedIDs.removeAll { $0 == id }
        }
    }
}

/// The API side of the subscription tests: records every post and answers a fixed entitlement,
/// or fails with a chosen error (offline by default). `hold()` keeps the next posts waiting until
/// `release()`, to test what happens while a send is in flight.
final class FakeSubscriptionAPI: @unchecked Sendable {
    static let accountA = AccountID(subject: "subscription-test-account-a")
    static let accountB = AccountID(subject: "subscription-test-account-b")

    // Every property is guarded by `lock`.
    private let lock = NSLock()
    private var postedPayloads: [String] = []
    private var recordedEntitlements: [Entitlement] = []
    private var recordedTimes: [Date] = []
    private var answer: API.Entitlement
    private var failure: (any Error)?
    private var holding = false
    private var waiting: [CheckedContinuation<Void, Never>] = []
    private var profileOnServer: Bool
    let account: AccountID

    init(
        account: AccountID = FakeSubscriptionAPI.accountA,
        answer: API.Entitlement = API.Entitlement(state: .subscribed),
        failing: Bool = false,
        hasServerProfile: Bool = true
    ) {
        self.account = account
        self.answer = answer
        self.failure = failing ? APIError.transport(.notConnectedToInternet) : nil
        self.profileOnServer = hasServerProfile
    }

    func setAnswer(_ answer: API.Entitlement) {
        lock.withLock { self.answer = answer }
    }

    func setFailing(_ failing: Bool) {
        lock.withLock { failure = failing ? APIError.transport(.notConnectedToInternet) : nil }
    }

    /// Every post fails with `error` (nil: answers again).
    func setFailure(_ error: (any Error)?) {
        lock.withLock { failure = error }
    }

    func setHasServerProfile(_ value: Bool) {
        lock.withLock { profileOnServer = value }
    }

    /// The next posts wait until `release()`.
    func hold() {
        lock.withLock { holding = true }
    }

    func release() {
        let resumed: [CheckedContinuation<Void, Never>] = lock.withLock {
            holding = false
            let all = waiting
            waiting = []
            return all
        }
        for continuation in resumed {
            continuation.resume()
        }
    }

    var posted: [String] {
        lock.withLock { postedPayloads }
    }

    var waitingCount: Int {
        lock.withLock { waiting.count }
    }

    var recorded: [Entitlement] {
        lock.withLock { recordedEntitlements }
    }

    /// The time passed with each recorded answer.
    var recordedAt: [Date] {
        lock.withLock { recordedTimes }
    }

    var sink: SubscriptionTransactionSink {
        SubscriptionTransactionSink(
            account: account,
            post: { [self] signed in try await self.post(signed) },
            record: { [self] entitlement, time in self.record(entitlement, at: time) },
            hasServerProfile: { [self] in self.lock.withLock { self.profileOnServer } }
        )
    }

    private func post(_ signed: String) async throws -> API.Entitlement {
        let mustWait = lock.withLock { () -> Bool in
            postedPayloads.append(signed)
            return holding
        }
        if mustWait {
            await withCheckedContinuation { (continuation: CheckedContinuation<Void, Never>) in
                lock.withLock { waiting.append(continuation) }
            }
        }
        return try lock.withLock {
            if let failure {
                throw failure
            }
            return answer
        }
    }

    private func record(_ entitlement: Entitlement, at time: Date) {
        lock.withLock {
            recordedEntitlements.append(entitlement)
            recordedTimes.append(time)
        }
    }
}
