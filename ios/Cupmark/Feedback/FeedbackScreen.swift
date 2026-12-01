import SwiftUI

/// Settings, then Send Feedback (M4-T27, ADR 0043). Kept out of `Settings/`, like
/// `AccountDeletionDestination`: it reads the API client from the environment, so no settings
/// file touches the API. Without a client (no configured stage) it shows the not-configured view.
struct FeedbackDestination: View {
    let vocabulary: VocabularyStore
    let language: VocabularyLanguage
    @Environment(\.apiClient) private var client: APIClient?

    var body: some View {
        if let client {
            FeedbackScreen(model: FeedbackModel(sender: client), vocabulary: vocabulary, language: language)
        } else {
            NotConfiguredView()
        }
    }
}

/// The feedback screen: the one place in the app that takes typed text besides the note editor
/// (the allowance in `scripts/check-no-free-text.sh`, ADR 0043). One `TextEditor`, the limit of
/// 1,000 characters with a visible counter, a topic pick list and an optional satisfaction pick
/// list, both from vocabulary v5, and a Send button.
///
/// - The notice says not to write personal data, and the statement says the operator reads the
///   message and that it is stored with the account and shown to nobody else.
/// - Send is off for an empty message and for one over the limit (never cut). A success, the
///   daily limit (429) and an offline send each have their own message; the text is cleared only
///   after a success. An offline send is refused: nothing is queued or kept (no outbox, no store).
/// - Accessibility: every control 44 points or more, Dynamic Type, the counter reads "Characters,
///   12 of 1,000 characters", the result message takes VoiceOver focus, and the keyboard closes
///   with "Done" on its bar, by dragging the text down, on Send and when the screen is left.
/// - Nothing is logged.
///
/// Identifiers: `feedback-topic`, `feedback-satisfaction`, `feedback-message`, `feedback-counter`,
/// `feedback-too-long`, `feedback-send`, `feedback-status`, `feedback-keyboard-done`.
struct FeedbackScreen: View {
    @State private var model: FeedbackModel
    let vocabulary: VocabularyStore
    let language: VocabularyLanguage
    @FocusState private var isFocused: Bool
    @AccessibilityFocusState private var statusFocused: Bool
    @Environment(\.locale) private var locale

