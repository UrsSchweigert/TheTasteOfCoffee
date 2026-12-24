import SwiftUI

/// What stands under the card of the brew guide for a person with the coach (ADR 0116, ADR 0109): the row that opens the
/// AI terms while the person has not agreed, else the latest answer of the step under its label "Written by AI. It can be
/// wrong." (VoiceOver reads the label first) and the question field with the questions left at this step (ADR 0115: a
/// question and two follow-ups, then the field is gone) and the credits left. A person without the coach gets
/// nothing. Identifiers: `tutorial-coach-terms`, `guide-question-answer`, `guide-question`, `guide-question-count`,
/// `guide-question-ask`, `guide-questions-left`, `guide-credits`.
struct BrewCoachBlock: View {
    let coach: BrewGuideModel
    let question: BrewQuestionDraft
    let focus: FocusState<Bool>.Binding
    /// The field with Ask: what the screen brings above the keyboard. The lines under it are left out, or at the largest
    /// text sizes they would push the field off the top.
    static let askAnchorID = "brew-coach-ask"

    var body: some View {
        if coach.offersTerms {
            termsRow
        }
        if let answer = coach.questionAnswers[coach.index] {
            answerCard(answer)
        }
        if coach.offersQuestion {
            questionCard
        } else if let credits = coach.creditsLeft {
            // The questions of the step are used up: the credits left stay under the answer.
            creditsLine(credits)
                .frame(maxWidth: .infinity, alignment: .leading)
                .themeCardPanel()
        }
    }

    private func creditsLine(_ credits: Int) -> some View {
        Text(verbatim: CoachCreditsText.left(credits))
            .font(.footnote)
            .secondaryText()
            .fixedSize(horizontal: false, vertical: true)
            .accessibilityIdentifier("guide-credits")
    }

    private var termsRow: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(L10n.brewCoachTermsRow)
                .foregroundStyle(Theme.textPrimary)
                .fixedSize(horizontal: false, vertical: true)
            Button {
                coach.openTerms()
            } label: {
                Text(L10n.brewCoachTermsOpen)
                    .frame(minWidth: 44)
            }
            .buttonStyle(.prominent)
            .accessibilityHint(Text(L10n.brewCoachTermsOpenHint))
            .accessibilityIdentifier("tutorial-coach-terms")
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .themeCardPanel()
    }

    private func answerCard(_ answer: BrewGuideModel.QuestionAnswer) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            switch answer {
            case .text(let text):
                Text(L10n.coachAnswerLabel)
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(Theme.accent)
                Text(verbatim: text)
                    .font(.body)
                    .foregroundStyle(Theme.textPrimary)
                    .fixedSize(horizontal: false, vertical: true)
            case .notCoffee:
                Text(L10n.brewQuestionNotCoffee)
                    .font(.body)
                    .foregroundStyle(Theme.textPrimary)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("guide-question-answer")
        .themeCardPanel()
    }

    private var questionCard: some View {
        VStack(alignment: .leading, spacing: 8) {
            // The Ask button's state depends on the clock (the 10 second gap), so it is looked at once a second.
            TimelineView(.periodic(from: .now, by: 1)) { _ in
                BrewQuestionField(draft: question, canAsk: coach.canAskQuestion, focus: focus) {
                    send()
                }
            }
            .id(Self.askAnchorID)
            Text(verbatim: L10n.brewQuestionLeft(coach.questionsLeft.formatted()))
                .font(.footnote)
                .secondaryText()
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityIdentifier("guide-questions-left")
            if let credits = coach.creditsLeft {
                creditsLine(credits)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .themeCardPanel()
    }

    /// Sends the question and clears it at once: the guide keeps only the answer. The keyboard closes, so the answer and
    /// the buttons are in view.
    private func send() {
        guard let text = question.take(), coach.askQuestion(text) else { return }
        question.clear()
        focus.wrappedValue = false
    }
}

/// The sheet the terms row opens: the AI usage terms (ADR 0114), or with the build switch off the older consent sheet.
struct BrewCoachConsent: View {
    let coach: BrewGuideModel

    var body: some View {
        if coach.usesTermsSheet {
            AITermsSheet(mode: .ask, agree: { Task { await coach.agree() } }, close: { coach.decline() })
        } else {
            CoachConsentSheet(
                title: L10n.brewGuideConsentTitle,
                message: L10n.brewGuideConsentMessage,
                agreeTitle: L10n.brewGuideConsentAgree,
                agree: { Task { await coach.agree() } },
                decline: { coach.decline() }
            )
        }
    }
}
