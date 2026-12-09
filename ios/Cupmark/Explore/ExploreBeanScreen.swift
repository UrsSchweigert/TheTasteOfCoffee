import SwiftUI

/// The bean page of Explore (M4-T25, docs/04 F4): the number of raters and the overall, then, for a user with paid
/// access, the mean and spread per criterion, the most-picked flavour notes, the buy-again share, the intensities and
/// the method breakdown. Each part the server left out (fewer than the minimum of contributors) is simply absent; one line says so
/// for the whole page. A free user sees the overall of a bean they rated (give-to-get) and the paywall entry, or the
/// locked state for a bean they did not rate. Every number is the server's; nothing is computed, stored or queued.
struct ExploreBeanScreen: View {
    let vocabulary: VocabularyStore
    let language: VocabularyLanguage
    /// The title the list showed, until the page has read the bean.
    let shownTitle: String?
    @State private var model: ExploreBeanModel
    /// Counts the reasons to read again (an entitlement change, Try Again): the task's id, so a running read is
    /// cancelled and replaced, never doubled.
    @State private var reloads = 0
    @Environment(\.entitlementProvider) private var entitlementProvider
    @Environment(\.locale) private var locale

    init(route: ExploreBeanRoute, reader: (any ExploreReading)?, names: ExploreNames, vocabulary: VocabularyStore, language: VocabularyLanguage) {
        self.vocabulary = vocabulary
        self.language = language
        shownTitle = route.title
        _model = State(initialValue: ExploreBeanModel(beanID: route.beanID, reader: reader, names: names))
    }

    var body: some View {
        List {
            content
            notesSection
        }
        .listSectionSpacing(.compact)
        .marbleScreen()
        .navigationTitle(Text(verbatim: title))
        .navigationBarTitleDisplayMode(.inline)
        .accessibilityIdentifier("explore-bean")
        .task(id: reloads) {
            await reload()
        }
        // A method picked in the recipe section is read once (M4-T26), and again on Try Again after a failed read;
        // the load reads the first one itself.
        .task(id: model.recipeReadKey) {
            await model.loadRecipes()
        }
        .onReceive(NotificationCenter.default.publisher(for: ServerEntitlementProvider.didChangeNotification)) { _ in
            reloads += 1
        }
    }

    private func reload() async {
        let entitlement = await entitlementProvider?.current()
        guard !Task.isCancelled else {
            return
        }
        await model.load(entitlement: entitlement)
    }

    /// The list's title, else the shelf's or the read bean's, else a plain word.
    private var title: String {
        shownTitle
            ?? model.names.title(of: model.beanID, vocabulary: vocabulary, language: language)
            ?? L10n.exploreCoffeeFallback
    }

    @ViewBuilder
    private var content: some View {
        switch model.state {
        case .loading:
            Section {
                ProgressView()
                    .frame(maxWidth: .infinity, minHeight: 44)
                    .accessibilityLabel(Text(L10n.exploreLoading))
            }
            .cardRow()
        case .numbers(let numbers):
            overallSection(numbers)
            if numbers.isOverallOnly {
                Section {
                    UpgradeEntry(text: L10n.exploreBeanOverallOnly, access: .allowed, identifier: "explore-bean-upgrade")
                }
                .cardRow()
            } else {
                criteriaSection(numbers.criteria)
                notesAndBuyAgainSection(numbers)
                intensitiesSection(numbers.intensities)
                methodsSection(numbers.methods)
                recipesSection
            }
        case .notEnoughRatings:
            messageSection(L10n.coffeeAveragesCommunityNotEnough, identifier: "explore-bean-not-enough")
        case .notAvailable:
            messageSection(L10n.exploreNotAvailable, identifier: "explore-bean-not-available")
        case .locked:
            Section {
                UpgradeEntry(text: L10n.exploreBeanLocked, access: .allowed, identifier: "explore-bean-locked")
            }
            .cardRow()
        case .failed:
            Section {
                Text(L10n.exploreFailed)
                    .secondaryText()
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                    .accessibilityIdentifier("explore-bean-failed")
                Button {
                    reloads += 1
                } label: {
                    Text(L10n.lookupRetry)
                        .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                }
                .tint(Theme.accent)
                .accessibilityIdentifier("explore-bean-retry")
            }
            .cardRow()
        }
    }

    private func messageSection(_ text: LocalizedStringKey, identifier: String) -> some View {
        Section {
            Text(text)
                .secondaryText()
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                .accessibilityIdentifier(identifier)
        }
        .cardRow()
    }

