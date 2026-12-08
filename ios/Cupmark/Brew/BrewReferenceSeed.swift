import Foundation

// Sensible first values in the brew form (M14-T4, review Q2; M14-T33). A blank form used to start every stepper at
// the middle of its vocabulary range (52.5 g of coffee); now choosing a method always fills dose, water, temperature
// and grind from one bundled reference recipe of that method (ADR 0034), whether or not the phone has earlier brews
// of it. A value the recipe does not publish is inferred from the method's typical range, where the set has one
// (ADR 0034, addendum M14-T33). The numbers are a start, not advice: the form's labels are unchanged, nothing says
// "recommended", and the reference stays apart from community data.
//
// The machine methods (M9-T6, ADR 0071, addendum M9-T6): the bundled set has no recipe of a fully automatic or a pod
// machine, and no published source gives one that would hold for every machine. Their two wheels start at the middle
// step of their vocabulary lists (inferred, by the owner's request of 2026-12-08), through the same seed and the same
// rules: a touched wheel and a copied brew are never overwritten.

/// A field of the brew form that a reference recipe can give its first value.
enum BrewSeedField: CaseIterable, Sendable {
    case dose
    case water
    case temperature
    case grind
    /// The strength wheel of a machine method (M9-T6).
    case machineStrength
    /// The amount wheel of a machine method (M9-T6).
    case machineAmount

    /// The fields a stepper sets (dose, water, temperature, grind): what a reference recipe gives. The other two are
    /// the wheels of a machine method.
    static var stepperFields: [BrewSeedField] {
        BrewNumberField.allCases.map { field in BrewSeedField(field) }
    }

    /// The seed field a stepper belongs to.
    init(_ field: BrewNumberField) {
        switch field {
        case .dose: self = .dose
        case .water: self = .water
        case .temperature: self = .temperature
        case .grind: self = .grind
        }
    }
}

/// The first values one reference recipe gives: only what the recipe defines.
struct BrewReferenceSeed: Equatable, Sendable {
    /// Grams of coffee.
    let dose: Double?
    /// Grams of water (for espresso: in the cup).
    let water: Double?
    /// A temperature in °C, or `cold`.
    let temperature: API.WaterTemperature?
    /// The normalised grind.
    let grind: Double?
    /// The step of the strength wheel (a machine method).
    let machineStrength: Vocabulary.MachineStrength?
    /// The step of the amount wheel (a machine method).
    let machineAmount: Vocabulary.MachineAmount?

    init(
        dose: Double? = nil,
        water: Double? = nil,
        temperature: API.WaterTemperature? = nil,
        grind: Double? = nil,
        machineStrength: Vocabulary.MachineStrength? = nil,
        machineAmount: Vocabulary.MachineAmount? = nil
    ) {
        self.dose = dose
        self.water = water
        self.temperature = temperature
        self.grind = grind
        self.machineStrength = machineStrength
        self.machineAmount = machineAmount
    }

    /// The first values of a method whose rules allow the machine wheels: both at the middle step of their
    /// vocabulary lists (M9-T6). Inferred, not a published recipe: the set has none for a machine method.
    static var machineMiddle: BrewReferenceSeed {
        BrewReferenceSeed(machineStrength: Vocabulary.MachineStrength.middleStep, machineAmount: Vocabulary.MachineAmount.middleStep)
    }

    /// The values of `recipe`, as the form shows them.
    init(_ recipe: ReferenceRecipe) {
        let values = BrewDraft(recipe.parameters)
        self.init(
            dose: values.value(of: .dose),
            water: values.value(of: .water),
            temperature: values.waterTemperature,
            grind: values.value(of: .grind)
        )
    }

    /// The seed with the fields it lacks filled from what is typical for the method among its reference recipes
    /// (M14-T33): the median of the published values, the temperature in whole degrees. A field with no typical
    /// value stays undefined; a field the method does not allow is never applied (`BrewDraft.apply`).
    func inferring(from typical: ReferenceRange?) -> BrewReferenceSeed {
        guard let typical else {
            return self
        }
        return BrewReferenceSeed(
            dose: dose ?? typical.doseG.median,
            water: water ?? typical.waterG.median,
            temperature: temperature ?? typical.waterTempC.map { spread in API.WaterTemperature.celsius(Int(spread.median.rounded())) },
            grind: grind ?? typical.grindNormalised?.median,
            machineStrength: machineStrength,
            machineAmount: machineAmount
        )
    }

    /// Whether the seed has a value for `field`.
    func defines(_ field: BrewSeedField) -> Bool {
        switch field {
        case .dose: dose != nil
        case .water: water != nil
        case .temperature: temperature != nil
        case .grind: grind != nil
        case .machineStrength: machineStrength != nil
        case .machineAmount: machineAmount != nil
        }
    }
}

