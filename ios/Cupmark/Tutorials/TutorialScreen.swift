import SwiftUI

/// The step-by-step tutorial of one brew method (M10-T5, ADR 0082 as amended by ADR 0092), opened from the brew form.
///
/// One card per step: the step's text, and above it a picture: the method's hero on the first card, the step's own picture from the app bundle on the others (a step without one shows none). Swipe or Next moves on,
/// Back moves back, progress dots and "Step n of N" show where the person is, Close (between Back and Next) ends it. Nothing is
/// saved or counted here, and nothing is sent when it opens or the step changes. VoiceOver reads the step text; the picture is decorative. At large Dynamic Type the
/// picture gets smaller and the text wraps and scrolls. With Reduce Motion the card changes without an animation.
///
/// Text never sits straight on the marble: the method's name is on a plate, the step on a card, the counter and the
/// buttons on a solid strip. At the accessibility text sizes the name, the counter and the buttons scroll with the card
/// instead of staying fixed: a fixed strip would take a quarter of the screen there, and the long step text would run on
/// underneath it.
///
/// This is the one brew guide (ADR 0116): steps and pictures for everyone. With the coach (paid or trial, available) the
/// current card has the question block under it (`BrewCoachBlock`). The typed text lives in `question` only and is cleared
/// when the step changes, after Ask, on Close, in the background and when the screen closes. While the field has the
/// keyboard the strip is not pinned: there is no room for it and it would lie over Ask. It is back when the keyboard
/// closes (a drag down onto it, or its send key).
struct TutorialScreen: View {
    /// The tutorial shown: the shipped content, with the server's texts and photos merged in as they arrive (M10-T22, T23).
    @State private var model: TutorialModel
    @Environment(\.apiClient) private var apiClient
    /// The method's name as the vocabulary labels it in the person's language, shown above the steps.
    let methodName: String
    /// The coach's questions at a step; nil without a recipe to send. It shows nothing for a person without the coach.
    let coach: BrewGuideModel?
    /// The typed question of the step on screen (ADR 0109): in memory here only, cleared as the type says.
    @State private var question = BrewQuestionDraft()
    /// The question field has the keyboard.
    @FocusState private var isAsking: Bool
    /// The rating asked as the guide closes (ADR 0117).
    @State private var rating: CoachRatingModel?
    @Environment(\.scenePhase) private var scenePhase
    @State private var position: TutorialPosition
    @Environment(\.dismiss) private var dismiss
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    init(content: TutorialContent, methodName: String, language: VocabularyLanguage = .fallback, coach: BrewGuideModel? = nil) {
        self.coach = coach
        _model = State(initialValue: TutorialModel(content: content, language: language))
        self.methodName = methodName
        _position = State(initialValue: TutorialPosition(count: content.stepCount))
    }

    private var content: TutorialContent { model.content }

