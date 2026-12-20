import StoreKit
import StoreKitTest
import XCTest
@testable import Cupmark

/// The live StoreKit layer against the local configuration `ios/StoreKit/Cupmark.storekit`
/// (M4-T21), with `StoreKitTest` and a fake API: products by id, purchase finished only after the
/// API accepted it, Ask to Buy pending, a renewal and a refund through `Transaction.updates`, and
/// restore. The rules themselves are covered with the fake in `SubscriptionStoreTests`.
///
/// StoreKit is called directly from the test, on the main actor, as at 09831fe where these
/// purchases passed. Waits for something StoreKit delivers later are bounded polls
/// (`waitUntil`), so they fail instead of hanging. The first test to run
/// (`testAPurchaseIsFinishedOnlyAfterTheAPIAcceptedIt`) warms StoreKit up and names each of its
/// awaits as a bounded `step`.
///
/// These tests need a primed simulator (issue 267): in the first process after the app is
/// installed, StoreKit sends `Product.purchase()` to the Sandbox, which asks for an Apple Account
/// and never answers, whatever the test session does in that process. A process started after a
/// test session has saved the configuration once buys from the local file. So CI first runs one
/// test of this class on its own (`scripts/ci/prime-storekit.sh`), then the unit tests; on a Mac,
/// run the class a second time if the first run after an install hangs at a purchase.
@MainActor
final class StoreKitTestSessionTests: XCTestCase {
    // Set and cleared only in setUp and tearDown, which XCTest runs on the main thread.
    private var suiteName = ""
    private var defaults = UserDefaults.standard
    private var stores: [StoreKitSubscriptionStore] = []

    /// The first StoreKit use in a fresh CI simulator can take one to two minutes (the StoreKit
    /// daemon starting); later ones take seconds. The warm-up test, which sorts first, gets the
    /// most time; every other test gets two minutes, so one slow call cannot run into the next.
    nonisolated static let warmUpAllowance: TimeInterval = 180
    nonisolated static let testAllowance: TimeInterval = 120
    nonisolated static let warmUpLimit: Double = 150
    nonisolated static let stepLimit: Double = 60

    override func setUp() async throws {
        // No super call: XCTest\'s own async setUp only reports success (it does nothing else), and calling it
        // from the main actor would send `self` off it, which Swift 6.1 rejects.
        // CI caps this at `-maximum-test-execution-time-allowance` (180 s for the unit tests).
        executionTimeAllowance = name.contains("test00WarmUpStoreKit")
            ? StoreKitTestSessionTests.warmUpAllowance
            : StoreKitTestSessionTests.testAllowance
        suiteName = "cupmark-storekit-tests-\(UUID().uuidString)"
        defaults = try XCTUnwrap(UserDefaults(suiteName: suiteName))
    }

