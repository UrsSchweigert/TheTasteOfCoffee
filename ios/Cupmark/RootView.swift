import SwiftUI

/// Placeholder root screen (M0-T6): shows that the bundled vocabulary loads
/// and resolves labels in the device language. Read-only; no inputs yet.
/// Without a valid stage configuration (M2-T9) it shows only the "not configured" screen.
struct RootView: View {
    let state: VocabularyLoadState
    let stage: StageConfigLoadState
    /// Set by `CupmarkApp` when the stage is configured (M2-T14).
    @Environment(\.apiClient) private var apiClient
    /// The signed-in account, which the navigation stack is keyed by (M2-T18).
    @Environment(AuthModel.self) private var auth: AuthModel?
    /// The host of the signed-in account's store, for the sharing mode (ADR 0112 point 3).
    @Environment(SyncHost.self) private var sync: SyncHost?
    /// A UI-test launch's fixed provider instead of the account's server provider (M4-T22); nil in the app.
    @Environment(\.entitlementProviderOverride) private var entitlementOverride
    /// The account's real provider, kept across body evaluations (M4-T20).
    @State private var providers = EntitlementProviderCache()
    /// The account's community loader and its session cache (M4-T23), kept across body evaluations.
    @State private var communityLoaders = CommunityLoaderCache()
    /// The hidden offer preview (M2-T175, removed by M2-T176): only in a build that is not an App Store build.
    @State private var offerPreview = OfferPreviewModel(gate: .live)

    var body: some View {
        RootStack {
            content
                .navigationTitle(Text(L10n.appTitle))
                .navigationBarTitleDisplayMode(.inline)
        }
        // The account's entitlement provider, set ABOVE the navigation stack (M4-T22): a screen the stack pushes
        // (Settings, a brew's rating, a recipe) gets the stack's environment, not a value set inside its root
        // view, so a provider set on the shelf did not reach them and a subscribed account read "Free" in
        // Settings. Every screen and sheet reads this one provider.
        .environment(\.entitlementProvider, offerPreview.provider(over: entitlementProvider))
        .environment(\.offerPreview, offerPreview.isAvailable ? offerPreview : nil)
        .offerPreviewBanner(offerPreview)
        // The community numbers' loader, the same way (M4-T23): above the stack, for the shelf entry and the rating.
        .environment(\.communityLoader, communityLoader)
        // Whether the app works with the community or on the phone only (ADR 0112 point 3), above the stack for the same reason.
        .sharingMode(host: sync)
        // A new stack on every account change and on sign-out, so no pushed screen (a shelf
        // entry, the scan flow) of the previous account stays on the path.
        .id(auth?.accountID)
    }

    /// The signed-in account's `ServerEntitlementProvider`, or the one a UI-test launch set; nil while signed
    /// out or without an API client (a screen then treats the user as free).
    private var entitlementProvider: (any EntitlementProvider)? {
        if let entitlementOverride {
            return entitlementOverride
        }
        guard let account = auth?.accountID, let apiClient else {
            return nil
        }
        return providers.provider(for: account, client: apiClient)
    }

    /// The signed-in account's community loader; nil while signed out or without an API client (no community
    /// numbers then).
    private var communityLoader: CommunityLoader? {
        guard let account = auth?.accountID, let apiClient else {
            // Signed out: the session cache goes with the sign-in.
            communityLoaders.reset()
            return nil
        }
        let host = sync
        return communityLoaders.loader(for: account, client: apiClient, mode: { host?.store?.sharingMode() ?? .community })
    }

    // The path of the stack is owned by `RootStack`, inside `.id`, so it is new with the account.
    @ViewBuilder
    private var content: some View {
        switch stage {
        case .configured:
            // Signed-in content only (M2-T11); the closure gets the local store's AccountID.
            AuthGate { account in
                signedInContent(account)
            }
        case .notConfigured:
            NotConfiguredView()
        }
    }

    /// The signed-in root (M2-T18): the shelf of the account's local store, with "Scan a bag"
    /// on it. Without a vocabulary, the error below.
    @ViewBuilder
    private func signedInContent(_ account: AccountID) -> some View {
        if case .loaded(let store, let language) = state {
            ShelfRoot(account: account, vocabulary: store, language: language)
        } else {
            vocabularyContent
        }
    }

    @ViewBuilder
    private var vocabularyContent: some View {
        switch state {
        case .loaded(let store, let language):
            List {
                Section {
                    // The scan leads to the lookup (M2-T14). M2-T22 connects onPickListEntry
                    // to the pick-list entry; until then it is a placeholder.
                    NavigationLink {
                        if let apiClient {
                            ScanFlowView(client: apiClient, vocabulary: store, language: language, onPickListEntry: {})
                        } else {
                            NotConfiguredView()
                        }
                    } label: {
                        Label {
                            Text(L10n.rootScanBag)
                        } icon: {
                            Image(systemName: "barcode.viewfinder")
                                .foregroundStyle(Theme.accent)
                                .accessibilityHidden(true)
                        }
                    }
                }
                .surfaceRow()
                Section {
                    ForEach(Vocabulary.Method.allCases) { method in
                        // Vocabulary labels come from contracts/i18n, not the String Catalog.
                        Text(verbatim: (try? store.label(for: method, language: language)) ?? method.rawValue)
                    }
                } header: {
                    Text(L10n.rootMethodsHeader)
                        .sectionNotePlate()
                }
                .surfaceRow()
            }
            .marbleScreen()
        case .failed:
            ThemeMessageCard(icon: Theme.Icon.warning, title: L10n.rootVocabularyErrorTitle) {
                Text(L10n.rootVocabularyErrorMessage)
            }
        }
    }
}

/// The root navigation stack with a path of its own, which screens can push value routes onto
/// through `EnvironmentValues.rootNavigationPath` (the title screen's gallery link, M2-T59). The
/// `@State` lives here and not in `RootView`, so `.id(auth?.accountID)` around it resets the path
/// with the account.
private struct RootStack<Content: View>: View {
    @State private var path = NavigationPath()
    @ViewBuilder let content: Content

    var body: some View {
        NavigationStack(path: $path) {
            content
        }
        .environment(\.rootNavigationPath, $path)
    }
}

private struct RootNavigationPathKey: EnvironmentKey {
    static var defaultValue: Binding<NavigationPath>? { nil }
}

extension EnvironmentValues {
    /// The path of the root navigation stack; nil outside `RootView`.
    var rootNavigationPath: Binding<NavigationPath>? {
        get { self[RootNavigationPathKey.self] }
        set { self[RootNavigationPathKey.self] = newValue }
    }
}
