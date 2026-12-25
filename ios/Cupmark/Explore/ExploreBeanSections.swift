import SwiftUI

/// The parts of a bean's community page that hold the criteria, the intensities, the method breakdown and the recipe
/// ranges, shared by the bean page of Explore (in its list) and the "Details" group of the title screen's community panel
/// (in a card). Every number is the server's, as the model holds it; nothing is computed here. The parts are plain
/// `Section`s, so a list shows them as cards and a stack shows them one under the other.
@MainActor
struct ExploreBeanSections {
    let model: ExploreBeanModel
    let vocabulary: VocabularyStore
    let language: VocabularyLanguage
    let locale: Locale

    @ViewBuilder
    func criteriaSection(_ criteria: [BeanPageCriterion]) -> some View {
        if !criteria.isEmpty {
            Section {
                ForEach(criteria) { row in
                    criterionRow(row)
                }
            } header: {
                ThemeBeanFormHeader(title: L10n.exploreCriteriaHeader, icon: Theme.Icon.statistics)
            }
            .cardRow()
        }
    }

    /// "Acidity  3.8 ± 0.4"; VoiceOver "Acidity, 3.8 of 5, spread 0.4".
    func criterionRow(_ row: BeanPageCriterion) -> some View {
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

    /// One line per dimension the server returned: "Body: light 20 %, medium 50 %, full 30 %".
    @ViewBuilder
    func intensitiesSection(_ intensities: [BeanPageIntensity]) -> some View {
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
                ThemeBeanFormHeader(title: L10n.exploreIntensitiesHeader, icon: Theme.Icon.statistics)
            }
            .cardRow()
        }
    }

    /// The method breakdown, best first in the server's order.
    @ViewBuilder
    func methodsSection(_ methods: [BeanPageMethod]?) -> some View {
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
                ThemeBeanFormHeader(title: L10n.exploreMethodsHeader, icon: Theme.Icon.statistics)
            }
            .cardRow()
        }
    }

    // MARK: - The recipe section

    /// The ranges of one method picked from the method breakdown: the community's (the top-scoring quarter of cups,
    /// labelled so) for the parameters the server returned, and the published reference's, labelled "Reference", each
    /// in its own row and never merged. Only for paid access (`recipeMethods` is empty otherwise).
    @ViewBuilder
    var recipesSection: some View {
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
                    icon: Theme.Icon.statistics,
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

    var recipeMethodBinding: Binding<Vocabulary.Method?> {
        Binding {
            model.recipeMethod
        } set: { method in
            if let method {
                model.pickRecipeMethod(method)
            }
        }
    }

    @ViewBuilder
    var recipeRows: some View {
        if model.recipeRead == .locked {
            UpgradeEntry(text: L10n.exploreBeanOverallOnly, access: .allowed, identifier: "explore-recipes-upgrade")
        } else if model.recipeRead == .localOnly {
            LocalOnlyNote(identifier: "explore-recipes-local-only")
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
                .buttonStyle(.borderless)
                .tint(Theme.accent)
                .minimumTapTarget()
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
    func recipeRow(_ parameter: RecipeParameter, _ range: RecipeRange, source: RecipeRangeSource) -> some View {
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
    func machineStepRow(_ step: MachineStepRow) -> some View {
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

    func parameterName(_ parameter: RecipeParameter) -> String {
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

    // MARK: - Formatting

    func mean(_ value: Double) -> String {
        value.formatted(StatisticsRules.meanStyle().locale(locale))
    }

    func percent(_ share: Double) -> String {
        share.formatted(.percent.precision(.fractionLength(0)).locale(locale))
    }

    func shares(of row: BeanPageIntensity) -> String {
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
