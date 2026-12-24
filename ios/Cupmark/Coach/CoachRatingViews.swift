import SwiftUI

/// The row under an answer of the Explain card and of the shop help (ADR 0117): "Was the coach helpful?" with Helpful and
/// Not helpful, then what became of it. No pop-up; "Not helpful" opens the reason sheet. Identifiers: `rating-question`,
/// `rating-helpful`, `rating-not-helpful`, `rating-status`, `rating-retry`.
struct CoachRatingRow: View {
    let model: CoachRatingModel
    @State private var showsReason = false

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            if model.value == nil {
                Text(L10n.coachFeedbackQuestion)
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(Theme.textPrimary)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityAddTraits(.isHeader)
                    .accessibilityIdentifier("rating-question")
                CoachRatingChoices(helpful: { model.helpful() }, notHelpful: {
                    model.notHelpful()
                    showsReason = true
                })
            } else if !showsReason {
                CoachRatingStatus(model: model)
                if model.canRetry {
                    CoachRatingButton(title: L10n.coachFeedbackRetry, identifier: "rating-retry") { model.retry() }
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .sheet(isPresented: $showsReason, onDismiss: { model.sheetEnded() }) {
            CoachRatingSheet(model: model)
        }
    }
}

/// The sheet of a rating: at the end of How to brew first the question with Helpful, Not helpful and Not now; for Not
/// helpful the reason with Send and Skip. It closes by itself once the rating is sent; a failure is said in the sheet and
/// can be tried again. Dismissing it before a send is the same as Skip (or, before a choice, as Not now); after a failed
/// send it sends nothing. Identifiers:
/// `rating-send`, `rating-skip`, `rating-not-now`, `rating-close`, `rating-keyboard-done`.
struct CoachRatingSheet: View {
    let model: CoachRatingModel
    @Environment(\.dismiss) private var dismiss
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @FocusState private var isTyping: Bool

    /// The buttons stay at the bottom, above the keyboard. At the accessibility sizes there is no room for them there:
    /// Skip and Send of the reason stand in the top bar, the other buttons scroll with the content.
    private var pinsButtons: Bool { !dynamicTypeSize.isAccessibilitySize }

