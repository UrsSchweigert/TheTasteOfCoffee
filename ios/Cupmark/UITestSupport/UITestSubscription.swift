#if DEBUG
import Foundation
import Observation

/// The stand-in for StoreKit in a UI-test launch (M4-T22): two fixture plans whose names and
/// prices are plainly not real (the paywall shows what the store gives, so a test can see the
/// price come from the store), and no purchase: buying is cancelled, restoring finds nothing.
/// Nothing is sent anywhere.
@MainActor
@Observable
final class UITestSubscriptionStore: SubscriptionStore {
    static let annualPrice = "FIXTURE-PRICE-YEAR"
    static let monthlyPrice = "FIXTURE-PRICE-MONTH"

    private(set) var products: [StoreProduct] = []

    func loadProducts() async {
        products = [
            StoreProduct(id: "fixture.annual", plan: .exploreAnnual, displayName: "Fixture yearly plan", description: "", displayPrice: UITestSubscriptionStore.annualPrice),
            StoreProduct(id: "fixture.monthly", plan: .exploreMonthly, displayName: "Fixture monthly plan", description: "", displayPrice: UITestSubscriptionStore.monthlyPrice),
        ]
    }

    func purchase(_ product: StoreProduct) async -> PurchaseOutcome {
        .cancelled
    }

    func restore() async -> SubscriptionRestoreOutcome {
        .nothingToRestore
    }

    func bind(_ sink: SubscriptionTransactionSink?) {}

    func retry() async {}
}
#endif
