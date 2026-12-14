import Charts
import SwiftUI

/// "Your coffee year" (M12-T24, ADR 0083 points c and g), opened from Statistics by a subscriber or a person in the trial.
/// Read-only: no input but two pick lists (the year, the criterion of the taste chart), it writes nothing and calls no
/// route, so it works offline.
///
/// - Cups per month: a bar chart; VoiceOver reads one summary of it (the cups of the year and the busiest month).
/// - Taste over the months: the mean of one criterion per month, a line chart, with a summary for VoiceOver.
/// - The best bag per method, by the rule of the free "best" (`StatisticsRules.minimumRatedBrews`).
/// - The cost per cup, only for brews whose bag has a price and which have a dose, from the price band (a range).
///
/// Labels come from contracts/i18n (`Text(verbatim:)`) and the String Catalog; a bag is shown with `BeanSummaryView`, so
/// own and catalogue text only appear through `Text(verbatim:)`. Charts sit on cards, never on the marble.
struct CoffeeYearScreen: View {
    let store: AccountStore
    let vocabulary: VocabularyStore
    let language: VocabularyLanguage
    @State private var model: CoffeeYearModel
    @Environment(\.locale) private var locale

    init(store: AccountStore, vocabulary: VocabularyStore, language: VocabularyLanguage) {
        self.store = store
        self.vocabulary = vocabulary
        self.language = language
        _model = State(initialValue: CoffeeYearModel(store: store))
    }

    var body: some View {
        List {
            if model.loadFailed {
                Section {
                    Text(L10n.statisticsLoadFailed)
                        .foregroundStyle(Theme.textPrimary)
                }
                .cardRow()
            } else if let year = model.coffeeYear {
                yearPickerSection
                if year.isEmpty {
                    Section {
                        Text(L10n.coffeeYearEmpty)
                            .secondaryText()
                            .accessibilityIdentifier("coffee-year-empty")
                    }
                    .cardRow()
                } else {
                    cupsSection(year)
                    tasteSection(year)
                    bestBagsSection(year)
                    costSection(year)
                    shareSection(year)
                }
            } else {
                ProgressView()
                    .accessibilityLabel(Text(L10n.statisticsLoading))
                    .cardRow()
            }
        }
        .listSectionSpacing(.compact)
        .marbleScreen()
        .navigationTitle(Text(L10n.coffeeYearTitle))
        .navigationBarTitleDisplayMode(.inline)
        .onAppear {
            model.reload()
        }
        .onReceive(NotificationCenter.default.publisher(for: AccountStore.didSaveNotification, object: store)) { _ in
            model.reload()
        }
    }

    // MARK: - Sections

    private var yearPickerSection: some View {
        Section {
            MenuPickerRow(
                title: L10n.coffeeYearPicker,
                valueText: Text(verbatim: yearText(model.year)),
                identifier: "coffee-year-picker",
                selection: $model.year
            ) {
                ForEach(model.years, id: \.self) { year in
                    Text(verbatim: yearText(year))
                        .tag(year)
                }
            }
        }
        .cardRow()
    }

    private func cupsSection(_ year: CoffeeYear) -> some View {
        Section {
            LabeledContent {
                Text(year.cups, format: .number)
            } label: {
                Text(L10n.coffeeYearCupsTotal)
            }
            .accessibilityElement(children: .combine)
            .accessibilityIdentifier("coffee-year-cups")
            Chart(year.months, id: \.month) { month in
                BarMark(
                    x: .value(Text(L10n.coffeeYearMonthAxis), month.start, unit: .month),
                    y: .value(Text(L10n.coffeeYearCupsAxis), month.cups)
                )
                .foregroundStyle(Theme.accent)
            }
            .chartXAxis {
                AxisMarks(values: .stride(by: .month, count: 2)) { _ in
                    AxisValueLabel(format: .dateTime.month(.narrow), centered: true)
                        .foregroundStyle(Theme.textSecondary)
                }
            }
            .chartYAxis {
                AxisMarks { _ in
                    AxisGridLine()
                    AxisValueLabel()
                        .foregroundStyle(Theme.textSecondary)
                }
            }
            .frame(minHeight: 160)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(Text(verbatim: CoffeeYearText.cupsSummary(year, locale: locale)))
            .accessibilityIdentifier("coffee-year-cups-chart")
        } header: {
            ThemeFormHeader(title: L10n.coffeeYearCupsHeader)
        }
        .cardRow()
    }

