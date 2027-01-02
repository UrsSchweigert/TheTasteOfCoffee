import SwiftUI

/// One numeric field of the brew form: a stepper with the title and the value (or "Not set"). A value is never cut or
/// wrapped: where title and value do not fit on one line, the value stands under the title. A row with a number sheet
/// clears its value there; a row without one has a clear button. The first tap on a field that is not set turns it on.
/// VoiceOver reads the title and the value ("Dose, 18.0 g"; a value without a unit on its scale, "Grind, 4.5 of 10"),
/// adjusts with swipes up and down (the stepper's adjustable action) and can clear a set value with an action. At
/// accessibility text sizes the title and the value stack. The clear button is at least 44 by 44 points.
struct BrewStepperRow: View {
    let title: LocalizedStringKey
    let clearLabel: LocalizedStringKey
    let valueText: String?
    /// VoiceOver's value; `valueText` when nil.
    var spokenValueText: String? = nil
    let onIncrement: @MainActor () -> Void
    let onDecrement: @MainActor () -> Void
    let onClear: @MainActor () -> Void
    /// Opens the number sheet: a tap on the title or the value, and a VoiceOver action. Nil: no sheet.
    var onChoose: (@MainActor () -> Void)? = nil
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        HStack(spacing: 12) {
            Stepper {
                titleAndValue
                    .contentShape(Rectangle())
                    .onTapGesture {
                        onChoose?()
                    }
            } onIncrement: {
                onIncrement()
            } onDecrement: {
                onDecrement()
            }
            .accessibilityLabel(Text(title))
            .accessibilityValue(accessibilityValue)
            .accessibilityActions {
                if let onChoose {
                    Button(L10n.brewNumberChoose) {
                        onChoose()
                    }
                }
                if valueText != nil {
                    Button(clearLabel) {
                        onClear()
                    }
                }
            }
            if onChoose == nil, valueText != nil {
                Button {
                    onClear()
                } label: {
                    ThemeGlyph(Theme.Icon.clear)
                        .secondaryText()
                        .minimumTapTarget()
                }
                .buttonStyle(.borderless)
                .accessibilityLabel(Text(clearLabel))
            }
        }
    }

    @ViewBuilder
    private var titleAndValue: some View {
        if dynamicTypeSize.isAccessibilitySize {
            stacked
        } else {
            ViewThatFits(in: .horizontal) {
                HStack(spacing: 8) {
                    Text(title)
                        .lineLimit(1)
                        .fixedSize()
                    Spacer(minLength: 0)
                    valueView
                        .fixedSize()
                }
                stacked
            }
        }
    }

    private var stacked: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(title)
            valueView
                .fixedSize()
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    /// The value as a pill (`BrewValuePill`); plain text where the row opens no sheet.
    @ViewBuilder
    private var valueView: some View {
        if onChoose != nil {
            BrewValuePill {
                valueContent
            }
        } else {
            valueContent
        }
    }

    @ViewBuilder
    private var valueContent: some View {
        if let valueText {
            Text(verbatim: valueText)
                .monospacedDigit()
                .foregroundStyle(Theme.textPrimary)
        } else {
            Text(L10n.lookupPickNotSet)
                .secondaryText()
        }
    }

    private var accessibilityValue: Text {
        if let text = spokenValueText ?? valueText {
            return Text(verbatim: text)
        }
        return Text(L10n.lookupPickNotSet)
    }
}
