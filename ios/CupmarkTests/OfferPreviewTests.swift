import XCTest
@testable import Cupmark

/// The hidden offer preview (M2-T175, removed by M2-T176): the gate, the toggle and the provider that shows the
/// other view without any server call.
@MainActor
final class OfferPreviewTests: XCTestCase {
    private func gate(debug: Bool, receipt: String?) -> OfferPreviewGate {
        OfferPreviewGate(.init(isDebugBuild: debug, receiptFileName: receipt))
    }

    // MARK: - The gate

    func testTheGateIsOpenInADebugBuildAndInASandboxBuildOnly() {
        XCTAssertTrue(gate(debug: true, receipt: nil).isOpen, "Debug and UI-test builds")
        XCTAssertTrue(gate(debug: true, receipt: "receipt").isOpen)
        XCTAssertTrue(gate(debug: false, receipt: "sandboxReceipt").isOpen, "TestFlight")
    }

    func testTheGateIsClosedForAnAppStoreBuild() {
        XCTAssertFalse(gate(debug: false, receipt: "receipt").isOpen, "the App Store's receipt")
        XCTAssertFalse(gate(debug: false, receipt: nil).isOpen, "no receipt")
        XCTAssertFalse(gate(debug: false, receipt: "SandboxReceipt").isOpen, "only the exact name")
        XCTAssertFalse(gate(debug: false, receipt: "").isOpen)
    }

    func testTheLiveGateMatchesTheRunningBuild() {
        #if DEBUG
        XCTAssertTrue(OfferPreviewGate.live.isOpen)
        #endif
    }

    // MARK: - The toggle

    func testAClosedGateNeverToggles() {
        let model = OfferPreviewModel(gate: gate(debug: false, receipt: "receipt"))
        XCTAssertFalse(model.toggle(realIsPaid: false))
        XCTAssertNil(model.mode)
        XCTAssertFalse(model.isAvailable)
        XCTAssertNil(model.provider(over: FixedEntitlementProvider(.free)) as? PreviewEntitlementProvider, "no wrapper at all")
    }

    func testTheFirstTripleTapShowsTheOtherViewThenTheTwoAlternate() {
        let free = OfferPreviewModel(gate: gate(debug: true, receipt: nil))
        XCTAssertNil(free.mode, "off at the start, a cold start is always the real tier")
        XCTAssertTrue(free.toggle(realIsPaid: false))
        XCTAssertEqual(free.mode, .paid)
        free.toggle(realIsPaid: false)
        XCTAssertEqual(free.mode, .free)
        free.toggle(realIsPaid: false)
        XCTAssertEqual(free.mode, .paid)

        let paid = OfferPreviewModel(gate: gate(debug: true, receipt: nil))
        paid.toggle(realIsPaid: true)
        XCTAssertEqual(paid.mode, .free, "a paid account first sees the free view")
        paid.toggle(realIsPaid: true)
        XCTAssertEqual(paid.mode, .paid)
    }

    func testTheToggleAnnouncesTheChangeToTheScreens() {
        let model = OfferPreviewModel(gate: gate(debug: true, receipt: nil))
        let posted = expectation(forNotification: ServerEntitlementProvider.didChangeNotification, object: nil)
        model.toggle(realIsPaid: false)
        wait(for: [posted], timeout: 2)
    }

    // MARK: - The provider

    /// Counts what the real provider is asked.
    private final class CountingProvider: EntitlementProvider, Sendable {
        private let refreshCount = Locked(0)
        var refreshes: Int { refreshCount.value }
        func current() async -> Entitlement { Entitlement(state: .expired) }
        func refresh() async -> Entitlement {
            refreshCount.change { count in count += 1 }
            return Entitlement(state: .expired)
        }
    }

    func testThePaidViewAnswersSubscribedAndTheFreeViewAnswersFreeWithoutAskingTheServer() async {
        let real = CountingProvider()
        let paid = PreviewEntitlementProvider(base: real, mode: .paid)
        let paidCurrent = await paid.current()
        let paidRefresh = await paid.refresh()
        XCTAssertTrue(paidCurrent.canAddOrEditPaidContent())
        XCTAssertTrue(paidRefresh.canAddOrEditPaidContent())
        let free = PreviewEntitlementProvider(base: FixedEntitlementProvider(Entitlement(state: .subscribed)), mode: .free)
        let freeCurrent = await free.current()
        XCTAssertFalse(freeCurrent.canAddOrEditPaidContent())
        XCTAssertEqual(real.refreshes, 0, "the preview never refreshes the real provider")
    }

    func testWithThePreviewOffEverythingGoesToTheRealProviderAndTheRealTierIsKnown() async {
        let real = CountingProvider()
        let off = PreviewEntitlementProvider(base: real, mode: nil)
        let current = await off.current()
        XCTAssertEqual(current.state, .expired)
        _ = await off.refresh()
        XCTAssertEqual(real.refreshes, 1)
        let forced = PreviewEntitlementProvider(base: real, mode: .paid)
        let realTier = await forced.realEntitlement()
        XCTAssertEqual(realTier.state, .expired, "the real tier stays readable under the preview")
        let none = PreviewEntitlementProvider(base: nil, mode: nil)
        let noneCurrent = await none.current()
        XCTAssertEqual(noneCurrent, .free, "no provider is free, never paid")
    }

    func testTheWrapperCanBeUnwrappedForTheCodeThatFeedsTheServersAnswer() {
        let real: any EntitlementProvider = FixedEntitlementProvider(.free)
        let wrapped: (any EntitlementProvider)? = PreviewEntitlementProvider(base: real, mode: .paid)
        XCTAssertTrue(wrapped.underlyingProvider is FixedEntitlementProvider)
        let plain: (any EntitlementProvider)? = real
        XCTAssertTrue(plain.underlyingProvider is FixedEntitlementProvider)
    }
}
