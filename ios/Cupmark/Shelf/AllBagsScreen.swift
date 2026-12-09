import SwiftUI

/// Pushes the list of all bags (M14-T20, ADR 0085).
struct AllBagsRoute: Hashable {}

/// "All bags": the full list of the shelf, one tap behind the row of the title screen (M14-T20, ADR 0085). The
/// current bags first, then "Finished" as a collapsed sub-group, with the same rows as the title screen had: the Repeat
/// icon, the swipe actions and the link to the bag's screen. Read from the local store, so it works offline; it
/// reads again whenever the store saves. The brew sheet opens from here, so a repeat from the list is 5 taps: All
/// bags, Repeat, Save, last rating, Save.
///
/// The navigation title is "All bags". Identifiers: `shelf-entry-row`, `shelf-finished-row`, `shelf-finished-header`, `all-bags-empty`.
struct AllBagsScreen: View {
    let store: AccountStore
    let vocabulary: VocabularyStore
    let language: VocabularyLanguage
    @State private var model: ShelfModel
    @State private var brewing: BrewRoute?
    /// The finished group starts collapsed each time the screen opens; not stored, not synced.
    @State private var finishedGroup = SectionCollapse()

    init(store: AccountStore, vocabulary: VocabularyStore, language: VocabularyLanguage) {
        self.store = store
        self.vocabulary = vocabulary
        self.language = language
        _model = State(initialValue: ShelfModel(store: store))
    }

    var body: some View {
        List {
            if model.loadFailed {
                Section {
                    Text(L10n.shelfStoreErrorTitle)
                        .secondaryText()
                }
                .cardRow()
            } else if model.rows.isEmpty {
                Section {
                    Text(L10n.shelfEmpty)
                        .secondaryText()
                        .accessibilityIdentifier("all-bags-empty")
                }
                .cardRow()
            } else {
                ForEach(model.currentRows) { row in
                    Section {
                        bagRow(row)
                    }
                    .cardRow()
                }
                finishedSubsection
            }
        }
        .listStyle(.insetGrouped)
        .listSectionSpacing(.compact)
        .animatesRemovals(whenRemoved: model.removals.removedLast, value: model.rows)
        .marbleScreen()
        .navigationTitle(Text(L10n.homeAllBags))
        .navigationBarTitleDisplayMode(.inline)
        .sheet(item: $brewing) { route in
            BrewSheet(store: store, route: route, vocabulary: vocabulary, language: language)
        }
        .onAppear {
            model.reload()
        }
        .onReceive(NotificationCenter.default.publisher(for: AccountStore.didSaveNotification, object: store)) { _ in
            model.reload()
        }
    }

    private func bagRow(_ row: ShelfRow) -> some View {
        ShelfBagRowView(row: row, model: model, vocabulary: vocabulary, language: language) { route in
            brewing = route
        }
    }

    /// The finished (used up) bags (M2-T68, M2-T173): a lighter sub-header with the count, collapsed by default, then
    /// the dimmed cards. Only while a bag is finished.
    @ViewBuilder
    private var finishedSubsection: some View {
        if !model.finishedRows.isEmpty {
            Section {
                FinishedSubheader(count: model.finishedRows.count, isExpanded: finishedGroup.isExpanded) {
                    finishedGroup.toggle()
                }
            }
            .cardRow()
            if finishedGroup.isExpanded {
                ForEach(model.finishedRows) { row in
                    Section {
                        bagRow(row)
                    }
                    .cardRow()
                }
            }
        }
    }
}
