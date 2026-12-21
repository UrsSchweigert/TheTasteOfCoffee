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
        XCTAssertTrue(app.buttons["rating-fold"].waitForExistence(timeout: 15), "the folded last rating")
        UITestKit.scoreOverall(in: app)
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
        // Positive sign: the home screen can be hit again (the card is on top of it until it closes).
        XCTAssertTrue(UITestKit.waitUntilClosed(card, behind: app.buttons["home-add-brew"], timeout: 15), "the card did not close by itself")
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
        XCTAssertTrue(UITestKit.waitUntilClosed(done, behind: app.buttons["home-add-brew"], timeout: 5))
    }

    /// Rates a repeat brew as too sour (Acidity: High), so the advisor has something to say.
    @MainActor
    private func rateARepeatAsTooSour(_ app: XCUIApplication) {
        let addBrew = app.buttons["home-add-brew"]
        XCTAssertTrue(UITestKit.scrollUntilHittable(addBrew, in: app), "Add Brew")
        addBrew.tap()
        let save = app.buttons["brew-save"]
        XCTAssertTrue(save.waitForExistence(timeout: 15), "the brew form")
        save.tap()
        XCTAssertTrue(app.buttons["rating-fold"].waitForExistence(timeout: 15), "the folded last rating")
        UITestKit.scoreOverall(in: app)
        let acidity = app.segmentedControls["Acidity"].firstMatch
        XCTAssertTrue(UITestKit.scrollUntilHittable(acidity, in: app), "the Acidity intensity is out of reach")
        acidity.buttons["High"].tap()
        let pill = app.buttons["rating-save-pill"]
        let enabled = XCTNSPredicateExpectation(predicate: NSPredicate(format: "isEnabled == true"), object: pill)
        XCTAssertEqual(XCTWaiter().wait(for: [enabled], timeout: 10), .completed)
        pill.tap()
    }

    /// A person in the trial sees "Next time" with the advisor's changes in words (M12-T22); Done closes the card as before.
    @MainActor
    func testATrialPersonSeesTheNextTimeChangesAndDoneStillCloses() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: ["-CupmarkUITestEntitlement", "trial"])
        rateARepeatAsTooSour(app)
        let advice = UITestKit.element("rating-next-time", in: app)
        XCTAssertTrue(advice.waitForExistence(timeout: 10), "no Next time block for a person in the trial")
        let title = UITestKit.element("rating-next-time-title", in: app)
        XCTAssertTrue(title.exists, "the heading is an element of its own, so it can be a header for VoiceOver")
        XCTAssertEqual(title.label, "Next time")
        let body = UITestKit.element("rating-next-time-body", in: app)
        XCTAssertTrue(body.label.contains("Grind finer"), "the first change for too sour is a finer grind: \(body.label)")
        XCTAssertFalse(app.buttons["rating-next-time-locked"].exists, "no purchase line in the trial")
        let done = app.buttons["rating-result-done"]
        XCTAssertTrue(done.isHittable, "Done is within reach")
        done.tap()
        XCTAssertTrue(UITestKit.waitUntilClosed(done, behind: app.buttons["home-add-brew"], timeout: 5), "Done did not close the card")
        XCTAssertTrue(app.buttons["home-add-brew"].waitForExistence(timeout: 10), "not back on the home screen")
    }

    /// A free person sees one line that names the feature and opens the plans; the advice itself stays hidden.
    @MainActor
    func testAFreePersonSeesOneLineThatOpensThePlans() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: ["-CupmarkUITestEntitlement", "free"])
        rateARepeatAsTooSour(app)
        let line = app.buttons["rating-next-time-locked"]
        XCTAssertTrue(line.waitForExistence(timeout: 10), "no Next time line for a free person")
        XCTAssertFalse(UITestKit.element("rating-next-time", in: app).exists, "the advice must stay hidden for a free person")
        line.tap()
        XCTAssertTrue(app.buttons["paywall-not-now"].waitForExistence(timeout: 10), "the line did not open the plans")
        app.buttons["paywall-not-now"].tap()
        XCTAssertTrue(app.buttons["rating-result-done"].waitForExistence(timeout: 10), "the card is gone after the plans closed")
        app.buttons["rating-result-done"].tap()
        XCTAssertTrue(app.buttons["home-add-brew"].waitForExistence(timeout: 10), "not back on the home screen")
    }
}
