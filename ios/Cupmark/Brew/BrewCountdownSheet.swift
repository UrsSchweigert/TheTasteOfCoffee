import SwiftUI

/// A sheet to choose the countdown's target of the brew timer (M14-T68): one wheel over `BrewCountdown.steps`, the
/// values from 5 seconds to 24 hours. The wheel sets the value as it turns; "Done" closes the sheet and keeps it.
/// Nothing is typed (invariant 1), and the timer's own target changes only before the start.
struct BrewCountdownSheet: View {
    let start: Int
    let onChange: @MainActor (Int) -> Void
    @State private var selection: Int
    @Environment(\.dismiss) private var dismiss
    @Environment(\.locale) private var locale
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    init(start: Int, onChange: @escaping @MainActor (Int) -> Void) {
        self.start = start
        self.onChange = onChange
        _selection = State(initialValue: BrewCountdown.snapped(Double(start)))
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 20) {
                    Text(verbatim: BrewTimerFormat.readout(selection, locale: locale))
                        .font(Theme.titleFont(.largeTitle).monospacedDigit())
                        .frame(maxWidth: .infinity)
                        .foregroundStyle(Theme.textPrimary)
                        .accessibilityIdentifier("brew-countdown-value")
                    Picker(selection: $selection) {
                        ForEach(BrewCountdown.steps, id: \.self) { seconds in
                            Text(verbatim: BrewTimerFormat.readout(seconds, locale: locale)).tag(seconds)
                        }
                    } label: {
                        Text(L10n.brewTimerTarget)
                    }
                    .pickerStyle(.wheel)
                    .frame(minHeight: dynamicTypeSize.isAccessibilitySize ? 260 : 180)
                    .accessibilityIdentifier("brew-countdown-wheel")
                }
                .padding()
            }
            .marbleScreen()
            .navigationTitle(Text(L10n.brewTimerTarget))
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
                    .accessibilityIdentifier("brew-countdown-done")
                }
            }
        }
        .presentationDetents([.medium, .large])
        .presentationDragIndicator(.visible)
    }
}
