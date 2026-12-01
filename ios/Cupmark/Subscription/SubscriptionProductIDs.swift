import Foundation

/// The App Store product ids of the two plans of the one subscription group (ADR 0046, point 7)
/// and the contract's plan each id stands for (`API.SubscriptionProduct`).
///
/// PLACEHOLDER: the real ids come from the owner when the products exist in App Store Connect
/// (M4-T30). Until then the app uses `placeholder`, the same ids as the backend's
/// `PLACEHOLDER_PRODUCTS` (backend/src/api/subscription.ts) and the local StoreKit configuration
/// `ios/StoreKit/Cupmark.storekit`, so only the local test configuration can sell anything.
/// M4-T30 replaces `current` (and the stage setting `cupmark:subscriptionProducts` of the backend).
struct SubscriptionProductIDs: Equatable, Sendable {
    /// One App Store product id and its plan.
    struct Entry: Equatable, Sendable {
        let productID: String
        let plan: API.SubscriptionProduct
    }

    /// In the order the paywall lists them: the annual plan first.
    let entries: [Entry]

    /// Placeholder ids; they name no real App Store product.
    static let placeholder = SubscriptionProductIDs(entries: [
        Entry(productID: "placeholder.explore.annual", plan: .exploreAnnual),
        Entry(productID: "placeholder.explore.monthly", plan: .exploreMonthly),
    ])

    /// The ids this build uses. PLACEHOLDER until M4-T30.
    static let current = placeholder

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
