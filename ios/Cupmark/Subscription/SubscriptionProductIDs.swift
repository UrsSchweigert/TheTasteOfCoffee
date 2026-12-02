import Foundation

/// The App Store product ids of the two plans of the one subscription group (ADR 0046, point 7)
/// and the contract's plan each id stands for (`API.SubscriptionProduct`).
///
/// `current` holds the real ids the owner created in App Store Connect (2026-12-02, M4-T30). The
/// extra "p" in "cupmpark" is how they exist there; do not correct it. The backend gets the same
/// pairs from the context key `cupmark:subscriptionProducts` (infra/cdk.json). `placeholder` stays
/// for the unit tests and for the local StoreKit configuration `ios/StoreKit/Cupmark.storekit`,
/// which keeps the placeholder ids (the tests inject `placeholder`, so they do not depend on `current`).
struct SubscriptionProductIDs: Equatable, Sendable {
    /// One App Store product id and its plan.
    struct Entry: Equatable, Sendable {
        let productID: String
        let plan: API.SubscriptionProduct
    }

    /// In the order the paywall lists them: the annual plan first.
    let entries: [Entry]

    /// Placeholder ids; they name no real App Store product. For tests and the local StoreKit configuration.
    static let placeholder = SubscriptionProductIDs(entries: [
        Entry(productID: "placeholder.explore.annual", plan: .exploreAnnual),
        Entry(productID: "placeholder.explore.monthly", plan: .exploreMonthly),
    ])

    /// The ids this build uses: the owner's real App Store products.
    static let current = SubscriptionProductIDs(entries: [
        Entry(productID: "cupmpark_explore_yearly", plan: .exploreAnnual),
        Entry(productID: "cupmpark_explore_monthly", plan: .exploreMonthly),
    ])

    /// Every product id, in order.
    var productIDs: [String] {
        entries.map(\.productID)
    }

    /// The plan of an App Store product id; nil for an id this build does not sell.
    func plan(for productID: String) -> API.SubscriptionProduct? {
        entries.first { $0.productID == productID }?.plan
    }

    /// The position of an id in `entries`, for sorting; ids this build does not sell go last.
    func order(of productID: String) -> Int {
        entries.firstIndex { $0.productID == productID } ?? entries.count
    }
}