    init(model: FeedbackModel, vocabulary: VocabularyStore, language: VocabularyLanguage) {
        _model = State(initialValue: model)
        self.vocabulary = vocabulary
        self.language = language
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                notice
                topicPicker
                satisfactionPicker
                editor
                counter
                statusMessage
                sendButton
            }
            .themeCardPanel()
            .padding(16)
        }
        .scrollDismissesKeyboard(.interactively)
        .marbleScreen()
        .navigationTitle(Text(L10n.feedbackTitle))
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItemGroup(placement: .keyboard) {
                Spacer()
                Button {
                    isFocused = false
                } label: {
                    Text(L10n.feedbackKeyboardDone)
                        .minimumTapTarget()
                }
                .accessibilityIdentifier("feedback-keyboard-done")
            }
        }
        .onChange(of: model.status) { _, status in
            // The result is read out without a search for it.
            statusFocused = status != .editing && status != .sending
        }
        .onDisappear {
            isFocused = false
        }
    }

    // MARK: - Parts

    private var notice: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(L10n.feedbackNotice)
                .font(.headline)
                .foregroundStyle(Theme.textPrimary)
                .accessibilityIdentifier("feedback-notice")
            Text(L10n.feedbackOperatorReads)
                .font(.subheadline)
                .secondaryText()
                .accessibilityIdentifier("feedback-operator-reads")
        }
    }

    private var topicPicker: some View {
        LabeledContent {
            topicMenu
        } label: {
            // The menu below carries the label for VoiceOver, so it is not read twice.
            Text(L10n.feedbackTopicLabel)
                .accessibilityHidden(true)
        }
        .frame(minHeight: 44)
    }

    private var topicMenu: some View {
        Picker(selection: $model.topic) {
            ForEach(Vocabulary.FeedbackTopic.allCases) { topic in
                Text(verbatim: VocabularyLabels.label(for: topic, in: vocabulary, language: language))
                    .tag(topic)
            }
        } label: {
            Text(L10n.feedbackTopicLabel)
        }
        .labelsHidden()
        .pickerStyle(.menu)
        .disabled(model.isSending)
        .accessibilityLabel(Text(L10n.feedbackTopicLabel))
        .accessibilityIdentifier("feedback-topic")
    }

    private var satisfactionPicker: some View {
        LabeledContent {
            satisfactionMenu
        } label: {
            // The menu below carries the label for VoiceOver, so it is not read twice.
            Text(L10n.feedbackSatisfactionLabel)
                .accessibilityHidden(true)
        }
        .frame(minHeight: 44)
    }

    private var satisfactionMenu: some View {
        Picker(selection: $model.satisfaction) {
            Text(L10n.feedbackSatisfactionNone)
                .tag(nil as API.FeedbackSatisfaction?)
            ForEach(FeedbackModel.satisfactionValues, id: \.self) { value in
                Text(verbatim: satisfactionText(value))
                    .tag(value as API.FeedbackSatisfaction?)
            }
        } label: {
            Text(L10n.feedbackSatisfactionLabel)
        }
        .labelsHidden()
        .pickerStyle(.menu)
        .disabled(model.isSending)
        .accessibilityLabel(Text(L10n.feedbackSatisfactionLabel))
        .accessibilityIdentifier("feedback-satisfaction")
    }

    /// "3 of 5", read the same way by VoiceOver; the top comes from the vocabulary range.
    private func satisfactionText(_ value: Int) -> String {
        let top = Int(Vocabulary.Ranges.feedbackSatisfaction.maximum.rounded())
        return L10n.valueOfScale(value.formatted(.number.locale(locale)), of: top.formatted(.number.locale(locale)))
    }

    /// The one `TextEditor` of the feedback feature.
    private var editor: some View {
        TextEditor(text: Binding(
            get: { model.message },
            // Only the user's typing clears an old result; the clear after a send does not.
            set: { value in
                model.message = value
                model.messageChanged()
            }
        ))
        .privacySensitive()
        .focused($isFocused)
        .font(.body)
        .foregroundStyle(Theme.textPrimary)
        .scrollContentBackground(.hidden)
        .padding(8)
        .frame(minHeight: 200)
        .disabled(model.isSending)
        .overlay {
            RoundedRectangle(cornerRadius: 12, style: .continuous)
                .strokeBorder(Theme.accent, lineWidth: 1)
                .allowsHitTesting(false)
        }
        .accessibilityLabel(L10n.feedbackMessageLabel)
        .accessibilityIdentifier("feedback-message")
    }

    /// "123 / 1,000", in the error colour when over; VoiceOver reads label and value.
    private var counter: some View {
        let count = model.count.formatted(.number.locale(locale))
        let limit = model.limit.formatted(.number.locale(locale))
        return VStack(alignment: .leading, spacing: 4) {
            Text(L10n.feedbackCounter(count, limit))
                .font(.footnote.monospacedDigit())
                .foregroundStyle(model.overLimit > 0 ? Theme.errorText : Theme.textPrimary)
                .frame(maxWidth: .infinity, alignment: .trailing)
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(L10n.feedbackCounterLabel)
                .accessibilityValue(Text(L10n.feedbackCounterSpoken(count, limit)))
                .accessibilityIdentifier("feedback-counter")
            if model.overLimit > 0 {
                Text(L10n.feedbackTooLong(model.overLimit.formatted(.number.locale(locale))))
                    .font(.footnote)
                    .foregroundStyle(Theme.errorText)
                    .accessibilityIdentifier("feedback-too-long")
            }
        }
    }

    /// The result of the last send: success, the daily limit, offline or another failure.
    @ViewBuilder
    private var statusMessage: some View {
        switch model.status {
        case .editing, .sending:
            EmptyView()
        case .sent:
            Text(L10n.feedbackSent)
                .font(.body)
                .foregroundStyle(Theme.textPrimary)
                .frame(maxWidth: .infinity, alignment: .leading)
                .accessibilityFocused($statusFocused)
                .accessibilityIdentifier("feedback-status")
        case .dailyLimit(let seconds):
            errorLabel {
                VStack(alignment: .leading, spacing: 4) {
                    Text(L10n.feedbackLimit)
                    Text(L10n.feedbackLimitRetry(waitText(seconds)))
                }
            }
        case .tryLater:
            errorLabel { Text(L10n.feedbackTryLater) }
        case .offline:
            errorLabel { Text(L10n.feedbackOffline) }
        case .rejected:
            errorLabel { Text(L10n.feedbackRejected) }
        case .signInRequired:
            errorLabel {
                VStack(alignment: .leading, spacing: 8) {
                    Text(L10n.feedbackSignInRequired)
                    // Signs out like the scan flow's sign-in message; the typed text is lost with the screen.
                    SignInAgainButton()
                }
            }
        case .failed:
            errorLabel { Text(L10n.feedbackFailed) }
        }
    }

    private func errorLabel<Content: View>(@ViewBuilder _ content: () -> Content) -> some View {
        Label {
            content()
        } icon: {
            ThemeGlyph(Theme.Art.iconWarning)
                .accessibilityHidden(true)
        }
        .font(.footnote)
        .foregroundStyle(Theme.errorText)
        .frame(maxWidth: .infinity, alignment: .leading)
        // `contain`, not `combine`: the sign-in message holds a button of its own.
        .accessibilityElement(children: .contain)
        .accessibilityFocused($statusFocused)
        .accessibilityIdentifier("feedback-status")
    }

    /// "5 hours" or "20 minutes" in the device language.
    private func waitText(_ seconds: Int) -> String {
        FeedbackRules.retryWait(seconds: seconds).formatted(
            .units(allowed: [.hours, .minutes], width: .wide, maximumUnitCount: 1).locale(locale)
        )
    }

    private var sendButton: some View {
        Button {
            isFocused = false
            Task {
                await model.send()
            }
        } label: {
            ThemePillLabel(
                kind: .amber,
                title: model.isSending ? L10n.feedbackSending : L10n.feedbackSend,
                showsProgress: model.isSending
            )
        }
        .buttonStyle(.titlePill(.amber))
        .disabled(!model.canSend)
        .accessibilityIdentifier("feedback-send")
    }
}
