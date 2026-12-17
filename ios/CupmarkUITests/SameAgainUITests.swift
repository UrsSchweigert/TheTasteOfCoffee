import XCTest

/// "Same again" on the home screen: a visible button next to Add Brew that saves the bag's usual brew at once. Three
/// taps from the home screen to a rated brew (Same again, Overall, Save), one tap with "Later". Add Brew keeps its own
/// four-tap path (`BrewPathUITests`). Nothing is typed (invariant 1).
final class SameAgainUITests: XCTestCase {
    private var taps = 0

    override func setUpWithError() throws {
        continueAfterFailure = false
        taps = 0
    }

    @MainActor
    private func tap(_ element: XCUIElement) {
        element.tap()
        taps += 1
    }

    @MainActor
    func testSameAgainRateAndSaveAreThreeTaps() throws {
        let app = UITestKit.launch(screen: "shelf")
        let sameAgain = app.buttons["home-same-again"]
        XCTAssertTrue(sameAgain.waitForExistence(timeout: 30), "the bag has an earlier brew, so Same again is shown")
        XCTAssertTrue(app.buttons["home-add-brew"].exists, "Add Brew stays")
        XCTAssertGreaterThanOrEqual(sameAgain.frame.height, 44 - 0.01)
        XCTAssertTrue(sameAgain.label.hasPrefix("Same again, "), sameAgain.label)
        XCTAssertFalse(app.buttons["home-cup-shot"].exists, "the fixture's newest brew is an hour old")

        // Tap 1: Same again. The brew is saved and the rating is open; there is no form in between.
        tap(sameAgain)
        let pill = app.buttons["rating-save-pill"]
        XCTAssertTrue(pill.waitForExistence(timeout: 15), "the rating did not open")
        XCTAssertFalse(app.buttons["brew-save"].exists, "no brew form in between")
        XCTAssertTrue(app.buttons["rating-fold"].waitForExistence(timeout: 10), "the last rating is offered, as after a repeat")
        XCTAssertFalse(pill.isEnabled, "Overall is not scored yet")

        // Tap 2: Overall.
        UITestKit.scoreOverall(in: app)
        taps += 1
        let enabled = XCTNSPredicateExpectation(predicate: NSPredicate(format: "isEnabled == true"), object: pill)
        XCTAssertEqual(XCTWaiter().wait(for: [enabled], timeout: 10), .completed, "Overall did not enable Save")

        // Tap 3: Save.
        tap(pill)
        XCTAssertTrue(UITestKit.element("rating-result", in: app).waitForExistence(timeout: 15), "the rating did not close")
        XCTAssertEqual(taps, 3, "Same again, rate and save are three taps")

        // The brew is stored: the Brew Shot pill is there now, and Same again moved over for it.
        XCTAssertTrue(app.buttons["home-cup-shot"].waitForExistence(timeout: 15), "no brew was stored")
        XCTAssertTrue(app.buttons["home-same-again"].exists)
    }

    @MainActor
    func testLaterKeepsTheBrewInOneTap() throws {
        let app = UITestKit.launch(screen: "shelf")
        let sameAgain = app.buttons["home-same-again"]
        XCTAssertTrue(sameAgain.waitForExistence(timeout: 30), "Same again is shown")
        tap(sameAgain)
        let later = app.buttons["rating-later"]
        XCTAssertTrue(later.waitForExistence(timeout: 15), "the rating did not open")
        XCTAssertTrue(app.buttons["rating-save-pill"].exists, "the rating screen is there")
        tap(later)
        XCTAssertEqual(taps, 2, "one tap to save the brew, one for Later")
        // The brew stays: the Brew Shot pill appears for a brew of the last 20 minutes.
        XCTAssertTrue(app.buttons["home-cup-shot"].waitForExistence(timeout: 15), "Later lost the brew")
        XCTAssertFalse(app.buttons["rating-later"].exists, "the sheet is closed")
    }

    @MainActor
    func testAddBrewStillTakesTheFormFirst() throws {
        let app = UITestKit.launch(screen: "shelf")
        let addBrew = app.buttons["home-add-brew"]
        XCTAssertTrue(addBrew.waitForExistence(timeout: 30))
        addBrew.tap()
        XCTAssertTrue(app.buttons["brew-save"].waitForExistence(timeout: 15), "Add Brew opens the form as before")
    }

    @MainActor
    func testTheButtonIsNotThereWithoutABag() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: ["-CupmarkUITestEmptyShelf"])
        XCTAssertTrue(app.buttons["shelf-scan"].waitForExistence(timeout: 30), "the home screen did not appear")
        XCTAssertFalse(app.buttons["home-same-again"].exists, "no bag, no brew to repeat (a bag without a brew is a unit test)")
    }

    @MainActor
    func testItFitsAtTheLargestTextSize() throws {
        let app = UITestKit.launch(
            screen: "shelf",
            extraArguments: ["-CupmarkUITestRecentBrew", "-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"]
        )
        XCTAssertTrue(app.buttons["shelf-scan"].waitForExistence(timeout: 30), "the shelf did not appear")
        let window = app.windows.firstMatch.frame
        let button = app.buttons["home-same-again"]
        XCTAssertTrue(UITestKit.scrollUntilHittable(button, in: app), "Same again did not come into view")
        XCTAssertGreaterThanOrEqual(button.frame.height, 44)
        XCTAssertGreaterThanOrEqual(button.frame.minX, window.minX)
        XCTAssertLessThanOrEqual(button.frame.maxX, window.maxX)
    }
}
