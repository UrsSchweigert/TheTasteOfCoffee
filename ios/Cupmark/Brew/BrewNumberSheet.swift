import SwiftUI

/// What the number sheet is open for (M14-T15): one numeric field of the brew form and the title its row shows.
struct BrewNumberSheetRoute: Identifiable, Equatable {
    let field: BrewNumberField
    let title: LocalizedStringKey
    let clearLabel: LocalizedStringKey
    var id: String { String(describing: field) }

    static func == (left: BrewNumberSheetRoute, right: BrewNumberSheetRoute) -> Bool {
        left.field == right.field
    }
}

/// A tall sheet (M14-T46: the large detent, so the value, the chips and the wheel are in view together) to set a number of the brew form (M14-T15): chips of values that the published recipes of the method
/// use (for example 15, 18 and 20 g), and a wheel over the steps of the field's range. A chip or the wheel sets the
/// value at once; "Done" closes the sheet. A set value can be cleared here. The stepper of the row stays for fine changes.
/// Nothing is typed.
struct BrewNumberSheet: View {
    let field: BrewNumberField
    let title: LocalizedStringKey
    let chips: [Double]
    let onChange: @MainActor (Double) -> Void
    let clearLabel: LocalizedStringKey
    /// Clears the value; nil while the field is not set.
    let onClear: (@MainActor () -> Void)?
    @State private var selection: Double
    @Environment(\.dismiss) private var dismiss
    @Environment(\.locale) private var locale
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    init(field: BrewNumberField, title: LocalizedStringKey, start: Double, chips: [Double], onChange: @escaping @MainActor (Double) -> Void, clearLabel: LocalizedStringKey, onClear: (@MainActor () -> Void)?) {
        self.field = field
        self.title = title
        self.chips = chips
        self.onChange = onChange
        self.clearLabel = clearLabel
        self.onClear = onClear
        _selection = State(initialValue: field.range.snapped(start) ?? field.range.middle)
    }

    private var wheel: BrewNumberWheel { BrewNumberWheel(field: field) }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 20) {
                    Text(verbatim: BrewFormat.value(selection, of: field, locale: locale))
                        .font(.largeTitle.weight(.semibold))
                        .monospacedDigit()
                        .frame(maxWidth: .infinity)
                        .accessibilityIdentifier("brew-number-value")
                    // At the accessibility text sizes the chips take a lot of height; the wheel then comes first, so it is
                    // in view without a drag (M14-T46).
                    if dynamicTypeSize.isAccessibilitySize {
                        wheelView
                        if !chips.isEmpty {
                            chipGrid
                        }
                    } else {
                        if !chips.isEmpty {
                            chipGrid
                        }
                        wheelView
                    }
                    if let onClear {
                        clearButton(onClear)
                    }
                }
                .padding()
            }
            .marbleScreen()
            .navigationTitle(Text(title))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button {
                        onChange(selection)
                        dismiss()
                    } label: {
                        Text(L10n.brewNumberDone)
                            .frame(minHeight: 44)
                    }
                    .accessibilityIdentifier("brew-number-done")
                }
            }
        }
        .presentationDetents([.large])
        .presentationDragIndicator(.visible)
    }

    private func clearButton(_ onClear: @escaping @MainActor () -> Void) -> some View {
        Button {
            onClear()
            dismiss()
        } label: {
            Text(clearLabel)
                .frame(maxWidth: .infinity, minHeight: 44)
        }
        .buttonStyle(.bordered)
        .tint(Theme.textSecondary)
        .accessibilityIdentifier("brew-number-clear")
    }

    private var chipGrid: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(L10n.brewNumberTypical)
                .font(.footnote)
                .secondaryText()
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 88), spacing: 8)], alignment: .leading, spacing: 8) {
                ForEach(chips, id: \.self) { chip in
                    let text = BrewFormat.value(chip, of: field, locale: locale)
                    Button {
                        select(chip)
                    } label: {
                        Text(verbatim: text)
                            .monospacedDigit()
                            .frame(maxWidth: .infinity, minHeight: 44)
                    }
                    .buttonStyle(.bordered)
                    .tint(chip == selection ? Theme.accent : Theme.textSecondary)
                    .accessibilityLabel(Text(verbatim: text))
                    .accessibilityAddTraits(chip == selection ? .isSelected : [])
                    .accessibilityIdentifier("brew-number-chip-\(text)")
                }
            }
        }
    }

    @ViewBuilder
    private var wheelView: some View {
        if wheel.hasTenths {
            HStack(spacing: 0) {
                Picker(selection: wholeBinding) {
                    ForEach(wheel.wholes, id: \.self) { whole in
                        Text(verbatim: BrewFormat.number(Double(whole), fractionDigits: 0, locale: locale)).tag(whole)
                    }
                } label: {
                    Text(title)
                }
                .pickerStyle(.wheel)
                .accessibilityIdentifier("brew-number-wheel-whole")
                Picker(selection: tenthBinding) {
                    ForEach(wheel.tenths(forWhole: components.whole), id: \.self) { tenth in
                        Text(verbatim: BrewFormat.number(Double(tenth) / 10, fractionDigits: 1, locale: locale)).tag(tenth)
                    }
                } label: {
                    Text(title)
                }
                .pickerStyle(.wheel)
                .accessibilityIdentifier("brew-number-wheel-tenth")
            }
            .frame(height: 150)
        } else {
            Picker(selection: indexBinding) {
                ForEach(Array(wheel.values.enumerated()), id: \.offset) { index, value in
                    Text(verbatim: BrewFormat.value(value, of: field, locale: locale)).tag(index)
                }
            } label: {
                Text(title)
            }
            .pickerStyle(.wheel)
            .frame(height: 150)
            .accessibilityIdentifier("brew-number-wheel")
        }
    }

    private var components: (whole: Int, tenth: Int) {
        wheel.components(of: selection) ?? (0, 0)
    }

    private var wholeBinding: Binding<Int> {
        Binding {
            components.whole
        } set: { whole in
            if let value = wheel.value(whole: whole, tenth: components.tenth) {
                select(value)
            }
        }
    }

    private var tenthBinding: Binding<Int> {
        Binding {
            components.tenth
        } set: { tenth in
            if let value = wheel.value(whole: components.whole, tenth: tenth) {
                select(value)
            }
        }
    }

    private var indexBinding: Binding<Int> {
        Binding {
            wheel.index(of: selection) ?? 0
        } set: { index in
            if let value = wheel.value(atIndex: index) {
                select(value)
            }
        }
    }

    private func select(_ value: Double) {
        selection = value
        onChange(value)
    }
}