    /// The name, the counter and the buttons scroll with the card (the accessibility text sizes).
    private var scrollsControls: Bool { dynamicTypeSize.isAccessibilitySize }

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                if !scrollsControls {
                    methodHeader
                        .padding(.top, 8)
                }
                TabView(selection: pageSelection) {
                    ForEach(Array(content.steps.enumerated()), id: \.offset) { index, step in
                        page(step: step, at: index)
                            .tag(index)
                    }
                }
                .tabViewStyle(.page(indexDisplayMode: .never))
                .accessibilityIdentifier("tutorial-pager")
                if !scrollsControls && !isAsking {
                    strip(at: position.index)
                }
            }
            .marbleScreen()
            // The guide closes whatever was chosen. A "not helpful" dismissed before a send goes without a reason; after a
            // failed send, closing sends nothing.
            .sheet(item: $rating, onDismiss: { dismiss() }) { asked in
                CoachRatingSheet(model: asked)
                    .onDisappear { asked.sheetEnded() }
            }
            .navigationTitle(L10n.howToTitle)
            .navigationBarTitleDisplayMode(.inline)
        }
        .task {
            model.attach(client: apiClient)
            await model.start()
        }
        .task(id: position.index) {
            await model.loadPictures(around: position.index)
        }
        .sheet(isPresented: Binding(get: { coach?.isShowingConsent ?? false }, set: { shown in
            if !shown { coach?.decline() }
        })) {
            if let coach {
                BrewCoachConsent(coach: coach)
            }
        }
        .onAppear {
            coach?.show(step: position.index)
            coach?.start()
        }
        // A swipe and the buttons both end here.
        .onChange(of: position.index) { _, index in
            question.clear()
            isAsking = false
            coach?.show(step: index)
        }
        .onChange(of: coach?.offersQuestion ?? false) { _, offered in
            // The field is gone (a cap, a refusal): nothing typed stays behind.
            if !offered {
                question.clear()
                isAsking = false
            }
        }
        .onChange(of: scenePhase) { _, phase in
            Self.sceneChanged(to: phase, question: question)
        }
        .onDisappear {
            question.clear()
            coach?.stop()
        }
    }

    /// Leaving the foreground forgets the typed question and nothing else: the guide's model, with its answers and the
    /// step's memory, is not touched.
    static func sceneChanged(to phase: ScenePhase, question: BrewQuestionDraft) {
        if phase != .active {
            question.clear()
        }
    }

    private var pageSelection: Binding<Int> {
        Binding(get: { position.index }, set: { position.select($0) })
    }

    /// One page of the pager: the card, and at the accessibility sizes the name above it and the strip below it. The
    /// strip of a page that is not showing is hidden from VoiceOver and the UI tests, so its buttons are not found twice.
    private func page(step: TutorialStepSpec, at index: Int) -> some View {
        ScrollViewReader { proxy in
            ScrollView {
                VStack(spacing: 16) {
                if scrollsControls {
                    methodHeader
                }
                TutorialCard(
                    text: content.text(forStepAt: index, language: model.language) ?? .shipped(key: step.textKey),
                    picture: model.pictureSource(at: index),
                    remoteImage: { model.image(for: $0) },
                    maxPictureHeight: scrollsControls ? 120 : 260
                )
                // The question block belongs to the step on screen only.
                if let coach, index == position.index {
                    BrewCoachBlock(coach: coach, question: question, focus: $isAsking)
                }
                if scrollsControls {
                    strip(at: index)
                        .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                        .accessibilityHidden(index != position.index)
                }
            }
                .padding()
            }
            .scrollDismissesKeyboard(.interactively)
            // Once the keyboard is up (the room is final then), the field with Ask is brought just above it.
            .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardDidShowNotification)) { _ in
                guard isAsking, index == position.index else { return }
                withAnimation(reduceMotion ? nil : .easeInOut(duration: 0.25)) {
                    proxy.scrollTo(BrewCoachBlock.askAnchorID, anchor: .bottom)
                }
            }
        }
    }

    /// The method's name: cream on a plate, never straight on the marble (its light veins fail the contrast audit).
    private var methodHeader: some View {
        Text(verbatim: methodName)
            .font(.headline)
            .foregroundStyle(Theme.cream)
            .multilineTextAlignment(.center)
            .padding(.horizontal, 12)
            .padding(.vertical, 6)
            .marblePlate()
            .accessibilityIdentifier("tutorial-method")
    }

    /// The counter and the buttons on a solid strip: text drawn straight on the marble fails the contrast audit.
    private func strip(at index: Int) -> some View {
        VStack(spacing: 0) {
            progress(at: index)
            controls(at: index)
        }
        .frame(maxWidth: .infinity)
        .background(Theme.listBackground)
    }

    /// The step counter (read by VoiceOver) and the dots (hidden from it).
    private func progress(at index: Int) -> some View {
        VStack(spacing: 6) {
            let number = (index + 1).formatted()
            let total = content.stepCount.formatted()
            Text(verbatim: L10n.howToStepOf(number, total))
                .font(.footnote)
                .secondaryText()
                .accessibilityIdentifier("tutorial-step-count")
            HStack(spacing: 8) {
                ForEach(0..<content.stepCount, id: \.self) { dot in
                    Circle()
                        .frame(width: 8, height: 8)
                        .foregroundStyle(dot == index ? .primary : .tertiary)
                }
            }
            .accessibilityHidden(true)
        }
        .padding(.vertical, 8)
    }

    private func controls(at index: Int) -> some View {
        HStack {
            // Back is left out on the first step, not greyed out: a disabled control is faded and fails the contrast audit.
            if index > 0 {
                Button {
                    move { $0.back() }
                } label: {
                    Text(L10n.howToBack)
                        .frame(minHeight: 44)
                }
                .accessibilityIdentifier("tutorial-back")
            }
            Spacer()
            Button {
                close()
            } label: {
                Text(L10n.howToClose)
                    .frame(minHeight: 44)
            }
            .accessibilityIdentifier("tutorial-close")
            Spacer()
            if index < content.stepCount - 1 {
                Button {
                    move { $0.next() }
                } label: {
                    Text(L10n.howToNext)
                }
                // The app's filled style writes OnAccent on the accent (ADR 0032). The system's `.borderedProminent`
                // writes white, about 2:1 on the caramel accent, and failed the contrast audit.
                .buttonStyle(.prominent)
                .accessibilityIdentifier("tutorial-next")
            }
        }
        .padding(.horizontal)
        .padding(.bottom, 12)
    }

    /// Close: with an answer shown in this visit the coach is rated first, then the guide closes.
    private func close() {
        question.clear()
        isAsking = false
        if let asked = coach?.takeRating() {
            rating = asked
        } else {
            dismiss()
        }
    }

    /// Moves the card, animated unless the person has Reduce Motion on.
    private func move(_ change: (inout TutorialPosition) -> Void) {
        withAnimation(reduceMotion ? nil : .easeInOut(duration: 0.25)) {
            change(&position)
        }
    }
}

/// One step: a card with the picture (when the step has one) above the step's text. The page around it scrolls when the
/// text is long. The card is on `Surface`, as the onboarding's steps are: text drawn straight on the marble sits on its
/// light veins and failed the contrast audit.
///
struct TutorialCard: View {
    let text: TutorialStepText
    let picture: TutorialPictureSource?
    let remoteImage: (String) -> UIImage?
    let maxPictureHeight: CGFloat

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            if let picture, let image = pictureImage(picture) {
                image
                    .resizable()
                    .scaledToFit()
                    .frame(maxHeight: maxPictureHeight)
                    .frame(maxWidth: .infinity)
                    .clipShape(RoundedRectangle(cornerRadius: 12))
                    .accessibilityHidden(true)
                    .accessibilityIdentifier("tutorial-picture")
            }
            stepText
                .font(.title3)
                .foregroundStyle(Theme.textPrimary)
                .frame(maxWidth: .infinity, alignment: .leading)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityIdentifier("tutorial-step-text")
        }
        .themeCardPanel()
    }

    /// The step text: the shipped catalogue entry, or the server's text as plain text (never as markup or a key).
    private var stepText: Text {
        switch text {
        case .shipped(let key): Text(LocalizedStringKey(key))
        case .server(let value): Text(verbatim: value)
        }
    }

    private func pictureImage(_ source: TutorialPictureSource) -> Image? {
        switch source {
        case .asset(let name): Image(name)
        case .remote(let id): remoteImage(id).map { Image(uiImage: $0) }
        }
    }
}
