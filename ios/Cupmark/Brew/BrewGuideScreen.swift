import SwiftUI

/// What the brew form hands to "Help me brew": the guide's model, the tutorial content it shows and the method's name.
/// One value per opening, so a second opening starts a new guide.
struct BrewGuideLaunch: Identifiable {
    let id = UUID()
    let guide: BrewGuideModel
    let tutorial: TutorialModel
    let methodName: String
}

/// "Help me brew" (ADR 0078 addendum of 2026-12-20): the guided brew, one step at a time.
///
/// Each step shows its picture (as the tutorial does) and, when the coach has worded it, the coach's text with the label
/// "Written by AI. It can be wrong." (VoiceOver reads the label first). On any failure the step shows its fixed tutorial
/// text, with no error sentence; a safety step shows its fixed text as well. Back, Next step and Done are at least 44 pt
/// and never wait for the coach. The credits left show as on the card. The first use shows the consent sheet. The question
/// field (ADR 0109) is `BrewQuestionField`; its text is cleared when the step changes, after Ask, on Done, in the
/// background and when the screen closes. Nothing is saved or synced; the brew is saved the same way after Done.
///
/// Text never sits straight on the marble: the method's name is on a plate, the step on a card, the counter and the buttons
/// on a solid strip. At the accessibility text sizes the name, the counter and the buttons scroll with the card.
/// While the question field has the keyboard, the strip is not pinned: there is no room for it and it would lie over Ask.
/// It is back when the keyboard closes (a drag down onto the keyboard, or its send key).
/// Identifiers: `guide-method`, `guide-step-count`, `guide-credits`, `guide-back`, `guide-next`, `guide-done`,
/// `guide-coach-text`, `tutorial-step-text`, `tutorial-picture`.
struct BrewGuideScreen: View {
    let launch: BrewGuideLaunch
    @Environment(\.apiClient) private var apiClient
    @Environment(\.dismiss) private var dismiss
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @Environment(\.scenePhase) private var scenePhase
    /// The typed question of the step on screen (ADR 0109): in memory here only, cleared as the type says.
    @State private var question = BrewQuestionDraft()
    /// The question field has the keyboard. False again when the field goes away or the keyboard closes.
    @FocusState private var isAsking: Bool
    private static let questionBlockID = "guide-question-block"

    private var guide: BrewGuideModel { launch.guide }
    private var tutorial: TutorialModel { launch.tutorial }

