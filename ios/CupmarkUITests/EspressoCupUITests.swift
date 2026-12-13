import XCTest

/// The water field of the brew form is named "In the cup" for espresso and "Water" for the other methods
/// (M2-T154), on screen and for VoiceOver (the stepper's label). Which methods, and the stored value, are
/// unit tests (`BrewFormTests`, `ReferenceRecipesTests`). Methods are picked by their label from the menu.
final class EspressoCupUITests: XCTestCase {
    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    @MainActor
    private func pick(_ method: String, in app: XCUIApplication) {
        let picker = UITestKit.element("brew-method", in: app)
        XCTAssertTrue(UITestKit.scrollUntilHittable(picker, in: app), "the method is not in reach")
        picker.tap()
        let choice = app.buttons[method].firstMatch
        XCTAssertTrue(choice.waitForExistence(timeout: 10), "the menu does not offer \(method)")
        choice.tap()
    }

    @MainActor
    private func waterLabel(_ app: XCUIApplication, startsWith title: String) -> Bool {
        let stepper = app.steppers["brew-water"]
        let wait = XCTNSPredicateExpectation(predicate: NSPredicate(format: "label BEGINSWITH %@", title), object: stepper)
        return XCTWaiter().wait(for: [wait], timeout: 10) == .completed
    }

    @MainActor
    func testTheWaterFieldOfAnEspressoIsNamedInTheCup() throws {
        let app = UITestKit.launch(screen: "brew-form")
        XCTAssertTrue(app.buttons["brew-save"].waitForExistence(timeout: 30), "the brew form did not appear")
        pick("Espresso (portafilter)", in: app)
        XCTAssertTrue(waterLabel(app, startsWith: "In the cup"), "espresso: \(app.steppers["brew-water"].label)")
        let screenshot = XCTAttachment(screenshot: app.screenshot())
        screenshot.name = "brew-form-espresso"
        screenshot.lifetime = .keepAlways
        add(screenshot)
        // A basic method: the advanced ones are offered only when switched on in Settings (M9-T5).
        pick("Moka pot", in: app)
        XCTAssertTrue(waterLabel(app, startsWith: "Water"), "moka pot: \(app.steppers["brew-water"].label)")
    }
}
