import SwiftUI

/// The entitlement provider in the SwiftUI environment (M4-T20). `RootView` sets the real one for
/// the signed-in account (`ServerEntitlementProvider`) above the navigation stack, so pushed screens
/// get it too (M4-T22); a UI-test launch of a screen shown on its own sets a fixed one
/// (`FixedEntitlementProvider`), and a launch through `RootView` hands it over as
/// `entitlementProviderOverride`. Nil means no provider: a screen then treats the user as `free`,
/// never as paid. Screens ask the two rules of the answer, never the state.
private struct EntitlementProviderKey: EnvironmentKey {
    static var defaultValue: (any EntitlementProvider)? { nil }
}

/// A provider that replaces the account's `ServerEntitlementProvider` where the app makes it (a UI-test
/// launch's fixed one, M4-T22). It is read only there, never by a screen, so a UI test sees the provider
/// exactly where the app's own injection puts it; nil in the app.
private struct EntitlementProviderOverrideKey: EnvironmentKey {
    static var defaultValue: (any EntitlementProvider)? { nil }
}

/// The entitlement that decides whether CoffeeDB may be asked at all (a UI-test launch gives it apart from the
/// entitlement the other screens read, so a catalogue test can run as a paid person without every other paid screen
/// changing). Nil in the app: `coffeeDBProvider` then reads the account's own.
private struct CoffeeDBProviderOverrideKey: EnvironmentKey {
    static var defaultValue: (any EntitlementProvider)? { nil }
}

/// The signed-in account's store, for a screen that has no store of its own but shows a private note
/// (the place sheet of a nearby tile, M4-T20). Nil outside the signed-in shelf.
private struct NoteStoreKey: EnvironmentKey {
    static var defaultValue: AccountStore? { nil }
}

extension EnvironmentValues {
    var entitlementProvider: (any EntitlementProvider)? {
        get { self[EntitlementProviderKey.self] }
        set { self[EntitlementProviderKey.self] = newValue }
    }

    var entitlementProviderOverride: (any EntitlementProvider)? {
        get { self[EntitlementProviderOverrideKey.self] }
        set { self[EntitlementProviderOverrideKey.self] = newValue }
    }

    var coffeeDBProviderOverride: (any EntitlementProvider)? {
        get { self[CoffeeDBProviderOverrideKey.self] }
        set { self[CoffeeDBProviderOverrideKey.self] = newValue }
    }

    /// Where a screen reads whether CoffeeDB may be asked: the launch's own when it has one, else the account's
    /// entitlement. Nil means no provider, and the screen treats the person as free.
    var coffeeDBProvider: (any EntitlementProvider)? {
        coffeeDBProviderOverride ?? entitlementProvider
    }

    var noteStore: AccountStore? {
        get { self[NoteStoreKey.self] }
        set { self[NoteStoreKey.self] = newValue }
    }
}
