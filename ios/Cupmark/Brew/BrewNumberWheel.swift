import Foundation

// A wheel and chips for the numbers of the brew form (M14-T15, review N4, docs/04 "stepper or wheel").
//
// Dose in tenths of a gram takes 345 stepper taps from the bottom of its range to 18 g, so a tap on a number's value
// opens a small sheet with a wheel and chips of values that are typical for the method. The stepper stays for fine
// changes. Everything here is closed: the wheel's values are the steps of the field's vocabulary range
// (`Vocabulary.Ranges`), the chips are values of the bundled reference recipes (`ReferenceRecipeSet`); nothing is
// typed (invariant 1) and nothing is stored or sent but the value the draft takes, as a stepper would give it.

/// The positions of a wheel over the steps of a vocabulary range. A range in tenths (dose) has two wheels, whole
/// units and tenths; every other range has one wheel over all its steps.
struct BrewNumberWheel: Equatable, Sendable {
    let range: VocabularyRange

    init(range: VocabularyRange) {
        self.range = range
    }

    init(field: BrewNumberField) {
        self.init(range: field.range)
    }

    /// Whether the wheel has a second component for the tenths.
    var hasTenths: Bool {
        range.multipleOf > 0 && abs(range.multipleOf - 0.1) < 1e-9
    }

    /// Every value of the range, from the minimum in steps of `multipleOf`.
    var values: [Double] {
        (0...range.stepCount).map { index in range.minimum + Double(index) * range.multipleOf }
    }

    /// The whole units of the first component of a two-part wheel, ascending.
    var wholes: [Int] {
        guard hasTenths else {
            return []
        }
        let first = Int(range.minimum.rounded(.down))
        let last = Int(range.maximum.rounded(.down))
        return Array(first...last)
    }

    /// The tenths a whole unit offers: all ten, except at the ends of the range.
    func tenths(forWhole whole: Int) -> [Int] {
        guard hasTenths else {
            return []
        }
        return (0...9).filter { tenth in range.contains(Double(whole) + Double(tenth) / 10) }
    }

    /// The position of `value` on a one-part wheel, after it is moved onto a step in range.
    func index(of value: Double) -> Int? {
        range.snapped(value).map { snapped in Int(((snapped - range.minimum) / range.multipleOf).rounded()) }
    }

    /// The value at `index` of a one-part wheel, kept in range.
    func value(atIndex index: Int) -> Double? {
        range.snapped(range.minimum + Double(index) * range.multipleOf)
    }

    /// The two components of `value` on a two-part wheel.
    func components(of value: Double) -> (whole: Int, tenth: Int)? {
        guard hasTenths, let snapped = range.snapped(value) else {
            return nil
        }
        let tenths = Int((snapped * 10).rounded())
        return (tenths / 10, tenths % 10)
    }

    /// The value of the two components, kept in range: a tenth the whole unit does not offer moves to the nearest one.
    func value(whole: Int, tenth: Int) -> Double? {
        guard hasTenths else {
            return nil
        }
        return range.snapped(Double(whole) + Double(tenth) / 10)
    }
}

extension ReferenceRecipeSet {
    /// The values of `field` that the published recipes of `method` use most, ascending: the chips of the number sheet
    /// (for example 15, 18 and 20 g of dose). A value counts once per recipe; the `limit` most used values stay (a tie
    /// goes to the smaller value), each on a step of the field's range. Empty for a method without recipes and for a
    /// field the method does not allow (a machine method has no grams).
    func chipValues(for field: BrewNumberField, method: Vocabulary.Method, limit: Int = 4) -> [Double] {
        var counts: [Double: Int] = [:]
        for recipe in recipes where recipe.method == method {
            guard let value = BrewDraft(recipe.parameters).value(of: field), field.range.contains(value) else {
                continue
            }
            counts[value, default: 0] += 1
        }
        let ranked = counts.sorted { left, right in
            left.value != right.value ? left.value > right.value : left.key < right.key
        }
        return ranked.prefix(limit).map(\.key).sorted()
    }
}

extension BrewNumberField {
    /// The contract field the number belongs to, for the method rules.
    var brewField: Vocabulary.BrewField {
        switch self {
        case .dose: .doseDg
        case .water: .waterG
        case .temperature: .waterTempC
        case .grind: .grindNormalised
        }
    }
}
