import Foundation

// The recipe section of the bean page (M4-T26, docs/04 F4 "Top recipes", ADR 0047 point 8, ADR 0034 point 8).
//
// Two sources, never merged: the community range is the server's middle half of the top-scoring quarter of cups of
// this bean and method (`GET /beans/{bean_id}/recipes/top`, each part from at least the minimum of raters of that group, no count
// served); the reference range is the p10 to p90 of the bundled published recipes of the method (`typical_ranges`
// of `contracts/reference/recipes.v1.json`), which are not ratings and count no rater. A parameter is decided on its
// own: a bean can show a community time and a reference grind. Nothing here is stored, sent or counted.

/// The four parameters of a top recipe, in the order of docs/04 F4 (ratio, temperature, grind, time).
enum RecipeParameter: String, CaseIterable, Identifiable, Sendable {
    case ratio
    case temperature
    case grind
    case time

    var id: String { rawValue }
}

/// Where a range comes from. Each source has its own label and its own row.
enum RecipeRangeSource: Equatable, Sendable {
    /// The server's top-scoring quarter of cups of this bean and method.
    case community
    /// The published reference recipes of the method (bundled), not community data.
    case reference
}

/// A range in the unit the brew form shows: grams of water per gram of coffee, degrees Celsius, the grind scale of 1
/// to 10, seconds. A side that is nil is open ("up to", "from"); at least one side is set.
struct RecipeRange: Equatable, Sendable {
    let low: Double?
    let high: Double?

    /// Nil when neither side is set, or when both are and do not make a range.
    static func make(low: Double?, high: Double?) -> RecipeRange? {
        switch (low, high) {
        case (nil, nil):
            return nil
        case (.some(let low), .some(let high)):
            return low < high ? RecipeRange(low: low, high: high) : nil
        default:
            return RecipeRange(low: low, high: high)
        }
    }
}

/// One parameter of the section: the community range and the reference range, each nil when absent.
struct RecipeParameterRanges: Identifiable, Equatable, Sendable {
    let parameter: RecipeParameter
    let community: RecipeRange?
    let reference: RecipeRange?

    var id: RecipeParameter { parameter }
}

/// The most chosen step of one wheel of a machine method (M9-T8, ADR 0071): the community's answer for a method that
/// is set in steps, shown in place of grams.
enum MachineStepRow: Equatable, Sendable, Identifiable {
    case strength(Vocabulary.MachineStrength)
    case amount(Vocabulary.MachineAmount)

    var id: String {
        switch self {
        case .strength: return "strength"
        case .amount: return "amount"
        }
    }
}

/// What the recipe section shows for one method of the bean.
struct RecipeRangesDisplay: Equatable, Sendable {
    let method: Vocabulary.Method
    /// Only the parameters with at least one range, in `RecipeParameter` order.
    let parameters: [RecipeParameterRanges]
    /// The most chosen strength and amount of a machine method (community, from the top group), in that order; each
    /// is present only when the server sent it. When there is one, `parameters` is empty: steps are never mixed with
    /// grams (ADR 0071 point 6.3).
    let machineSteps: [MachineStepRow]

    init(method: Vocabulary.Method, parameters: [RecipeParameterRanges], machineSteps: [MachineStepRow] = []) {
        self.method = method
        self.parameters = parameters
        self.machineSteps = machineSteps
    }

    var isEmpty: Bool { parameters.isEmpty && machineSteps.isEmpty }

    /// The display for `method`: the community parts of `top` when its status is `ok`, and the reference spreads of
    /// `reference`. `top` is nil while it is read, when it failed or holds no number: then only the reference shows.
    static func make(method: Vocabulary.Method, top: API.TopRecipes?, reference: ReferenceRange?) -> RecipeRangesDisplay {
        let community = top?.status == .ok ? top : nil
        if method.allows(.machineStrength) || method.allows(.machineAmount), let community {
            var steps: [MachineStepRow] = []
            if let strength = community.machineStrength {
                steps.append(.strength(strength))
            }
            if let amount = community.machineAmount {
                steps.append(.amount(amount))
            }
            if !steps.isEmpty {
                return RecipeRangesDisplay(method: method, parameters: [], machineSteps: steps)
            }
        }
        var rows: [RecipeParameterRanges] = []
        for parameter in RecipeParameter.allCases {
            let row = RecipeParameterRanges(
                parameter: parameter,
                community: communityRange(parameter, in: community),
                reference: referenceRange(parameter, in: reference)
            )
            if row.community != nil || row.reference != nil {
                rows.append(row)
            }
        }
        return RecipeRangesDisplay(method: method, parameters: rows)
    }

