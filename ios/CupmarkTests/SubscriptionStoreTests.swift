import XCTest
@testable import Cupmark

/// The StoreKit purchase layer (M4-T21, ADR 0046 point 7) with the protocol's fake: purchase,
/// renewal, expiry and refund through `Transaction.updates`, restore, a failing client retried at
/// the next launch, unverified never paid, pending unchanged, cancel silent.
@MainActor
final class SubscriptionStoreTests: XCTestCase {
    private var suiteName = ""
    private var defaults = UserDefaults.standard
    private var stores: [StoreKitSubscriptionStore] = []

    private let annual = "placeholder.explore.annual"
    private let monthly = "placeholder.explore.monthly"

    override func setUpWithError() throws {
        try super.setUpWithError()
        suiteName = "cupmark-subscription-tests-\(UUID().uuidString)"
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

    /// A store on `service`, as one launch of the app makes it, with its listener started.
    private func launch(_ service: FakeStoreKitService) -> StoreKitSubscriptionStore {
        let store = StoreKitSubscriptionStore(service: service, productIDs: .placeholder, defaults: defaults)
        store.startListening()
        stores.append(store)
        return store
    }

    private func product(_ id: String) -> StoreProduct {
        StoreProduct(id: id, plan: .exploreAnnual, displayName: "", description: "", displayPrice: "")
    }

    private func success(_ id: UInt64, productID: String? = nil, verified: Bool = true) -> Result<StorePurchaseResult, any Error> {
        let transaction = StoreTransaction(
            id: id,
            productID: productID ?? annual,
            isVerified: verified,
            isRevoked: false,
            signedTransaction: verified ? FakeStoreKitService.signed(id) : "",
            finish: {}
        )
        return .success(.success(transaction))
    }

    private func day(_ year: Int, _ month: Int, _ dayOfMonth: Int) throws -> API.CalendarDate {
        try XCTUnwrap(API.CalendarDate(year: year, month: month, day: dayOfMonth))
    }

    /// Waits for the listener, which runs on its own task.
    private func waitUntil(
        _ condition: () -> Bool,
        file: StaticString = #filePath,
        line: UInt = #line
    ) async throws {
        let deadline = Date().addingTimeInterval(3)
        while !condition() {
            if Date() > deadline {
                XCTFail("timed out", file: file, line: line)
                return
            }
            try await Task.sleep(nanoseconds: 10_000_000)
        }
    }

    /// Waits until the listener of `service` is subscribed to the updates.
    private func waitForListener(_ service: FakeStoreKitService) async throws {
        try await waitUntil { service.listenerCount > 0 }
    }

    // MARK: - Configuration and products

    func testPlaceholderIDsMatchTheBackendsPlaceholdersAndTheContractPlans() {
        // backend/src/api/subscription.ts PLACEHOLDER_PRODUCTS and ios/StoreKit/Cupmark.storekit.
        XCTAssertEqual(SubscriptionProductIDs.placeholder.productIDs, [annual, monthly])
        XCTAssertEqual(SubscriptionProductIDs.placeholder.plan(for: annual), .exploreAnnual)
        XCTAssertEqual(SubscriptionProductIDs.placeholder.plan(for: monthly), .exploreMonthly)
        XCTAssertNil(SubscriptionProductIDs.placeholder.plan(for: "other.product"))
        XCTAssertEqual(SubscriptionProductIDs.current, .placeholder)
        XCTAssertEqual(Set(SubscriptionProductIDs.placeholder.entries.map(\.plan)), Set(API.SubscriptionProduct.allCases))
    }

    func testProductsLoadByIDInPlanOrderWithStoreKitsPrices() async {
        let service = FakeStoreKitService()
        service.setListings([
            StoreListing(id: monthly, displayName: "Monthly", description: "M", displayPrice: "2,99 €"),
            StoreListing(id: "other.product", displayName: "Other", description: "O", displayPrice: "1,00 €"),
            StoreListing(id: annual, displayName: "Yearly", description: "Y", displayPrice: "19,99 €"),
        ])
        let store = launch(service)
        XCTAssertEqual(store.products, [])

        await store.loadProducts()

        XCTAssertEqual(store.products.map(\.id), [annual, monthly])
        XCTAssertEqual(store.products.map(\.plan), [.exploreAnnual, .exploreMonthly])
        XCTAssertEqual(store.products.map(\.displayPrice), ["19,99 €", "2,99 €"])
    }

    // MARK: - Purchase

    func testPurchaseSendsTheSignedTransactionRecordsTheAnswerAndThenFinishes() async throws {
        let service = FakeStoreKitService()
        service.setPurchaseResult(success(11), for: annual)
        let api = FakeSubscriptionAPI(answer: API.Entitlement(state: .subscribed, expiresOn: try day(2027, 12, 1)))
        let store = launch(service)
        await store.attach(api.sink)

        let outcome = await store.purchase(product(annual))

        let expected = Entitlement(state: .subscribed, expiresOn: try day(2027, 12, 1))
        XCTAssertEqual(outcome, .purchased(expected))
        XCTAssertEqual(api.posted, [FakeStoreKitService.signed(11)])
        XCTAssertEqual(api.recorded, [expected])
        XCTAssertEqual(service.finished, [11])
        XCTAssertEqual(service.unfinishedNow, [])
        XCTAssertEqual(store.owedIDs(), [])
    }

    func testAFailedSendIsNotFinishedAndIsRetriedAtTheNextLaunch() async throws {
        let service = FakeStoreKitService()
        service.setPurchaseResult(success(12), for: annual)
        let failing = FakeSubscriptionAPI(failing: true)
        let first = launch(service)
        await first.attach(failing.sink)

        let outcome = await first.purchase(product(annual))

        XCTAssertEqual(outcome, .notConfirmed)
        XCTAssertEqual(failing.posted, [FakeStoreKitService.signed(12)])
        XCTAssertEqual(failing.recorded, [], "a refused transaction never counts as paid")
        XCTAssertEqual(service.finished, [], "finished only after the API accepted it")
        XCTAssertEqual(service.unfinishedNow, [12])
        XCTAssertEqual(first.owedIDs(), [12])

        // The app is closed and opened again: a new store on the same StoreKit and defaults.
        first.detach()
        first.stopListening()
        let api = FakeSubscriptionAPI()
        let second = launch(service)
        await second.attach(api.sink)

        XCTAssertEqual(api.posted, [FakeStoreKitService.signed(12)])
        XCTAssertEqual(api.recorded, [Entitlement(state: .subscribed)])
        XCTAssertEqual(service.finished, [12])
        XCTAssertEqual(service.unfinishedNow, [])
        XCTAssertEqual(second.owedIDs(), [])
    }

    func testAnUnverifiedPurchaseIsNeverPaidNeverSentAndNeverFinished() async {
        let service = FakeStoreKitService()
        service.setPurchaseResult(success(13, verified: false), for: annual)
        let api = FakeSubscriptionAPI()
        let store = launch(service)
        await store.attach(api.sink)

        let outcome = await store.purchase(product(annual))

        XCTAssertEqual(outcome, .unverified)
        XCTAssertEqual(api.posted, [])
        XCTAssertEqual(api.recorded, [])
        XCTAssertEqual(service.finished, [])
        XCTAssertEqual(store.owedIDs(), [])

        // Nor at the next launch.
        let next = launch(service)
        await next.attach(api.sink)
        XCTAssertEqual(api.posted, [])
        XCTAssertEqual(service.finished, [])
    }

    func testAPendingPurchaseLeavesTheStateUnchanged() async {
        let service = FakeStoreKitService()
        service.setPurchaseResult(.success(.pending), for: annual)
        let api = FakeSubscriptionAPI()
        let store = launch(service)
        await store.attach(api.sink)

        let outcome = await store.purchase(product(annual))

        XCTAssertEqual(outcome, .pending)
        XCTAssertEqual(api.posted, [])
        XCTAssertEqual(api.recorded, [])
        XCTAssertEqual(store.owedIDs(), [])
    }

    func testAnAskToBuyApprovalArrivesThroughTheUpdates() async throws {
        let service = FakeStoreKitService()
        let api = FakeSubscriptionAPI()
        let store = launch(service)
        await store.attach(api.sink)
        try await waitForListener(service)

        service.yield(service.add(id: 14))

        try await waitUntil { service.finished == [14] }
        XCTAssertEqual(api.posted, [FakeStoreKitService.signed(14)])
        XCTAssertEqual(api.recorded, [Entitlement(state: .subscribed)])
    }

    func testAUserCancelIsSilent() async {
        let service = FakeStoreKitService()
        service.setPurchaseResult(.success(.userCancelled), for: annual)
        service.setPurchaseResult(.failure(StoreKitServiceError.userCancelled), for: monthly)
        let api = FakeSubscriptionAPI()
        let store = launch(service)
        await store.attach(api.sink)

        let sheetClosed = await store.purchase(product(annual))
        let thrown = await store.purchase(product(monthly))

        XCTAssertEqual(sheetClosed, .cancelled)
        XCTAssertEqual(thrown, .cancelled)
        XCTAssertEqual(api.posted, [])
        XCTAssertEqual(api.recorded, [])
    }

    func testAStoreKitFailureIsFailedAndChangesNothing() async {
        let service = FakeStoreKitService()
        let api = FakeSubscriptionAPI()
        let store = launch(service)
        await store.attach(api.sink)

        let outcome = await store.purchase(product("other.product"))

        XCTAssertEqual(outcome, .failed)
        XCTAssertEqual(api.posted, [])
    }

    // MARK: - Transaction.updates

    func testARenewalThroughTheUpdatesIsSentRecordedAndFinished() async throws {
        let service = FakeStoreKitService()
        let api = FakeSubscriptionAPI(answer: API.Entitlement(state: .subscribed, expiresOn: try day(2027, 1, 1)))
        let store = launch(service)
        await store.attach(api.sink)
        try await waitForListener(service)

        service.yield(service.add(id: 21, productID: monthly))

        try await waitUntil { service.finished == [21] }
        XCTAssertEqual(api.posted, [FakeStoreKitService.signed(21)])
        XCTAssertEqual(api.recorded, [Entitlement(state: .subscribed, expiresOn: try day(2027, 1, 1))])
    }

    func testAnExpiryThroughTheUpdatesRecordsTheServersExpiredState() async throws {
        let service = FakeStoreKitService()
        let api = FakeSubscriptionAPI(answer: API.Entitlement(state: .expired, expiresOn: try day(2026, 11, 30)))
        let store = launch(service)
        await store.attach(api.sink)
        try await waitForListener(service)

        service.yield(service.add(id: 22, current: false))

        try await waitUntil { service.finished == [22] }
        XCTAssertEqual(api.recorded, [Entitlement(state: .expired, expiresOn: try day(2026, 11, 30))])
    }

    func testARefundThroughTheUpdatesIsSentAndAFailedSendIsNotLost() async throws {
        let service = FakeStoreKitService()
        // Bought and finished earlier: StoreKit does not give it again as unfinished.
        service.add(id: 23, unfinished: false, current: false)
        let failing = FakeSubscriptionAPI(failing: true)
        let first = launch(service)
        await first.attach(failing.sink)
        try await waitForListener(service)

        service.yield(service.add(id: 23, revoked: true, unfinished: false, current: false))

        try await waitUntil { failing.posted.count == 1 }
        try await waitUntil { first.owedIDs() == [23] }
        XCTAssertEqual(failing.recorded, [])

        // The next launch sends the refund again, found by id in the history.
        first.detach()
        first.stopListening()
        let api = FakeSubscriptionAPI(answer: API.Entitlement(state: .expired))
        let second = launch(service)
        await second.attach(api.sink)

        XCTAssertEqual(api.posted, [FakeStoreKitService.signed(23)])
        XCTAssertEqual(api.recorded, [Entitlement(state: .expired)])
        XCTAssertEqual(second.owedIDs(), [])
    }

    func testAnUnverifiedUpdateIsIgnored() async throws {
        let service = FakeStoreKitService()
        let api = FakeSubscriptionAPI()
        let store = launch(service)
        await store.attach(api.sink)
        try await waitForListener(service)

        service.yield(service.add(id: 24, verified: false))
        // A verified one after it, to know the listener got past the first.
        service.yield(service.add(id: 25))

        try await waitUntil { service.finished == [25] }
        XCTAssertEqual(api.posted, [FakeStoreKitService.signed(25)])
        XCTAssertEqual(service.unfinishedNow, [24])
        XCTAssertEqual(store.owedIDs(), [])
    }

    func testAnUpdateBeforeSignInStaysOwedAndGoesOutWithTheAttach() async throws {
        let service = FakeStoreKitService()
        let store = launch(service)
        try await waitForListener(service)

        service.yield(service.add(id: 26))
        try await waitUntil { store.owedIDs() == [26] }
        XCTAssertEqual(service.finished, [])

        let api = FakeSubscriptionAPI()
        await store.attach(api.sink)

        XCTAssertEqual(api.posted, [FakeStoreKitService.signed(26)])
        XCTAssertEqual(service.finished, [26])
        XCTAssertEqual(store.owedIDs(), [])
    }

    // MARK: - Launch pass

    func testEveryLaunchPostsTheCurrentEntitlementOnce() async {
        let service = FakeStoreKitService()
        // A current subscription, finished long ago, and one that is both unfinished and current.
        service.add(id: 31, unfinished: false, current: true)
        service.add(id: 32, unfinished: true, current: true)
        let api = FakeSubscriptionAPI()

        await launch(service).attach(api.sink)
        await launch(service).attach(api.sink)

        // First launch: unfinished first, then the current ones, each once although 32 is both.
        // Second launch: nothing unfinished, the current ones again (the post at every launch).
        XCTAssertEqual(api.posted, [32, 31, 31, 32].map(FakeStoreKitService.signed))
        XCTAssertEqual(service.finished, [32, 31, 31, 32])
        XCTAssertEqual(service.unfinishedNow, [])
    }

    func testDetachStopsSending() async throws {
        let service = FakeStoreKitService()
        let api = FakeSubscriptionAPI()
        let store = launch(service)
        await store.attach(api.sink)
        try await waitForListener(service)
        store.detach()

        service.yield(service.add(id: 33))

        try await waitUntil { store.owedIDs() == [33] }
        XCTAssertEqual(api.posted, [])
        XCTAssertEqual(service.finished, [])
    }

    // MARK: - Restore

    func testRestoreSyncsAndSendsTheCurrentEntitlements() async {
        let service = FakeStoreKitService()
        service.add(id: 41, unfinished: false, current: true)
        let api = FakeSubscriptionAPI()
        let store = launch(service)
        await store.attach(api.sink)
        let before = api.posted.count

        let outcome = await store.restore()

        XCTAssertEqual(outcome, .restored(Entitlement(state: .subscribed)))
        XCTAssertEqual(service.syncCount, 1)
        XCTAssertEqual(api.posted.count, before + 1)
    }

    func testRestoreWithNothingToRestore() async {
        let service = FakeStoreKitService()
        let api = FakeSubscriptionAPI()
        let store = launch(service)
        await store.attach(api.sink)

        let outcome = await store.restore()

        XCTAssertEqual(outcome, .nothingToRestore)
        XCTAssertEqual(api.posted, [])
    }

    func testRestoreWithAFailingClientIsNotConfirmedAndOwed() async {
        let service = FakeStoreKitService()
        service.add(id: 42, unfinished: false, current: true)
        let api = FakeSubscriptionAPI(failing: true)
        let store = launch(service)
        await store.attach(api.sink)

        let outcome = await store.restore()

        XCTAssertEqual(outcome, .notConfirmed)
        XCTAssertEqual(store.owedIDs(), [42])
        XCTAssertEqual(api.recorded, [])
    }

    func testRestoreCancelledIsSilentAndAFailureIsFailed() async {
        let service = FakeStoreKitService()
        let api = FakeSubscriptionAPI()
        let store = launch(service)
        await store.attach(api.sink)

        service.setSyncError(StoreKitServiceError.userCancelled)
        let cancelled = await store.restore()
        service.setSyncError(APIError.transport(.notConnectedToInternet))
        let failed = await store.restore()

        XCTAssertEqual(cancelled, .cancelled)
        XCTAssertEqual(failed, .failed)
        XCTAssertEqual(api.posted, [])
    }

    func testRestoreNeverCountsAnUnverifiedEntitlement() async {
        let service = FakeStoreKitService()
        service.add(id: 43, verified: false, unfinished: false, current: true)
        let api = FakeSubscriptionAPI()
        let store = launch(service)
        await store.attach(api.sink)

        let outcome = await store.restore()

        XCTAssertEqual(outcome, .nothingToRestore)
        XCTAssertEqual(api.posted, [])
        XCTAssertEqual(api.recorded, [])
    }
}
