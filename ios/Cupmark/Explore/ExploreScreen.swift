import SwiftUI

/// Explore (M4-T25, docs/04 F4; paid, ADR 0046): the user's own coffees, each opening its bean page, and the rankings
/// with one facet picked from the vocabulary (origin country, process, roast level, method, price band; no typed
/// search). A free or expired user sees the locked state with the paywall entry instead of the rankings, and can still
/// open a coffee they rated for its give-to-get overall. Every number is the server's; nothing is stored.
struct ExploreScreen: View {
    let coffees: [ExploreCoffee]
    let vocabulary: VocabularyStore
    let language: VocabularyLanguage
    @State private var rankings: ExploreRankingsModel
    /// Counts the reasons to read again besides a new choice (an entitlement change, Try Again): part of the task's
    /// id, so a running read is cancelled and replaced, never doubled.
    @State private var reloads = 0
    @Environment(\.entitlementProvider) private var entitlementProvider
    @Environment(\.locale) private var locale

    init(coffees: [ExploreCoffee], reader: (any ExploreReading)?, names: ExploreNames, vocabulary: VocabularyStore, language: VocabularyLanguage) {
        self.coffees = coffees
        self.vocabulary = vocabulary
        self.language = language
        _rankings = State(initialValue: ExploreRankingsModel(reader: reader, names: names))
    }

    var body: some View {
        List {
            if isLocked {
                lockedSection
            }
            coffeesSection
            if !isLocked {
                rankingsSection
            }
            notesSection
        }
        .listSectionSpacing(.compact)
        .marbleScreen()
        .navigationTitle(Text(L10n.exploreTitle))
        .navigationBarTitleDisplayMode(.inline)
        .accessibilityIdentifier("explore")
        .task(id: rankings.requestKey + "#" + String(reloads)) {
            await reload()
        }
        .onReceive(NotificationCenter.default.publisher(for: ServerEntitlementProvider.didChangeNotification)) { _ in
            reloads += 1
        }
    }

    private func reload() async {
        // The shelf's coffees need no read of their names.
        rankings.names.setOwned(coffees)
        let known = await entitlementProvider?.current()
        guard !Task.isCancelled else {
            return
        }
        await rankings.load(entitlement: known)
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

    private var coffeesSection: some View {
        Section {
            if coffees.isEmpty {
                Text(L10n.exploreCoffeesEmpty)
                    .secondaryText()
                    .accessibilityIdentifier("explore-coffees-empty")
            }
            ForEach(coffees) { coffee in
                NavigationLink(value: ExploreBeanRoute(beanID: coffee.beanID, title: coffee.title)) {
                    Text(verbatim: coffee.title)
                        .foregroundStyle(Theme.textPrimary)
                        .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                }
                .accessibilityIdentifier("explore-coffee")
            }
        } header: {
            ThemeBeanFormHeader(title: L10n.exploreCoffeesHeader, icon: Theme.Art.iconBeanAmber)
        }
        .cardRow()
    }

    private var rankingsSection: some View {
        Section {
            facetPicker
            valuePicker
            rankingContent
        } header: {
            ThemeBeanFormHeader(title: L10n.exploreRankingsHeader, icon: Theme.Art.iconStar)
        }
        .cardRow()
    }

    /// "Shown when at least 5 people rated", once for the whole screen, and how fresh the numbers are.
    private var notesSection: some View {
        Section {
            VStack(alignment: .leading, spacing: 4) {
                Text(L10n.exploreFiveRaters)
                Text(L10n.exploreFreshness)
            }
            .font(.footnote)
            .secondaryText()
            .fixedSize(horizontal: false, vertical: true)
            .accessibilityElement(children: .combine)
            .accessibilityIdentifier("explore-five-raters")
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

    /// One place: the rank, the coffee and its overall, in the server's order, never marked or moved. VoiceOver reads
    /// "Rank 1, Ethiopia Guji, overall 4.2 of 5".
    private func rankingRow(_ row: RankingRow) -> some View {
        let title = rowTitle(row)
        let overall = row.overall.formatted(StatisticsRules.meanStyle().locale(locale))
        let known = rankings.names.title(of: row.beanID, vocabulary: vocabulary, language: language)
        return NavigationLink(value: ExploreBeanRoute(beanID: row.beanID, title: known)) {
            HStack(alignment: .firstTextBaseline, spacing: 12) {
                Text(verbatim: row.rank.formatted(.number.locale(locale)))
                    .font(.headline)
                    .monospacedDigit()
                    .accentText()
                Text(verbatim: title)
                    .foregroundStyle(Theme.textPrimary)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
                Text(verbatim: overall)
                    .monospacedDigit()
                    .foregroundStyle(Theme.textPrimary)
            }
            .frame(minHeight: 44)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(verbatim: L10n.exploreRankSpoken(
            row.rank.formatted(.number.locale(locale)),
            title,
            AccessibilityValue.ofScale(overall, maximum: Vocabulary.Ranges.scale.maximum, locale: locale)
        )))
        .accessibilityAddTraits(.isButton)
        .accessibilityIdentifier("explore-rank-row")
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