extension BrewDraft {
    /// Sets `field` from `seed`: moved into the field's vocabulary range and onto a step (a seed outside the range
    /// is clamped), and only where the draft's method allows the field. A field the seed does not define is left as
    /// it is. Returns whether the field has a value from the seed now.
    @discardableResult
    mutating func apply(_ seed: BrewReferenceSeed, to field: BrewSeedField) -> Bool {
        switch field {
        case .dose:
            guard let dose = seed.dose, allows(.doseDg) else {
                return false
            }
            setValue(dose, of: .dose)
            return value(of: .dose) != nil
        case .water:
            guard let water = seed.water, allows(.waterG) else {
                return false
            }
            setValue(water, of: .water)
            return value(of: .water) != nil
        case .grind:
            guard let grind = seed.grind, allows(.grindNormalised) else {
                return false
            }
            setValue(grind, of: .grind)
            return value(of: .grind) != nil
        case .temperature:
            switch seed.temperature {
            case .some(.celsius(let celsius)):
                guard allows(.waterTempC) else {
                    return false
                }
                setValue(Double(celsius), of: .temperature)
                return value(of: .temperature) != nil
            case .some(.special(let special)):
                guard allows(.waterTempSpecial) else {
                    return false
                }
                chooseTemperature(.special(special), seed: nil)
                return temperatureChoice == .special(special)
            case .none:
                return false
            }
        case .machineStrength:
            guard let step = seed.machineStrength, allows(.machineStrength) else {
                return false
            }
            setMachineStrength(step)
            return machineStrength != nil
        case .machineAmount:
            guard let step = seed.machineAmount, allows(.machineAmount) else {
                return false
            }
            setMachineAmount(step)
            return machineAmount != nil
        }
    }

    /// Clears `field`: what a seed of another method had put there goes when the new method's recipe has no value
    /// for it, so the stepper starts where it always did (the latest brew's value, or the middle of its range).
    mutating func clearSeed(of field: BrewSeedField) {
        switch field {
        case .dose:
            setValue(nil, of: .dose)
        case .water:
            setValue(nil, of: .water)
        case .grind:
            setValue(nil, of: .grind)
        case .temperature:
            chooseTemperature(.notSet, seed: nil)
        case .machineStrength:
            setMachineStrength(nil)
        case .machineAmount:
            setMachineAmount(nil)
        }
    }
}

extension ReferenceRecipeSet {
    /// The first values of `method` (M14-T33): those of its seed recipe and, for a field that recipe does not publish,
    /// the method's typical value. A machine method (one whose bundled rules allow the wheels) has both wheels at
    /// their middle step instead (M9-T6): the set holds no recipe of one. Nil for any other method without reference
    /// recipes (batch filter).
    func seed(for method: Vocabulary.Method) -> BrewReferenceSeed? {
        if method.allows(.machineStrength) || method.allows(.machineAmount) {
            return .machineMiddle
        }
        return seedRecipe(for: method).map { recipe in
            BrewReferenceSeed(recipe).inferring(from: typicalRange(for: method))
        }
    }

    /// The one reference recipe a method's first values come from (M14-T4), nil for a method without reference
    /// recipes (batch filter, the machine methods). The set has many recipes per method, so the choice is a
    /// rule, not a list: the recipes with the method's most common published dose (a tie goes to the dose nearer the
    /// method's median dose, then the smaller one); among them the one whose water is nearest the method's median
    /// water; then the one with fewer inferred fields; then the first by id. For espresso that is 18 g in, 36 g out.
    func seedRecipe(for method: Vocabulary.Method) -> ReferenceRecipe? {
        var candidates: [(recipe: ReferenceRecipe, dose: Int, water: Int)] = []
        for recipe in recipes where recipe.method == method {
            if let dose = recipe.parameters.doseDg, let water = recipe.parameters.waterG {
                candidates.append((recipe, Int(dose), Int(water)))
            }
        }
        guard let medianDose = ReferenceRecipeSet.median(candidates.map { candidate in candidate.dose }),
              let medianWater = ReferenceRecipeSet.median(candidates.map { candidate in candidate.water }) else {
            return nil
        }
        var doseCounts: [Int: Int] = [:]
        for candidate in candidates {
            doseCounts[candidate.dose, default: 0] += 1
        }
        var best: (recipe: ReferenceRecipe, dose: Int, water: Int)?
        for candidate in candidates {
            guard let current = best else {
                best = candidate
                continue
            }
            let key = ReferenceRecipeSet.seedOrder(candidate, count: doseCounts[candidate.dose] ?? 0, medianDose: medianDose, medianWater: medianWater)
            let currentKey = ReferenceRecipeSet.seedOrder(current, count: doseCounts[current.dose] ?? 0, medianDose: medianDose, medianWater: medianWater)
            if key.lexicographicallyPrecedes(currentKey) || (key == currentKey && candidate.recipe.id < current.recipe.id) {
                best = candidate
            }
        }
        return best?.recipe
    }

    /// What a candidate is ordered by, smaller first: more recipes with its dose, a dose nearer the median, a smaller
    /// dose, water nearer the median, fewer inferred fields.
    private static func seedOrder(
        _ candidate: (recipe: ReferenceRecipe, dose: Int, water: Int),
        count: Int,
        medianDose: Double,
        medianWater: Double
    ) -> [Double] {
        [
            -Double(count),
            abs(Double(candidate.dose) - medianDose),
            Double(candidate.dose),
            abs(Double(candidate.water) - medianWater),
            Double(candidate.recipe.inferred.count),
        ]
    }

    /// The median of `values` (the mean of the two middle ones for an even count), nil for none.
    static func median(_ values: [Int]) -> Double? {
        guard !values.isEmpty else {
            return nil
        }
        let sorted = values.sorted()
        let middle = sorted.count / 2
        if sorted.count.isMultiple(of: 2) {
            return (Double(sorted[middle - 1]) + Double(sorted[middle])) / 2
        }
        return Double(sorted[middle])
    }
}
