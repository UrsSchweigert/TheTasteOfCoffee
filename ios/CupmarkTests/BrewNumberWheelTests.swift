import XCTest
@testable import Cupmark

/// The wheel and chips for the numbers of the brew form (M14-T15): wheel position to value and back for dose, water,
/// temperature and grind, with ranges and steps from the vocabulary; chips from the bundled reference recipes.
@MainActor
final class BrewNumberWheelTests: XCTestCase {
    private var appBundle: Bundle { Bundle(for: AppBundleToken.self) }

    func testDoseHasTwoWheelsAndEveryStepOfTheRangeRoundTrips() throws {
        let wheel = BrewNumberWheel(field: .dose)
        XCTAssertTrue(wheel.hasTenths, "the dose is in tenths of a gram")
        let range = BrewNumberField.dose.range
        XCTAssertEqual(wheel.wholes.first, Int(range.minimum))
        XCTAssertEqual(wheel.wholes.last, Int(range.maximum))
        for value in wheel.values {
            let parts = try XCTUnwrap(wheel.components(of: value))
            XCTAssertTrue(wheel.tenths(forWhole: parts.whole).contains(parts.tenth), "\(value)")
            XCTAssertEqual(try XCTUnwrap(wheel.value(whole: parts.whole, tenth: parts.tenth)), value, accuracy: 1e-9)
        }
    }

    func testTheTenthsStopAtTheEndsOfTheRange() {
        let wheel = BrewNumberWheel(field: .dose)
        let range = BrewNumberField.dose.range
        XCTAssertEqual(wheel.tenths(forWhole: Int(range.maximum)), [0], "nothing above the maximum")
        XCTAssertEqual(wheel.value(whole: Int(range.maximum), tenth: 7), range.maximum, "a tenth past the end moves back into range")
        XCTAssertEqual(wheel.tenths(forWhole: Int(range.minimum)).count, 10)
    }

    func testTheOtherFieldsHaveOneWheelOverAllStepsAndRoundTrip() throws {
        for field in [BrewNumberField.water, .temperature, .grind] {
            let wheel = BrewNumberWheel(field: field)
            XCTAssertFalse(wheel.hasTenths, "\(field)")
            XCTAssertEqual(wheel.values.count, field.range.stepCount + 1, "\(field)")
            XCTAssertEqual(wheel.values.first, field.range.minimum)
            XCTAssertEqual(try XCTUnwrap(wheel.values.last), field.range.maximum, accuracy: 1e-9)
            for (index, value) in wheel.values.enumerated() {
                XCTAssertEqual(wheel.index(of: value), index, "\(field) \(value)")
                XCTAssertEqual(try XCTUnwrap(wheel.value(atIndex: index)), value, accuracy: 1e-9)
            }
        }
    }

    func testAValueOffTheStepsIsMovedOntoOneInRange() {
        let wheel = BrewNumberWheel(field: .grind)
        XCTAssertEqual(wheel.index(of: 0), 0)
        XCTAssertEqual(wheel.index(of: 99), wheel.values.count - 1)
        XCTAssertNil(wheel.index(of: .nan))
    }

    func testChipsComeFromTheBundledRecipesOfTheMethodOnly() throws {
        let set = ReferenceRecipeSet.load(from: appBundle)
        XCTAssertFalse(set.isEmpty)
        for method in Vocabulary.Method.allCases {
            for field in BrewNumberField.allCases {
                let chips = set.chipValues(for: field, method: method)
                XCTAssertLessThanOrEqual(chips.count, 4)
                XCTAssertEqual(chips, chips.sorted(), "ascending")
                let published = Set(set.recipes.filter { $0.method == method }.compactMap { BrewDraft($0.parameters).value(of: field) })
                for chip in chips {
                    XCTAssertTrue(published.contains(chip), "\(method) \(field) \(chip)")
                    XCTAssertTrue(field.range.contains(chip), "\(method) \(field) \(chip)")
                }
            }
        }
        XCTAssertFalse(set.chipValues(for: .dose, method: .v60).isEmpty, "a filter method has dose chips")
        XCTAssertTrue(set.chipValues(for: .dose, method: .fullyAutomatic).isEmpty, "a machine method has no grams")
    }

    func testTheModelOffersChipsForTheMethodAndSetsAChipAsATouchedValue() throws {
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        let model = BrewFormModel(shelfEntry: entry.localID, store: store, haptics: HapticsSpy(), referenceRecipes: ReferenceRecipeSet.load(from: appBundle))
        XCTAssertTrue(model.chipValues(for: .dose).isEmpty, "no method, no chips")
        model.method = .v60
        let chips = model.chipValues(for: .dose)
        let chip = try XCTUnwrap(chips.first)
        model.setValue(chip, of: .dose)
        XCTAssertEqual(model.draft.value(of: .dose), chip)
        model.method = .espresso
        XCTAssertEqual(model.draft.value(of: .dose), chip, "a touched field is not seeded again")
        model.setValue(5000, of: .dose)
        XCTAssertEqual(model.draft.value(of: .dose), BrewNumberField.dose.range.maximum, "kept in range")
    }

    func testTheSheetStartsAtTheValueElseWhereTheStepperWould() throws {
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        let model = BrewFormModel(shelfEntry: entry.localID, store: store, haptics: HapticsSpy(), referenceRecipes: .empty)
        XCTAssertEqual(model.sheetStart(for: .water), BrewNumberField.water.range.middle)
        model.setValue(250, of: .water)
        XCTAssertEqual(model.sheetStart(for: .water), 250)
    }

    func testTheSheetsStringsExistInBothLanguages() {
        for key in ["brew.number.done", "brew.number.typical", "brew.number.choose"] {
            XCTAssertNotEqual(String(localized: String.LocalizationValue(key), bundle: appBundle), key)
        }
    }
}
