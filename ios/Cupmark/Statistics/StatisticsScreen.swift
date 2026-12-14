import Combine
import SwiftUI

/// Pushes the statistics (value route, so the screen and its model are made only when it
/// opens, not on every evaluation of the shelf).
struct StatisticsRoute: Hashable {}

/// The personal statistics (M2-T28, ADR 0027), opened from the shelf. Read-only: it has no
/// input, writes nothing and calls no route, so it works offline.
///
/// - Brews: the total, the rated ones, and brews per ISO week for the last weeks.
/// - A menu picker at the top (M2-T50) chooses "All methods" or one method that has rated
///   brews; every section below shows the numbers of that choice only. The choice is kept
///   as a method id or "all" (`StatisticsMethodSetting`).
/// - Taste profile: the mean per criterion over the rated brews of the choice; a chosen
///   method below the threshold shows an empty state.
/// - The most-picked flavour notes, the best method and bean by mean `overall` score, and
///   the buy-again share among the ratings that answer it.
///
/// Every threshold and the number format come from `StatisticsRules`. With no rated brews a
/// section shows an empty state instead of zeros. Labels come from contracts/i18n
/// (`Text(verbatim:)`) and the String Catalog; a bean is shown with `BeanSummaryView`, so
/// Open Food Facts text only ever appears through `Text(verbatim:)`.
struct StatisticsScreen: View {
    let store: AccountStore
    let vocabulary: VocabularyStore
    let language: VocabularyLanguage
    @State private var model: StatisticsModel
    @Environment(\.scenePhase) private var scenePhase
    /// Who may open "Your coffee year" (M12-T24): nil until read, which counts as free (never as paid).
    @State private var entitlement: Entitlement?
    @State private var isShowingPaywall = false
    @Environment(\.entitlementProvider) private var entitlementProvider
    @Environment(\.subscriptionStore) private var subscriptionStore

    init(
        store: AccountStore,
        vocabulary: VocabularyStore,
        language: VocabularyLanguage,
        setting: StatisticsMethodSetting = .standard
    ) {
        self.store = store
        self.vocabulary = vocabulary
        self.language = language
        _model = State(initialValue: StatisticsModel(store: store, setting: setting))
    }

    var body: some View {
        List {
            if model.loadFailed {
                Section {
                    Label {
                        Text(L10n.statisticsLoadFailed)
                    } icon: {
                        ThemeGlyph(Theme.Icon.warning)
                            .accessibilityHidden(true)
                    }
                }
                .cardRow()
            } else if let statistics = model.statistics {
                methodPickerSection()
                brewsSection(statistics)
                if statistics.hasBrews {
                    weeksSection(statistics)
                }
                tasteProfileSection(statistics)
                flavourNotesSection(statistics)
                bestSection(statistics)
                buyAgainSection(statistics)
                coffeeYearSection()
            } else {
                ProgressView()
                    .accessibilityLabel(Text(L10n.statisticsLoading))
                    .cardRow()
            }
        }
        .listSectionSpacing(.compact)
        .marbleScreen()
        .navigationTitle(Text(L10n.statisticsTitle))
        .navigationBarTitleDisplayMode(.inline)
        .accessibilityIdentifier("statistics")
        .onAppear {
            model.reload()
        }
        // Read again when the plans close, so a purchase from the locked line opens the coffee year at once.
        .task(id: isShowingPaywall) {
            guard !isShowingPaywall else { return }
            entitlement = await entitlementProvider?.current() ?? .free
        }
        .sheet(isPresented: $isShowingPaywall) {
            PaywallSheet(store: subscriptionStore)
        }
        .onReceive(NotificationCenter.default.publisher(for: AccountStore.didSaveNotification, object: store)) { _ in
            // The sync drain saves once per operation: one read after a run of saves.
            model.scheduleReload()
        }
        .onChange(of: scenePhase) { _, phase in
            // The current week moves on with the calendar.
            if phase == .active {
                model.reload()
            }
        }
    }

    // MARK: - Sections

    @ViewBuilder
    private func brewsSection(_ statistics: PersonalStatistics) -> some View {
        Section {
            if statistics.hasBrews {
                LabeledContent {
                    Text(statistics.totalBrews, format: .number)
                } label: {
                    Text(L10n.statisticsBrewsTotal)
                }
                .accessibilityElement(children: .combine)
                .accessibilityIdentifier("statistics-brews-total")
                LabeledContent {
                    Text(statistics.ratedBrews, format: .number)
                } label: {
                    Text(L10n.statisticsBrewsRated)
                }
            } else {
                emptyText(L10n.statisticsBrewsEmpty)
            }
        } header: {
            ThemeBeanFormHeader(title: L10n.statisticsBrewsHeader, icon: Theme.Icon.statistics)
        }
        .cardRow()
    }

