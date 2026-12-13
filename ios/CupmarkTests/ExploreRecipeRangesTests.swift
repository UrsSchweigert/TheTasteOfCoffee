import XCTest
@testable import Cupmark

/// The display model of the recipe section (M4-T26, ADR 0047 point 8, ADR 0034): the community range of the top-scoring
/// quarter and the reference range of the published recipes are two rows with their own labels, never merged; a
/// parameter is decided on its own; a method without either shows nothing; the reference counts no rater.
final class ExploreRecipeRangesTests: XCTestCase {
    private let english = Locale(identifier: "en_US")

    private func spread(_ low: Double, _ high: Double) -> ReferenceSpread {
        ReferenceSpread(p10: low, median: (low + high) / 2, p90: high)
    }

    private func reference(time: ReferenceSpread? = nil) -> ReferenceRange {
        ReferenceRange(
            recipes: 30, doseG: spread(12, 25), waterG: spread(198, 400), ratioWaterPerDose: spread(15, 16.667),
            waterTempC: spread(88, 96), brewTimeS: time, grindNormalised: spread(4.5, 7)
        )
    }

    func testBothSourcesForTheSameParameterAreTwoRowsAndNeverMerged() throws {
        let top = API.TopRecipes(
            status: .ok,
            ratio: API.RatioRange(low: 160, high: 175),
            waterTempC: API.TemperatureRange(low: 92, high: 95),
            grindNormalised: API.GrindRange(low: 10, high: 13)
        )
        let display = RecipeRangesDisplay.make(method: .kalita, top: top, reference: reference())
        XCTAssertEqual(display.method, .kalita)
        let ratio = try XCTUnwrap(display.parameters.first { row in row.parameter == .ratio })
        XCTAssertEqual(ratio.community, RecipeRange(low: 16, high: 17.5), "tenths of water per coffee, as sent")
        XCTAssertEqual(ratio.reference, RecipeRange(low: 15, high: 16.667), "p10 to p90 of the published recipes")
        let grind = try XCTUnwrap(display.parameters.first { row in row.parameter == .grind })
        XCTAssertEqual(grind.community, RecipeRange(low: 5, high: 6.5), "half steps on the 1 to 10 scale")
        XCTAssertEqual(grind.reference, RecipeRange(low: 4.5, high: 7))
        let temperature = try XCTUnwrap(display.parameters.first { row in row.parameter == .temperature })
        XCTAssertEqual(temperature.community, RecipeRange(low: 92, high: 95))
        XCTAssertEqual(temperature.reference, RecipeRange(low: 88, high: 96))
        XCTAssertNil(display.parameters.first { row in row.parameter == .time }, "neither source has a time")
    }

    func testEachParameterIsDecidedOnItsOwn() {
        let top = API.TopRecipes(status: .ok, brewTimeS: API.BrewTimeRange(low: 150, high: 210))
        let display = RecipeRangesDisplay.make(method: .kalita, top: top, reference: reference())
        XCTAssertEqual(display.parameters.map(\.parameter), [.ratio, .temperature, .grind, .time])
        XCTAssertEqual(display.parameters.map { row in row.community != nil }, [false, false, false, true], "a community time")
        XCTAssertEqual(display.parameters.map { row in row.reference != nil }, [true, true, true, false], "a reference grind")
    }

    func testOnlyTheReferenceShowsUntilTheCommunityHasNumbers() {
        for top in [nil, API.TopRecipes(status: .notEnoughRatings), API.TopRecipes(status: .notAvailable)] as [API.TopRecipes?] {
            let display = RecipeRangesDisplay.make(method: .kalita, top: top, reference: reference())
            XCTAssertFalse(display.isEmpty)
            XCTAssertTrue(display.parameters.allSatisfy { row in row.community == nil }, "no community row without an ok answer")
        }
        // A body that is not ok shows none of its parts, even if one slipped in.
        let stray = API.TopRecipes(status: .notAvailable, ratio: API.RatioRange(low: 150, high: 160))
        let display = RecipeRangesDisplay.make(method: .kalita, top: stray, reference: nil)
        XCTAssertTrue(display.isEmpty)
    }

    func testOnlyTheCommunityShowsForAMethodWithoutAReference() {
        let top = API.TopRecipes(status: .ok, ratio: API.RatioRange(high: 120))
        let display = RecipeRangesDisplay.make(method: .coldBrew, top: top, reference: nil)
        XCTAssertEqual(display.parameters, [RecipeParameterRanges(parameter: .ratio, community: RecipeRange(low: nil, high: 12), reference: nil)])
    }

    func testColdBrewHasNoReferenceRangeInTheBundledSetAndShowsNothing() {
        let bundled = ReferenceRecipeSet.bundled
        XCTAssertNil(bundled.typicalRange(for: .coldBrew), "cold brew has too few recipes for ranges (ADR 0034)")
        XCTAssertNotNil(bundled.typicalRange(for: .v60))
        let display = RecipeRangesDisplay.make(method: .coldBrew, top: nil, reference: bundled.typicalRange(for: .coldBrew))
        XCTAssertTrue(display.isEmpty)
    }

    func testARangeThatIsNotARangeIsLeftOut() {
        let top = API.TopRecipes(
            status: .ok,
            ratio: API.RatioRange(low: 160, high: 150),
            waterTempC: API.TemperatureRange(),
            grindNormalised: API.GrindRange(low: 10, high: 10)
        )
        XCTAssertTrue(RecipeRangesDisplay.make(method: .v60, top: top, reference: nil).isEmpty)
    }

