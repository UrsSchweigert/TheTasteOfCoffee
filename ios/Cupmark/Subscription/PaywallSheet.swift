import StoreKit
import SwiftUI

/// The paywall (M4-T22, ADR 0039, ADR 0046 point 8, docs/08), a sheet that opens only from the
/// locked state of a paid feature (`UpgradeEntry`, the trial banner's "View plans"), never at
/// launch, never at onboarding and never in the logging flow.
///
/// It shows both plans with the price StoreKit gives (the app holds no price), what the
/// subscription pays for and what stays free, the renewal and cancellation terms, Restore
/// Purchases, "Manage subscription" (the system sheet, ADR 0046 point 8), the links to the terms
/// and the privacy policy, and "Not now". A purchase or a
/// restore goes through `SubscriptionStore`; the entitlement the API answers is what unlocks. No
/// event of the paywall is recorded or sent anywhere (docs/08).
///
/// Identifiers: `paywall`, `paywall-plan-annual`, `paywall-plan-monthly`, `paywall-restore`,
/// `paywall-manage`, `paywall-terms`, `paywall-privacy`, `paywall-not-now`, `paywall-notice`, `paywall-unavailable`.
struct PaywallSheet: View {
    @State private var model: PaywallModel
    /// The line of the locked teaser that opened the paywall (ADR 0093 point 6); nil when another entry opened it.
    private let teaser: String?
    /// The system's sheet of the user's subscriptions is open.
    @State private var isManaging = false
    @Environment(\.dismiss) private var dismiss
    @Environment(\.entitlementProvider) private var provider
    @Environment(\.legalLinks) private var links
    @Environment(\.locale) private var locale
    @Environment(\.apiClient) private var apiClient
    @Environment(\.coachService) private var coachService
    @Environment(\.sharingMode) private var sharingMode
    /// Whether the coach is named: only while its status says available (a paid person's phone reads it; a free person
    /// has none to read, so the coach is named only when an earlier read of this run said available).
    @State private var coachIsAvailable = CoachAvailability.shared.isAvailable

