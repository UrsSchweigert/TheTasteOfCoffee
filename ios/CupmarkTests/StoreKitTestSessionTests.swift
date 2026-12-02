import StoreKit
import StoreKitTest
import XCTest
@testable import Cupmark

/// The live StoreKit layer against the local configuration `ios/StoreKit/Cupmark.storekit`
/// (M4-T21), with `StoreKitTest` and a fake API: products by id, purchase finished only after the
/// API accepted it, Ask to Buy pending, a renewal and a refund through `Transaction.updates`, and
/// restore. The rules themselves are covered with the fake in `SubscriptionStoreTests`.
///
/// Every StoreKit step is bounded (`step`), and each test has a budget well under XCTest's
/// one-minute allowance, so a StoreKit call that does not return fails the test with the step's
/// name instead of hanging the test process.
@MainActor
final class StoreKitTestSessionTests: XCTestCase {
    private var suiteName = ""
    private var defaults = UserDefaults.standard
    private var stores: [StoreKitSubscriptionStore] = []
    /// The end of the running test's budget.
    private var deadline = Date.distantFuture

    /// The budget of one test, under the one-minute allowance.
    private static let testBudget: TimeInterval = 50
    /// The most one step may take.
    private static let stepLimit: TimeInterval = 20

    override func setUp() async throws {
        try await super.setUp()
        suiteName = "cupmark-storekit-tests-\(UUID().uuidString)"
        defaults = try XCTUnwrap(UserDefaults(suiteName: suiteName))
        deadline = Date().addingTimeInterval(StoreKitTestSessionTests.testBudget)
    }

    override func tearDown() async throws {
        for store in stores {
            store.detach()
            store.stopListening()
        }
        stores = []
        defaults.removePersistentDomain(forName: suiteName)
        try await super.tearDown()
    }

    // MARK: - Fixtures

    /// The configuration file in the repository, next to the test sources.
    private static var configurationURL: URL {
        URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .appending(path: "StoreKit", directoryHint: .isDirectory)
            .appending(path: "Cupmark.storekit", directoryHint: .notDirectory)
    }

    /// A fresh test session: no transactions, no dialogs.
    private func makeSession() throws -> SKTestSession {
        let session = try SKTestSession(contentsOf: StoreKitTestSessionTests.configurationURL)
        session.resetToDefaultState()
        session.disableDialogs = true
        session.clearTransactions()
        return session
    }

    /// The live store with its listener, on the test's defaults.
    private func makeStore() -> StoreKitSubscriptionStore {
        let store = StoreKitSubscriptionStore(productIDs: .placeholder, defaults: defaults)
        store.startListening()
        stores.append(store)
        return store
    }

    /// A step that did not finish in time.
    private struct StepTimedOut: Error {}

