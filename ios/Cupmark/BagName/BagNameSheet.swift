import SwiftUI

/// Changes or removes the own name and maker of a stored bag (M2-T128, ADR 0058), opened from the
/// top of the bag screen. Save writes both at once, on the device only. An emptied field removes
/// that value, so the catalogue's shows again. A bag without a catalogue name keeps a name once
/// it has one: it can be changed, not emptied. The maker is always optional.
///
/// Identifiers: `bag-name-field`, `bag-maker-field`, `bag-name-save`, `bag-name-cancel`,
/// `bag-name-error`.
struct BagNameSheet: View {
    let model: ShelfEntryEditorModel
    @State private var name: String
    @State private var maker: String
    @State private var failed = false
    @Environment(\.dismiss) private var dismiss

    init(model: ShelfEntryEditorModel) {
        self.model = model
        _name = State(initialValue: model.ownName ?? "")
        _maker = State(initialValue: model.ownMaker ?? "")
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    Text(L10n.bagNameHeader)
                        .font(.headline)
                        .foregroundStyle(Theme.textPrimary)
                        .accessibilityAddTraits(.isHeader)
                    BagNameField(text: $name, identifier: "bag-name-field", canClear: !model.mustKeepOwnName, takesFocus: true)
                    Text(L10n.bagMakerHeader)
                        .font(.headline)
                        .foregroundStyle(Theme.textPrimary)
                        .accessibilityAddTraits(.isHeader)
                    BagNameField(text: $maker, kind: .maker, identifier: "bag-maker-field")
                    Text(L10n.bagNameDeviceInfo)
                        .font(.footnote)
                        .secondaryText()
                        .fixedSize(horizontal: false, vertical: true)
                    if failed {
                        Label {
                            Text(L10n.shelfEntrySaveFailed)
                        } icon: {
                            ThemeGlyph(Theme.Art.iconWarning)
                                .accessibilityHidden(true)
                        }
                        .font(.footnote)
                        .foregroundStyle(Theme.errorText)
                        .accessibilityIdentifier("bag-name-error")
                    }
                }
                // Everything sits on one card, never on the bare marble.
                .themeCardPanel()
                .padding(16)
            }
            .scrollDismissesKeyboard(.interactively)
            .marbleScreen()
            .navigationTitle(Text(L10n.bagNameSheetTitle))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button {
                        dismiss()
                    } label: {
                        Text(L10n.commonCancel)
                            .minimumTapTarget()
                    }
                    .accessibilityIdentifier("bag-name-cancel")
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button {
                        save()
                    } label: {
                        Text(L10n.shelfEntrySave)
                            .minimumTapTarget()
                    }
                    .disabled(!model.canSaveOwnTexts(name: name, maker: maker))
                    .accessibilityIdentifier("bag-name-save")
                }
            }
        }
    }

    private func save() {
        if model.saveOwnTexts(name: name, maker: maker) {
            dismiss()
        } else {
            failed = true
        }
    }
}
