import SwiftUI

/// "Picks" on Explore: one row per editorial list, tagged "Editorial", with no score, rater count or rank. A list the
/// person may open is a link; a locked one opens the plans. Absent while there is no list. The title and blurb are the
/// server's operator text, plain text only. Identifiers: `picks-section`, `picks-row`, `picks-row-locked`.
struct PicksSection: View {
    let model: EditorialListsModel

    var body: some View {
        if !model.lists.isEmpty {
            Section {
                ForEach(model.lists, id: \.listId) { list in
                    PicksRow(list: list, isLocked: model.isLocked(list))
                }
            } header: {
                ThemeBeanFormHeader(title: L10n.picksTitle, icon: Theme.Icon.star)
                    .accessibilityIdentifier("picks-section")
            }
            .cardRow()
        }
    }
}

private struct PicksRow: View {
    let list: API.EditorialList
    let isLocked: Bool
    @Environment(\.subscriptionStore) private var store
    @State private var isShowingPaywall = false

    var body: some View {
        Group {
            if isLocked {
                Button {
                    isShowingPaywall = true
                } label: {
                    label
                }
                .buttonStyle(.plain)
                .accessibilityHint(Text(L10n.upgradeEntryHint))
                .accessibilityIdentifier("picks-row-locked")
            } else {
                NavigationLink(value: EditorialListRoute(list: list)) {
                    label
                }
                .accessibilityIdentifier("picks-row")
            }
        }
        .sheet(isPresented: $isShowingPaywall) {
            PaywallSheet(store: store)
        }
    }

    private var label: some View {
        HStack(alignment: .top, spacing: 8) {
            EditorialListHeading(list: list)
            if isLocked {
                ThemeGlyph(Theme.Icon.lock)
                    .foregroundStyle(Theme.accent)
                    .accessibilityLabel(Text(L10n.picksLocked))
            }
        }
        .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }
}

/// A list's title, blurb and the "Editorial" tag.
struct EditorialListHeading: View {
    let list: API.EditorialList

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(verbatim: list.title)
                .font(.body.weight(.semibold))
                .foregroundStyle(Theme.textPrimary)
            Text(verbatim: list.blurb)
                .font(.footnote)
                .secondaryText()
            Text(L10n.picksEditorial)
                .font(.footnote)
                .accentText()
        }
        .multilineTextAlignment(.leading)
        .fixedSize(horizontal: false, vertical: true)
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// One editorial list: its heading and its coffees in the operator's order, each opening the coffee page of Explore.
/// The names are read like a ranking's (`ExploreNames`); a coffee that cannot be read has a plain name. Identifiers:
/// `picks-list`, `picks-coffee`, `picks-list-upgrade`, `picks-list-gone`, `picks-list-failed`, `picks-list-retry`.
struct EditorialListScreen: View {
    let list: API.EditorialList
    let reader: (any EditorialListReading)?
    let beans: (any ExploreReading)?
    let names: ExploreNames
    let vocabulary: VocabularyStore
    let language: VocabularyLanguage
    @State private var model: EditorialListModel
    @State private var reloads = 0

    init(route: EditorialListRoute, reader: (any EditorialListReading)?, beans: (any ExploreReading)?, names: ExploreNames, vocabulary: VocabularyStore, language: VocabularyLanguage) {
        list = route.list
        self.reader = reader
        self.beans = beans
        self.names = names
        self.vocabulary = vocabulary
        self.language = language
        _model = State(initialValue: EditorialListModel(listID: route.list.listId))
    }

    var body: some View {
        List {
            Section {
                EditorialListHeading(list: list)
                    .accessibilityElement(children: .combine)
            }
            .cardRow()
            Section {
                content
            }
            .cardRow()
        }
        .listSectionSpacing(.compact)
        .marbleScreen()
        .navigationTitle(Text(verbatim: list.title))
        .navigationBarTitleDisplayMode(.inline)
        .accessibilityIdentifier("picks-list")
        .task(id: reloads) {
            await model.load(reader: reader)
            if case .loaded(let ids) = model.state, let beans {
                await names.read(ids, with: beans)
            }
        }
        .onReceive(NotificationCenter.default.publisher(for: ServerEntitlementProvider.didChangeNotification)) { _ in
            reloads += 1
        }
    }

    @ViewBuilder
    private var content: some View {
        switch model.state {
        case .loading:
            ProgressView()
                .frame(maxWidth: .infinity, minHeight: 44)
                .accessibilityLabel(Text(L10n.exploreLoading))
        case .loaded(let ids):
            ForEach(ids, id: \.self) { id in
                row(id)
            }
        case .locked:
            UpgradeEntry(text: L10n.picksListLocked, access: .allowed, identifier: "picks-list-upgrade")
        case .gone:
            stateText(L10n.picksListGone, identifier: "picks-list-gone")
        case .failed:
            stateText(L10n.picksListFailed, identifier: "picks-list-failed")
            Button {
                reloads += 1
            } label: {
                Text(L10n.lookupRetry)
                    .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
            }
            .tint(Theme.accent)
            .accessibilityIdentifier("picks-list-retry")
        }
    }

    private func row(_ beanID: String) -> some View {
        let card = names.card(of: beanID, vocabulary: vocabulary, language: language)
        let known = names.title(of: beanID, vocabulary: vocabulary, language: language)
        return NavigationLink(value: ExploreBeanRoute(beanID: beanID, title: known)) {
            VStack(alignment: .leading, spacing: 2) {
                Text(verbatim: card?.title ?? known ?? L10n.exploreCoffeeFallback)
                    .foregroundStyle(Theme.textPrimary)
                if let maker = card?.maker {
                    Text(verbatim: maker)
                        .font(.footnote)
                        .secondaryText()
                }
            }
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
            .accessibilityElement(children: .combine)
        }
        .accessibilityIdentifier("picks-coffee")
    }

    private func stateText(_ text: LocalizedStringKey, identifier: String) -> some View {
        Text(text)
            .secondaryText()
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
            .accessibilityIdentifier(identifier)
    }
}