    /// The scaled integer edges of the contract, in the shown unit: the ratio in tenths, the grind in half steps.
    private static func communityRange(_ parameter: RecipeParameter, in top: API.TopRecipes?) -> RecipeRange? {
        guard let top else {
            return nil
        }
        switch parameter {
        case .ratio:
            return scaled(top.ratio?.low, top.ratio?.high, divisor: ratioTenths)
        case .temperature:
            return scaled(top.waterTempC?.low, top.waterTempC?.high, divisor: 1)
        case .grind:
            return scaled(top.grindNormalised?.low, top.grindNormalised?.high, divisor: grindHalfSteps)
        case .time:
            return scaled(top.brewTimeS?.low, top.brewTimeS?.high, divisor: 1)
        }
    }

    /// The ratio's unit in the contract: tenths of water per coffee (`RatioRange`).
    private static let ratioTenths = 10.0
    /// The grind's unit in the contract: half steps (`GrindRange`).
    private static let grindHalfSteps = 2.0

    private static func scaled(_ low: Int?, _ high: Int?, divisor: Double) -> RecipeRange? {
        let lowValue = low.map { value in Double(value) / divisor }
        let highValue = high.map { value in Double(value) / divisor }
        return RecipeRange.make(low: lowValue, high: highValue)
    }

    /// The p10 to p90 of the published recipes; nil where the method has none for the parameter.
    private static func referenceRange(_ parameter: RecipeParameter, in reference: ReferenceRange?) -> RecipeRange? {
        guard let reference else {
            return nil
        }
        let spread: ReferenceSpread?
        switch parameter {
        case .ratio:
            spread = reference.ratioWaterPerDose
        case .temperature:
            spread = reference.waterTempC
        case .grind:
            spread = reference.grindNormalised
        case .time:
            spread = reference.brewTimeS
        }
        guard let spread else {
            return nil
        }
        // The decoder keeps only ordered spreads (p10 <= p90). A method whose recipes all agree (espresso grind 3 to
        // 3) has both sides equal and shows one number.
        return RecipeRange(low: spread.p10, high: spread.p90)
    }
}

/// How the recipe section writes a range, in the device locale and with the String Catalog's words.
enum RecipeRangeFormat {
    /// "1:15.0 to 1:16.7", "92°C to 96°C", "4.5 to 7.0", "2:30 to 3:30"; one side only as "up to …" or "from …", and one
    /// number when both sides are equal.
    /// `spoken` gives what VoiceOver reads: the ratio as a plain number (grams of water per gram of coffee, said by the
    /// row's label) and a time in words.
    static func text(_ range: RecipeRange, of parameter: RecipeParameter, spoken: Bool = false, locale: Locale = .current, bundle: Bundle = .main) -> String {
        let low = range.low.map { value in number(value, of: parameter, spoken: spoken, locale: locale, bundle: bundle) }
        let high = range.high.map { value in number(value, of: parameter, spoken: spoken, locale: locale, bundle: bundle) }
        switch (low, high) {
        case (.some(let low), .some(let high)):
            return low == high ? low : L10n.exploreRecipeRange(low, high, bundle: bundle)
        case (.some(let low), nil):
            return L10n.exploreRecipeFrom(low, bundle: bundle)
        case (nil, .some(let high)):
            return L10n.exploreRecipeUpTo(high, bundle: bundle)
        case (nil, nil):
            return ""
        }
    }

    /// One value in the unit the brew form shows.
    static func number(_ value: Double, of parameter: RecipeParameter, spoken: Bool = false, locale: Locale = .current, bundle: Bundle = .main) -> String {
        switch parameter {
        case .ratio:
            let plain = BrewFormat.number(value, fractionDigits: 1, locale: locale)
            return spoken ? plain : L10n.brewRatioValue(plain, bundle: bundle)
        case .temperature:
            return BrewFormat.celsius(value.rounded(), locale: locale)
        case .grind:
            return BrewFormat.number(value, fractionDigits: 1, locale: locale)
        case .time:
            let seconds = Int(value.rounded())
            return spoken ? BrewTimerFormat.spoken(seconds, locale: locale) : BrewTimerFormat.readout(seconds, locale: locale)
        }
    }
}
