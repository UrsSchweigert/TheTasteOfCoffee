import Combine
import SwiftUI

/// Shows onboarding before `content` (the shelf) while the account has no profile
/// (M2-T29, `OnboardingRules.decision`): at once when the server said 404 or could not be
/// reached, after `OnboardingRules.serverWait` when no pull has answered yet, never once a
/// profile exists here or on the server. Made per store (`ShelfRoot` keys it by the store).
struct OnboardingGate<Content: View>: View {
    let sync: SyncHost
    @State private var model: OnboardingGateModel
    private let content: Content

    init(store: AccountStore, sync: SyncHost, @ViewBuilder content: () -> Content) {
        self.sync = sync
        _model = State(initialValue: OnboardingGateModel(store: store))
        self.content = content()
    }

    var body: some View {
        Group {
            switch model.decision(server: sync.serverProfile) {
            case .done:
                content
            case .onboarding:
                OnboardingScreen(model: model.onboarding)
            case .checking:
                ProgressView()
                    .accessibilityLabel(Text(L10n.onboardingChecking))
                    .task {
                        // Never wait for the server forever: offline, onboarding shows anyway.
                        try? await Task.sleep(for: OnboardingRules.serverWait)
                        if !Task.isCancelled {
                            model.waitedLongEnough = true
                        }
                    }
            }
        }
        .onReceive(NotificationCenter.default.publisher(for: AccountStore.didSaveNotification, object: model.store)) { _ in
            // Onboarding's own save, or a pull that stored the server's profile.
            model.reload()
        }
    }
}

/// The onboarding pages (M2-T29, shortened by M14-T21): one intro page with three lines, then the consent as three short
/// lines (what is shared, who sees it, what is never shared), the full text one tap away behind the info icon, and an
/// explicit agree control, off by default (D1, ADR 0017). "Skip" on any page finishes with consent false. No control
/// takes typed text.
struct OnboardingScreen: View {
    @Bindable var model: OnboardingModel
    @ScaledMetric(relativeTo: .body) private var lineIconSide: CGFloat = 28

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                // The marble header: the bean glyph and the step, cream on a plate (M2-T56a).
                HStack(spacing: 12) {
                    ThemeBeanBadge()
                    Text(L10n.onboardingStep(model.stepNumber.formatted(), of: model.stepCount.formatted()))
                        .font(.subheadline)
                        .foregroundStyle(Theme.cream)
                        .padding(.horizontal, 12)
                        .padding(.vertical, 8)
                        .marblePlate()
                }
                // One card per step.
                VStack(alignment: .leading, spacing: 20) {
                    HStack(alignment: .center, spacing: 8) {
                        Text(title(for: model.page))
                            .themeTitle(.title2)
                            .fixedSize(horizontal: false, vertical: true)
                            .accessibilityAddTraits(.isHeader)
                        Spacer(minLength: 0)
                        if model.page == .consent {
                            InfoButton(
                                L10n.onboardingConsentMessage,
                                identifier: "info-onboarding-consent",
                                subject: L10n.onboardingConsentTitle,
                                more: [L10n.onboardingConsentNotShared]
                            )
                        }
                    }
                    pageBody
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .themeCardPanel()
            }
            .frame(maxWidth: ThemeBlockMetrics.readableWidth + 2 * ThemeBlockMetrics.screenPadding)
            .frame(maxWidth: .infinity)
            .padding()
        }
        .marbleScreen()
        .accessibilityIdentifier("onboarding")
        .safeAreaInset(edge: .bottom) {
            controls
        }
    }

    @ViewBuilder
    private var pageBody: some View {
        switch model.page {
        case .intro:
            line(Theme.Art.iconCupShot, L10n.onboardingIntroLog, identifier: "onboarding-line-log")
            line(Theme.Art.iconLock, L10n.onboardingIntroPrivate, identifier: "onboarding-line-private")
            line(Theme.Art.iconCloudSlash, L10n.onboardingIntroOffline, identifier: "onboarding-line-offline")
        case .consent:
            line(Theme.Art.iconGroup, L10n.onboardingConsentShortShared, identifier: "onboarding-line-shared")
            line(Theme.Art.iconStar, L10n.onboardingConsentShortSeen, identifier: "onboarding-line-seen")
            line(Theme.Art.iconLock, L10n.onboardingConsentShortNever, identifier: "onboarding-line-never")
            Toggle(isOn: $model.agrees) {
                Text(L10n.onboardingConsentAgree)
            }
            .tint(Theme.accent)
            .accessibilityIdentifier("onboarding-consent-agree")
            Text(L10n.onboardingConsentChangeLater)
                .font(.footnote)
                .secondaryText()
        }
    }

    /// One short line with its picture; the picture is decoration.
    private func line(_ icon: String, _ text: LocalizedStringKey, identifier: String) -> some View {
        HStack(alignment: .top, spacing: 12) {
            Image(decorative: icon)
                .renderingMode(.template)
                .resizable()
                .scaledToFit()
                .frame(width: lineIconSide, height: lineIconSide)
                .foregroundStyle(Theme.accent)
                .allowsHitTesting(false)
            Text(text)
                .foregroundStyle(Theme.textPrimary)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
                .accessibilityIdentifier(identifier)
        }
    }

    private var controls: some View {
        VStack(spacing: 12) {
            if model.saveFailed {
                Label {
                    Text(L10n.onboardingSaveFailed)
                } icon: {
                    ThemeGlyph(Theme.Art.iconWarning)
                        .accessibilityHidden(true)
                }
                .foregroundStyle(Theme.errorText)
            }
            Button {
                model.next()
            } label: {
                ThemePillLabel(kind: .amber, title: model.page.isLast ? L10n.onboardingContinue : L10n.onboardingFinish)
            }
            .buttonStyle(.titlePill(.amber))
            .accessibilityIdentifier(model.page.isLast ? "onboarding-finish" : "onboarding-next")
            Button {
                model.skip()
            } label: {
                // The dark title pill (M2-T79b), at least 56 points high; it was a bare text button in
                // the system's primary colour.
                ThemePillLabel(kind: .dark, title: L10n.onboardingSkip)
            }
            .buttonStyle(.titlePill(.dark))
            .accessibilityHint(Text(L10n.onboardingSkipHint))
            .accessibilityIdentifier("onboarding-skip")
        }
        .padding()
        // A solid colour: the contrast audit measures against what shows through a material.
        .background(Theme.listBackground)
    }

    private func title(for page: OnboardingPage) -> LocalizedStringKey {
        switch page {
        case .intro: return L10n.onboardingLogTitle
        case .consent: return L10n.onboardingConsentTitle
        }
    }
}