    var body: some View {
        NavigationStack {
            ScrollViewReader { proxy in
                ScrollView {
                    VStack(alignment: .leading, spacing: 16) {
                        content
                        if !pinsButtons && model.value != .notHelpful {
                            buttons
                        }
                    }
                    .themeCardPanel()
                    .padding(16)
                }
                .scrollDismissesKeyboard(.interactively)
                .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardDidShowNotification)) { _ in
                    guard isTyping, !pinsButtons else { return }
                    withAnimation(reduceMotion ? nil : .easeInOut(duration: 0.25)) {
                        proxy.scrollTo(CoachRatingReasonField.fieldID, anchor: .top)
                    }
                }
            }
            .safeAreaInset(edge: .bottom) {
                if pinsButtons {
                    buttons
                        .padding(.horizontal, 16)
                        .padding(.vertical, 8)
                        .background(Theme.listBackground)
                }
            }
            .marbleScreen()
            // The solid dark bar of the drawer, on which the bar buttons can be read.
            .drawerScreen()
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                if !pinsButtons && model.value == .notHelpful {
                    ToolbarItem(placement: .cancellationAction) {
                        Button(action: skip) {
                            Text(L10n.coachFeedbackSkip)
                                .minimumTapTarget()
                        }
                        .tint(Theme.accent)
                        .disabled(model.phase == .sending)
                        .accessibilityIdentifier("rating-skip")
                    }
                    .drawerBarButton()
                }
                // Send stands there once there is something to send: a greyed out bar button cannot be read.
                if !pinsButtons && model.value == .notHelpful && canSend {
                    ToolbarItem(placement: .confirmationAction) {
                        Button(action: send) {
                            Text(L10n.coachFeedbackSend)
                                .minimumTapTarget()
                        }
                        .tint(Theme.accent)
                        .accessibilityIdentifier("rating-send")
                    }
                    .drawerBarButton()
                }
                ToolbarItemGroup(placement: .keyboard) {
                    Spacer()
                    Button {
                        isTyping = false
                    } label: {
                        Text(L10n.feedbackKeyboardDone)
                            .minimumTapTarget()
                    }
                    .accessibilityIdentifier("rating-keyboard-done")
                }
            }
        }
        .onChange(of: model.phase) { _, phase in
            switch phase {
            case .sent:
                dismiss()
            case .failed:
                isTyping = false
            default:
                break
            }
        }
        .onChange(of: scenePhase) { _, phase in
            model.draft.scenePhaseChanged(to: phase)
        }
    }

    private var canSend: Bool { model.phase != .sending && model.draft.usable != nil }

    private func skip() {
        isTyping = false
        model.skip()
    }

    private func send() {
        isTyping = false
        model.send()
    }

    @ViewBuilder
    private var content: some View {
        if model.value == nil {
            title(L10n.coachFeedbackQuestion)
        } else if model.value == .notHelpful {
            title(L10n.coachFeedbackReasonTitle)
            CoachRatingReasonField(draft: model.draft, focus: $isTyping)
            CoachRatingStatus(model: model)
        } else {
            title(L10n.coachFeedbackQuestion)
            CoachRatingStatus(model: model)
        }
    }

    private func title(_ key: LocalizedStringKey) -> some View {
        Text(key)
            .themeTitle(.title2)
            .fixedSize(horizontal: false, vertical: true)
            .accessibilityAddTraits(.isHeader)
    }

    @ViewBuilder
    private var buttons: some View {
        if model.value == nil {
            VStack(spacing: 12) {
                CoachRatingChoices(helpful: { model.helpful() }, notHelpful: { model.notHelpful() })
                CoachRatingButton(title: L10n.coachFeedbackNotNow, identifier: "rating-not-now") { dismiss() }
            }
        } else if model.value == .notHelpful {
            HStack(spacing: 12) {
                CoachRatingButton(title: L10n.coachFeedbackSkip, identifier: "rating-skip", action: skip)
                    .disabled(model.phase == .sending)
                CoachRatingButton(title: L10n.coachFeedbackSend, identifier: "rating-send", kind: .amber, action: send)
                    .disabled(!canSend)
            }
        } else {
            VStack(spacing: 12) {
                if model.canRetry {
                    CoachRatingButton(title: L10n.coachFeedbackRetry, identifier: "rating-retry", kind: .amber) { model.retry() }
                }
                CoachRatingButton(title: L10n.coachFeedbackClose, identifier: "rating-close") { dismiss() }
            }
        }
    }
}

/// Helpful and Not helpful, side by side, one under the other at the accessibility sizes.
struct CoachRatingChoices: View {
    let helpful: () -> Void
    let notHelpful: () -> Void
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        let layout = dynamicTypeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(spacing: 12))
            : AnyLayout(HStackLayout(spacing: 12))
        layout {
            CoachRatingButton(title: L10n.coachFeedbackHelpful, identifier: "rating-helpful", action: helpful)
            CoachRatingButton(title: L10n.coachFeedbackNotHelpful, identifier: "rating-not-helpful", action: notHelpful)
        }
    }
}

/// One button of the rating: the app's title pill, more than 44 points high.
struct CoachRatingButton: View {
    let title: LocalizedStringKey
    let identifier: String
    var kind: TitlePillKind = .dark
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            ThemePillLabel(kind: kind, title: title)
        }
        .buttonStyle(.titlePill(kind))
        .accessibilityIdentifier(identifier)
    }
}

/// What became of the rating, in one sentence: sending, thanks or why it was not sent.
struct CoachRatingStatus: View {
    let model: CoachRatingModel
    @AccessibilityFocusState private var isFocused: Bool

    var body: some View {
        if let key = CoachRatingStatus.key(for: model.phase) {
            Text(key)
                .font(.footnote)
                .foregroundStyle(Theme.textPrimary)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
                .accessibilityFocused($isFocused)
                .accessibilityIdentifier("rating-status")
                // The outcome is read out without a search for it.
                .task(id: model.phase) {
                    isFocused = model.phase != .sending
                }
        }
    }

    static func key(for phase: CoachRatingModel.Phase) -> LocalizedStringKey? {
        switch phase {
        case .asking, .reason: return nil
        case .sending: return L10n.coachFeedbackSending
        case .sent: return L10n.coachFeedbackSent
        case .failed(.offline): return L10n.coachFeedbackFailedOffline
        case .failed(.dailyLimit): return L10n.coachFeedbackFailedLimit
        case .failed(.other): return L10n.coachFeedbackFailedOther
        }
    }
}
