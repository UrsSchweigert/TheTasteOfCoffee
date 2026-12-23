import SwiftUI

/// What a person sees before Sign in with Apple while the lawyer preview is on (ADR 0112 point 1; docs/04, Onboarding):
/// onboarding page one, then the consent screen. The screen needs no account: "Continue" keeps the choice on this phone
/// (`PendingConsentStore`) and the sign-in screen follows; the account's gate puts the choice on the profile once it
/// exists, and the profile write sends it. Nothing is sent from here, and no sign-in request is made before the consent
/// screen is left. A person who closes the app on either page sees them again at the next start, because nothing is
/// kept before "Continue".
struct PreSignInConsentFlow: View {
    private enum Page {
        case intro
        case consent
    }

    let store: PendingConsentStore
    /// Called after the choice is kept: the sign-in screen is next.
    let onLeft: () -> Void
    @State private var page = Page.intro
    @State private var model = ConsentScreenModel()

    var body: some View {
        switch page {
        case .intro:
            introPage
        case .consent:
            ConsentScreen(model: model, step: (number: 2, count: 2)) {
                store.leave(with: model.choice)
                onLeft()
            }
        }
    }

    private var introPage: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                HStack(spacing: 12) {
                    ThemeBeanBadge()
                    Text(L10n.onboardingStep(1.formatted(), of: 2.formatted()))
                        .font(.subheadline)
                        .foregroundStyle(Theme.cream)
                        .padding(.horizontal, 12)
                        .padding(.vertical, 8)
                        .marblePlate()
                }
                VStack(alignment: .leading, spacing: 20) {
                    Text(L10n.onboardingLogTitle)
                        .themeTitle(.title2)
                        .fixedSize(horizontal: false, vertical: true)
                        .accessibilityAddTraits(.isHeader)
                    OnboardingLine(icon: Theme.Icon.cupShot, text: L10n.onboardingIntroLog, identifier: "onboarding-line-log")
                    OnboardingLine(icon: Theme.Icon.lock, text: L10n.onboardingIntroPrivate, identifier: "onboarding-line-private")
                    OnboardingLine(icon: Theme.Icon.cloudSlash, text: L10n.onboardingIntroOffline, identifier: "onboarding-line-offline")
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
            Button {
                page = .consent
            } label: {
                ThemePillLabel(kind: .amber, title: L10n.onboardingFinish)
            }
            .buttonStyle(.titlePill(.amber))
            .accessibilityIdentifier("onboarding-next")
            .padding()
            .background(Theme.listBackground)
        }
    }
}
