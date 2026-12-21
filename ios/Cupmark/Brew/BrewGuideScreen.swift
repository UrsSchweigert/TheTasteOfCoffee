import SwiftUI

/// What the brew form hands to "Help me brew": the guide's model, the tutorial content it shows and the method's name.
/// One value per opening, so a second opening starts a new guide.
struct BrewGuideLaunch: Identifiable {
    let id = UUID()
    let guide: BrewGuideModel
    let tutorial: TutorialModel
    let methodName: String
}

/// "Help me brew" (ADR 0078 addendum of 2026-12-20, M15-T43): the guided brew, one step at a time.
///
/// Each step shows its picture (as the tutorial does) and, when the coach has worded it, the coach's text with the label
/// "Written by AI. It can be wrong." (VoiceOver reads the label first). On any failure the step shows its fixed tutorial
/// text, with no error sentence; a safety step shows its fixed text as well. Back, Next step and Done are at least 44 pt
/// and never wait for the coach. The credits left show as on the card. The first use shows the consent sheet. There is no
/// text field here (the question field is M15-T48). Nothing is saved or synced; the brew is saved the same way after Done.
///
/// Text never sits straight on the marble: the method's name is on a plate, the step on a card, the counter and the buttons
/// on a solid strip. At the accessibility text sizes the name, the counter and the buttons scroll with the card.
/// Identifiers: `guide-method`, `guide-step-count`, `guide-credits`, `guide-back`, `guide-next`, `guide-done`,
/// `guide-coach-text`, `tutorial-step-text`, `tutorial-picture`.
struct BrewGuideScreen: View {
    let launch: BrewGuideLaunch
    @Environment(\.apiClient) private var apiClient
    @Environment(\.dismiss) private var dismiss
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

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
                ScrollView {
                    VStack(spacing: 16) {
                        if scrollsControls {
                            methodHeader
                        }
                        card
                        if scrollsControls {
                            strip
                                .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                        }
                    }
                    .padding()
                }
                .accessibilityIdentifier("guide-scroll")
                if !scrollsControls {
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
            CoachConsentSheet(
                title: L10n.brewGuideConsentTitle,
                message: L10n.brewGuideConsentMessage,
                agreeTitle: L10n.brewGuideConsentAgree,
                agree: { Task { await guide.agree() } },
                decline: { guide.decline() }
            )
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
        .onDisappear {
            guide.stop()
        }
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

    /// The counter, the credits and the buttons on a solid strip.
    private var strip: some View {
        VStack(spacing: 0) {
            progress
            controls
        }
        .frame(maxWidth: .infinity)
        .background(Theme.listBackground)
    }

    private var progress: some View {
        VStack(spacing: 4) {
            Text(verbatim: L10n.howToStepOf((guide.index + 1).formatted(), guide.stepCount.formatted()))
                .font(.footnote)
                .secondaryText()
                .accessibilityIdentifier("guide-step-count")
            if let credits = guide.creditsLeft {
                Text(verbatim: CoachCreditsText.left(credits))
                    .font(.footnote)
                    .secondaryText()
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("guide-credits")
            }
        }
        .padding(.vertical, 8)
    }

    private var controls: some View {
        HStack {
            // Back is left out on the first step, not greyed out: a disabled control is faded and fails the contrast audit.
            if !guide.isFirst {
                Button {
                    move { guide.back() }
                } label: {
                    Text(L10n.brewGuideBack)
                        .frame(minWidth: 44, minHeight: 44)
                }
                .accessibilityIdentifier("guide-back")
            }
            Spacer()
            if guide.isLast {
                Button {
                    guide.done()
                    dismiss()
                } label: {
                    Text(L10n.brewGuideDone)
                        .frame(minWidth: 44, minHeight: 44)
                }
                .buttonStyle(.prominent)
                .accessibilityIdentifier("guide-done")
            } else {
                Button {
                    move { guide.next() }
                } label: {
                    Text(L10n.brewGuideNext)
                        .frame(minWidth: 44, minHeight: 44)
                }
                // The app's filled style writes OnAccent on the accent (ADR 0032).
                .buttonStyle(.prominent)
                .accessibilityIdentifier("guide-next")
            }
        }
        .padding(.horizontal)
        .padding(.bottom, 12)
    }

    /// Moves the step, animated unless the person has Reduce Motion on.
    private func move(_ change: () -> Void) {
        withAnimation(reduceMotion ? nil : .easeInOut(duration: 0.25)) {
            change()
        }
    }
}
