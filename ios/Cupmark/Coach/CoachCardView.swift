import SwiftUI

/// The coach part of the "Next time" card (ADR 0078): one button, the credits left under it, and the answer or one plain
/// sentence under the rules. No text field and no follow-up. Identifiers: `coach-explain`, `coach-credits`,
/// `coach-answer`, `coach-not-coffee`, `coach-notice`.
struct CoachCardView: View {
    @Bindable var model: CoachCardModel
    /// The card of "Help me choose": the button and the consent speak of the order of the bags, not of a brew's changes.
    var isForShop = false

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            answer
            if model.showsButton {
                Button {
                    model.explainTapped()
                } label: {
                    ThemePillLabel(
                        kind: .dark,
                        title: model.isButtonDisabled ? L10n.coachLoading : (isForShop ? L10n.shopExplainButton : L10n.coachExplainButton),
                        showsProgress: model.isButtonDisabled
                    )
                }
                .buttonStyle(.titlePill(.dark))
                .disabled(model.isButtonDisabled)
                .accessibilityHint(Text(isForShop ? L10n.shopExplainHint : L10n.coachExplainHint))
                .accessibilityIdentifier("coach-explain")
            }
            if let notice = noticeText {
                notice
                    .font(.footnote)
                    .foregroundStyle(Theme.textPrimary)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .accessibilityIdentifier("coach-notice")
            }
            if model.hasDeclinedTerms {
                AITermsOffNote(identifier: "coach-terms-off-note")
            }
            if let credits = model.creditsLeft {
                Text(verbatim: CoachCreditsText.left(credits))
                    .font(.footnote)
                    .secondaryText()
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .accessibilityIdentifier("coach-credits")
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .sheet(isPresented: Binding(get: { model.isShowingConsent }, set: { shown in
            if !shown { model.decline() }
        })) {
            if model.usesTermsSheet {
                AITermsSheet(mode: .ask, agree: { model.agree() }, close: { model.decline() })
            } else {
                CoachConsentSheet(
                    agree: { model.agree() },
                    decline: { model.decline() }
                )
            }
        }
    }

    @ViewBuilder
    private var answer: some View {
        switch model.phase {
        case .answer(let text):
            // The label first, then the text: VoiceOver reads them in this order as one element.
            VStack(alignment: .leading, spacing: 4) {
                Text(L10n.coachAnswerLabel)
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(Theme.accent)
                Text(verbatim: text)
                    .foregroundStyle(Theme.textPrimary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityElement(children: .combine)
            .accessibilityIdentifier("coach-answer")
        case .notCoffee:
            Text(L10n.coachAnswerNotCoffee)
                .foregroundStyle(Theme.textPrimary)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
                .accessibilityIdentifier("coach-not-coffee")
        default:
            EmptyView()
        }
    }

    private var noticeText: Text? {
        guard case .notice(let notice) = model.phase else {
            return nil
        }
        switch notice {
        case .offline: return Text(L10n.coachNoticeOffline)
        case .busy: return Text(L10n.coachNoticeBusy)
        case .tryLater: return Text(L10n.coachNoticeTryLater)
        case .allowanceUsedUp: return Text(L10n.coachNoticeAllowanceUsedUp)
        case .notAvailable: return Text(L10n.coachNoticeNotAvailable)
        case .unusable: return Text(L10n.coachNoticeUnusable)
        }
    }
}

/// The credits as words: one catalogue string for exactly one credit and one for every other number, so the plural is
/// right in English and German.
enum CoachCreditsText {
    static func left(_ credits: Int, locale: Locale = .current, bundle: Bundle = .main) -> String {
        if credits == 1 {
            return L10n.coachCreditsLeftOne
        }
        return L10n.coachCreditsLeftOther(credits.formatted(.number.locale(locale)), bundle: bundle)
    }

    /// "N of M coaching credits left this month", the Settings row's line.
    static func left(_ credits: Int, of allowance: Int, locale: Locale = .current, bundle: Bundle = .main) -> String {
        L10n.coachSettingsCredits(
            credits.formatted(.number.locale(locale)),
            of: allowance.formatted(.number.locale(locale)),
            bundle: bundle
        )
    }
}

/// The consent sheet of the coach: what is sent, to whom and how to withdraw. "Agree and explain" asks once; "Not now"
/// sends and stores nothing. It is not a text field.
struct CoachConsentSheet: View {
    var title: LocalizedStringKey = L10n.coachConsentTitle
    var message: LocalizedStringKey = L10n.coachConsentMessage
    var agreeTitle = L10n.coachConsentAgree
    let agree: () -> Void
    let decline: () -> Void

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                Text(title)
                    .themeTitle(.title2)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityAddTraits(.isHeader)
                Text(message)
                    .foregroundStyle(Theme.textPrimary)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("coach-consent-message")
                Button {
                    agree()
                } label: {
                    ThemePillLabel(kind: .amber, title: agreeTitle)
                }
                .buttonStyle(.titlePill(.amber))
                .accessibilityIdentifier("coach-consent-agree")
                Button {
                    decline()
                } label: {
                    ThemePillLabel(kind: .dark, title: L10n.coachConsentDecline)
                }
                .buttonStyle(.titlePill(.dark))
                .accessibilityIdentifier("coach-consent-decline")
            }
            .padding(20)
        }
        .marbleScreen()
        .presentationDetents([.medium, .large])
        .accessibilityIdentifier("coach-consent")
    }
}
