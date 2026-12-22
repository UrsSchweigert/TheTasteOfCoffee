import SwiftUI
import Observation

/// The text of the one question a person types at a brew step in "Help me brew" (ADR 0109, the tenth exception to
/// invariant 1). It lives in memory in this object only, for as long as the step is on screen: the screen clears it when
/// the step changes, after Ask has sent it, when the app goes to the background and when the guide closes. It is never
/// stored, restored, logged, counted in analytics or exported, and it is not a property of the guide's model.
@MainActor
@Observable
final class BrewQuestionDraft {
    static let maximumLength = BrewGuideQuestionText.maximumLength
    /// From this many characters on, the counter is announced.
    static let nearLimit = 280

    /// Whether VoiceOver announces the counter after an edit to `count` characters: at 280, then at every tenth
    /// character and at the limit, so a person typing near the limit hears where they are without a call at each key.
    static func announces(count: Int) -> Bool {
        count >= nearLimit && (count == nearLimit || count % 10 == 0 || count == maximumLength)
    }

    private(set) var text = ""

    /// The number of characters as the contract counts them: Unicode code points, not graphemes.
    var count: Int { text.unicodeScalars.count }
    var isEmpty: Bool { BrewGuideQuestionText.usable(text) == nil }
    var isNearLimit: Bool { count >= Self.nearLimit }
    var isAtLimit: Bool { count >= Self.maximumLength }

    /// Takes what the field now holds: line breaks and tabs become a space (one line), the other code points the server
    /// refuses are dropped, and the text stops at the limit, cut after the last whole code point that fits.
    func replace(with newValue: String) {
        var kept = String.UnicodeScalarView()
        for scalar in newValue.unicodeScalars {
            guard kept.count < Self.maximumLength else { break }
            if scalar.properties.generalCategory == .control || scalar.value == 0x2028 || scalar.value == 0x2029 {
                // A pasted line break or tab becomes a space; the question stays one line.
                kept.append(" ")
            } else if !BrewGuideQuestionText.isRefused(scalar) {
                kept.append(scalar)
            }
        }
        let clipped = String(kept)
        if clipped != text {
            text = clipped
        }
    }

    func clear() {
        if !text.isEmpty {
            text = ""
        }
    }

    /// The text for one call, or nil when it does not fit. The caller clears the draft straight after sending.
    func take() -> String? { BrewGuideQuestionText.usable(text) }
}

/// The question field of a brew step: one single line, a counter "n of 300" that stops at 300, and an Ask button of at
/// least 44 pt that is off while the field is empty or a request cannot be sent. No suggestions, no autocorrection, no
/// autocapitalisation. The hint says before the person types that the text goes to the AI service and is not saved.
/// This is the only file of the app that holds this text field (`contracts/free-text-exceptions.json`, `brew_question`).
/// Identifiers: `guide-question`, `guide-question-count`, `guide-question-ask`.
struct BrewQuestionField: View {
    @Bindable var draft: BrewQuestionDraft
    /// The guide can send a question now (the gap, the cap and any request on its way are the guide's to say).
    let canAsk: Bool
    /// Set while the field has the keyboard; the screen makes room for the field and Ask.
    let focus: FocusState<Bool>.Binding
    let ask: () -> Void

    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    /// What the field shows. It mirrors the draft and goes through the draft's limit: an edit the limit cuts changes this
    /// text twice (to the typed text, then to the clipped one), so the field is drawn again with the clipped text.
    @State private var shown = ""

    private var submits: Bool { canAsk && !draft.isEmpty }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            // At the accessibility text sizes the long hint stands above the field: under it, it would push Ask behind
            // the keyboard.
            if dynamicTypeSize.isAccessibilitySize {
                hint
            }
            TextField(L10n.brewQuestionLabel, text: $shown)
                .focused(focus)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled(true)
                .privacySensitive()
                .submitLabel(.send)
                .onSubmit {
                    // The return key asks, with the same guards as the button.
                    if submits { ask() }
                }
                .lineLimit(1)
                .accessibilityLabel(Text(L10n.brewQuestionLabel))
                .accessibilityHint(Text(L10n.brewQuestionHint))
                .accessibilityIdentifier("guide-question")
                .padding(.horizontal, 12)
                .frame(minHeight: 44)
                .background(Theme.formBackground, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
            if !dynamicTypeSize.isAccessibilitySize {
                hint
            }
            if dynamicTypeSize.isAccessibilitySize {
                VStack(alignment: .leading, spacing: 8) {
                    counter
                    askButton
                }
            } else {
                HStack {
                    counter
                    Spacer()
                    askButton
                }
            }
        }
        .onAppear { shown = draft.text }
        .onChange(of: shown) { _, typed in
            draft.replace(with: typed)
            if draft.text != typed {
                shown = draft.text
            }
        }
        .onChange(of: draft.text) { _, text in
            if shown != text {
                shown = text
            }
        }
        .onChange(of: draft.count) { _, count in
            guard BrewQuestionDraft.announces(count: count) else { return }
            // The counter is read out from 280 characters on; at the limit the announcement says so.
            let spoken = count >= BrewQuestionDraft.maximumLength
                ? L10n.brewQuestionLimitReached
                : L10n.brewQuestionCount(count.formatted(), BrewQuestionDraft.maximumLength.formatted())
            UIAccessibility.post(notification: .announcement, argument: spoken)
        }
    }

    private var hint: some View {
        Text(L10n.brewQuestionHint)
            .font(.footnote)
            .secondaryText()
            .fixedSize(horizontal: false, vertical: true)
    }

    private var counter: some View {
        Text(verbatim: L10n.brewQuestionCount(draft.count.formatted(), BrewQuestionDraft.maximumLength.formatted()))
            .font(.footnote)
            .secondaryText()
            .fixedSize(horizontal: false, vertical: true)
            .accessibilityIdentifier("guide-question-count")
    }

    private var askButton: some View {
        Button(action: ask) {
            Text(L10n.brewQuestionAsk)
                .frame(minWidth: 44)
        }
        .buttonStyle(.prominent)
        .disabled(!submits)
        .accessibilityHint(Text(L10n.brewQuestionAskHint))
        .accessibilityIdentifier("guide-question-ask")
    }
}
