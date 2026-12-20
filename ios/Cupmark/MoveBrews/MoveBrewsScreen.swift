import SwiftUI

/// "Move brews" of a bag (ADR 0104): the bag's brews, newest first, one compact card each as in the brew list, with
/// a checkbox and "Select all" at the top. "Next" is off until one is chosen. A brew that cannot be moved (saved with a
/// newer vocabulary) is shown off, with the reason in its row.
///
/// Pushed from the bag screen, which closes the whole move when it is done (`finish`). Nothing is typed (invariant 1);
/// the rows are Buttons that report their state as the value "Selected" or "Not selected".
struct MoveBrewsScreen: View {
    @State private var model: MoveBrewsModel
    /// The flow of the next step, made when "Next" is tapped.
    @State private var flow: MoveBrewsFlow?
    @State private var showsTargets = false
    let vocabulary: VocabularyStore
    let language: VocabularyLanguage
    /// Called with the result after the move; the screen that pushed this one closes it.
    let finish: @MainActor (MoveResult) -> Void

    init(
        store: AccountStore,
        bag: UUID,
        vocabulary: VocabularyStore,
        language: VocabularyLanguage,
        finish: @escaping @MainActor (MoveResult) -> Void
    ) {
        _model = State(initialValue: MoveBrewsModel(bag: bag, store: store))
        self.vocabulary = vocabulary
        self.language = language
        self.finish = finish
    }

    var body: some View {
        List {
            if model.bagMissing || model.rows.isEmpty {
                Section {
                    Text(model.bagMissing ? L10n.shelfEntryNotFound : L10n.brewListEmpty)
                        .secondaryText()
                        .accessibilityIdentifier("move-brews-empty")
                }
                .cardRow()
            } else {
                Section {
                    selectAll
                }
                .cardRow()
                ForEach(model.rows) { row in
                    Section {
                        brewRow(row)
                    }
                    .cardRow()
                }
            }
        }
        .listSectionSpacing(.compact)
        .animatesRemovals(of: model.rows.map(\.id))
        .marbleScreen()
        .safeAreaInset(edge: .bottom, spacing: 0) {
            nextBar
        }
        .navigationTitle(Text(L10n.moveBrewsTitle))
        .navigationBarTitleDisplayMode(.inline)
        .navigationDestination(isPresented: $showsTargets) {
            if let flow {
                MoveTargetsScreen(flow: flow, vocabulary: vocabulary, language: language, finish: finish)
            }
        }
        .onAppear {
            model.reload()
        }
        .onReceive(NotificationCenter.default.publisher(for: AccountStore.didSaveNotification, object: model.store)) { _ in
            model.reload()
        }
    }

    private var selectAll: some View {
        Button {
            model.toggleAll()
        } label: {
            HStack(spacing: 12) {
                checkbox(isOn: model.isAllChosen)
                Text(model.isAllChosen ? L10n.moveBrewsSelectNone : L10n.moveBrewsSelectAll)
                    .font(.headline)
                    .foregroundStyle(Theme.textPrimary)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            .frame(minHeight: 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(model.movable.isEmpty)
        .accessibilityAddTraits(.isToggle)
        .accessibilityValue(Text(model.isAllChosen ? L10n.moveBrewsChosen : L10n.moveBrewsNotChosen))
        .accessibilityIdentifier("move-brews-select-all")
    }

    private func brewRow(_ row: MoveBrewRow) -> some View {
        let isOn = model.isChosen(row.id)
        return Button {
            model.toggle(row.id)
        } label: {
            HStack(alignment: .top, spacing: 12) {
                checkbox(isOn: isOn, isOff: row.isReadOnly)
                    .padding(.top, 2)
                VStack(alignment: .leading, spacing: 4) {
                    BrewListRowView(row: row.brew, vocabulary: vocabulary, language: language)
                    if row.isReadOnly {
                        Text(L10n.moveBrewsReadOnly)
                            .font(.footnote)
                            .secondaryText()
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .frame(minHeight: 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(row.isReadOnly)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isToggle)
        .accessibilityValue(Text(isOn ? L10n.moveBrewsChosen : L10n.moveBrewsNotChosen))
        .accessibilityIdentifier("move-brews-row")
    }

    private func checkbox(isOn: Bool, isOff: Bool = false) -> some View {
        Image(systemName: isOn ? "checkmark.circle.fill" : "circle")
            .font(.title3)
            .foregroundStyle(isOff ? Theme.textSecondary : Theme.accent)
            .accessibilityHidden(true)
    }

    /// "Next" at the thumb, with the reason under it while it is off.
    private var nextBar: some View {
        VStack(spacing: 6) {
            if !model.canContinue, !model.rows.isEmpty {
                Text(L10n.moveBrewsNextOff)
                    .font(.footnote)
                    .secondaryText()
                    .multilineTextAlignment(.center)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("move-brews-next-off")
            }
            Button {
                next()
            } label: {
                ThemePillLabel(kind: .amber, systemImage: "chevron.right", title: L10n.moveBrewsNext)
            }
            .buttonStyle(.titlePill(.amber))
            .disabled(!model.canContinue)
            .accessibilityHint(Text(L10n.moveBrewsNextHint))
            .accessibilityIdentifier("move-brews-next")
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 8)
        .frame(maxWidth: .infinity)
        .background(.regularMaterial)
    }

    private func next() {
        guard model.canContinue else {
            return
        }
        flow = MoveBrewsFlow(store: model.store, brews: model.chosenBrews, vocabulary: vocabulary, language: language)
        showsTargets = true
    }
}
