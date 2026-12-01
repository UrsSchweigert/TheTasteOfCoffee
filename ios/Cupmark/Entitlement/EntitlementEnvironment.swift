import SwiftUI

/// The entitlement provider in the SwiftUI environment (M4-T20). `ShelfRoot` sets the real one for
/// the signed-in account (`ServerEntitlementProvider`), a UI-test launch sets a fixed one
/// (`FixedEntitlementProvider`). Nil means no provider: a screen then treats the user as `free`,
/// never as paid. Screens ask the two rules of the answer, never the state.
private struct EntitlementProviderKey: EnvironmentKey {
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

    var noteStore: AccountStore? {
        get { self[NoteStoreKey.self] }
        set { self[NoteStoreKey.self] = newValue }
    }
}