    private func weeksSection(_ statistics: PersonalStatistics) -> some View {
        Section {
            ForEach(statistics.weeks, id: \.start) { week in
                LabeledContent {
                    Text(week.count, format: .number)
                } label: {
                    Text(week.start, format: DisplayDate.day)
                }
                .accessibilityIdentifier("statistics-week")
            }
        } header: {
            ThemeFormHeader(title: L10n.statisticsWeeksHeader)
        } footer: {
            Text(verbatim: L10n.statisticsWeeksFooter(weeks: StatisticsRules.weekCount.formatted()))
                .sectionNotePlate()
        }
        .cardRow()
    }

    @ViewBuilder
    private func tasteProfileSection(_ statistics: PersonalStatistics) -> some View {
        Section {
            if !statistics.hasRatedBrews {
                emptyText(L10n.statisticsNoRatings)
            } else if model.choice.method != nil && !StatisticsRules.hasEnoughRatedBrews(statistics.ratedBrews) {
                // A method below the threshold: the empty state, not zeros.
                emptyText(verbatim: L10n.statisticsMethodsNone(brews: StatisticsRules.minimumRatedBrews.formatted()))
                    .accessibilityIdentifier("statistics-method-below")
            } else if statistics.tasteProfile.isEmpty {
                // Rated, but only on criteria a newer vocabulary has.
                emptyText(L10n.statisticsNoKnownScores)
            } else {
                criterionRows(statistics.tasteProfile)
            }
        } header: {
            ThemeFormHeader(title: L10n.statisticsTasteProfileHeader)
        } footer: {
            if statistics.hasRatedBrews {
                Text(L10n.statisticsTasteProfileFooter)
                    .sectionNotePlate()
            }
        }
        .cardRow()
    }

    /// The method switcher (M2-T50): a menu picker with "All methods" and every method that has
    /// rated brews, labelled from the vocabulary. It filters every section below.
    private func methodPickerSection() -> some View {
        Section {
            MenuPickerRow(
                title: L10n.statisticsMethodPicker,
                valueText: methodChoiceText(model.choice),
                identifier: "statistics-method-picker",
                selection: Binding(get: { model.choice }, set: { choice in model.select(choice) })
            ) {
                Text(L10n.statisticsMethodAll)
                    .tag(StatisticsMethodChoice.all)
                ForEach(model.availableMethods, id: \.self) { method in
                    Text(verbatim: label(method))
                        .tag(StatisticsMethodChoice.method(method))
                        .accessibilityIdentifier("statistics-method-option")
                }
            }
        }
        .cardRow()
    }

    private func methodChoiceText(_ choice: StatisticsMethodChoice) -> Text {
        if let method = choice.method {
            return Text(verbatim: label(method))
        }
        return Text(L10n.statisticsMethodAll)
    }

    private func flavourNotesSection(_ statistics: PersonalStatistics) -> some View {
        Section {
            if !statistics.hasRatedBrews {
                emptyText(L10n.statisticsNoRatings)
            } else if statistics.topFlavourNotes.isEmpty {
                emptyText(L10n.statisticsNotesEmpty)
            } else {
                ForEach(statistics.topFlavourNotes, id: \.note) { entry in
                    LabeledContent {
                        Text(entry.count, format: .number)
                    } label: {
                        Text(verbatim: label(entry.note))
                    }
                    .accessibilityIdentifier("statistics-note")
                }
            }
        } header: {
            ThemeFormHeader(title: L10n.statisticsNotesHeader)
        } footer: {
            if !statistics.topFlavourNotes.isEmpty {
                Text(L10n.statisticsNotesFooter)
                    .sectionNotePlate()
            }
        }
        .cardRow()
    }

    private func bestSection(_ statistics: PersonalStatistics) -> some View {
        Section {
            if !statistics.hasRatedBrews {
                emptyText(L10n.statisticsNoRatings)
            } else {
                // The best method compares methods: with one chosen it has nothing to compare.
                if model.choice.method == nil {
                    bestRow(title: L10n.statisticsBestMethod, score: statistics.bestMethod.map { best in (mean: best.mean, ratedBrews: best.ratedBrews) }) {
                        if let best = statistics.bestMethod {
                            Text(verbatim: label(best.key))
                        }
                    }
                    .accessibilityIdentifier("statistics-best-method")
                }
                bestRow(title: L10n.statisticsBestBean, score: statistics.bestBean.map { best in (mean: best.score.mean, ratedBrews: best.score.ratedBrews) }) {
                    if let best = statistics.bestBean {
                        BeanSummaryView(summary: best.bean.summary, vocabulary: vocabulary, language: language)
                    }
                }
                .accessibilityIdentifier("statistics-best-bean")
            }
        } header: {
            ThemeFormHeader(title: L10n.statisticsBestHeader)
        } footer: {
            if statistics.hasRatedBrews {
                Text(verbatim: L10n.statisticsBestFooter(brews: StatisticsRules.minimumRatedBrews.formatted()))
                    .sectionNotePlate()
            }
        }
        .cardRow()
    }

