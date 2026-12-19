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
        _model = State(initialValue: OnboardingGateModel(store: store, usesSharingScreen: SharingAlwaysOn.live.isOn))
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
/// takes typed text. With the sharing rule built in (ADR 0102) the second page is the sharing explanation, with no
/// agree control; "Skip" on the first page goes on to it, and it has no "Skip".
struct OnboardingScreen: View {
    @Bindable var model: OnboardingModel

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
                        if model.page == .consent && model.usesSharingScreen {
                            InfoButton(
                                L10n.onboardingSharingMessage,
                                identifier: "info-onboarding-sharing",
                                subject: L10n.onboardingSharingTitle
                            )
                        } else if model.page == .consent {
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
            line(Theme.Icon.cupShot, L10n.onboardingIntroLog, identifier: "onboarding-line-log")
            line(Theme.Icon.lock, L10n.onboardingIntroPrivate, identifier: "onboarding-line-private")
            line(Theme.Icon.cloudSlash, L10n.onboardingIntroOffline, identifier: "onboarding-line-offline")
        case .consent where model.usesSharingScreen:
            line(Theme.Icon.group, L10n.onboardingSharingShortShared, identifier: "onboarding-line-shared")
            line(Theme.Icon.star, L10n.onboardingSharingShortSeen, identifier: "onboarding-line-seen")
            line(Theme.Icon.lock, L10n.onboardingSharingShortNever, identifier: "onboarding-line-never")
            Text(L10n.onboardingSharingSubscribersOff)
                .font(.footnote)
                .secondaryText()
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityIdentifier("onboarding-sharing-subscribers-off")
            ShelfStatisticsSwitch(isOn: $model.countsShelf, identifier: "onboarding-shelf-statistics")
            CoachReviewSwitch(isOn: $model.reviewsCoach, identifier: "onboarding-coach-review")
        case .consent:
            line(Theme.Icon.group, L10n.onboardingConsentShortShared, identifier: "onboarding-line-shared")
            line(Theme.Icon.star, L10n.onboardingConsentShortSeen, identifier: "onboarding-line-seen")
            line(Theme.Icon.lock, L10n.onboardingConsentShortNever, identifier: "onboarding-line-never")
            Toggle(isOn: $model.agrees) {
                Text(L10n.onboardingConsentAgree)
            }
            .tint(Theme.accent)
            .accessibilityIdentifier("onboarding-consent-agree")
            Text(L10n.onboardingConsentChangeLater)
                .font(.footnote)
                .secondaryText()
            ShelfStatisticsSwitch(isOn: $model.countsShelf, identifier: "onboarding-shelf-statistics")
            CoachReviewSwitch(isOn: $model.reviewsCoach, identifier: "onboarding-coach-review")
        }
    }

    /// One short line with its picture; the picture is decoration.
    private func line(_ icon: Theme.Icon, _ text: LocalizedStringKey, identifier: String) -> some View {
        HStack(alignment: .top, spacing: 12) {
            ThemeIcon(.art(icon), family: .row)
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
                    ThemeGlyph(Theme.Icon.warning)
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
            if model.showsSkip {
                Button {
                    model.skipTapped()
                } label: {
                    // The dark title pill (M2-T79b), at least 56 points high; it was a bare text button in
                    // the system's primary colour.
                    ThemePillLabel(kind: .dark, title: L10n.onboardingSkip)
                }
                .buttonStyle(.titlePill(.dark))
                // The old hint says the introduction ends; with the sharing screen it only goes on.
                .modifier(SkipHint(isShown: !model.usesSharingScreen))
                .accessibilityIdentifier("onboarding-skip")
            }
        }
        .padding()
        // A solid colour: the contrast audit measures against what shows through a material.
        .background(Theme.listBackground)
    }

    private func title(for page: OnboardingPage) -> LocalizedStringKey {
        switch page {
        case .intro: return L10n.onboardingLogTitle
        case .consent: return model.usesSharingScreen ? L10n.onboardingSharingTitle : L10n.onboardingConsentTitle
        }
    }
}

/// The hint of "Skip": the old one says the introduction ends, which is untrue where "Skip" only goes on.
private struct SkipHint: ViewModifier {
    let isShown: Bool

    @ViewBuilder
    func body(content: Content) -> some View {
        if isShown {
            content.accessibilityHint(Text(L10n.onboardingSkipHint))
        } else {
            content
        }
    }
}
