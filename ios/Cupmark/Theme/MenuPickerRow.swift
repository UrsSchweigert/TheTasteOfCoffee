import SwiftUI

/// A pick list shown as one row (M2-T113): the title on the left, the picked value and a chevron on the right, and the
/// WHOLE row opens the menu. A plain `Picker(.menu)` reacts only to a tap on the value at its trailing end (about 34
/// points high on iOS 26 and 27), below the 44-point rule of docs/04; here the row is the label of a `Menu`, at least
/// 44 points high, with a content shape over its full width. Choices are the caller's `options` (tagged views), picked
/// by id; nothing is typed (invariant 1).
///
/// The identifier is the menu's; the row reads as one element "<title>, <picked value>" with the button trait.
struct MenuPickerRow<SelectionValue: Hashable, Options: View>: View {
    let title: LocalizedStringKey
    /// The text of the picked choice, in the label language (from the vocabulary or the catalogue).
    let valueText: Text
    let identifier: String
    @Binding var selection: SelectionValue
    @ViewBuilder let options: () -> Options
    @Environment(\.isEnabled) private var isEnabled

    var body: some View {
        Menu {
            Picker(selection: $selection) {
                options()
            } label: {
                Text(title)
            }
        } label: {
            HStack(spacing: 8) {
                Text(title)
                    .foregroundStyle(Theme.textPrimary)
                    .frame(maxWidth: .infinity, alignment: .leading)
                valueText
                    .foregroundStyle(Theme.textSecondary)
                    .multilineTextAlignment(.trailing)
                Image(systemName: "chevron.up.chevron.down")
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(Theme.textSecondary)
                    .accessibilityHidden(true)
            }
            .frame(maxWidth: .infinity, minHeight: 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .opacity(isEnabled ? 1 : 0.5)
        .accessibilityLabel(Text(title))
        .accessibilityValue(valueText)
        .accessibilityIdentifier(identifier)
    }
}
