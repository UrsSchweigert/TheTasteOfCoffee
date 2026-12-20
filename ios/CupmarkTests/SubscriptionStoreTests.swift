import XCTest
@testable import Cupmark

/// The StoreKit purchase layer (M4-T21, ADR 0046 point 7) with the protocol's fake: purchase,
/// renewal, expiry and refund through `Transaction.updates`, restore, a failing client retried at
/// the next launch, unverified never paid, pending unchanged, cancel silent.
@MainActor
final class SubscriptionStoreTests: XCTestCase {
    // Set and cleared only in setUp and tearDown, which XCTest runs on the main thread.
    private var suiteName = ""
    private var defaults = UserDefaults.standard
    private var stores: [StoreKitSubscriptionStore] = []

    private let annual = "placeholder.explore.annual"
    private let monthly = "placeholder.explore.monthly"

    override func setUp() async throws {
        // No super call: XCTest\'s own async setUp only reports success (it does nothing else), and calling it
        // from the main actor would send `self` off it, which Swift 6.1 rejects.
        suiteName = "cupmark-subscription-tests-\(UUID().uuidString)"
        defaults = try XCTUnwrap(UserDefaults(suiteName: suiteName))
    }

    override func tearDown() async throws {
        let running = stores
        stores = []
        for store in running {
            store.stopListening()
        }
        defaults.removePersistentDomain(forName: suiteName)
        // No super call: XCTest\'s own async tearDown only reports success (it does nothing else), and calling it
        // from the main actor would send `self` off it, which Swift 6.1 rejects.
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
        // The real ids of the owner's App Store products (M4-T30); "cupmpark" is spelled so in App Store Connect.
        XCTAssertEqual(SubscriptionProductIDs.current.productIDs, ["cupmpark_explore_yearly", "cupmpark_explore_monthly"])
        XCTAssertEqual(SubscriptionProductIDs.current.plan(for: "cupmpark_explore_yearly"), .exploreAnnual)
        XCTAssertEqual(SubscriptionProductIDs.current.plan(for: "cupmpark_explore_monthly"), .exploreMonthly)
        XCTAssertNotEqual(SubscriptionProductIDs.current, .placeholder)
        XCTAssertEqual(Set(SubscriptionProductIDs.current.entries.map(\.plan)), Set(API.SubscriptionProduct.allCases))
        XCTAssertEqual(Set(SubscriptionProductIDs.placeholder.entries.map(\.plan)), Set(API.SubscriptionProduct.allCases))
    }