    func testTheTextsOfARange() {
        let ratio = RecipeRange(low: 15, high: 16.7)
        XCTAssertEqual(RecipeRangeFormat.text(ratio, of: .ratio, locale: english), "1:15.0 to 1:16.7")
        XCTAssertEqual(RecipeRangeFormat.text(ratio, of: .ratio, spoken: true, locale: english), "15.0 to 16.7")
        XCTAssertEqual(RecipeRangeFormat.text(RecipeRange(low: 150, high: nil), of: .time, locale: english), "from 2:30")
        XCTAssertEqual(RecipeRangeFormat.text(RecipeRange(low: nil, high: 6.5), of: .grind, locale: english), "up to 6.5")
        XCTAssertEqual(RecipeRangeFormat.text(RecipeRange(low: 3, high: 3), of: .grind, locale: english), "3.0", "one number when the sides agree")
        let spokenTime = RecipeRangeFormat.text(RecipeRange(low: 150, high: 210), of: .time, spoken: true, locale: english)
        XCTAssertTrue(spokenTime.contains("minutes"), "a time is spoken in words: '\(spokenTime)'")
        let temperature = RecipeRangeFormat.text(RecipeRange(low: 92, high: 96), of: .temperature, locale: english)
        XCTAssertTrue(temperature.hasPrefix("92") && temperature.contains(" to 96"), "temperature reads '\(temperature)'")
    }

    func testTheLabelsSayWhereARangeComesFromAndCountNoRater() {
        XCTAssertEqual(L10n.exploreRecipeCommunity(), "Community, top quarter")
        XCTAssertEqual(L10n.exploreRecipeReference(), "Reference")
        XCTAssertFalse(L10n.exploreRecipeReference().contains("rater"))
    }
}

/// M9-T8 (ADR 0071): a machine method shows the community's most chosen steps, not grams.
final class ExploreMachineStepsTests: XCTestCase {
    private func gramReference() -> ReferenceRange {
        let spread = ReferenceSpread(p10: 88, median: 92, p90: 96)
        return ReferenceRange(recipes: 30, doseG: spread, waterG: spread, ratioWaterPerDose: spread, waterTempC: spread, brewTimeS: nil, grindNormalised: nil)
    }

    func testAMachineMethodShowsStrengthThenAmountAndNoGrams() throws {
        let strength = try XCTUnwrap(Vocabulary.MachineStrength.allCases.last)
        let amount = try XCTUnwrap(Vocabulary.MachineAmount.allCases.first)
        let top = API.TopRecipes(status: .ok, machineStrength: strength, machineAmount: amount)
        for method in [Vocabulary.Method.fullyAutomatic, .podMachine] {
            let display = RecipeRangesDisplay.make(method: method, top: top, reference: gramReference())
            XCTAssertEqual(display.machineSteps, [.strength(strength), .amount(amount)])
            XCTAssertTrue(display.parameters.isEmpty, "steps are never mixed with grams")
            XCTAssertFalse(display.isEmpty)
        }
    }

    func testEachWheelIsItsOwnPart() throws {
        let amount = try XCTUnwrap(Vocabulary.MachineAmount.allCases.first)
        let display = RecipeRangesDisplay.make(method: .podMachine, top: API.TopRecipes(status: .ok, machineAmount: amount), reference: nil)
        XCTAssertEqual(display.machineSteps, [.amount(amount)])
    }

    func testBelowTheThresholdOrNotOkShowsNoStep() throws {
        let strength = try XCTUnwrap(Vocabulary.MachineStrength.allCases.first)
        XCTAssertTrue(RecipeRangesDisplay.make(method: .podMachine, top: API.TopRecipes(status: .notEnoughRatings), reference: nil).isEmpty)
        XCTAssertTrue(RecipeRangesDisplay.make(method: .podMachine, top: nil, reference: nil).isEmpty)
        let stray = API.TopRecipes(status: .notAvailable, machineStrength: strength)
        XCTAssertTrue(RecipeRangesDisplay.make(method: .podMachine, top: stray, reference: nil).machineSteps.isEmpty)
    }

    func testAnOldGramBeanOfAFullyAutomaticKeepsItsGramRanges() {
        let top = API.TopRecipes(status: .ok, waterTempC: API.TemperatureRange(low: 90, high: 94))
        let display = RecipeRangesDisplay.make(method: .fullyAutomatic, top: top, reference: nil)
        XCTAssertTrue(display.machineSteps.isEmpty)
        XCTAssertEqual(display.parameters.map(\.parameter), [.temperature])
    }

    func testAMethodWithoutWheelsNeverShowsSteps() throws {
        let strength = try XCTUnwrap(Vocabulary.MachineStrength.allCases.first)
        let top = API.TopRecipes(status: .ok, waterTempC: API.TemperatureRange(low: 92, high: 95), machineStrength: strength)
        let display = RecipeRangesDisplay.make(method: .v60, top: top, reference: nil)
        XCTAssertTrue(display.machineSteps.isEmpty)
        XCTAssertFalse(display.parameters.isEmpty)
    }

    func testTheTextsAreInBothLanguages() {
        XCTAssertEqual(L10n.exploreRecipeMostChosen(), "Community, most chosen")
        XCTAssertEqual(L10n.exploreRecipeMachineStrength(), "Strength")
        XCTAssertEqual(L10n.exploreRecipeMachineAmount(), "Amount")
    }
}
