import Combine
import SwiftUI

/// The signed-in root (M2-T18): the shelf of `account`'s local store, once `SyncHost` has
/// opened it. A store that cannot be opened shows an error instead of an empty shelf.
struct ShelfRoot: View {
    let account: AccountID
    let vocabulary: VocabularyStore
    let language: VocabularyLanguage
    @Environment(SyncHost.self) private var sync: SyncHost?
    /// The nearby section's settings, position and search; the real ones unless a UI-test launch set others (M2-T73b).
    @Environment(\.nearbyServices) private var nearbyServices
    /// The account's provider, which `RootView` sets above the navigation stack (M4-T22); the shelf feeds the
    /// server one from its pulls. A UI-test launch's fixed provider is not fed.
    @Environment(\.entitlementProvider) private var entitlementProvider
    /// The StoreKit purchase layer (M4-T21): bound to the account by `CupmarkApp`; the shelf only asks it to send
    /// again once onboarding saved the profile.
    @Environment(\.subscriptionStore) private var subscriptions

    /// The pull found no profile (a new user): once onboarding's profile is saved, the entitlement is read again.
    @State private var awaitingProfile = false

    var body: some View {
        content
            // The entitlement comes from the pull's `GET /profile` (no second request), so the private notes know
            // whether they may be added or edited (M4-T20). It follows every completed pull.
            .task(id: sync?.lastPull) {
                feed(from: sync?.lastPull)
            }
            // A new user: the pull found no profile, onboarding creates it, and its trial starts then. When the
            // profile is saved, the entitlement is read once with the existing `GET /profile`.
            .onReceive(NotificationCenter.default.publisher(for: AccountStore.didSaveNotification)) { _ in
                refreshAfterOnboarding()
            }
    }

    /// The server provider to feed; nil for a UI-test launch's fixed one and without an API client.
    private func serverProvider() -> ServerEntitlementProvider? {
        entitlementProvider.underlyingProvider as? ServerEntitlementProvider
    }

    private func feed(from report: PullReport?) {
        guard let report, let server = serverProvider() else {
            return
        }
        // With the start of the pull's `GET /profile`, so an answer older than a subscription post's is ignored (M4-T21).
        if let entitlement = report.entitlement {
            server.record(entitlement, requestedAt: report.profileRequestedAt)
            awaitingProfile = false
        } else if !report.profileFound {
            server.record(.free, requestedAt: report.profileRequestedAt)
            awaitingProfile = true
        }
    }

    private func refreshAfterOnboarding() {
        guard awaitingProfile, let server = serverProvider(), let store = sync?.store,
              let profile = try? store.profile(), profile.syncState == .synced else {
            return
        }
        awaitingProfile = false
        Task {
            _ = await server.refresh()
            // A purchase made before the profile existed was refused (no profile); send it again now (M4-T21).
            await subscriptions?.retry()
        }
    }

    @ViewBuilder
    private var content: some View {
        if let sync {
            // `account` is observed; the store is set in the same step as it (SyncHost.switchTo).
            if sync.account == account {
                if let store = sync.store {
                    // Onboarding first while the account has no profile (M2-T29).
                    OnboardingGate(store: store, sync: sync) {
                        ShelfScreen(store: store, vocabulary: vocabulary, language: language, nearby: nearbyServices)
                            .environment(\.noteStore, store)
                            // The freshness reminders follow the open bags (M12-T26); phone only.
                            .freshnessReminderUpkeep(store: store)
                            // The one-time sharing notice (ADR 0102); nothing while a switch is off.
                            .sharingNotice(store: store)
                            // The one-time shelf statistics choice for people who used the app before (ADR 0086).
                            .shelfStatisticsChoice(store: store)
                    }
                    .id(ObjectIdentifier(store))
                } else {
                    // A card on the marble (M2-T79): `ThemeMessageCard` is on the marble itself.
                    ThemeMessageCard(systemImage: "externaldrive.badge.exclamationmark", title: L10n.shelfStoreErrorTitle) {
                        Text(L10n.shelfStoreErrorMessage)
                    }
                }
            } else {
                ProgressView()
                    .accessibilityLabel(Text(L10n.shelfLoading))
            }
        } else {
            NotConfiguredView()
        }
    }
}

/// Keeps one `ServerEntitlementProvider` for the signed-in account (M4-T20); `RootView` holds it (M4-T22).
@MainActor
final class EntitlementProviderCache {
    private var account: AccountID?
    private var provider: ServerEntitlementProvider?

    func provider(for account: AccountID, client: APIClient) -> ServerEntitlementProvider {
        if let provider, self.account == account {
            return provider
        }
        let made = ServerEntitlementProvider(account: account, client: client)
        self.account = account
        provider = made
        return made
    }
}