    init(store: (any SubscriptionStore)?, teaser: String? = nil) {
        self.teaser = teaser
        _model = State(initialValue: PaywallModel(store: store))
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    introCard
                    featuresCard
                    plansCard
                    if let notice = model.notice {
                        noticeLine(notice)
                    }
                    termsCard
                    linksCard
                }
                .padding(16)
            }
            .marbleScreen()
            .navigationTitle(Text(L10n.paywallTitle))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button {
                        dismiss()
                    } label: {
                        Text(L10n.paywallNotNow)
                            .minimumTapTarget()
                    }
                    .accessibilityIdentifier("paywall-not-now")
                }
            }
        }
        .accessibilityIdentifier("paywall")
        .task {
            await model.load(using: provider)
        }
        .task {
            await refreshCoachAvailability()
        }
        .onChange(of: model.isDone) { _, done in
            if done {
                dismiss()
            }
        }
    }

    /// A person with paid access asks the coach's status once; a free person asks nothing (the route is paid), and a
    /// failed read changes nothing.
    private func refreshCoachAvailability() async {
        guard let provider, await provider.current().canAddOrEditPaidContent(),
              let service = coachService ?? apiClient,
              let status = try? await service.coachStatus() else {
            return
        }
        CoachAvailability.shared.set(status.available)
        coachIsAvailable = status.available
    }

    // MARK: - Cards

    private var introCard: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(L10n.paywallIntroTitle)
                .font(.title3.bold())
                .foregroundStyle(Theme.textPrimary)
                .accessibilityAddTraits(.isHeader)
            if let teaser {
                Text(verbatim: teaser)
                    .foregroundStyle(Theme.textPrimary)
                    .accessibilityIdentifier("paywall-teaser")
            }
            situationLine
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(Theme.accent)
                .accessibilityIdentifier("paywall-situation")
            Text(L10n.paywallIntroBody)
                .foregroundStyle(Theme.textPrimary)
            Text(L10n.paywallCoverage)
                .font(.footnote)
                .secondaryText()
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .themeCardPanel()
    }

    /// The features the subscription includes: the personal ones first, the community ones after, then the editorial ones (ADR 0083 point b).
    /// No identifier on the card itself: one on a container replaces the identifiers of the groups inside it, and the
    /// UI test finds the two groups by theirs.
    private var featuresCard: some View {
        VStack(alignment: .leading, spacing: 12) {
            featureGroup(title: L10n.paywallFeaturesPersonal, features: PaywallFeatureList.shown(in: .personal, coachIsAvailable: coachIsAvailable), identifier: "paywall-features-personal")
            featureGroup(title: L10n.paywallFeaturesCommunity, features: PaywallFeatureList.shown(in: .community, coachIsAvailable: coachIsAvailable), identifier: "paywall-features-community")
            featureGroup(title: L10n.paywallFeaturesEditorial, features: PaywallFeatureList.shown(in: .editorial, coachIsAvailable: coachIsAvailable, localOnly: sharingMode.isLocalOnly), identifier: "paywall-features-editorial")
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .themeCardPanel()
    }

    @ViewBuilder
    private func featureGroup(title: LocalizedStringKey, features: [PaywallFeature], identifier: String) -> some View {
        if !features.isEmpty {
            VStack(alignment: .leading, spacing: 4) {
                Text(title)
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(Theme.accent)
                    .accessibilityAddTraits(.isHeader)
                ForEach(features, id: \.self) { feature in
                    if let name = feature.name {
                        Text(verbatim: name)
                            .foregroundStyle(Theme.textPrimary)
                    }
                }
            }
            .accessibilityElement(children: .combine)
            .accessibilityIdentifier(identifier)
        }
    }

    private var situationLine: Text {
        switch model.situation(today: API.CalendarDate.utcDay(of: Date())) {
        case .trial(let daysLeft?):
            return Text(verbatim: L10n.paywallSituationTrialDays(daysLeft.formatted(.number.locale(locale))))
        case .trial(nil):
            return Text(L10n.paywallSituationTrial)
        case .free:
            return Text(L10n.paywallSituationFree)
        case .subscribed:
            return Text(L10n.paywallSituationSubscribed)
        }
    }

    @ViewBuilder
    private var plansCard: some View {
        VStack(alignment: .leading, spacing: 12) {
            if model.isLoading {
                ProgressView()
                    .frame(maxWidth: .infinity)
                    .accessibilityLabel(Text(L10n.paywallLoading))
            } else if model.productsUnavailable {
                Text(L10n.paywallUnavailable)
                    .foregroundStyle(Theme.textPrimary)
                    .accessibilityIdentifier("paywall-unavailable")
            } else {
                ForEach(model.products) { product in
                    planRow(product)
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .themeCardPanel()
    }

    private func planRow(_ product: StoreProduct) -> some View {
        let annual = product.plan.isAnnual
        return VStack(alignment: .leading, spacing: 6) {
            // Apple's own name of the product, in the storefront's language.
            Text(verbatim: product.displayName)
                .font(.headline)
                .foregroundStyle(Theme.textPrimary)
            Text(verbatim: annual ? L10n.paywallRenewalYear(product.displayPrice) : L10n.paywallRenewalMonth(product.displayPrice))
                .font(.footnote)
                .secondaryText()
            Button {
                Task {
                    await model.buy(product)
                }
            } label: {
                // The price StoreKit gives is the most prominent text of the button (docs/08).
                Text(verbatim: annual ? L10n.paywallSubscribeYear(product.displayPrice) : L10n.paywallSubscribeMonth(product.displayPrice))
                    .font(.headline)
                    .foregroundStyle(TitlePillKind.amber.contentColour)
                    .multilineTextAlignment(.center)
                    .frame(maxWidth: .infinity)
            }
            .buttonStyle(.titlePill(.amber))
            .disabled(model.isWorking)
            .accessibilityIdentifier(annual ? "paywall-plan-annual" : "paywall-plan-monthly")
        }
    }

    private func noticeLine(_ notice: PaywallModel.Notice) -> some View {
        Label {
            Text(noticeText(notice))
        } icon: {
            ThemeGlyph(Theme.Icon.warning)
                .accessibilityHidden(true)
        }
        .font(.footnote)
        .foregroundStyle(Theme.errorText)
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityIdentifier("paywall-notice")
    }

    private func noticeText(_ notice: PaywallModel.Notice) -> LocalizedStringKey {
        switch notice {
        case .notConfirmed: return L10n.paywallNoticeNotConfirmed
        case .refused: return L10n.paywallNoticeRefused
        case .pending: return L10n.paywallNoticePending
        case .failed: return L10n.paywallNoticeFailed
        case .nothingToRestore: return L10n.paywallNoticeNothingToRestore
        }
    }

    private var termsCard: some View {
        Text(L10n.paywallTerms)
            .font(.footnote)
            .secondaryText()
            .frame(maxWidth: .infinity, alignment: .leading)
            .themeCardPanel()
            .accessibilityIdentifier("paywall-terms-text")
    }

    private var linksCard: some View {
        VStack(alignment: .leading, spacing: 4) {
            Button {
                Task {
                    await model.restore()
                }
            } label: {
                Text(L10n.paywallRestore)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .minimumTapTarget()
            }
            .disabled(model.isWorking || !model.canTransact)
            .accessibilityIdentifier("paywall-restore")
            // The system's own sheet, where a subscription is changed or cancelled (ADR 0046 point 8);
            // for a user without one it lists none.
            Button {
                isManaging = true
            } label: {
                Text(L10n.settingsSubscriptionManage)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .minimumTapTarget()
            }
            .accessibilityHint(Text(L10n.settingsSubscriptionManageHint))
            .manageSubscriptionsSheet(isPresented: $isManaging)
            .accessibilityIdentifier("paywall-manage")
            LegalLinkRow(title: L10n.paywallTermsLink, url: links.terms, identifier: "paywall-terms")
            LegalLinkRow(title: L10n.paywallPrivacyLink, url: links.privacy, identifier: "paywall-privacy")
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .themeCardPanel()
    }
}

/// A row that opens a page in the browser. Without a configured address (the page is not
/// published yet, M4-T29) it is a disabled row that says so, not a broken link.
private struct LegalLinkRow: View {
    let title: LocalizedStringKey
    let url: URL?
    let identifier: String

    var body: some View {
        if let url {
            Link(destination: url) {
                Text(title)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .minimumTapTarget()
            }
            .accessibilityIdentifier(identifier)
        } else {
            Button {} label: {
                Text(title)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .minimumTapTarget()
            }
            .disabled(true)
            .accessibilityHint(Text(L10n.paywallLinkUnavailable))
            .accessibilityIdentifier(identifier)
        }
    }
}
