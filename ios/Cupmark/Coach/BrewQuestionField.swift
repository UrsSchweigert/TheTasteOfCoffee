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
    /// From this many characters on, the counter is spoken as a warning.
    static let nearLimit = 280

    private(set) var text = ""
    /// Counts every edit, also one the limit cut away to nothing, so the field is drawn again and shows the clipped text.
    private(set) var revision = 0

    /// The number of characters as the contract counts them: Unicode code points, not graphemes.
    var count: Int { text.unicodeScalars.count }
    var isEmpty: Bool { BrewGuideQuestionText.usable(text) == nil }
    var isNearLimit: Bool { count >= Self.nearLimit }
    var isAtLimit: Bool { count >= Self.maximumLength }

    /// Takes what the field now holds: control characters and line breaks are dropped (one line), and the text stops at
    /// the limit, cut after the last whole code point that fits.
    func replace(with newValue: String) {
        var kept = String.UnicodeScalarView()
        for scalar in newValue.unicodeScalars {
            guard kept.count < Self.maximumLength else { break }
            if scalar.properties.generalCategory == .control || scalar.value == 0x2028 || scalar.value == 0x2029
                || (0x202A...0x202E).contains(scalar.value) || (0x2066...0x2069).contains(scalar.value) {
                continue
            }
            kept.append(scalar)
        }
        let clipped = String(kept)
        if clipped != newValue {
            revision += 1
        }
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
    let ask: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            TextField(L10n.brewQuestionLabel, text: Binding(get: { _ = draft.revision; return draft.text }, set: { draft.replace(with: $0) }))
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled(true)
                .textContentType(.none)
                .submitLabel(.done)
                .lineLimit(1)
                .accessibilityLabel(Text(L10n.brewQuestionLabel))
                .accessibilityHint(Text(L10n.brewQuestionHint))
                .accessibilityIdentifier("guide-question")
                .padding(.horizontal, 12)
                .frame(minHeight: 44)
                .background(Theme.formBackground, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
            Text(L10n.brewQuestionHint)
                .font(.footnote)
                .secondaryText()
                .fixedSize(horizontal: false, vertical: true)
            HStack {
                Text(verbatim: L10n.brewQuestionCount(draft.count.formatted(), BrewQuestionDraft.maximumLength.formatted()))
                    .font(.footnote)
                    .secondaryText()
                    // Always readable; near the limit the draft also announces it (see `onChange` below).
                    .accessibilityIdentifier("guide-question-count")
                Spacer()
                Button(action: ask) {
                    Text(L10n.brewQuestionAsk)
                        .frame(minWidth: 44, minHeight: 44)
                }
                .buttonStyle(.prominent)
                .disabled(draft.isEmpty || !canAsk)
                .accessibilityHint(Text(L10n.brewQuestionAskHint))
                .accessibilityIdentifier("guide-question-ask")
            }
        }
        .onChange(of: draft.isAtLimit) { _, atLimit in
            if atLimit {
                UIAccessibility.post(notification: .announcement, argument: L10n.brewQuestionLimitReached)
            }
        }
    }
}