    // MARK: - The parts

    /// "4.2 of 5" and "from 12 raters", with "Not verified" for a bean a user added.
    private func overallSection(_ numbers: BeanPageNumbers) -> some View {
        let value = CommunityValue(mean: numbers.overall, raters: numbers.raters)
        let unverified = numbers.verified == false
        return Section {
            VStack(alignment: .leading, spacing: 4) {
                Text(verbatim: AccessibilityValue.ofScale(mean(numbers.overall), maximum: Vocabulary.Ranges.scale.maximum, locale: locale))
                    .font(.title2.weight(.semibold))
                    .monospacedDigit()
                    .foregroundStyle(Theme.textPrimary)
                Text(verbatim: L10n.exploreRaters(numbers.raters.formatted(.number.locale(locale))))
                    .font(.footnote)
                    .secondaryText()
                if unverified {
                    CommunityUnverifiedLabel()
                }
            }
            .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(Text(verbatim: CommunityText.spoken(value, unverified: unverified, locale: locale)))
            .accessibilityIdentifier("explore-bean-overall")
        } header: {
            ThemeBeanFormHeader(title: L10n.exploreOverallHeader, icon: Theme.Art.iconBeanAmber)
        }
        .cardRow()
    }

    @ViewBuilder
    private func criteriaSection(_ criteria: [BeanPageCriterion]) -> some View {
        if !criteria.isEmpty {
            Section {
                ForEach(criteria) { row in
                    criterionRow(row)
                }
            } header: {
                ThemeBeanFormHeader(title: L10n.exploreCriteriaHeader, icon: Theme.Art.iconStatistics)
            }
            .cardRow()
        }
    }

