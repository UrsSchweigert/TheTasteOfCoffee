import SwiftUI

/// Explore (docs/04 F4; paid, ADR 0046, ADR 0098): the community rankings with one facet picked from the vocabulary
/// (origin country, process, roast level, method, price band; no typed search), each place a card with the coffee's
/// picture, rank, name, maker and the community's overall with its raters. Only community numbers: never the person's own
/// score. A free or expired user sees the locked state with the paywall entry; their give-to-get numbers are on the title
/// screen's tags. Every number is the server's; nothing is stored.
struct ExploreScreen: View {
    let vocabulary: VocabularyStore
    let language: VocabularyLanguage
    @State private var rankings: ExploreRankingsModel
    /// "Beans like yours": the model, and where its bags and roaster reads come from (nil: the section is absent).
    @State private var similar = SimilarCoffeesModel()
    let similarSource: SimilarCoffeesSource?
    /// The editorial lists ("Picks"); no reader, no section.
    @State private var picks = EditorialListsModel()
    /// The plans, opened by a locked list. Held here so the sheet stays while its row changes under it.
    @State private var isShowingPaywall = false
    @Environment(\.subscriptionStore) private var subscriptionStore
    let listReader: (any EditorialListReading)?
    /// The pictures of the cards (curated, else the stored Open Food Facts one); nil draws the stock bag.
    let pictures: CataloguePictureLoader?
    /// Counts the reasons to read again besides a new choice (an entitlement change, Try Again): part of the task's
    /// id, so a running read is cancelled and replaced, never doubled.
    @State private var reloads = 0
    @Environment(\.entitlementProvider) private var entitlementProvider
    @Environment(\.locale) private var locale
    @Environment(\.sharingMode) private var sharingMode

    init(reader: (any ExploreReading)?, names: ExploreNames, pictures: CataloguePictureLoader? = nil, similar: SimilarCoffeesSource? = nil, lists: (any EditorialListReading)? = nil, vocabulary: VocabularyStore, language: VocabularyLanguage) {
        self.pictures = pictures
        similarSource = similar
        listReader = lists
        self.vocabulary = vocabulary
        self.language = language
        _rankings = State(initialValue: ExploreRankingsModel(reader: reader, names: names))
    }

    var body: some View {
        List {
            SimilarCoffeesSection(model: similar, vocabulary: vocabulary, language: language)
            if sharingMode.isLocalOnly {
                // Local-only mode (ADR 0112 point 3): no rankings and no top recipes, one short note in their place.
                Section {
                    LocalOnlyNote(identifier: "explore-local-only")
                }
                .cardRow()
            } else {
                if isLocked {
                    lockedSection
                }
                if !isLocked {
                    rankingsSection
                }
                notesSection
                // The editorial lists, after the rankings (ADR 0108 point 3). A local-only person has no way into
                // Explore, so does not reach them.
                PicksSection(model: picks) {
                    isShowingPaywall = true
                }
            }
        }
        .sheet(isPresented: $isShowingPaywall) {
            PaywallSheet(store: subscriptionStore)
        }
        .listSectionSpacing(.compact)
        .marbleScreen()
        .navigationTitle(Text(L10n.exploreTitle))
        .navigationBarTitleDisplayMode(.inline)
        .accessibilityIdentifier("explore")
        .task(id: rankings.requestKey + "#" + String(reloads) + "#" + String(describing: sharingMode)) {
            await reload()
        }
        .task(id: reloads) {
            await loadSimilar()
        }
        .task(id: "\(reloads)#\(sharingMode)") {
            await loadPicks()
        }
        .onReceive(NotificationCenter.default.publisher(for: ServerEntitlementProvider.didChangeNotification)) { _ in
            reloads += 1
        }
    }

    /// "Beans like yours": the person's bags are read from the store now; a person without paid access asks nothing.
    private func loadSimilar() async {
        guard let similarSource else {
            return
        }
        let known = await entitlementProvider?.current()
        guard !Task.isCancelled else {
            return
        }
        let shelf = similarSource.bags()
        await similar.load(entitlement: known, bags: shelf.bags, roasterNames: shelf.roasterNames, read: similarSource.read, session: similarSource.session)
    }

    private func loadPicks() async {
        guard !sharingMode.isLocalOnly else {
            return
        }
        let known = await entitlementProvider?.current()
        guard !Task.isCancelled else {
            return
        }
        await picks.load(entitlement: known, reader: listReader)
    }

