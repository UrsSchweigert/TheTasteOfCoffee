import StoreKit
import StoreKitTest
import XCTest
@testable import Cupmark

/// The live StoreKit layer against the local configuration `ios/StoreKit/Cupmark.storekit`
/// (M4-T21), with `StoreKitTest` and a fake API: products by id, purchase finished only after the
/// API accepted it, Ask to Buy pending, a renewal and a refund through `Transaction.updates`, and
/// restore. The rules themselves are covered with the fake in `SubscriptionStoreTests`.
@MainActor
final class StoreKitTestSessionTests: XCTestCase {
    private var suiteName = ""
    private var defaults = UserDefaults.standard
    private var stores: [StoreKitSubscriptionStore] = []

    override func setUpWithError() throws {
        try super.setUpWithError()
        suiteName = "cupmark-storekit-tests-\(UUID().uuidString)"
        defaults = try XCTUnwrap(UserDefaults(suiteName: suiteName))
    }

    override func tearDown() {
        for store in stores {
            store.stopListening()
        }
        stores = []
        defaults.removePersistentDomain(forName: suiteName)
        super.tearDown()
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

    private func annualProduct(of store: StoreKitSubscriptionStore) async throws -> StoreProduct {
        await store.loadProducts()
        return try XCTUnwrap(store.products.first { $0.plan == .exploreAnnual })
    }

    private func unfinishedProductIDs() async -> [String] {
        var ids: [String] = []
        for await result in Transaction.unfinished {
            ids.append(result.unsafePayloadValue.productID)
        }
        return ids
    }

    private func latestTransactionID(for productID: String) async throws -> UInt64 {
        let result = await Transaction.latest(for: productID)
        return try XCTUnwrap(result).unsafePayloadValue.id
    }

    private func waitUntil(
        _ condition: () -> Bool,
        file: StaticString = #filePath,
        line: UInt = #line
    ) async throws {
        let deadline = Date().addingTimeInterval(15)
        while !condition() {
            if Date() > deadline {
                XCTFail("timed out", file: file, line: line)
                return
            }
            try await Task.sleep(nanoseconds: 50_000_000)
        }
    }

    // MARK: - Tests

    func testTheLocalConfigurationSellsBothPlaceholderPlans() async throws {
        let session = try makeSession()
        let store = makeStore()

        await store.loadProducts()

        XCTAssertEqual(store.products.map(\.id), SubscriptionProductIDs.placeholder.productIDs)
        XCTAssertEqual(store.products.map(\.plan), [.exploreAnnual, .exploreMonthly])
        XCTAssertFalse(store.products.contains { $0.displayPrice.isEmpty })
        withExtendedLifetime(session) {}
    }

    func testAPurchaseIsFinishedOnlyAfterTheAPIAcceptedIt() async throws {
        let session = try makeSession()
        let store = makeStore()
        let failing = FakeSubscriptionAPI(failing: true)
        await store.attach(failing.sink)
        let annual = try await annualProduct(of: store)

        let outcome = await store.purchase(annual)

        XCTAssertEqual(outcome, .notConfirmed)
        XCTAssertEqual(failing.posted.count, 1)
        XCTAssertEqual(failing.posted.first?.split(separator: ".").count, 3, "the JWS, unchanged")
        let stillUnfinished = await unfinishedProductIDs()
        XCTAssertTrue(stillUnfinished.contains(annual.id))

        // The next launch: StoreKit gives it again, the API accepts, then it is finished.
        let api = FakeSubscriptionAPI()
        let next = makeStore()
        await next.attach(api.sink)

        XCTAssertEqual(api.posted.first, failing.posted.first)
        XCTAssertEqual(api.recorded.first, Entitlement(state: .subscribed))
        let afterwards = await unfinishedProductIDs()
        XCTAssertFalse(afterwards.contains(annual.id))
        withExtendedLifetime(session) {}
    }

    func testAskToBuyIsPendingAndChangesNothing() async throws {
        let session = try makeSession()
        session.askToBuyEnabled = true
        let store = makeStore()
        let api = FakeSubscriptionAPI()
        await store.attach(api.sink)
        let annual = try await annualProduct(of: store)

        let outcome = await store.purchase(annual)

        XCTAssertEqual(outcome, .pending)
        XCTAssertEqual(api.posted, [])
        XCTAssertEqual(api.recorded, [])
        withExtendedLifetime(session) {}
    }

    func testARenewalAndARefundArriveThroughTheUpdates() async throws {
        let session = try makeSession()
        let store = makeStore()
        let api = FakeSubscriptionAPI()
        await store.attach(api.sink)
        let annual = try await annualProduct(of: store)
        let outcome = await store.purchase(annual)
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
        await store.attach(api.sink)
        let annual = try await annualProduct(of: store)
        _ = await store.purchase(annual)

        let outcome = await store.restore()

        XCTAssertEqual(outcome, .restored(Entitlement(state: .subscribed)))
        withExtendedLifetime(session) {}
    }
}
