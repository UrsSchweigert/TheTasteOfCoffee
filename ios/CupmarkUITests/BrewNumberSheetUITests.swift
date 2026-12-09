import XCTest

/// The number sheet of the brew form (M14-T15): a tap on a number opens a wheel and chips of values the published
/// recipes of the method use; 18 g of dose is three taps (the value, the chip, Done) where the stepper took 345
/// taps from the bottom of the range. The rules are unit tests (`BrewNumberWheelTests`). Nothing is typed.
final class BrewNumberSheetUITests: XCTestCase {
    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    private func leadingNumber(_ value: String) -> Double? {
        let number = value.prefix { character in character.isNumber || character == "." || character == "," }
        return Double(number.replacingOccurrences(of: ",", with: "."))
    }

    /// The first brew of the fixture's second bag, espresso picked: the dose is the seed; a tap on it, the chip 18, Done.
    @MainActor
    func testTheDoseReaches18GramsInThreeTaps() throws {
        let app = UITestKit.launch(screen: "shelf")
        let tiles = app.buttons.matching(identifier: "home-bag-tile")
        XCTAssertTrue(tiles.firstMatch.waitForExistence(timeout: 30), "the shelf did not appear")
        let ordered = tiles.allElementsBoundByIndex.sorted { $0.frame.minX < $1.frame.minX }
        XCTAssertEqual(ordered.count, 2)
        XCTAssertTrue(UITestKit.openBag(fromTile: ordered[1], in: app))
        let brew = UITestKit.element("shelf-entry-brew", in: app)
        XCTAssertTrue(UITestKit.scrollUntilHittable(brew, in: app))
        brew.tap()
        XCTAssertTrue(app.buttons["brew-save"].waitForExistence(timeout: 15), "the brew form did not open")
        let picker = UITestKit.element("brew-method", in: app)
        XCTAssertTrue(UITestKit.scrollUntilHittable(picker, in: app))
        picker.tap()
        let method = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Espresso")).firstMatch
        XCTAssertTrue(method.waitForExistence(timeout: 10))
        method.tap()

        let stepper = app.steppers["brew-dose"]
        XCTAssertTrue(stepper.waitForExistence(timeout: 15))
        XCTAssertTrue(UITestKit.scrollUntilHittable(stepper, in: app))
        // Tap 1: the value opens the sheet (the label of the row, left of the stepper's buttons).
        stepper.coordinate(withNormalizedOffset: CGVector(dx: 0.3, dy: 0.5)).tap()
        let sheetValue = app.staticTexts["brew-number-value"]
        XCTAssertTrue(sheetValue.waitForExistence(timeout: 10), "the number sheet did not open")
        // Tap 2: a chip. The reference doses of espresso include 18 g.
        let chip = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH %@ AND label BEGINSWITH %@", "brew-number-chip-", "18")).firstMatch
        XCTAssertTrue(chip.waitForExistence(timeout: 5), "no chip for 18 g")
        chip.tap()
        // Tap 3: Done.
        app.buttons["brew-number-done"].tap()
        XCTAssertTrue(stepper.waitForExistence(timeout: 10))
        let number = try XCTUnwrap(leadingNumber(stepper.value as? String ?? ""))
        XCTAssertEqual(number, 18, accuracy: 0.001)
    }
}
