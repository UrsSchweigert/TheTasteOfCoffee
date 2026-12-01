import SwiftUI

/// The subscription store in the SwiftUI environment (M4-T21). `CupmarkApp` sets the StoreKit
/// store at launch; nil in UI-test launches and without a stage configuration. The paywall and
/// the settings row (M4-T22) read it from here.
private struct SubscriptionStoreKey: EnvironmentKey {
    static var defaultValue: (any SubscriptionStore)? { nil }
}

extension EnvironmentValues {
    var subscriptionStore: (any SubscriptionStore)? {
        get { self[SubscriptionStoreKey.self] }
        set { self[SubscriptionStoreKey.self] = newValue }
    }
}
