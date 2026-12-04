import SwiftUI

/// The one text field of the person's own name and maker for a bag (M2-T128, ADR 0058), the third
/// and last exception to "no control accepts typed text": `scripts/check-no-free-text.sh` allows
/// a `TextField` in exactly this file of this directory. It is used while a bag that needs a name
/// is added (`BagNameSection`) and by the sheet of the bag screen (`BagNameSheet`).
///
/// The text is kept only in the local store and is never sent anywhere. One line, at most
/// `BagTextRules.maxCharacters` characters with a visible counter; a longer text is never cut,
/// the counter says so and nothing can be saved until it fits.
///
/// Identifiers: `<identifier>`, `<identifier>-counter`, `<identifier>-clear`.
struct BagNameField: View {
    /// What the field holds: its texts.
    struct Kind {
        let label: LocalizedStringKey
        let prompt: LocalizedStringKey
        let clear: LocalizedStringKey

        static var name: Kind { Kind(label: L10n.bagNameFieldLabel, prompt: L10n.bagNameFieldPrompt, clear: L10n.bagNameClear) }
        static var maker: Kind { Kind(label: L10n.bagMakerFieldLabel, prompt: L10n.bagMakerFieldPrompt, clear: L10n.bagMakerClear) }
    }

    @Binding var text: String
    var kind = Kind.name
    let identifier: String
    /// False where the value may be changed but not removed.
    var canClear = true
    /// True to take the keyboard when the field appears.
    var takesFocus = false
    @FocusState private var isFocused: Bool
    @Environment(\.locale) private var locale

    var body: some View {
        let count = BagTextRules.singleLine(text).count
        let isTooLong = count > BagTextRules.maxCharacters
        let counted = count.formatted(.number.locale(locale))
        let limit = BagTextRules.maxCharacters.formatted(.number.locale(locale))
        VStack(alignment: .leading, spacing: 4) {
            HStack(spacing: 4) {
                TextField(kind.prompt, text: $text)
                    .privacySensitive()
                    .focused($isFocused)
                    .textInputAutocapitalization(.words)
                    .submitLabel(.done)
                    .font(.body)
                    .foregroundStyle(Theme.textPrimary)
                    .frame(minHeight: 44)
                    .accessibilityLabel(Text(kind.label))
                    .accessibilityIdentifier(identifier)
                if canClear, !text.isEmpty {
                    Button {
                        text = ""
                    } label: {
                        ThemeGlyph(Theme.Art.iconClear)
                            .secondaryText()
                            .frame(minWidth: 44, minHeight: 44)
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(Text(kind.clear))
                    .accessibilityIdentifier("\(identifier)-clear")
                }
            }
            Text(verbatim: L10n.bagNameCounter(counted, limit))
                .font(.footnote.monospacedDigit())
                .foregroundStyle(isTooLong ? Theme.errorText : Theme.textSecondary)
                .frame(maxWidth: .infinity, alignment: .trailing)
                .accessibilityLabel(Text(L10n.bagNameCounterLabel))
                .accessibilityValue(Text(verbatim: L10n.bagNameCounterSpoken(counted, limit)))
                .accessibilityIdentifier("\(identifier)-counter")
            if isTooLong {
                Text(L10n.bagNameTooLong)
                    .font(.footnote)
                    .foregroundStyle(Theme.errorText)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("\(identifier)-too-long")
            }
        }
        .onAppear {
            if takesFocus {
                isFocused = true
            }
        }
    }
}
