import SwiftUI

/// The welcome (M2-T124), a sheet over the home screen once after onboarding and from its row in Settings afterwards
/// (M14-T10): what the first month includes, the two ways to go on afterwards (free use, or the subscription monthly
/// or yearly), "View plans", "Watch how it works" while there is a video, and Close. There is no switch: it is shown
/// once. It says only what the paywall says (no price: the plans and their prices are
/// StoreKit's, on the paywall). For a person past the first month or subscribed, the first month is not described as
/// running. Nothing is typed and nothing is sent.
///
/// Identifiers: `welcome`, `welcome-close`, `welcome-first-month`, `welcome-view-plans`, `welcome-video`.
struct WelcomeScreen: View {
    let model: WelcomeModel
    @Environment(\.dismiss) private var dismiss
    @Environment(\.subscriptionStore) private var subscriptions
    @Environment(\.explainerVideoURL) private var videoURL
    @State private var isShowingPaywall = false

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    firstMonthCard
                    waysCard
                    if hasActions {
                        actionsCard
                    }
                }
                .padding(16)
            }
            .marbleScreen()
            .navigationTitle(Text(L10n.welcomeTitle))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button {
                        dismiss()
                    } label: {
                        Text(L10n.welcomeClose)
                            .minimumTapTarget()
                    }
                    .accessibilityIdentifier("welcome-close")
                }
            }
        }
        .accessibilityIdentifier("welcome")
        .sheet(isPresented: $isShowingPaywall) {
            PaywallSheet(store: subscriptions)
        }
    }

    // MARK: - Cards

    /// The first month, by what is known of it.
    private var firstMonthCard: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(firstMonthTitle)
                .font(.title3.bold())
                .foregroundStyle(Theme.textPrimary)
                .accessibilityAddTraits(.isHeader)
            Text(firstMonthBody)
                .foregroundStyle(Theme.textPrimary)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .themeCardPanel()
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("welcome-first-month")
    }

    private var firstMonthTitle: LocalizedStringKey {
        switch model.content {
        case .unknown:
            return L10n.welcomeFirstMonthTitle
        case .trial:
            return L10n.welcomeTrialTitle
        case .afterTrial:
            return L10n.welcomeAfterTrialTitle
        case .subscribed:
            return L10n.welcomeSubscribedTitle
        }
    }

    private var firstMonthBody: LocalizedStringKey {
        switch model.content {
        case .unknown:
            return L10n.welcomeFirstMonthBody
        case .trial:
            return L10n.welcomeTrialBody
        case .afterTrial:
            return L10n.welcomeAfterTrialBody
        case .subscribed:
            return L10n.welcomeSubscribedBody
        }
    }

    /// The two ways to use the app: free, and the subscription.
    private var waysCard: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(waysTitle)
                .font(.headline)
                .foregroundStyle(Theme.textPrimary)
                .accessibilityAddTraits(.isHeader)
            way(title: L10n.welcomeFreeTitle, text: L10n.welcomeFreeBody, icon: Theme.Icon.bean)
            way(title: L10n.welcomeSubscriptionTitle, text: L10n.welcomeSubscriptionBody, icon: Theme.Icon.group)
            Text(L10n.paywallCoverage)
                .font(.footnote)
                .secondaryText()
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .themeCardPanel()
    }

    private var waysTitle: LocalizedStringKey {
        switch model.content {
        case .unknown, .trial:
            return L10n.welcomeAfterwardsTitle
        case .afterTrial, .subscribed:
            return L10n.welcomeWaysTitle
        }
    }

    private func way(title: LocalizedStringKey, text: LocalizedStringKey, icon: Theme.Icon) -> some View {
        Label {
            VStack(alignment: .leading, spacing: 2) {
                Text(title)
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(Theme.textPrimary)
                Text(text)
                    .font(.subheadline)
                    .foregroundStyle(Theme.textPrimary)
            }
        } icon: {
            ThemeIcon(.art(icon), family: .row)
        }
        .accessibilityElement(children: .combine)
    }

    /// Whether the last card has anything in it: a subscribed person without a video gets no empty card.
    private var hasActions: Bool {
        model.content != .subscribed || videoURL != nil
    }

    /// View plans, and the video while there is one.
    private var actionsCard: some View {
        VStack(alignment: .leading, spacing: 12) {
            if model.content != .subscribed {
                Button {
                    isShowingPaywall = true
                } label: {
                    Text(L10n.trialBannerViewPlans)
                        .frame(maxWidth: .infinity)
                        .minimumTapTarget()
                }
                .buttonStyle(.borderedProminent)
                .accessibilityHint(Text(L10n.trialBannerViewPlansHint))
                .accessibilityIdentifier("welcome-view-plans")
            }
            if let videoURL {
                ExplainerVideoButton(url: videoURL, identifier: "welcome-video")
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .themeCardPanel()
    }
}

/// "Watch how it works": opens the explainer video in the browser (no player, invariant 7). Used by the welcome and as
/// a row in Settings.
struct ExplainerVideoButton: View {
    let url: URL
    let identifier: String

    var body: some View {
        Link(destination: url) {
            Label {
                Text(L10n.welcomeWatchVideo)
                    .foregroundStyle(Theme.textPrimary)
                    .multilineTextAlignment(.leading)
            } icon: {
                ThemeIcon(.art(.play), family: .row)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .minimumTapTarget()
            .contentShape(Rectangle())
        }
        .accessibilityHint(Text(L10n.welcomeWatchVideoHint))
        .accessibilityIdentifier(identifier)
    }
}