    /// The name, the counter and the buttons scroll with the card (the accessibility text sizes).
    private var scrollsControls: Bool { dynamicTypeSize.isAccessibilitySize }

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                if !scrollsControls {
                    methodHeader
                        .padding(.top, 8)
                }
                ScrollViewReader { proxy in
                    ScrollView {
                        VStack(spacing: 16) {
                            if scrollsControls {
                                methodHeader
                            }
                            card
                            if guide.hasDeclinedTerms {
                                AITermsOffNote(identifier: "guide-terms-off-note")
                                    .themeCardPanel()
                            }
                            questionBlock
                                .id(Self.questionBlockID)
                            if scrollsControls {
                                strip
                                    .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                            }
                        }
                        .padding()
                    }
                    .accessibilityIdentifier("guide-scroll")
                    .scrollDismissesKeyboard(.interactively)
                    // Once the keyboard is up (the room is final then), the end of the question block, with Ask, is
                    // brought just above it.
                    .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardDidShowNotification)) { _ in
                        guard isAsking else { return }
                        withAnimation(reduceMotion ? nil : .easeInOut(duration: 0.25)) {
                            proxy.scrollTo(Self.questionBlockID, anchor: .bottom)
                        }
                    }
                }
            }
            // The strip is an inset of the screen, not a row of the stack: the scroll content takes the room above it.
            .safeAreaInset(edge: .bottom, spacing: 0) {
                if !scrollsControls && !isAsking {
                    strip
                }
            }
            .marbleScreen()
            .navigationTitle(L10n.brewGuideTitle)
            .navigationBarTitleDisplayMode(.inline)
        }
        .sheet(isPresented: Binding(get: { guide.isShowingConsent }, set: { shown in
            if !shown { guide.decline() }
        })) {
            if guide.usesTermsSheet {
                AITermsSheet(mode: .ask, agree: { Task { await guide.agree() } }, close: { guide.decline() })
            } else {
                CoachConsentSheet(
                    title: L10n.brewGuideConsentTitle,
                    message: L10n.brewGuideConsentMessage,
                    agreeTitle: L10n.brewGuideConsentAgree,
                    agree: { Task { await guide.agree() } },
                    decline: { guide.decline() }
                )
            }
        }
        .task {
            tutorial.attach(client: apiClient)
            await tutorial.start(at: guide.index)
        }
        .task(id: guide.index) {
            await tutorial.loadPictures(around: guide.index)
        }
        .onAppear {
            guide.start()
        }
        .onChange(of: guide.index) {
            question.clear()
        }
        .onChange(of: guide.offersQuestion) { _, offered in
            // The field is gone (no answer to the terms, a cap, a refusal): nothing typed stays behind.
            if !offered {
                question.clear()
            }
        }
        .onChange(of: scenePhase) { _, phase in
            if phase != .active {
                question.clear()
            }
        }
        .onDisappear {
            question.clear()
            guide.stop()
        }
    }

    /// The step's answer to the typed question, or the field while this step may still ask one.
    @ViewBuilder
    private var questionBlock: some View {
        if let answer = guide.questionAnswers[guide.index] {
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
        } else if guide.offersQuestion {
            // The Ask button's state depends on the clock (the 10 second gap), so it is looked at once a second.
            TimelineView(.periodic(from: .now, by: 1)) { _ in
                BrewQuestionField(draft: question, canAsk: guide.canAskQuestion, focus: $isAsking) {
                    sendQuestion()
                }
            }
            .themeCardPanel()
        }
    }

    /// Sends the question and clears it at once: the guide keeps only the answer.
    private func sendQuestion() {
        guard let text = question.take() else { return }
        guide.askQuestion(text)
        question.clear()
    }

    private var card: some View {
        let display = guide.currentDisplay
        let index = guide.index
        let text = tutorial.content.text(forStepAt: index, language: tutorial.language)
            ?? .shipped(key: guide.currentStep?.textKey ?? "")
        return TutorialCard(
            text: text,
            picture: tutorial.pictureSource(at: index),
            remoteImage: { tutorial.image(for: $0) },
            maxPictureHeight: scrollsControls ? 120 : 260,
            coachText: display.coachText,
            showsText: display.showsFixedText
        )
        .id(index)
    }

    /// The method's name: cream on a plate, never straight on the marble (its light veins fail the contrast audit).
    private var methodHeader: some View {
        Text(verbatim: launch.methodName)
            .font(.headline)
            .foregroundStyle(Theme.cream)
            .multilineTextAlignment(.center)
            .padding(.horizontal, 12)
            .padding(.vertical, 6)
            .marblePlate()
            .accessibilityIdentifier("guide-method")
    }

    /// The buttons, the counter and the credits on a low solid strip: one row, stacked at the accessibility text sizes.
    private var strip: some View {
        Group {
            if scrollsControls {
                VStack(spacing: 8) {
                    progress
                    backButton(keepsItsPlace: false)
                    forwardButton
                }
            } else {
                HStack(spacing: 8) {
                    backButton(keepsItsPlace: true)
                    progress
                        .frame(maxWidth: .infinity)
                    forwardButton
                }
            }
        }
        .padding(.horizontal)
        .padding(.vertical, 6)
        .frame(maxWidth: .infinity)
        .background(Theme.listBackground)
    }

    private var progress: some View {
        VStack(spacing: 2) {
            Text(verbatim: L10n.howToStepOf((guide.index + 1).formatted(), guide.stepCount.formatted()))
                .font(.footnote)
                .secondaryText()
                .multilineTextAlignment(.center)
                .accessibilityIdentifier("guide-step-count")
            if let credits = guide.creditsLeft {
                Text(verbatim: CoachCreditsText.left(credits))
                    .font(.caption2)
                    .secondaryText()
                    .multilineTextAlignment(.center)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("guide-credits")
            }
        }
    }

    /// Back is left out on the first step, not greyed out: a disabled control is faded and fails the contrast audit. In the
    /// one row its place is kept (hidden: not drawn, not tappable, not read), so the counter stays where it is.
    @ViewBuilder
    private func backButton(keepsItsPlace: Bool) -> some View {
        let button = Button {
            move { guide.back() }
        } label: {
            Text(L10n.brewGuideBack)
                .frame(minWidth: 44)
        }
        .buttonStyle(.compactAction)
        if !guide.isFirst {
            button
                .accessibilityIdentifier("guide-back")
        } else if keepsItsPlace {
            button
                .hidden()
        }
    }

    /// Next step, or Done on the last step: a small capsule, whose hit area is at least 44 pt high.
    @ViewBuilder
    private var forwardButton: some View {
        if guide.isLast {
            Button {
                question.clear()
                guide.done()
                dismiss()
            } label: {
                Text(L10n.brewGuideDone)
                    .frame(minWidth: 44)
            }
            .buttonStyle(.compactActionFilled)
            .accessibilityIdentifier("guide-done")
        } else {
            Button {
                move { guide.next() }
            } label: {
                Text(L10n.brewGuideNext)
                    .frame(minWidth: 44)
            }
            .buttonStyle(.compactActionFilled)
            .accessibilityIdentifier("guide-next")
        }
    }

    /// Moves the step, animated unless the person has Reduce Motion on.
    private func move(_ change: () -> Void) {
        withAnimation(reduceMotion ? nil : .easeInOut(duration: 0.25)) {
            change()
        }
    }
}
