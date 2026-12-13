import SwiftUI

/// The filter of "Roasters near you" (M14-T72, ADR 0097): the one input of the nearby screens where a person types. It
/// filters the rows already on the phone and is kept nowhere: a short single line, at most `NearMeListOptions.filterMaximumLength`
/// characters, no suggestions, no autocorrection, nothing sent. The screen clears it when it closes.
/// This is the only file of `ios/Cupmark/Nearby/` that holds a text field (`scripts/check-no-free-text.sh`).
struct NearMeSearchField: View {
    @Binding var text: String

    var body: some View {
        HStack(spacing: 8) {
            TextField(L10n.nearMeSearchLabel, text: $text)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled(true)
                .submitLabel(.done)
                .lineLimit(1)
                .accessibilityLabel(Text(L10n.nearMeSearchLabel))
                .accessibilityHint(Text(L10n.nearMeSearchHint))
                .accessibilityIdentifier("near-me-search")
                .onChange(of: text) { _, newValue in
                    let clipped = NearMeListOptions.clipped(newValue)
                    if clipped != newValue {
                        text = clipped
                    }
                }
            if !text.isEmpty {
                Button {
                    text = ""
                } label: {
                    ThemeGlyph(Theme.Icon.clear)
                        .secondaryText()
                        .frame(minWidth: 44, minHeight: 44)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(Text(L10n.nearMeSearchClear))
                .accessibilityIdentifier("near-me-search-clear")
            }
        }
    }
}
