import SwiftUI

/// The bags a move can go to (ADR 0104), for several brews and for one: first "New bag for another coffee", then
/// the person's other bags as the shelf lists them (name, coffee, roaster, brew count; latest purchase first). One tap
/// on a bag asks the confirmation ("Move 3 brews (2 rated) to <bag>?", and for another coffee that ratings count for
/// it from then on); "Move" writes it and `finish` closes the whole move.
///
/// "New bag for another coffee" pushes the add flow, whose own save creates the bag; when the person finishes it the
/// flow returns here with the new bag chosen and the confirmation open. Going back from the add flow leaves nothing
/// behind: no bag exists before that save. Nothing is typed here.
struct MoveTargetsScreen: View {
    let flow: MoveBrewsFlow
    let vocabulary: VocabularyStore
    let language: VocabularyLanguage
    let finish: @MainActor (MoveResult) -> Void
    @State private var isAddingBag = false
    /// The list is the screen on top: a confirmation is asked only then, so a bag chosen while the add flow closes is
    /// asked once the list is back.
    @State private var isShown = false
    @Environment(\.apiClient) private var apiClient
    @Environment(\.locale) private var locale

    var body: some View {
        List {
            if let failure = flow.failure {
                Section {
                    Label {
                        Text(MoveTargetsScreen.message(for: failure))
                    } icon: {
                        ThemeGlyph(Theme.Icon.warning)
                            .accessibilityHidden(true)
                    }
                    .accessibilityIdentifier("move-targets-error")
                }
                .cardRow()
            }
            if apiClient != nil {
                Section {
                    newBagRow
                }
                .cardRow()
            }
            ForEach(flow.targets.rows) { row in
                Section {
                    targetRow(row)
                }
                .cardRow()
            }
            if flow.targets.rows.isEmpty {
                Section {
                    Text(L10n.moveBrewsTargetsEmpty)
                        .secondaryText()
                        .accessibilityIdentifier("move-targets-empty")
                }
                .cardRow()
            }
            if flow.targets.hasLeftOut {
                Section {
                    Text(L10n.moveBrewsTargetsLeftOut)
                        .font(.footnote)
                        .secondaryText()
                        .accessibilityIdentifier("move-targets-left-out")
                }
                .cardRow()
            }
        }
        .listSectionSpacing(.compact)
        .animatesRemovals(of: flow.targets.rows.map(\.id))
        .marbleScreen()
        .navigationTitle(Text(L10n.moveBrewsTargetsTitle))
        .navigationBarTitleDisplayMode(.inline)
        .navigationDestination(isPresented: $isAddingBag) {
            if let apiClient {
                ScanFlowView(
                    client: apiClient,
                    vocabulary: vocabulary,
                    language: language,
                    shelf: ShelfAddContext(store: flow.store, onSaved: { localID in
                        // The bag exists now (the add flow's own save); back to this list with it chosen.
                        flow.choose(localID)
                        isAddingBag = false
                    })
                )
            } else {
                NotConfiguredView()
            }
        }
        .confirmationDialog(
            Text(verbatim: flow.confirmation(locale: locale)?.title ?? String()),
            isPresented: isConfirming,
            titleVisibility: .visible,
            presenting: flow.chosen
        ) { bagID in
            // The bag is the one the dialog was opened for, whatever the binding does when a button is tapped.
            Button(L10n.moveBrewsConfirmButton) {
                move(to: bagID)
            }
            .accessibilityIdentifier("move-confirm")
            Button(L10n.commonCancel, role: .cancel) {}
        } message: { _ in
            if let sentence = flow.confirmation(locale: locale)?.coffeeSentence {
                Text(verbatim: sentence)
            }
        }
        .onAppear {
            isShown = true
            flow.reload()
        }
        .onDisappear {
            isShown = false
        }
        .onReceive(NotificationCenter.default.publisher(for: AccountStore.didSaveNotification, object: flow.store)) { _ in
            flow.reload()
        }
    }

    /// Open while a bag is chosen and this list is the screen on top. A dismissed dialog clears the choice.
    private var isConfirming: Binding<Bool> {
        Binding(
            get: { flow.chosen != nil && isShown },
            set: { isPresented in
                if !isPresented {
                    flow.clearChoice()
                }
            }
        )
    }

    private func move(to bagID: UUID) {
        if let result = flow.confirm(to: bagID, locale: locale) {
            finish(result)
        }
    }

    private var newBagRow: some View {
        Button {
            isAddingBag = true
        } label: {
            HStack(spacing: 12) {
                ThemeIcon(.art(Theme.Icon.bean), family: .row)
                    .accessibilityHidden(true)
                Text(L10n.moveBrewsNewBag)
                    .font(.headline)
                    .foregroundStyle(Theme.textPrimary)
                    .multilineTextAlignment(.leading)
                    .frame(maxWidth: .infinity, alignment: .leading)
                Image(systemName: "chevron.right")
                    .font(.footnote.weight(.semibold))
                    .secondaryText()
                    .accessibilityHidden(true)
            }
            .frame(minHeight: 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityHint(Text(L10n.moveBrewsNewBagHint))
        .accessibilityIdentifier("move-new-bag")
    }

    private func targetRow(_ row: ShelfRow) -> some View {
        Button {
            flow.choose(row.id)
        } label: {
            ShelfRowView(row: row, vocabulary: vocabulary, language: language)
                .frame(maxWidth: .infinity, alignment: .leading)
                .frame(minHeight: 44)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityHint(Text(L10n.moveBrewsTargetHint))
        .accessibilityIdentifier("move-target-bag")
    }

    static func message(for failure: MoveBrewsFlow.Failure) -> LocalizedStringKey {
        switch failure {
        case .readOnly: L10n.moveBrewsFailedReadOnly
        case .gone: L10n.moveBrewsFailedGone
        case .notSaved: L10n.moveBrewsFailedNotSaved
        }
    }
}