    /// Runs `operation` and fails the test, instead of hanging, if it does not finish within the
    /// step limit or the rest of the test's budget.
    private func step<T: Sendable>(
        _ name: String,
        file: StaticString = #filePath,
        line: UInt = #line,
        _ operation: @escaping @MainActor @Sendable () async throws -> T
    ) async throws -> T {
        let limit = max(0, min(StoreKitTestSessionTests.stepLimit, deadline.timeIntervalSinceNow))
        do {
            return try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<T, any Error>) in
                let once = ResumeOnce(continuation)
                let timer = Task.detached {
                    try? await Task.sleep(nanoseconds: UInt64(limit * 1_000_000_000))
                    once.resume(.failure(StepTimedOut()))
                }
                Task { @MainActor in
                    do {
                        let value = try await operation()
                        timer.cancel()
                        once.resume(.success(value))
                    } catch {
                        timer.cancel()
                        once.resume(.failure(error))
                    }
                }
            }
        } catch is StepTimedOut {
            XCTFail("\(name) did not finish within \(Int(limit)) s", file: file, line: line)
            throw StepTimedOut()
        }
    }

    private func annualProduct(of store: StoreKitSubscriptionStore) async throws -> StoreProduct {
        try await step("loadProducts") { await store.loadProducts() }
        return try XCTUnwrap(store.products.first { $0.plan == .exploreAnnual })
    }

    /// The product ids of the unfinished transactions, read with the app's bounded reader.
    private func unfinishedProductIDs() async throws -> [String] {
        try await step("Transaction.unfinished") {
            await LiveStoreKitService().unfinished().map(\.productID)
        }
    }

    private func latestTransactionID(for productID: String) async throws -> UInt64 {
        let id = try await step("Transaction.latest") {
            await Transaction.latest(for: productID)?.unsafePayloadValue.id
        }
        return try XCTUnwrap(id)
    }

    /// Polls `condition` until it holds, within the step limit and the test's budget.
    private func waitUntil(
        _ condition: () -> Bool,
        file: StaticString = #filePath,
        line: UInt = #line
    ) async throws {
        let limit = min(Date().addingTimeInterval(StoreKitTestSessionTests.stepLimit), deadline)
        while !condition() {
            if Date() > limit {
                XCTFail("timed out", file: file, line: line)
                throw StepTimedOut()
            }
            try await Task.sleep(nanoseconds: 50_000_000)
        }
    }

    // MARK: - Tests

    func testTheLocalConfigurationSellsBothPlaceholderPlans() async throws {
        let session = try makeSession()
        let store = makeStore()

        try await step("loadProducts") { await store.loadProducts() }

        XCTAssertEqual(store.products.map(\.id), SubscriptionProductIDs.placeholder.productIDs)
        XCTAssertEqual(store.products.map(\.plan), [.exploreAnnual, .exploreMonthly])
        XCTAssertFalse(store.products.contains { $0.displayPrice.isEmpty })
        withExtendedLifetime(session) {}
    }

    func testAPurchaseIsFinishedOnlyAfterTheAPIAcceptedIt() async throws {
        let session = try makeSession()
        let store = makeStore()
        let failing = FakeSubscriptionAPI(failing: true)
        try await step("attach the failing API") { await store.attach(failing.sink) }
        let annual = try await annualProduct(of: store)

        let outcome = try await step("purchase") { await store.purchase(annual) }

        XCTAssertEqual(outcome, .notConfirmed)
        XCTAssertGreaterThanOrEqual(failing.posted.count, 1)
        XCTAssertEqual(failing.posted.first?.split(separator: ".").count, 3, "the JWS, unchanged")
        let stillUnfinished = try await unfinishedProductIDs()
        XCTAssertTrue(stillUnfinished.contains(annual.id))

        // The app ends: the first store stops, as the process would.
        store.detach()
        store.stopListening()

        // The next launch: StoreKit gives it again, the API accepts, then it is finished.
        let api = FakeSubscriptionAPI()
        let next = makeStore()
        try await step("attach at the next launch") { await next.attach(api.sink) }

        XCTAssertEqual(api.posted.first, failing.posted.first)
        XCTAssertEqual(api.recorded.first, Entitlement(state: .subscribed))
        let afterwards = try await unfinishedProductIDs()
        XCTAssertFalse(afterwards.contains(annual.id))
        withExtendedLifetime(session) {}
    }

    func testAskToBuyIsPendingAndChangesNothing() async throws {
        let session = try makeSession()
        session.askToBuyEnabled = true
        let store = makeStore()
        let api = FakeSubscriptionAPI()
        try await step("attach") { await store.attach(api.sink) }
        let annual = try await annualProduct(of: store)

        let outcome = try await step("purchase") { await store.purchase(annual) }

        XCTAssertEqual(outcome, .pending)
        XCTAssertEqual(api.posted, [])
        XCTAssertEqual(api.recorded, [])
        withExtendedLifetime(session) {}
    }

    func testARenewalAndARefundArriveThroughTheUpdates() async throws {
        let session = try makeSession()
        let store = makeStore()
        let api = FakeSubscriptionAPI()
        try await step("attach") { await store.attach(api.sink) }
        let annual = try await annualProduct(of: store)
        let outcome = try await step("purchase") { await store.purchase(annual) }
        XCTAssertEqual(outcome, .purchased(Entitlement(state: .subscribed)))
        let afterPurchase = api.posted.count

        try session.forceRenewalOfSubscription(productIdentifier: annual.id)
        try await waitUntil { api.posted.count > afterPurchase }
        let afterRenewal = api.posted.count

        api.setAnswer(API.Entitlement(state: .expired))
        let renewed = try await latestTransactionID(for: annual.id)
        try session.refundTransaction(identifier: UInt(renewed))
        try await waitUntil { api.posted.count > afterRenewal }
        try await waitUntil { api.recorded.last == Entitlement(state: .expired) }
        withExtendedLifetime(session) {}
    }

    func testRestoreSendsTheCurrentSubscription() async throws {
        let session = try makeSession()
        let store = makeStore()
        let api = FakeSubscriptionAPI()
        try await step("attach") { await store.attach(api.sink) }
        let annual = try await annualProduct(of: store)
        _ = try await step("purchase") { await store.purchase(annual) }

        let outcome = try await step("restore") { await store.restore() }

        XCTAssertEqual(outcome, .restored(Entitlement(state: .subscribed)))
        withExtendedLifetime(session) {}
    }
}
