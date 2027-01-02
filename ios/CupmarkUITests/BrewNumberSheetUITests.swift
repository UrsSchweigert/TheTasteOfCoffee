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

    /// Opens the brew form of the fixture's second bag with espresso picked.
    @MainActor
    private func openEspressoForm(extraArguments: [String] = []) throws -> XCUIApplication {
        let app = UITestKit.launch(screen: "shelf", extraArguments: extraArguments)
        let tiles = app.buttons.matching(identifier: "home-bag-tile")
        XCTAssertTrue(tiles.firstMatch.waitForExistence(timeout: 30), "the shelf did not appear")
        let ordered = tiles.allElementsBoundByIndex.sorted { $0.frame.minX < $1.frame.minX }
        XCTAssertEqual(ordered.count, 2)
        XCTAssertTrue(UITestKit.scrollUntilHittable(ordered[1], in: app), "the second bag is not in reach")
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
        return app
    }

    /// The first brew of the fixture's second bag, espresso picked: the dose is the seed; a tap on it, the chip 18, Done.
    @MainActor
    func testTheDoseReaches18GramsInThreeTaps() throws {
        let app = try openEspressoForm()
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

    /// M14-T46: the sheet opens tall, so the value, the chips and the wheel are in view without a drag (at the largest text the value and the wheel; the chips follow), on the
    /// smallest phone too (run on a 375 by 667 simulator by the owner's phone) and at the largest text size.
    @MainActor
    func testTheSheetShowsTheWheelWithoutADrag() throws {
        try checkTheWheelIsInView(largest: false)
    }

    @MainActor
    func testTheSheetShowsTheWheelWithoutADragAtTheLargestTextSize() throws {
        try checkTheWheelIsInView(largest: true)
    }

    @MainActor
    private func checkTheWheelIsInView(largest: Bool) throws {
        let extra = largest ? ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"] : []
        let app = try openEspressoForm(extraArguments: extra)
        let stepper = app.steppers["brew-dose"]
        // At the largest text the list builds only the rows near the window: swipe until the row is there, then bring its
        // middle into the band and tap its label side. The brew form is a drawer since M14-T69 (it opened below a band until 2026-12-20; now it
        // opens to the top): the row could start below the band, and a run of swipes up only carried it past the band and above
        // the window, where the list no longer builds it. A row above the band is scrolled back down; a slow drag near the
        // band. Only the middle counts, not `isHittable` (at the largest text the stepper does not report hittable).
        _ = stepper.waitForExistence(timeout: 5)
        let height = app.windows.firstMatch.frame.height
        let band: ClosedRange<CGFloat> = 0.15...0.7
        for _ in 0..<25 {
            guard stepper.exists else {
                if !UITestKit.swipeUpIfPossible(app) {
                    break
                }
                continue
            }
            let position = stepper.frame.midY / height
            if band.contains(position) {
                break
            }
            let near = position > -0.3 && position < 1.3
            if position > band.upperBound {
                UITestKit.scrollUp(app, velocity: near ? .slow : .default)
            } else {
                UITestKit.scrollDown(app, velocity: near ? .slow : .default, leading: true)
            }
        }
        XCTAssertTrue(stepper.exists && band.contains(stepper.frame.midY / height), "the dose row did not come into the window (largest text: \(largest))")
        stepper.coordinate(withNormalizedOffset: CGVector(dx: 0.2, dy: 0.5)).tap()
        let value = app.staticTexts["brew-number-value"]
        XCTAssertTrue(value.waitForExistence(timeout: 10), "the number sheet did not open")
        let window = app.windows.firstMatch.frame
        XCTAssertGreaterThanOrEqual(value.frame.minY, window.minY, "the value is cut (largest text: \(largest))")
        XCTAssertLessThanOrEqual(value.frame.maxY, window.maxY, "the value is cut (largest text: \(largest))")
        let wheel = app.pickerWheels.firstMatch
        XCTAssertTrue(wheel.waitForExistence(timeout: 5), "no wheel")
        XCTAssertTrue(wheel.isHittable, "the wheel is not in view (largest text: \(largest))")
        XCTAssertGreaterThanOrEqual(wheel.frame.minY, window.minY)
        XCTAssertLessThanOrEqual(wheel.frame.maxY, window.maxY, "the wheel is cut (largest text: \(largest))")
        let chip = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH %@", "brew-number-chip-")).firstMatch
        XCTAssertTrue(chip.waitForExistence(timeout: 5), "no chip")
        if !largest {
            // At the largest text on the smallest phone the wheel comes first and the chips follow below it (measured:
            // they reach 35 points past a 667-point window); the value and the wheel are in view.
            XCTAssertLessThanOrEqual(chip.frame.maxY, window.maxY, "the chips are cut")
        }
        app.buttons["brew-number-done"].tap()
    }

    /// A set value is cleared in the sheet; the row then reads "Not set".
    @MainActor
    func testAValueIsClearedInTheSheet() throws {
        let app = try openEspressoForm()
        let stepper = app.steppers["brew-dose"]
        XCTAssertTrue(stepper.waitForExistence(timeout: 15))
        XCTAssertTrue(UITestKit.scrollUntilHittable(stepper, in: app))
        stepper.coordinate(withNormalizedOffset: CGVector(dx: 0.1, dy: 0.5)).tap()
        let clear = app.buttons["brew-number-clear"]
        XCTAssertTrue(clear.waitForExistence(timeout: 10), "no clear button in the sheet")
        XCTAssertTrue(UITestKit.scrollUntilHittable(clear, in: app))
        clear.tap()
        XCTAssertTrue(stepper.waitForExistence(timeout: 10))
        XCTAssertEqual(stepper.value as? String, "Not set")
    }

    /// The German grind row is long enough to put its value under its label. Plus, minus and the value take taps
    /// there, with a value and without one.
    @MainActor
    func testTheTwoLineGrindRowTakesTapsWithAndWithoutAValue() throws {
        let app = UITestKit.launch(screen: "brew-form", language: "de", locale: "de_DE")
        XCTAssertTrue(app.buttons["brew-save"].waitForExistence(timeout: 30))
        let stepper = app.steppers["brew-grind"]
        let plus = app.buttons["brew-grind-Increment"]
        let minus = app.buttons["brew-grind-Decrement"]
        XCTAssertTrue(UITestKit.scrollToMiddle(plus, in: app, band: 0.15...0.8, attempts: 25), "the grind row was not reached")
        XCTAssertGreaterThan(stepper.frame.height, 44, "the value is not under the label, so this test shows nothing")
        XCTAssertTrue(minus.isHittable)
        let start = stepper.value as? String
        plus.tap()
        XCTAssertNotEqual(stepper.value as? String, start, "plus did nothing")
        minus.tap()
        XCTAssertEqual(stepper.value as? String, start, "minus did not go back")
        // The value stands at the left of the second line.
        let onValue = CGVector(dx: 0.08, dy: 0.75)
        stepper.coordinate(withNormalizedOffset: onValue).tap()
        let clear = app.buttons["brew-number-clear"]
        XCTAssertTrue(clear.waitForExistence(timeout: 10), "a tap on the value did not open the sheet")
        clear.tap()
        XCTAssertTrue(stepper.waitForExistence(timeout: 10))
        XCTAssertEqual(stepper.value as? String, "Nicht angegeben")
        stepper.coordinate(withNormalizedOffset: onValue).tap()
        XCTAssertTrue(app.buttons["brew-number-done"].waitForExistence(timeout: 10), "a tap on \"Not set\" did not open the sheet")
        app.buttons["brew-number-done"].tap()
        XCTAssertTrue(stepper.waitForExistence(timeout: 10))
        // Done keeps what the wheel shows, so clear again to try plus on a field that is not set.
        stepper.coordinate(withNormalizedOffset: onValue).tap()
        XCTAssertTrue(clear.waitForExistence(timeout: 10))
        clear.tap()
        XCTAssertTrue(stepper.waitForExistence(timeout: 10))
        plus.tap()
        XCTAssertNotEqual(stepper.value as? String, "Nicht angegeben", "plus did nothing on a field that is not set")
    }

    /// No value of a number row wraps: every value pill is one line high, in German too.
    @MainActor
    func testNoValueWraps() throws {
        for language in ["en", "de"] {
            let app = UITestKit.launch(screen: "shelf", language: language, locale: language == "de" ? "de_DE" : "en_US")
            let addBrew = app.buttons["home-add-brew"]
            XCTAssertTrue(addBrew.waitForExistence(timeout: 30))
            addBrew.tap()
            XCTAssertTrue(app.buttons["brew-save"].waitForExistence(timeout: 15))
            let pills = app.descendants(matching: .any).matching(identifier: "brew-number-pill")
            XCTAssertTrue(pills.firstMatch.waitForExistence(timeout: 10))
            for pill in pills.allElementsBoundByIndex {
                XCTAssertLessThan(pill.frame.height, 44, "\(language): a value wraps: \(pill.frame)")
                XCTAssertLessThanOrEqual(pill.frame.maxX, app.windows.firstMatch.frame.maxX)
            }
        }
    }

    /// M14-T46: the value of a number row sits in a pill with up and down chevrons, and the label opens the sheet as
    /// well as the value.
    @MainActor
    func testTheLabelAndTheValueBothOpenTheSheet() throws {
        let app = try openEspressoForm()
        let stepper = app.steppers["brew-dose"]
        XCTAssertTrue(stepper.waitForExistence(timeout: 15))
        XCTAssertTrue(UITestKit.scrollUntilHittable(stepper, in: app))
        let pill = app.descendants(matching: .any).matching(identifier: "brew-number-pill").firstMatch
        XCTAssertTrue(pill.exists, "the value is not shown as a pill")
        XCTAssertGreaterThan(pill.frame.width, 0)
        let origin = stepper.frame
        let points = [
            CGVector(dx: (pill.frame.midX - origin.minX) / origin.width, dy: 0.5),
            CGVector(dx: 0.1, dy: 0.5)
        ]
        for point in points {
            stepper.coordinate(withNormalizedOffset: point).tap()
            XCTAssertTrue(app.staticTexts["brew-number-value"].waitForExistence(timeout: 10), "no sheet at \(point.dx)")
            app.buttons["brew-number-done"].tap()
            XCTAssertTrue(stepper.waitForExistence(timeout: 10))
        }
    }
}
