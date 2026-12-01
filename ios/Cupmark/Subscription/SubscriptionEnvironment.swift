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

/// Binds the subscription store to the signed-in account for the account's whole session
/// (M4-T21): on every change of the account the sync host serves (sign-in, a switch, sign-out,
/// an account deletion's hold), never when a screen appears or disappears. The same account
/// again changes nothing (`StoreKitSubscriptionStore.bind(_:)`).
struct SubscriptionBindingModifier: ViewModifier {
    let store: StoreKitSubscriptionStore?
    let client: APIClient?
    let sync: SyncHost?

    func body(content: Content) -> some View {
        content
            .onChange(of: sync?.account, initial: true) { _, account in
                guard let store else {
                    return
                }
                guard let account, let client, let sync else {
                    store.bind(nil)
                    return
                }
                store.bind(.live(account: account, client: client, sync: sync))
            }
    }
}

extension View {
    /// Sends the device's subscription transactions to whoever is signed in (M4-T21).
    func subscriptionBinding(_ store: StoreKitSubscriptionStore?, client: APIClient?, sync: SyncHost?) -> some View {
        modifier(SubscriptionBindingModifier(store: store, client: client, sync: sync))
    }
}
