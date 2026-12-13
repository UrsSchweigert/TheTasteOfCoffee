import SwiftUI

/// The Brew Shot's choice of the brew (M14-T34, a single choice since M14-T37): the brews of the last 20 minutes
/// before the camera, the newest chosen. The person may choose another brew and taps "Take photo"; the picture goes
/// to that one brew. Shown only with several recent brews: with one, the camera opens at once.
///
/// Every row is a button of at least 44 points; the chosen one has the filled mark and the selected trait, and
/// choosing another takes the mark from the one before. VoiceOver reads the time and the brew
/// ("14:32 · Espresso, Ethiopia washed bag, 12 Nov 2026"). Nothing is typed (invariant 1).
///
/// Identifiers: `cup-shot-selection` (the list), `cup-shot-option` (each row, selected when chosen),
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
                .accessibilityHint(Text(L10n.homeCupShotHint))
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
            cupShot.select(brew.id)
        } label: {
            HStack(spacing: 12) {
                // The mark of a single choice: one filled, the others empty.
                Image(systemName: isSelected ? "largecircle.fill.circle" : "circle")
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