    @ViewBuilder
    private func tasteSection(_ year: CoffeeYear) -> some View {
        Section {
            if year.hasRatings {
                MenuPickerRow(
                    title: L10n.coffeeYearCriterion,
                    valueText: Text(verbatim: label(model.criterion)),
                    identifier: "coffee-year-criterion",
                    selection: $model.criterion
                ) {
                    ForEach(Vocabulary.Criterion.allCases, id: \.self) { criterion in
                        Text(verbatim: label(criterion))
                            .tag(criterion)
                    }
                }
                let points = year.months.compactMap { month in month.mean(of: model.criterion).map { (start: month.start, mean: $0) } }
                Chart(points, id: \.start) { point in
                    LineMark(
                        x: .value(Text(L10n.coffeeYearMonthAxis), point.start, unit: .month),
                        y: .value(Text(verbatim: label(model.criterion)), point.mean)
                    )
                    .foregroundStyle(Theme.accent)
                    PointMark(
                        x: .value(Text(L10n.coffeeYearMonthAxis), point.start, unit: .month),
                        y: .value(Text(verbatim: label(model.criterion)), point.mean)
                    )
                    .foregroundStyle(Theme.accent)
                }
                .chartXScale(domain: (year.months.first?.start ?? Date())...(year.months.last?.start ?? Date()))
                .chartYScale(domain: RatingScale.shownScale.minimum...RatingScale.shownScale.maximum)
                .chartXAxis {
                    AxisMarks(values: .stride(by: .month, count: 2)) { _ in
                        AxisValueLabel(format: .dateTime.month(.narrow))
                            .foregroundStyle(Theme.textSecondary)
                    }
                }
                .chartYAxis {
                    AxisMarks { _ in
                        AxisGridLine()
                        AxisValueLabel()
                            .foregroundStyle(Theme.textSecondary)
                    }
                }
                .frame(minHeight: 160)
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(Text(verbatim: CoffeeYearText.tasteSummary(year, criterion: model.criterion, criterionName: label(model.criterion), locale: locale)))
                .accessibilityIdentifier("coffee-year-taste-chart")
            } else {
                Text(L10n.statisticsNoRatings)
                    .secondaryText()
            }
        } header: {
            ThemeFormHeader(title: L10n.coffeeYearTasteHeader)
        } footer: {
            if year.hasRatings {
                Text(L10n.coffeeYearTasteFooter)
                    .sectionNotePlate()
            }
        }
        .cardRow()
    }

    @ViewBuilder
    private func bestBagsSection(_ year: CoffeeYear) -> some View {
        Section {
            if year.bestBags.isEmpty {
                Text(verbatim: L10n.statisticsMethodsNone(brews: StatisticsRules.minimumRatedBrews.formatted()))
                    .secondaryText()
            } else {
                ForEach(year.bestBags, id: \.method) { best in
                    VStack(alignment: .leading, spacing: 6) {
                        Text(verbatim: label(best.method))
                            .font(.subheadline)
                            .secondaryText()
                        BeanSummaryView(summary: best.bag.summary, vocabulary: vocabulary, language: language)
                        LabeledContent {
                            Text(best.score.mean, format: StatisticsRules.meanStyle())
                                .accentText()
                        } label: {
                            Text(L10n.statisticsMeanOverall)
                        }
                        .font(.subheadline)
                    }
                    .padding(.vertical, 2)
                    .accessibilityElement(children: .combine)
                    .accessibilityIdentifier("coffee-year-best-bag")
                }
            }
        } header: {
            ThemeFormHeader(title: L10n.coffeeYearBestHeader)
        }
        .cardRow()
    }

    @ViewBuilder
    private func costSection(_ year: CoffeeYear) -> some View {
        Section {
            if let cost = year.costPerCup {
                LabeledContent {
                    Text(verbatim: CoffeeYearText.cost(cost, locale: locale))
                        .accentText()
                } label: {
                    Text(L10n.coffeeYearCostYear)
                }
                .accessibilityElement(children: .combine)
                .accessibilityIdentifier("coffee-year-cost")
                ForEach(year.monthsWithCost, id: \.month) { month in
                    if let monthCost = month.costPerCup {
                        LabeledContent {
                            Text(verbatim: CoffeeYearText.cost(monthCost, locale: locale))
                        } label: {
                            Text(verbatim: CoffeeYearText.monthName(month, locale: locale))
                        }
                        .accessibilityElement(children: .combine)
                    }
                }
            } else {
                Text(L10n.coffeeYearCostNone)
                    .secondaryText()
                    .accessibilityIdentifier("coffee-year-cost-none")
            }
        } header: {
            ThemeFormHeader(title: L10n.coffeeYearCostHeader)
        } footer: {
            Text(L10n.coffeeYearCostFooter)
                .sectionNotePlate()
        }
        .cardRow()
    }

    /// The yearly review as an image for the system share sheet (M12-T25): labels and numbers only, never an own name.
    private func shareSection(_ year: CoffeeYear) -> some View {
        let card = YearReviewCard.make(year, labels: ShareCardLabels(vocabulary: vocabulary, language: language))
        let locale = locale
        return Section {
            ShareImageButton(
                title: L10n.coffeeYearShare,
                previewTitle: L10n.shareYearTitle,
                identifier: "coffee-year-share",
                key: card
            ) {
                ShareImageRenderer.image(of: YearReviewImageView(card: card, locale: locale), locale: locale)
            }
        }
        .cardRow()
    }

    // MARK: - Labels

    /// A year without grouping ("2026", never "2,026").
    private func yearText(_ year: Int) -> String {
        year.formatted(.number.grouping(.never).locale(locale))
    }

    /// A vocabulary label from contracts/i18n, the id if the bundle has none.
    private func label<Item: VocabularyItem>(_ item: Item) -> String {
        (try? vocabulary.label(for: item, language: language)) ?? item.rawValue
    }
}
