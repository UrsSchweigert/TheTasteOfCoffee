import XCTest

/// The feedback screen (M4-T27, ADR 0043), reached from Settings. The app is started on Settings
/// with the Debug-only launch argument; its stub API answers `POST /feedback` with 204, or with
/// the daily limit (429 and `Retry-After: 7200`) under `-CupmarkUITestFeedbackLimit`. No server is
/// reached. With the note editor, this is the one place a UI test types: the feedback message is
/// the single typed-text control of its feature (ADR 0043).
final class FeedbackUITests: XCTestCase {
    private let limitArgument = "-CupmarkUITestFeedbackLimit"

    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    /// Waits (bounded) until `element`'s value is `expected`, then asserts it: the value is read after typing,
    /// when the last characters may not be reflected yet.
    @MainActor
    private func assertValue(_ element: XCUIElement, _ expected: String, _ message: String = "", file: StaticString = #filePath, line: UInt = #line) {
        let predicate = NSPredicate(format: "value == %@", expected)
        let wait = XCTNSPredicateExpectation(predicate: predicate, object: element)
        _ = XCTWaiter().wait(for: [wait], timeout: 10)
        XCTAssertEqual(element.value as? String, expected, message, file: file, line: line)
    }

    @MainActor
    private func openFeedback(extraArguments: [String] = []) -> XCUIApplication {
        let app = UITestKit.launch(screen: "settings", extraArguments: extraArguments)
        // The list builds only the rows near the window, so the row below the fold does not exist until
        // the list is scrolled: wait for the first section, then scroll to the row (it is searched for
        // while scrolling), as the photo backup switch's test does.
        XCTAssertTrue(UITestKit.element("settings-heading-your-data", in: app).waitForExistence(timeout: 30), "Settings did not open")
        let row = UITestKit.element("settings-feedback", in: app)
        XCTAssertTrue(UITestKit.scrollUntilHittable(row, in: app, attempts: 25), "the feedback row is not on screen after scrolling")
        row.tap()
        XCTAssertTrue(app.textViews["feedback-message"].waitForExistence(timeout: 10), "the feedback screen did not open")
        return app
    }

    @MainActor
    private func type(_ text: String, in app: XCUIApplication) {
        let field = app.textViews["feedback-message"]
        field.tap()
        field.typeText(text)
        let done = app.buttons["feedback-keyboard-done"]
        if done.exists {
            done.tap()
        }
    }

    @MainActor
    func testAMessageIsSentAndTheTextIsCleared() throws {
        let app = openFeedback()
        let send = app.buttons["feedback-send"]
        XCTAssertTrue(app.staticTexts["feedback-notice"].exists, "the notice about personal data is shown")
        XCTAssertTrue(app.staticTexts["feedback-operator-reads"].exists, "the statement that the operator reads it is shown")
        XCTAssertFalse(send.isEnabled, "Send is off for an empty message")

        type("The timer could ring louder", in: app)
        let counter = UITestKit.element("feedback-counter", in: app)
        XCTAssertEqual(counter.label, "Characters")
        assertValue(counter, "27 of 1,000 characters")
        XCTAssertTrue(send.isEnabled)
        send.tap()

        let status = UITestKit.element("feedback-status", in: app)
        XCTAssertTrue(status.waitForExistence(timeout: 10), "no answer after Send")
        XCTAssertTrue(status.label.contains("Thank you"), "success message: \(status.label)")
        assertValue(counter, "0 of 1,000 characters", "the typed text is cleared after a success")
        XCTAssertFalse(send.isEnabled, "nothing left to send")
    }

    @MainActor
    func testTheDailyLimitKeepsTheTextAndSaysWhenToTryAgain() throws {
        let app = openFeedback(extraArguments: [limitArgument])
        type("One more wish", in: app)
        app.buttons["feedback-send"].tap()

        let status = UITestKit.element("feedback-status", in: app)
        XCTAssertTrue(status.waitForExistence(timeout: 10), "no answer after Send")
        XCTAssertTrue(status.label.contains("today's limit"), "limit message: \(status.label)")
        XCTAssertTrue(status.label.contains("2 hours"), "Retry-After of 7200 seconds is shown as hours: \(status.label)")
        assertValue(UITestKit.element("feedback-counter", in: app), "13 of 1,000 characters", "the text is kept")
        XCTAssertTrue(app.buttons["feedback-send"].isEnabled, "the user may try again")
    }

    @MainActor
    func testTheTopicAndSatisfactionPickersAreThere() throws {
        let app = openFeedback()
        XCTAssertTrue(UITestKit.element("feedback-topic", in: app).exists)
        XCTAssertTrue(UITestKit.element("feedback-satisfaction", in: app).exists)
    }
}