    private func reload() async {
        let known = await entitlementProvider?.current()
        guard !Task.isCancelled else {
            return
        }
        await rankings.load(entitlement: known, mode: sharingMode)
    }

    /// Locked once the device knows the user has no paid access (or the server said so).
    private var isLocked: Bool {
        rankings.state == .locked
    }

    // MARK: - Sections

    private var lockedSection: some View {
        Section {
            UpgradeEntry(text: L10n.exploreLocked, access: .allowed, identifier: "explore-upgrade")
        }
        .cardRow()
    }

    private var rankingsSection: some View {
        Section {
            facetPicker
            valuePicker
            rankingContent
        } header: {
            ThemeBeanFormHeader(title: L10n.exploreRankingsHeader, icon: Theme.Icon.star)
        }
        .cardRow()
    }

    /// "Shown when at least 5 people rated", once for the whole screen, and how fresh the numbers are.
    private var notesSection: some View {
        Section {
            VStack(alignment: .leading, spacing: 4) {
                Text(L10n.exploreMinRaters)
                Text(L10n.exploreFreshness)
            }
            .font(.footnote)
            .secondaryText()
            .fixedSize(horizontal: false, vertical: true)
            .accessibilityElement(children: .combine)
            .accessibilityIdentifier("explore-min-raters")
        }
        .cardRow()
    }

    // MARK: - The facet

    private var facetPicker: some View {
        Picker(selection: $rankings.facet) {
            Text(L10n.exploreFacetAll).tag(RankingFacet.all)
            Text(L10n.beanAttributeOrigin).tag(RankingFacet.origin)
            Text(L10n.beanAttributeProcess).tag(RankingFacet.process)
            Text(L10n.beanAttributeRoastLevel).tag(RankingFacet.roastLevel)
            Text(L10n.brewMethod).tag(RankingFacet.method)
            Text(L10n.shelfEntryPriceBand).tag(RankingFacet.priceBand)
        } label: {
            Text(L10n.exploreFacet)
        }
        .pickerStyle(.menu)
        .tint(Theme.accent)
        .frame(minHeight: 44)
        .accessibilityIdentifier("explore-facet")
    }

    @ViewBuilder
    private var valuePicker: some View {
        switch rankings.facet {
        case .all:
            EmptyView()
        case .origin:
            // A long list: the A to Z index, no search field (invariant 1). Countries only (`RankingFacetValues`).
            IndexedPickListRow(
                title: L10n.beanAttributeOrigin,
                selection: $rankings.origin,
                vocabulary: vocabulary,
                language: language,
                sections: { [vocabulary, language] in
                    PickListSections.alphabetical(RankingFacetValues.origins, locale: BeanEntryScreen.locale(for: language)) { origin in
                        VocabularyLabels.label(for: origin, in: vocabulary, language: language)
                    }
                }
            )
            .accessibilityIdentifier("explore-value-origin")
        case .process:
            RankingValuePicker(title: L10n.beanAttributeProcess, items: RankingFacetValues.processes, selection: $rankings.process, vocabulary: vocabulary, language: language)
                .accessibilityIdentifier("explore-value-process")
        case .roastLevel:
            RankingValuePicker(title: L10n.beanAttributeRoastLevel, items: RankingFacetValues.roastLevels, selection: $rankings.roastLevel, vocabulary: vocabulary, language: language)
                .accessibilityIdentifier("explore-value-roast-level")
        case .method:
            RankingValuePicker(title: L10n.brewMethod, items: RankingFacetValues.methods, selection: $rankings.method, vocabulary: vocabulary, language: language)
                .accessibilityIdentifier("explore-value-method")
        case .priceBand:
            RankingValuePicker(title: L10n.shelfEntryPriceBand, items: RankingFacetValues.priceBands, selection: $rankings.priceBand, vocabulary: vocabulary, language: language)
                .accessibilityIdentifier("explore-value-price-band")
        }
    }

    // MARK: - The ranking

