import SwiftUI

/// The note editor (M4-T20, ADR 0044): a sheet with the one `TextEditor` of the notes feature (the
/// allowance in `scripts/check-no-free-text.sh`). The note is kept only in the local store and is
/// never sent anywhere.
///
/// - Limit: 2,000 characters (`PrivateNoteRules.maxCharacters`) with a visible counter. A longer
///   text is not cut: the counter turns to the error colour, says how many characters are too
///   many, and Save stays off until the text fits.
/// - Save writes through `NoteRowModel.save`. A blank text is never saved: Save is off for it, and
///   removing a note is Delete, with a confirmation.
/// - Entitlement: with `NoteActions.canWrite` the text is editable. Without it (an ended
///   subscription) the note is read as plain text, Delete still works, and the upgrade entry
///   (TODO M4-T22: the paywall) replaces the editing.
/// - Accessibility: every control 44 points or more, Dynamic Type, theme colours; the counter reads
///   "Characters, 12 of 2,000 characters"; the keyboard closes with "Done" on its bar, by dragging
///   the text down, and when the sheet is left.
///
/// Identifiers: `note-editor-text`, `note-editor-counter`, `note-editor-save`, `note-editor-cancel`,
/// `note-editor-delete`, `note-editor-delete-confirm`, `note-editor-error`.
struct NoteEditor: View {
    let model: NoteRowModel
    @State private var draft: NoteDraft
    @State private var confirmingDelete = false
    @FocusState private var isFocused: Bool
    @Environment(\.dismiss) private var dismiss
    @Environment(\.locale) private var locale

    init(model: NoteRowModel) {
        self.model = model
        _draft = State(initialValue: NoteDraft(text: model.text ?? ""))
    }

    var body: some View {
        let actions = model.actions
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    if actions.canWrite {
                        editor
                        counter
                    } else {
                        readOnlyText
                        if actions.showsUpgrade {
                            // TODO(M4-T22): the entry that opens the paywall replaces this line.
                            Text(L10n.noteUpgrade)
                                .font(.footnote)
                                .secondaryText()
                                .accessibilityIdentifier("note-upgrade")
                        }
                    }
                    if model.failure == .saveFailed || model.failure == .deleteFailed {
                        Label {
                            Text(model.failure == .saveFailed ? L10n.noteSaveFailed : L10n.noteDeleteFailed)
                        } icon: {
                            ThemeGlyph(Theme.Art.iconWarning)
                                .accessibilityHidden(true)
                        }
                        .font(.footnote)
                        .foregroundStyle(Theme.errorText)
                        .accessibilityIdentifier("note-editor-error")
                    }
                    if actions.canDelete {
                        Button(role: .destructive) {
                            isFocused = false
                            confirmingDelete = true
                        } label: {
                            Text(L10n.noteDelete)
                                .frame(maxWidth: .infinity)
                                .minimumTapTarget()
                        }
                        .buttonStyle(.bordered)
                        .accessibilityIdentifier("note-editor-delete")
                    }
                }
                // Everything sits on one card, never on the bare marble.
                .themeCardPanel()
                .padding(16)
            }
            .scrollDismissesKeyboard(.interactively)
            .marbleScreen()
            .navigationTitle(Text(L10n.noteEditorTitle))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button {
                        close()
                    } label: {
                        Text(actions.canWrite ? L10n.noteCancel : L10n.noteClose)
                            .minimumTapTarget()
                    }
                    .accessibilityIdentifier("note-editor-cancel")
                }
                if actions.canWrite {
                    ToolbarItem(placement: .confirmationAction) {
                        Button {
                            save()
                        } label: {
                            Text(L10n.noteSave)
                                .minimumTapTarget()
                        }
                        .disabled(!draft.canSave || !draft.hasChanges(from: model.text))
                        .accessibilityIdentifier("note-editor-save")
                    }
                    ToolbarItemGroup(placement: .keyboard) {
                        Spacer()
                        Button {
                            isFocused = false
                        } label: {
                            Text(L10n.noteKeyboardDone)
                                .minimumTapTarget()
                        }
                        .accessibilityIdentifier("note-editor-keyboard-done")
                    }
                }
            }
            .confirmationDialog(L10n.noteDeleteConfirmTitle, isPresented: $confirmingDelete, titleVisibility: .visible) {
                Button(role: .destructive) {
                    delete()
                } label: {
                    Text(L10n.noteDeleteConfirm)
                }
                .accessibilityIdentifier("note-editor-delete-confirm")
            } message: {
                Text(L10n.noteDeleteConfirmMessage)
            }
        }
        .interactiveDismissDisabled(actions.canWrite && draft.hasChanges(from: model.text))
        .onAppear {
            model.clearFailure()
        }
    }

    /// The one `TextEditor` of the notes feature.
    private var editor: some View {
        TextEditor(text: $draft.text)
            .privacySensitive()
            .focused($isFocused)
            .font(.body)
            .foregroundStyle(Theme.textPrimary)
            .scrollContentBackground(.hidden)
            .padding(8)
            .frame(minHeight: 200)
            .overlay {
                RoundedRectangle(cornerRadius: 12, style: .continuous)
                    .strokeBorder(Theme.accent, lineWidth: 1)
                    .allowsHitTesting(false)
            }
            .accessibilityLabel(L10n.noteEditorTextLabel)
            .accessibilityIdentifier("note-editor-text")
    }

    /// "123 / 2,000", in the error colour when over; VoiceOver reads label and value.
    private var counter: some View {
        let count = draft.count.formatted(.number.locale(locale))
        let limit = draft.limit.formatted(.number.locale(locale))
        return VStack(alignment: .leading, spacing: 4) {
            Text(L10n.noteCounter(count, limit))
                .font(.footnote.monospacedDigit())
                .foregroundStyle(draft.overLimit > 0 ? Theme.errorText : Theme.textPrimary)
                .frame(maxWidth: .infinity, alignment: .trailing)
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(L10n.noteCounterLabel)
                .accessibilityValue(Text(L10n.noteCounterSpoken(count, limit)))
                .accessibilityIdentifier("note-editor-counter")
            if draft.overLimit > 0 {
                Text(L10n.noteTooLong(draft.overLimit.formatted(.number.locale(locale))))
                    .font(.footnote)
                    .foregroundStyle(Theme.errorText)
                    .accessibilityIdentifier("note-editor-too-long")
            }
        }
    }

    private var storedText: String { model.text ?? String() }

    /// The note as plain text, for an entitlement that may read and delete but not edit.
    private var readOnlyText: some View {
        Text(verbatim: storedText)
            .privacySensitive()
            .font(.body)
            .foregroundStyle(Theme.textPrimary)
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityLabel(L10n.noteRowLabel)
            .accessibilityValue(Text(verbatim: storedText))
            .accessibilityIdentifier("note-editor-read-text")
    }

    private func close() {
        isFocused = false
        dismiss()
    }

    private func save() {
        isFocused = false
        if model.save(draft.text) {
            dismiss()
        }
    }

    private func delete() {
        isFocused = false
        if model.delete() {
            dismiss()
        }
    }
}