    override func tearDown() async throws {
        let running = stores
        stores = []
        for store in running {
            store.detach()
            store.stopListening()
        }
        defaults.removePersistentDomain(forName: suiteName)
        // No super call: XCTest\'s own async tearDown only reports success (it does nothing else), and calling it
        // from the main actor would send `self` off it, which Swift 6.1 rejects.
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

    /// Only after a purchase of `productID`: without a transaction the call may never return.
    private func latestTransactionID(for productID: String) async throws -> UInt64 {
        let result = await Transaction.latest(for: productID)
        return try XCTUnwrap(result).unsafePayloadValue.id
    }

    /// The transaction id inside a signed transaction (the JWS payload's `transactionId`).
    private func transactionID(ofSigned signed: String) throws -> String {
        let parts = signed.split(separator: ".")
        XCTAssertEqual(parts.count, 3, "a JWS")
        var payload = String(try XCTUnwrap(parts.dropFirst().first))
            .replacingOccurrences(of: "-", with: "+")
            .replacingOccurrences(of: "_", with: "/")
        payload += String(repeating: "=", count: (4 - payload.count % 4) % 4)
        let data = try XCTUnwrap(Data(base64Encoded: payload))
        let object = try XCTUnwrap(try JSONSerialization.jsonObject(with: data) as? [String: Any])
        return try XCTUnwrap(object["transactionId"] as? String)
    }

    /// A step that did not finish in time.
    private struct StepTimedOut: Error {}

    /// Runs one of the test's own awaits (not the app's StoreKit reads inside it) and fails the
    /// test with the step's name, instead of hanging the run, if it does not finish within
    /// `seconds`. The operation runs on the main actor, like a direct call.
    private func step<T: Sendable>(
        _ name: String,
        seconds: Double = StoreKitTestSessionTests.stepLimit,
        file: StaticString = #filePath,
        line: UInt = #line,
        _ operation: @escaping @MainActor @Sendable () async throws -> T
    ) async throws -> T {
        do {
            return try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<T, any Error>) in
                let once = ResumeOnce(continuation)
                let timer = Task.detached {
                    try? await Task.sleep(nanoseconds: UInt64(seconds * 1_000_000_000))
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
            XCTFail("step '\(name)' did not finish within \(Int(seconds)) s", file: file, line: line)
            throw StepTimedOut()
        }
    }

    /// The first StoreKit work of a fresh simulator can be slow: load the products once, bounded,
    /// before the purchase that is measured. No history read here: `Transaction.latest(for:)` for
    /// a product with no transaction yet never returned in the StoreKitTest environment and
    /// stalled StoreKit for the rest of the run (5adb652). The history is read only after a
    /// purchase (`latestTransactionID`, renewal test).
    private func warmUp(_ store: StoreKitSubscriptionStore) async throws {
        try await step("warm-up: load products", seconds: 20) { await store.loadProducts() }
    }

    /// Polls `condition` until it holds, for at most the step limit. `diagnosis` is added to the failure only.
    private func waitUntil(
        _ condition: () -> Bool,
        diagnosis: () -> String = { "" },
        file: StaticString = #filePath,
        line: UInt = #line
    ) async throws {
        let deadline = Date().addingTimeInterval(StoreKitTestSessionTests.stepLimit)
        while !condition() {
            if Date() > deadline {
                XCTFail("timed out \(diagnosis())", file: file, line: line)
                return
            }
            try await Task.sleep(nanoseconds: 50_000_000)
        }
    }

    // MARK: - Tests

    /// Runs first (`00` sorts before every letter): starts the StoreKit daemon of a fresh
    /// simulator with the calls the other tests make (products, the transaction reads of a pass,
    /// a purchase that is accepted and finished), with a generous bound, so the measured tests
    /// that follow do not pay the start-up. It asserts what it does, like any other test.
    func test00WarmUpStoreKit() async throws {
        let session = try makeSession()
        let store = makeStore()
        let api = FakeSubscriptionAPI()
        let phase = WarmUpPhase()

        let outcome: PurchaseOutcome
        do {
            outcome = try await step("warm-up", seconds: StoreKitTestSessionTests.warmUpLimit) {
                phase.name = "load products"
                await store.loadProducts()
                phase.name = "attach (Transaction.unfinished, currentEntitlements)"
                await store.attach(api.sink)
                phase.name = "purchase"
                let monthly = try XCTUnwrap(store.products.first { $0.plan == .exploreMonthly })
                return await store.purchase(monthly)
            }
        } catch {
            XCTFail("the warm-up stopped at: \(phase.name)")
            throw error
        }

        XCTAssertEqual(outcome, .purchased(Entitlement(state: .subscribed)), "accepted and finished")
        XCTAssertEqual(store.owedIDs(), [])
        withExtendedLifetime(session) {}
    }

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
        // Runs after `test00WarmUpStoreKit`. Every await of the test is a named, bounded step (the
        // step limit), so a stall names where it is instead of hitting the allowance.
        let session = try makeSession()
        let store = makeStore()
        try await warmUp(store)
        let failing = FakeSubscriptionAPI(failing: true)
        try await step("attach the failing API") { await store.attach(failing.sink) }
        let annual = try await step("load products") { () -> StoreProduct in
            await store.loadProducts()
            return try XCTUnwrap(store.products.first { $0.plan == .exploreAnnual })
        }

        let outcome = try await step("purchase") { await store.purchase(annual) }

        XCTAssertEqual(outcome, .notConfirmed)
        XCTAssertGreaterThanOrEqual(failing.posted.count, 1)
        XCTAssertEqual(failing.posted.first?.split(separator: ".").count, 3, "the JWS, unchanged")
        XCTAssertFalse(store.owedIDs().isEmpty, "kept for the next launch")

        // The app ends: the first store stops, as the process would.
        store.detach()
        store.stopListening()

        // The next launch: StoreKit gives the unfinished transaction again and the API accepts
        // it. That it was still unfinished shows in the pass finding and sending it; the test
        // does not read `Transaction.unfinished` itself (the read at 09831fe hung here). The test
        // waits for the pass's effect with a bounded poll instead of awaiting the pass.
        let api = FakeSubscriptionAPI()
        let next = makeStore()
        next.bind(api.sink)
        try await step("next launch: the pass sends and records") {
            while api.recorded.isEmpty || !next.owedIDs().isEmpty {
                try await Task.sleep(nanoseconds: 50_000_000)
            }
        }

        // The same transaction, not the same text: StoreKit signs the transaction again each time
        // it gives it (the signed date and the device nonce differ; seen on Xcode 27.2, issue 267).
        let owed = try transactionID(ofSigned: try XCTUnwrap(failing.posted.first))
        XCTAssertEqual(try transactionID(ofSigned: try XCTUnwrap(api.posted.first)), owed)
        XCTAssertEqual(api.recorded.first, Entitlement(state: .subscribed))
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
        // The purchase's `finish()` reaches the StoreKit daemon asynchronously. A renewal forced in
        // the milliseconds after it can be dropped by the daemon, and nothing then reaches
        // `Transaction.updates` until the next StoreKit read. This read returns after the daemon
        // has the purchase settled, so the renewal below arrives as it would days later.
        _ = try await latestTransactionID(for: annual.id)

        // For the intermittent timeout (issue 281): whether the test session made the transaction, and whether the
        // store has it. No `Transaction` sequence is read here (such a read has hung before).
        func state() -> String {
            let made = session.allTransactions().map { "\($0.identifier):\($0.state.rawValue)" }
            return "(session \(made), posted \(api.posted.count), recorded \(api.recorded.count), owed \(store.owedIDs()))"
        }

        try session.forceRenewalOfSubscription(productIdentifier: annual.id)
        try await waitUntil({ api.posted.count > afterPurchase }, diagnosis: state)
        let afterRenewal = api.posted.count

        api.setAnswer(API.Entitlement(state: .expired))
        let renewed = try await latestTransactionID(for: annual.id)
        try session.refundTransaction(identifier: UInt(renewed))
        try await waitUntil({ api.posted.count > afterRenewal }, diagnosis: state)
        try await waitUntil({ api.recorded.last == Entitlement(state: .expired) }, diagnosis: state)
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

/// Where the warm-up is, for its failure message.
@MainActor
private final class WarmUpPhase {
    var name = "start"
}