    @ViewBuilder
    private var rankingContent: some View {
        switch rankings.state {
        case .loading:
            ProgressView()
                .frame(maxWidth: .infinity, minHeight: 44)
                .accessibilityLabel(Text(L10n.exploreLoading))
        case .needsValue:
            stateText(L10n.explorePickValue, identifier: "explore-pick-value")
        case .empty:
            stateText(L10n.exploreRankingsEmpty, identifier: "explore-rankings-empty")
        case .notAvailable:
            stateText(L10n.exploreNotAvailable, identifier: "explore-not-available")
        case .failed:
            stateText(L10n.exploreFailed, identifier: "explore-failed")
            Button {
                reloads += 1
            } label: {
                Text(L10n.lookupRetry)
                    .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
            }
            .tint(Theme.accent)
            .accessibilityIdentifier("explore-retry")
        case .locked:
            EmptyView()
        case .localOnly:
            LocalOnlyNote(identifier: "explore-local-only")
        case .loaded:
            ForEach(rankings.rows) { row in
                rankingRow(row)
            }
            if rankings.nextCursor != nil {
                Button {
                    Task {
                        await rankings.loadMore()
                    }
                } label: {
                    Text(L10n.exploreLoadMore)
                        .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                }
                .tint(Theme.accent)
                .disabled(rankings.isLoadingMore)
                .accessibilityIdentifier("explore-rankings-more")
            }
        }
    }

    private func stateText(_ text: LocalizedStringKey, identifier: String) -> some View {
        Text(text)
            .secondaryText()
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
            .accessibilityIdentifier(identifier)
    }

    /// One place as a card: the picture, the rank, the coffee, its maker and the community's overall with its raters, in the
    /// server's order, never marked or moved. A tap opens the bean page.
    private func rankingRow(_ row: RankingRow) -> some View {
        let card = rankings.names.card(of: row.beanID, vocabulary: vocabulary, language: language)
        let known = rankings.names.title(of: row.beanID, vocabulary: vocabulary, language: language)
        return NavigationLink(value: ExploreBeanRoute(beanID: row.beanID, title: known)) {
            ExploreRankCard(row: row, title: rowTitle(row), maker: card?.maker, imageID: card?.imageID, pictures: pictures)
        }
        .buttonStyle(.plain)
        .listRowInsets(EdgeInsets(top: 4, leading: 0, bottom: 4, trailing: 0))
        .listRowBackground(Color.clear)
        .listRowSeparator(.hidden)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(verbatim: spoken(row, card: card)))
        .accessibilityAddTraits(.isButton)
        .accessibilityIdentifier("explore-rank-row")
    }

    /// "Rank 1, Ethiopia Guji, Roaster, community 4.2 of 5, from 23 raters".
    private func spoken(_ row: RankingRow, card: ExploreBeanCard?) -> String {
        let rank = row.rank.formatted(.number.locale(locale))
        let coffee = [rowTitle(row), card?.maker].compactMap { $0 }.joined(separator: ", ")
        let overall = AccessibilityValue.ofScale(
            row.overall.formatted(StatisticsRules.meanStyle().locale(locale)),
            maximum: Vocabulary.Ranges.scale.maximum,
            locale: locale
        )
        guard let raters = row.raters else {
            return L10n.exploreRankSpoken(rank, coffee, overall)
        }
        return L10n.exploreRankCardSpoken(rank, coffee, overall, raters.formatted(.number.locale(locale)))
    }

    /// The coffee's name: the shelf's title, else the read bean's, else a plain word.
    private func rowTitle(_ row: RankingRow) -> String {
        rankings.names.title(of: row.beanID, vocabulary: vocabulary, language: language) ?? L10n.exploreCoffeeFallback
    }
}

/// The value of one facet (process, roast level, method, price band): a menu of the vocabulary's values the server
/// ranks, with "Not set" for none (then nothing is asked).
struct RankingValuePicker<Item: VocabularyItem>: View {
    let title: LocalizedStringKey
    let items: [Item]
    @Binding var selection: Item?
    let vocabulary: VocabularyStore
    let language: VocabularyLanguage

    var body: some View {
        Picker(selection: $selection) {
            Text(L10n.lookupPickNotSet).tag(Optional<Item>.none)
            ForEach(items, id: \.self) { item in
                Text(verbatim: VocabularyLabels.label(for: item, in: vocabulary, language: language))
                    .tag(Optional<Item>.some(item))
            }
        } label: {
            Text(title)
        }
        .pickerStyle(.menu)
        .tint(Theme.accent)
        .frame(minHeight: 44)
    }
}
