import SwiftUI

/// The Brew Shot's checklist (M14-T34): the brews of the last 20 minutes, each ticked, before the camera. The person
/// unticks the brews that are not in the picture and taps "Take photo"; the one picture then shows with each ticked
/// brew. Shown only with several recent brews: with one, the camera opens at once.
///
/// Every row is a button of at least 44 points with the selected trait; VoiceOver reads the time and the brew
/// ("14:32 · Espresso, Ethiopia washed bag, 12 Nov 2026"). Nothing is typed (invariant 1).
///
/// Identifiers: `cup-shot-selection` (the list), `cup-shot-option` (each row, selected when ticked),
/// `cup-shot-take`, `cup-shot-selection-cancel`.
struct CupShotSelectionSheet: View {
    let cupShot: CupShotModel

    var body: some View {
        NavigationStack {
            List {
                Section {
                    ForEach(cupShot.options) { brew in
                        row(brew)
                    }
                } footer: {
                    Text(L10n.homeCupShotSelectNote)
                        .sectionNotePlate()
                }
                .surfaceRow()
            }
            .marbleScreen()
            .accessibilityIdentifier("cup-shot-selection")
            .safeAreaInset(edge: .bottom) {
                Button {
                    cupShot.confirmSelection()
                } label: {
                    Text(L10n.homeCupShotSelectTake)
                        .frame(maxWidth: .infinity)
                }
                .buttonStyle(.prominent)
                .controlSize(.large)
                .disabled(!cupShot.canConfirmSelection)
                .accessibilityHint(cupShot.canConfirmSelection ? Text(L10n.homeCupShotHint) : Text(L10n.homeCupShotSelectNone))
                .accessibilityIdentifier("cup-shot-take")
                .padding(.horizontal, 16)
                .padding(.vertical, 8)
            }
            .navigationTitle(Text(L10n.homeCupShotSelectTitle))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button {
                        cupShot.cancelSelection()
                    } label: {
                        Text(L10n.commonCancel)
                    }
                    .accessibilityIdentifier("cup-shot-selection-cancel")
                }
            }
        }
        .presentationDetents([.medium, .large])
    }

    private func row(_ brew: CupShotBrew) -> some View {
        let isSelected = cupShot.isSelected(brew.id)
        return Button {
            cupShot.toggle(brew.id)
        } label: {
            HStack(spacing: 12) {
                Image(systemName: isSelected ? "checkmark.circle.fill" : "circle")
                    .font(.title3)
                    .foregroundStyle(Theme.accent)
                    .accessibilityHidden(true)
                Text(verbatim: brew.choiceLabel)
                    .foregroundStyle(Theme.textPrimary)
                    .multilineTextAlignment(.leading)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            .frame(minHeight: 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(verbatim: brew.choiceLabel))
        .accessibilityAddTraits(isSelected ? [.isButton, .isSelected] : .isButton)
        .accessibilityIdentifier("cup-shot-option")
    }
}