    private func buyAgainSection(_ statistics: PersonalStatistics) -> some View {
        Section {
            if !statistics.hasRatedBrews {
                emptyText(L10n.statisticsNoRatings)
            } else if let buyAgain = statistics.buyAgain {
                LabeledContent {
                    Text(buyAgain.share, format: StatisticsRules.shareStyle())
                } label: {
                    Text(L10n.statisticsBuyAgainShare)
                }
                .accessibilityIdentifier("statistics-buy-again")
                LabeledContent {
                    Text(buyAgain.answered, format: .number)
                } label: {
                    Text(L10n.statisticsBuyAgainAnswered)
                }
            } else {
                emptyText(L10n.statisticsBuyAgainEmpty)
            }
        } header: {
            ThemeFormHeader(title: L10n.statisticsBuyAgainHeader)
        } footer: {
            if statistics.buyAgain != nil {
                Text(L10n.statisticsBuyAgainFooter)
                    .sectionNotePlate()
            }
        }
        .cardRow()
    }

    /// "Your coffee year" (M12-T24, paid): a subscriber or a person in the trial opens it; a free person sees the title and
    /// one locked line that opens the plans. The free statistics above stay as they are.
    @ViewBuilder
    private func coffeeYearSection() -> some View {
        Section {
            if entitlement?.canAddOrEditPaidContent() == true {
                NavigationLink {
                    CoffeeYearScreen(store: store, vocabulary: vocabulary, language: language)
                } label: {
                    Text(L10n.coffeeYearOpen)
                        .foregroundStyle(Theme.textPrimary)
                        .frame(minHeight: 44, alignment: .leading)
                }
                .accessibilityHint(Text(L10n.coffeeYearOpenHint))
                .accessibilityIdentifier("statistics-coffee-year")
            } else {
                Button {
                    openLockedCoffeeYear()
                } label: {
                    Label {
                        Text(L10n.coffeeYearLocked)
                            .multilineTextAlignment(.leading)
                    } icon: {
                        ThemeGlyph(Theme.Icon.lock)
                            .accessibilityHidden(true)
                    }
                    .foregroundStyle(Theme.accent)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .minimumTapTarget()
                }
                .accessibilityHint(Text(L10n.upgradeEntryHint))
                .accessibilityIdentifier("statistics-coffee-year-locked")
            }
        } header: {
            ThemeFormHeader(title: L10n.coffeeYearTitle)
        }
        .cardRow()
    }

    /// The locked line: the entitlement is read again first, so a subscriber who taps before it was known is not shown the
    /// plans; the line then turns into the link.
    private func openLockedCoffeeYear() {
        Task {
            let current = await entitlementProvider?.current() ?? .free
            entitlement = current
            if !current.canAddOrEditPaidContent() {
                isShowingPaywall = true
            }
        }
    }

    // MARK: - Rows

    private func criterionRows(_ means: [CriterionMean]) -> some View {
        ForEach(means, id: \.criterion) { entry in
            LabeledContent {
                Text(entry.mean, format: StatisticsRules.meanStyle())
                    .accentText()
            } label: {
                Text(verbatim: label(entry.criterion))
            }
        }
    }

    /// A "best" row: its title and what won, with the mean `overall` score and the number
    /// of rated brews, or "not enough rated brews yet".
    private func bestRow<Winner: View>(
        title: LocalizedStringKey,
        score: (mean: Double, ratedBrews: Int)?,
        @ViewBuilder winner: () -> Winner
    ) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(title)
                .font(.subheadline)
                .secondaryText()
            if let score {
                winner()
                LabeledContent {
                    Text(score.mean, format: StatisticsRules.meanStyle())
                        .accentText()
                } label: {
                    Text(L10n.statisticsMeanOverall)
                }
                .font(.subheadline)
                LabeledContent {
                    Text(score.ratedBrews, format: .number)
                } label: {
                    Text(L10n.statisticsBrewsRated)
                }
                .font(.subheadline)
            } else {
                Text(L10n.statisticsBestNone)
                    .secondaryText()
            }
        }
        .padding(.vertical, 2)
        .accessibilityElement(children: .combine)
    }

    private func emptyText(_ key: LocalizedStringKey) -> some View {
        Text(key)
            .secondaryText()
    }

    private func emptyText(verbatim text: String) -> some View {
        Text(verbatim: text)
            .secondaryText()
    }

    /// A vocabulary label from contracts/i18n, the id if the bundle has none.
    private func label<Item: VocabularyItem>(_ item: Item) -> String {
        (try? vocabulary.label(for: item, language: language)) ?? item.rawValue
    }
}