    func testProductsLoadByIDInPlanOrderWithStoreKitsPrices() async {
        let service = FakeStoreKitService()
        service.setListings([
            StoreListing(id: monthly, displayName: "Monthly", description: "M", displayPrice: "3,99 €"),
            StoreListing(id: "other.product", displayName: "Other", description: "O", displayPrice: "1,00 €"),
            StoreListing(id: annual, displayName: "Yearly", description: "Y", displayPrice: "29,99 €"),
        ])
        let store = launch(service)
        XCTAssertEqual(store.products, [])

        await store.loadProducts()

        XCTAssertEqual(store.products.map(\.id), [annual, monthly])
        XCTAssertEqual(store.products.map(\.plan), [.exploreAnnual, .exploreMonthly])
        XCTAssertEqual(store.products.map(\.displayPrice), ["29,99 €", "3,99 €"])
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

    func testAnOwedIDIsKeptWhenTheHistoryReadIsCutShortAndDroppedOnlyWhenACompleteReadLacksIt() async throws {
        let service = FakeStoreKitService()
        service.add(id: 27, unfinished: false, current: false)
        let failing = FakeSubscriptionAPI(failing: true)
        let first = launch(service)
        await first.attach(failing.sink)
        try await waitForListener(service)
        service.yield(service.add(id: 27, revoked: true, unfinished: false, current: false))
        try await waitUntil { first.owedIDs() == [27] }
        first.detach()
        first.stopListening()

        // The next launch cannot read the history to its end: the id stays owed.
        service.setHistoryUnreadable(true)
        let api = FakeSubscriptionAPI()
        let second = launch(service)
        await second.attach(api.sink)
        XCTAssertEqual(second.owedIDs(), [27], "unknown keeps it")
        XCTAssertEqual(api.posted, [])

        // A complete read that lacks it: nothing is left to send.
        second.detach()
        second.stopListening()
        service.setHistoryUnreadable(false)
        service.forget(27)
        let third = launch(service)
        await third.attach(api.sink)
        XCTAssertEqual(third.owedIDs(), [], "absent after a complete read drops it")
        XCTAssertEqual(api.posted, [])
    }

    func testAPassCancelledByANewBindKeepsAnOwedIDTheHistoryLacks() async throws {
        // A cancelled read may end early and look like "absent": the cancelled pass must not drop it.
        let service = FakeStoreKitService()
        service.add(id: 28, unfinished: false, current: false)
        let failing = FakeSubscriptionAPI(failing: true)
        let first = launch(service)
        await first.attach(failing.sink)
        try await waitForListener(service)
        service.yield(service.add(id: 28, revoked: true, unfinished: false, current: false))
        try await waitUntil { first.owedIDs() == [28] }
        first.detach()
        first.stopListening()
        service.forget(28)

        let apiA = FakeSubscriptionAPI(account: FakeSubscriptionAPI.accountA)
        let apiB = FakeSubscriptionAPI(account: FakeSubscriptionAPI.accountB)
        let second = launch(service)
        // While A's pass looks the id up (and gets "absent"), B is bound, which cancels A's pass.
        // B's own reads are cut short, so only A's cancelled pass could drop the id.
        service.setLookupHook { @MainActor in
            service.setLookupHook(nil)
            service.setHistoryUnreadable(true)
            second.bind(apiB.sink)
        }
        await second.attach(apiA.sink)
        await second.attach(apiB.sink)

        XCTAssertEqual(second.owedIDs(), [28], "a cancelled pass keeps it")

        // A pass that is not cancelled and reads the whole history drops it.
        second.detach()
        service.setHistoryUnreadable(false)
        await second.attach(apiA.sink)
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

    // MARK: - Account lifetime (review of M4-T21)

    func testBindingTheSameAccountAgainNeitherUnbindsNorRunsAnotherPass() async throws {
        // A screen pushed and popped, or any other repeat of the same account, changes nothing.
        let service = FakeStoreKitService()
        service.add(id: 51, unfinished: false, current: true)
        let api = FakeSubscriptionAPI()
        let store = launch(service)
        await store.attach(api.sink)
        XCTAssertEqual(api.posted.count, 1)

        store.bind(api.sink)
        await store.attach(api.sink)
        try await waitForListener(service)

        XCTAssertEqual(api.posted.count, 1, "no second pass")
        XCTAssertEqual(store.boundAccount, api.account, "still bound")
        service.yield(service.add(id: 52))
        try await waitUntil { service.finished.contains(52) }
    }

    func testANewAccountGetsItsOwnPassAndSignOutUnbinds() async throws {
        let service = FakeStoreKitService()
        service.add(id: 53, unfinished: false, current: true)
        let apiA = FakeSubscriptionAPI(account: FakeSubscriptionAPI.accountA)
        let apiB = FakeSubscriptionAPI(account: FakeSubscriptionAPI.accountB)
        let store = launch(service)

        await store.attach(apiA.sink)
        await store.attach(apiB.sink)
        store.bind(nil)

        XCTAssertEqual(apiA.posted.count, 1)
        XCTAssertEqual(apiB.posted.count, 1)
        XCTAssertNil(store.boundAccount)
    }

    func testAnAnswerForAnAccountNoLongerBoundIsNotRecordedIntoIt() async throws {
        let service = FakeStoreKitService()
        service.add(id: 54)
        let apiA = FakeSubscriptionAPI(account: FakeSubscriptionAPI.accountA)
        let apiB = FakeSubscriptionAPI(account: FakeSubscriptionAPI.accountB, answer: API.Entitlement(state: .trial))
        apiA.hold()
        let store = launch(service)

        store.bind(apiA.sink)
        try await waitUntil { apiA.waitingCount == 1 }
        await store.attach(apiB.sink)
        apiA.release()
        try await waitUntil { service.finished.count >= 2 }

        XCTAssertEqual(apiA.recorded, [], "A's cache never takes an answer after the switch")
        XCTAssertEqual(apiB.recorded, [Entitlement(state: .trial)])
    }

    func testASecondCallerWaitsForTheRunningSendAndSharesItsResult() async throws {
        let service = FakeStoreKitService()
        service.add(id: 55, unfinished: true, current: true)
        let api = FakeSubscriptionAPI()
        api.hold()
        let store = launch(service)
        store.bind(api.sink)
        try await waitUntil { api.waitingCount == 1 }

        let restoring = Task { await store.restore() }
        // The restore's pass is waiting for the running send before it ends.
        try await waitUntil { store.sharedSendWaits == 1 }
        api.release()
        let outcome = await restoring.value

        XCTAssertEqual(outcome, .restored(Entitlement(state: .subscribed)), "not notConfirmed for a send still running")
        XCTAssertEqual(api.posted.count, 1, "sent once")
    }

    // MARK: - Refused for good

    func testA409IsFinishedDroppedAndRefused() async throws {
        let service = FakeStoreKitService()
        service.setPurchaseResult(success(56), for: annual)
        let api = FakeSubscriptionAPI()
        api.setFailure(APIError.conflict)
        let store = launch(service)
        await store.attach(api.sink)

        let outcome = await store.purchase(product(annual))

        XCTAssertEqual(outcome, .refused)
        XCTAssertEqual(service.finished, [56])
        XCTAssertEqual(store.owedIDs(), [])
        XCTAssertEqual(api.recorded, [])
    }

    func testA400WithTheProfileOnTheServerIsRefusedForGood() async throws {
        let service = FakeStoreKitService()
        service.add(id: 57, unfinished: false, current: false)
        let api = FakeSubscriptionAPI(hasServerProfile: true)
        api.setFailure(APIError.badRequest)
        let store = launch(service)
        await store.attach(api.sink)
        try await waitForListener(service)

        service.yield(service.add(id: 57, revoked: true, unfinished: false, current: false))

        try await waitUntil { service.finished == [57] }
        XCTAssertEqual(store.owedIDs(), [])
        XCTAssertEqual(api.recorded, [])
    }

    func testA400BeforeTheProfileExistsIsNoProfileAndRetried() async throws {
        let service = FakeStoreKitService()
        service.setPurchaseResult(success(58), for: annual)
        let api = FakeSubscriptionAPI(hasServerProfile: false)
        api.setFailure(APIError.badRequest)
        let store = launch(service)
        await store.attach(api.sink)

        let outcome = await store.purchase(product(annual))

        XCTAssertEqual(outcome, .notConfirmed)
        XCTAssertEqual(service.finished, [])
        XCTAssertEqual(store.owedIDs(), [58])

        // Onboarding saved the profile: the shelf asks for a retry.
        api.setFailure(nil)
        api.setHasServerProfile(true)
        await store.retry()

        XCTAssertEqual(service.finished, [58])
        XCTAssertEqual(api.recorded, [Entitlement(state: .subscribed)])
        XCTAssertEqual(store.owedIDs(), [])
    }

    func testA400IsJudgedByTheProfileStateWhenThePostWasSent() async throws {
        // The profile's PUT completes while the post is out: the 400 was still `no_profile`.
        let service = FakeStoreKitService()
        service.add(id: 59)
        let api = FakeSubscriptionAPI(hasServerProfile: false)
        api.setFailure(APIError.badRequest)
        api.hold()
        let store = launch(service)
        store.bind(api.sink)
        try await waitUntil { api.waitingCount == 1 }

        api.setHasServerProfile(true)
        api.release()
        try await waitUntil { store.owedIDs() == [59] }

        XCTAssertEqual(service.finished, [], "retried, not refused for good")
        XCTAssertEqual(service.unfinishedNow, [59])
    }

    func testAnAnswerIsRecordedWithTheTimeItArrived() async throws {
        let service = FakeStoreKitService()
        service.add(id: 60)
        let api = FakeSubscriptionAPI()
        api.hold()
        let store = launch(service)
        store.bind(api.sink)
        try await waitUntil { api.waitingCount == 1 }

        let beforeAnswer = Date()
        api.release()
        try await waitUntil { api.recorded.count == 1 }

        let recordedAt = try XCTUnwrap(api.recordedAt.first)
        XCTAssertGreaterThanOrEqual(recordedAt, beforeAnswer, "the answer's arrival, not the start of the post")
    }

    func testOnlyAConflictAndABadRequestWithAProfileAreRefusedForGood() {
        let transient: [APIError] = [
            .transport(.notConnectedToInternet), .unauthorized, .tooManyRequests, .serviceUnavailable,
            .server(status: 500), .undecodable, .entitlementRequired, .notFound,
        ]
        for error in transient {
            XCTAssertFalse(StoreKitSubscriptionStore.isRefusedForGood(error, hasServerProfile: true), "\(error)")
        }
        XCTAssertTrue(StoreKitSubscriptionStore.isRefusedForGood(APIError.conflict, hasServerProfile: false))
        XCTAssertTrue(StoreKitSubscriptionStore.isRefusedForGood(APIError.badRequest, hasServerProfile: true))
        XCTAssertFalse(StoreKitSubscriptionStore.isRefusedForGood(APIError.badRequest, hasServerProfile: false))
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