    /// "Acidity  3.8 ± 0.4"; VoiceOver "Acidity, 3.8 of 5, spread 0.4".
    private func criterionRow(_ row: BeanPageCriterion) -> some View {
        let label = VocabularyLabels.label(for: row.criterion, in: vocabulary, language: language)
        let value = mean(row.mean)
        let spread = mean(row.spread)
        return HStack(alignment: .firstTextBaseline) {
            Text(verbatim: label)
                .foregroundStyle(Theme.textPrimary)
                .frame(maxWidth: .infinity, alignment: .leading)
            Text(verbatim: L10n.exploreMeanSpread(value, spread))
                .monospacedDigit()
                .foregroundStyle(Theme.textPrimary)
        }
        .frame(minHeight: 44)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(verbatim: label))
        .accessibilityValue(Text(verbatim: L10n.exploreMeanSpreadSpoken(
            AccessibilityValue.ofScale(value, maximum: Vocabulary.Ranges.scale.maximum, locale: locale),
            spread
        )))
        .accessibilityIdentifier("explore-bean-criterion")
    }

    @ViewBuilder
    private func notesAndBuyAgainSection(_ numbers: BeanPageNumbers) -> some View {
        let notes = numbers.flavourNotes ?? []
        if !notes.isEmpty || numbers.buyAgainShare != nil {
            Section {
                if !notes.isEmpty {
                    let labels = notes.map { note in VocabularyLabels.label(for: note, in: vocabulary, language: language) }
                    LabeledContent {
                        Text(verbatim: ListFormatter.localizedString(byJoining: labels))
                            .multilineTextAlignment(.trailing)
                    } label: {
                        Text(L10n.exploreNotes)
                    }
                    .frame(minHeight: 44)
                    .accessibilityElement(children: .combine)
                    .accessibilityIdentifier("explore-bean-notes")
                }
                if let share = numbers.buyAgainShare {
                    LabeledContent {
                        Text(verbatim: percent(share))
                            .monospacedDigit()
                    } label: {
                        Text(L10n.exploreBuyAgain)
                    }
                    .frame(minHeight: 44)
                    .accessibilityElement(children: .combine)
                    .accessibilityIdentifier("explore-bean-buy-again")
                }
            } header: {
                ThemeBeanFormHeader(title: L10n.exploreTasteHeader, icon: Theme.Art.iconBeanAmber)
            }
            .cardRow()
        }
    }

    /// One line per dimension the server returned: "Body: light 20 %, medium 50 %, full 30 %".
    @ViewBuilder
    private func intensitiesSection(_ intensities: [BeanPageIntensity]) -> some View {
        if !intensities.isEmpty {
            Section {
                ForEach(intensities) { row in
                    LabeledContent {
                        Text(verbatim: shares(of: row))
                            .monospacedDigit()
                            .multilineTextAlignment(.trailing)
                    } label: {
                        Text(verbatim: VocabularyLabels.label(for: row.dimension, in: vocabulary, language: language))
                    }
                    .frame(minHeight: 44)
                    .accessibilityElement(children: .combine)
                    .accessibilityIdentifier("explore-bean-intensity")
                }
            } header: {
                ThemeBeanFormHeader(title: L10n.exploreIntensitiesHeader, icon: Theme.Art.iconStatistics)
            }
            .cardRow()
        }
    }

    /// The method breakdown, best first in the server's order.
    @ViewBuilder
    private func methodsSection(_ methods: [BeanPageMethod]?) -> some View {
        if let methods, !methods.isEmpty {
            Section {
                ForEach(methods) { row in
                    let label = VocabularyLabels.label(for: row.method, in: vocabulary, language: language)
                    let value = mean(row.overall)
                    HStack(alignment: .firstTextBaseline) {
                        Text(verbatim: label)
                            .foregroundStyle(Theme.textPrimary)
                            .frame(maxWidth: .infinity, alignment: .leading)
                        Text(verbatim: value)
                            .monospacedDigit()
                            .foregroundStyle(Theme.textPrimary)
                    }
                    .frame(minHeight: 44)
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel(Text(verbatim: label))
                    .accessibilityValue(Text(verbatim: AccessibilityValue.ofScale(value, maximum: Vocabulary.Ranges.scale.maximum, locale: locale)))
                    .accessibilityIdentifier("explore-bean-method")
                }
            } header: {
                ThemeBeanFormHeader(title: L10n.exploreMethodsHeader, icon: Theme.Art.iconStatistics)
            }
            .cardRow()
        }
    }

    // MARK: - The recipe section (M4-T26)

    /// The ranges of one method picked from the method breakdown: the community's (the top-scoring quarter of cups,
    /// labelled so) for the parameters the server returned, and the published reference's, labelled "Reference", each
    /// in its own row and never merged. Only for paid access (`recipeMethods` is empty otherwise).
    @ViewBuilder
    private var recipesSection: some View {
        let methods = model.recipeMethods
        if !methods.isEmpty {
            Section {
                Picker(selection: recipeMethodBinding) {
                    ForEach(methods, id: \.self) { method in
                        Text(verbatim: VocabularyLabels.label(for: method, in: vocabulary, language: language))
                            .tag(Optional(method))
                    }
                } label: {
                    Text(L10n.exploreRecipesMethod)
                }
                .pickerStyle(.menu)
                .tint(Theme.accent)
                .frame(minHeight: 44)
                .accessibilityIdentifier("explore-recipes-method")
                recipeRows
            } header: {
                ThemeBeanFormHeader(
                    title: L10n.exploreRecipesHeader,
                    icon: Theme.Art.iconStatistics,
                    info: InfoSpec(L10n.exploreRecipesNote, identifier: "info-explore-recipes")
                )
            } footer: {
                Text(L10n.exploreRecipesFooter)
                    .sectionNotePlate()
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("explore-recipes-footer")
            }
            .cardRow()
        }
    }

    private var recipeMethodBinding: Binding<Vocabulary.Method?> {
        Binding {
            model.recipeMethod
        } set: { method in
            if let method {
                model.pickRecipeMethod(method)
            }
        }
    }

    @ViewBuilder
    private var recipeRows: some View {
        if model.recipeRead == .locked {
            UpgradeEntry(text: L10n.exploreBeanOverallOnly, access: .allowed, identifier: "explore-recipes-upgrade")
        } else if let display = model.recipeDisplay {
            if model.recipeRead == .loading {
                ProgressView()
                    .frame(maxWidth: .infinity, minHeight: 44)
                    .accessibilityLabel(Text(L10n.exploreLoading))
                    .accessibilityIdentifier("explore-recipes-loading")
            }
            if model.recipeReadFailed {
                Text(L10n.exploreRecipesFailed)
                    .secondaryText()
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                    .accessibilityIdentifier("explore-recipes-failed")
                Button {
                    model.retryRecipes()
                } label: {
                    Text(L10n.lookupRetry)
                        .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                }
                .tint(Theme.accent)
                .accessibilityIdentifier("explore-recipes-retry")
            }
            if display.isEmpty, model.recipeRead != .loading, !model.recipeReadFailed {
                Text(L10n.exploreRecipesNone)
                    .secondaryText()
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                    .accessibilityIdentifier("explore-recipes-none")
            }
            ForEach(display.machineSteps) { step in
                machineStepRow(step)
            }
            ForEach(display.parameters) { row in
                if let community = row.community {
                    recipeRow(row.parameter, community, source: .community)
                }
                if let reference = row.reference {
                    recipeRow(row.parameter, reference, source: .reference)
                }
            }
        }
    }

    /// "Ratio" over "Community, top quarter" or "Reference", and the range; VoiceOver "Ratio, Reference", "15.1 to 16.7".
    private func recipeRow(_ parameter: RecipeParameter, _ range: RecipeRange, source: RecipeRangeSource) -> some View {
        let parameterLabel = parameterName(parameter)
        let sourceLabel = source == .community ? L10n.exploreRecipeCommunity() : L10n.exploreRecipeReference()
        let identifier = source == .community ? "explore-recipe-community" : "explore-recipe-reference"
        return LabeledContent {
            Text(verbatim: RecipeRangeFormat.text(range, of: parameter, locale: locale))
                .monospacedDigit()
                .multilineTextAlignment(.trailing)
                .foregroundStyle(Theme.textPrimary)
        } label: {
            VStack(alignment: .leading, spacing: 2) {
                Text(verbatim: parameterLabel)
                    .foregroundStyle(Theme.textPrimary)
                Text(verbatim: sourceLabel)
                    .font(.footnote)
                    .secondaryText()
            }
        }
        .frame(minHeight: 44)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(verbatim: L10n.exploreRecipeRowSpoken(parameterLabel, sourceLabel)))
        .accessibilityValue(Text(verbatim: RecipeRangeFormat.text(range, of: parameter, spoken: true, locale: locale)))
        .accessibilityIdentifier("\(identifier)-\(parameter.rawValue)")
    }

    /// "Strength" over "Community, most chosen", and the step's name ("Strong"); a machine method shows steps, not grams.
    private func machineStepRow(_ step: MachineStepRow) -> some View {
        let parameterLabel: String
        let valueLabel: String
        switch step {
        case .strength(let strength):
            parameterLabel = L10n.exploreRecipeMachineStrength()
            valueLabel = VocabularyLabels.label(for: strength, in: vocabulary, language: language)
        case .amount(let amount):
            parameterLabel = L10n.exploreRecipeMachineAmount()
            valueLabel = VocabularyLabels.label(for: amount, in: vocabulary, language: language)
        }
        let sourceLabel = L10n.exploreRecipeMostChosen()
        return LabeledContent {
            Text(verbatim: valueLabel)
                .multilineTextAlignment(.trailing)
                .foregroundStyle(Theme.textPrimary)
        } label: {
            VStack(alignment: .leading, spacing: 2) {
                Text(verbatim: parameterLabel)
                    .foregroundStyle(Theme.textPrimary)
                Text(verbatim: sourceLabel)
                    .font(.footnote)
                    .secondaryText()
            }
        }
        .frame(minHeight: 44)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(verbatim: L10n.exploreRecipeRowSpoken(parameterLabel, sourceLabel)))
        .accessibilityValue(Text(verbatim: valueLabel))
        .accessibilityIdentifier("explore-recipe-machine-\(step.id)")
    }

    private func parameterName(_ parameter: RecipeParameter) -> String {
        switch parameter {
        case .ratio:
            return L10n.startingPointFieldRatio()
        case .temperature:
            return L10n.startingPointFieldTemperature()
        case .grind:
            return L10n.startingPointFieldGrind()
        case .time:
            return L10n.startingPointFieldTime()
        }
    }

    /// "Shown when at least 3 people rated", once for the page, and how fresh the numbers are.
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

    // MARK: - Formatting

    private func mean(_ value: Double) -> String {
        value.formatted(StatisticsRules.meanStyle().locale(locale))
    }

    private func percent(_ share: Double) -> String {
        share.formatted(.percent.precision(.fractionLength(0)).locale(locale))
    }

    private func shares(of row: BeanPageIntensity) -> String {
        var parts: [String] = []
        for level in Vocabulary.IntensityLevel.allCases {
            guard let share = row.shares[level] else {
                continue
            }
            let label = VocabularyLabels.label(for: level, in: vocabulary, language: language)
            parts.append(L10n.exploreLevelShare(label, percent(share)))
        }
        return ListFormatter.localizedString(byJoining: parts)
    }
}
