import XCTest

/// The short card after a saved rating (M14-T17): it appears, says the numbers and goes by itself, with no tap needed.
/// Nothing is typed (invariant 1).
final class RatingResultUITests: XCTestCase {
    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    @MainActor
    private func rateARepeat(_ app: XCUIApplication) {
        let addBrew = app.buttons["home-add-brew"]
        XCTAssertTrue(UITestKit.scrollUntilHittable(addBrew, in: app), "Add Brew")
        addBrew.tap()
        let save = app.buttons["brew-save"]
        XCTAssertTrue(save.waitForExistence(timeout: 15), "the brew form")
        save.tap()
        let useLast = app.buttons["rating-use-last"]
        XCTAssertTrue(useLast.waitForExistence(timeout: 15), "the last rating")
        useLast.tap()
        let pill = app.buttons["rating-save-pill"]
        let enabled = XCTNSPredicateExpectation(predicate: NSPredicate(format: "isEnabled == true"), object: pill)
        XCTAssertEqual(XCTWaiter().wait(for: [enabled], timeout: 10), .completed)
        pill.tap()
    }

    @MainActor
    func testTheCardClosesByItselfAndTheHomeScreenIsBack() throws {
        let app = UITestKit.launch(screen: "shelf")
        rateARepeat(app)
        let card = UITestKit.element("rating-result", in: app)
        XCTAssertTrue(card.waitForExistence(timeout: 10), "no card after Save")
        XCTAssertTrue(card.label.contains("Brew number"), card.label)
        XCTAssertTrue(app.buttons["rating-result-done"].exists)
        XCTAssertTrue(card.waitForNonExistence(timeout: 15), "the card did not close by itself")
        XCTAssertTrue(app.buttons["home-add-brew"].waitForExistence(timeout: 10), "not back on the home screen")
        XCTAssertFalse(app.buttons["rating-save"].exists, "the rating is still open")
    }

    @MainActor
    func testDoneClosesTheCardAtOnce() throws {
        let app = UITestKit.launch(screen: "shelf")
        rateARepeat(app)
        let done = app.buttons["rating-result-done"]
        XCTAssertTrue(done.waitForExistence(timeout: 10), "no Done button")
        XCTAssertGreaterThanOrEqual(done.frame.height, 44 - 0.01)
        done.tap()
        XCTAssertTrue(done.waitForNonExistence(timeout: 5))
    }
}
