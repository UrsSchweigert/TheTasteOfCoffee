import Combine
import StoreKit
import SwiftUI

/// The subscription box of Settings (M4-T22, ADR 0046, docs/08 section 7): the state and
/// its date from the server's entitlement, "Manage subscription" (the system sheet, which is also
/// the way to cancel), Restore Purchases, and "View plans" while the user is not subscribed (trial,
/// free or ended), which opens the paywall sheet. Settings is a place the owner opens on purpose,
/// so the paywall may open here (ADR 0039); it never opens at launch, onboarding or in logging.
///
/// The last row opens the welcome (M14-T10, ADR 0074 d): the sheet that showed once after onboarding, with the same
/// content, for whoever wants to read again what the first month includes and what is free.
///
/// Identifiers: `settings-subscription-state`, `settings-subscription-date`,
/// `settings-subscription-plans`, `settings-subscription-manage`, `settings-subscription-restore`, `settings-subscription-result`,
/// `settings-welcome`.
struct SubscriptionSettingsSection: View {
    @Environment(\.entitlementProvider) private var provider
    @Environment(\.locale) private var locale
    @State private var model: SubscriptionRowModel
    @State private var isManaging = false
    @State private var isShowingPaywall = false
    /// The welcome's content for the row's sheet; no account, so it is never "due" and nothing is kept.
    @State private var welcome = WelcomeModel(account: nil)
    @State private var isWelcoming = false
    private let store: (any SubscriptionStore)?
    /// The heading of the group "Subscription" (M14-T22) and its identifier; nil for no heading.
    private let header: LocalizedStringKey?
    private let headerIdentifier: String

    init(store: (any SubscriptionStore)?, header: LocalizedStringKey? = nil, headerIdentifier: String = "") {
        self.header = header
        self.headerIdentifier = headerIdentifier
        self.store = store
        _model = State(initialValue: SubscriptionRowModel(store: store))
    }

    var body: some View {
        Section {
            LabeledContent {
                Text(stateText)
                    .foregroundStyle(Theme.textPrimary)
            } label: {
                Text(L10n.settingsSubscriptionState)
            }
            .minimumTapTarget()
            .accessibilityElement(children: .combine)
            .accessibilityIdentifier("settings-subscription-state")
            // On the first row only: a modifier on the section would run once per row.
            .task {
                await model.reload(using: provider)
            }
            .onReceive(NotificationCenter.default.publisher(for: ServerEntitlementProvider.didChangeNotification).receive(on: DispatchQueue.main)) { _ in
                Task {
                    await model.reload(using: provider)
                    // The open welcome follows the server's answer, as on the home screen.
                    if isWelcoming {
                        await welcome.reload(from: provider)
                    }
                }
            }
            if let line = dateText {
                line
                    .secondaryText()
                    .accessibilityIdentifier("settings-subscription-date")
            }
            if model.showsViewPlans {
                Button {
                    isShowingPaywall = true
                } label: {
                    Label {
                        Text(L10n.settingsSubscriptionPlans)
                    } icon: {
                        Image(systemName: "sparkles")
                            .foregroundStyle(Theme.accent)
                            .accessibilityHidden(true)
                    }
                    .foregroundStyle(Theme.textPrimary)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .minimumTapTarget()
                }
                .accessibilityHint(Text(L10n.settingsSubscriptionPlansHint))
                .accessibilityIdentifier("settings-subscription-plans")
                .sheet(isPresented: $isShowingPaywall) {
                    PaywallSheet(store: store)
                }
            }
            // The explanation of managing and cancelling sits at the end of this row (M2-T122).
            RowWithInfo(InfoSpec(L10n.settingsSubscriptionFooter, identifier: "info-settings-subscription-footer"), subject: L10n.settingsSubscriptionManage) {
                Button {
                    isManaging = true
                } label: {
                    Label {
                        Text(L10n.settingsSubscriptionManage)
                    } icon: {
                        Image(systemName: "creditcard")
                            .foregroundStyle(Theme.accent)
                            .accessibilityHidden(true)
                    }
                    .foregroundStyle(Theme.textPrimary)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .minimumTapTarget()
                }
                .ownTapInSharedRow()
                .accessibilityHint(Text(L10n.settingsSubscriptionManageHint))
                // The system's own sheet of the user's subscriptions, where one is changed or cancelled.
                .manageSubscriptionsSheet(isPresented: $isManaging)
                .accessibilityIdentifier("settings-subscription-manage")
            }
            Button {
                Task {
                    await model.restore()
                }
            } label: {
                Label {
                    Text(L10n.paywallRestore)
                } icon: {
                    Image(systemName: "arrow.clockwise")
                        .foregroundStyle(Theme.accent)
                        .accessibilityHidden(true)
                }
                .foregroundStyle(Theme.textPrimary)
                .frame(maxWidth: .infinity, alignment: .leading)
                .minimumTapTarget()
            }
            .disabled(!model.canRestore)
            .accessibilityIdentifier("settings-subscription-restore")
            if let result = model.restoreResult {
                Text(resultText(result))
                    .font(.footnote)
                    .foregroundStyle(result == .restored ? Theme.textPrimary : Theme.errorText)
                    .accessibilityIdentifier("settings-subscription-result")
            }
            welcomeRow
        } header: {
            if let header {
                ThemeFormHeader(title: header)
                    .accessibilityIdentifier(headerIdentifier)
            }
        }
        .cardRow()
    }

    /// The welcome again (M14-T10): the same sheet and content as once after onboarding.
    private var welcomeRow: some View {
        Button {
            isWelcoming = true
            Task {
                await welcome.reload(from: provider)
            }
        } label: {
            Label {
                Text(L10n.settingsWelcomeRow)
            } icon: {
                Image(systemName: "info.circle")
                    .foregroundStyle(Theme.accent)
                    .accessibilityHidden(true)
            }
            .foregroundStyle(Theme.textPrimary)
            .frame(maxWidth: .infinity, alignment: .leading)
            .minimumTapTarget()
        }
        .accessibilityHint(Text(L10n.settingsWelcomeRowHint))
        .accessibilityIdentifier("settings-welcome")
        .sheet(isPresented: $isWelcoming) {
            WelcomeScreen(model: welcome)
        }
    }

    private var stateText: LocalizedStringKey {
        switch model.content.state {
        case .trial: return L10n.settingsSubscriptionStateTrial
        case .subscribed: return L10n.settingsSubscriptionStateSubscribed
        case .expired: return L10n.settingsSubscriptionStateExpired
        case .free: return L10n.settingsSubscriptionStateFree
        }
    }

    private var dateText: Text? {
        switch model.content.dateLine {
        case .trialEnds(let day)?:
            return Text(verbatim: L10n.settingsSubscriptionTrialEnds(day.formatted(locale: locale)))
        case .subscribedUntil(let day)?:
            return Text(verbatim: L10n.settingsSubscriptionActiveUntil(day.formatted(locale: locale)))
        case .endedOn(let day)?:
            return Text(verbatim: L10n.settingsSubscriptionEndedOn(day.formatted(locale: locale)))
        case nil:
            return nil
        }
    }

    private func resultText(_ result: SubscriptionRowModel.RestoreResult) -> LocalizedStringKey {
        switch result {
        case .restored: return L10n.settingsSubscriptionRestored
        case .nothingToRestore: return L10n.paywallNoticeNothingToRestore
        case .notConfirmed: return L10n.paywallNoticeNotConfirmed
        case .refused: return L10n.paywallNoticeRefused
        case .failed: return L10n.paywallNoticeFailed
        }
    }
}
