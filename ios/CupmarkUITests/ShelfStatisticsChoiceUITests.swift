import XCTest

/// The shelf statistics choice (M16-T10, ADR 0086 point 4): a separate switch, off by default, on the second onboarding
/// screen and in Settings, and offered once to a person who used the app before. The stub answers `PUT /profile` as the
/// server does: it stores the flag it was sent and stores off when a write omits it. Nothing is typed (invariant 1).
final class ShelfStatisticsChoiceUITests: XCTestCase {
    private let empty = "-CupmarkUITestEmptyShelf"

    override func setUp() {
        super.setUp()
        continueAfterFailure = false
    }

    @MainActor
    private func switchTo(_ value: String, _ toggle: XCUIElement) {
        toggle.coordinate(withNormalizedOffset: CGVector(dx: 0.9, dy: 0.5)).tap()
        let expectation = XCTNSPredicateExpectation(predicate: NSPredicate(format: "value == %@", value), object: toggle)
        XCTAssertEqual(XCTWaiter().wait(for: [expectation], timeout: 5), .completed, "the switch did not become \(value)")
    }

    /// Brings the onboarding switch above the bottom buttons (the scroll view runs under them, so "hittable" is not enough).
    @MainActor
    private func scrollOnboardingSwitchClearOfButtons(_ toggle: XCUIElement, in app: XCUIApplication) {
        let finish = app.buttons["onboarding-finish"]
        let scroll = UITestKit.element("onboarding", in: app)
        for _ in 0..<6 where toggle.frame.maxY > finish.frame.minY - 8 {
            scroll.swipeUp()
        }
        XCTAssertLessThanOrEqual(toggle.frame.maxY, finish.frame.minY, "the switch is clear of the buttons")
    }

    @MainActor
    private func launchNewPerson() -> XCUIApplication {
        let app = UITestKit.launch(
            screen: "sign-in",
            extraArguments: [UITestKit.signInSucceedsArgument, empty, UITestKit.trafficArgument, "-CupmarkUITestSharingNetwork", "new"]
        )
        let signIn = app.buttons["sign-in-with-apple"]
        XCTAssertTrue(signIn.waitForExistence(timeout: 30), "the sign-in screen did not appear")
        signIn.tap()
        let next = app.buttons["onboarding-next"]
        XCTAssertTrue(next.waitForExistence(timeout: 30), "onboarding did not follow the sign-in")
        next.tap()
        return app
    }

    @MainActor
    private func openSettings(_ app: XCUIApplication) {
        let gear = app.buttons["shelf-settings"]
        XCTAssertTrue(gear.waitForExistence(timeout: 30), "the home screen did not follow onboarding")
        gear.tap()
        XCTAssertTrue(UITestKit.element("settings-heading-your-data", in: app).waitForExistence(timeout: 30), "Settings did not appear")
    }

    /// On at onboarding, seen in Settings, then withdrawn in Settings with a plain write of false.
    @MainActor
    func testOnInOnboardingThenWithdrawInSettings() throws {
        let app = launchNewPerson()
        let toggle = app.switches["onboarding-shelf-statistics"]
        XCTAssertTrue(toggle.waitForExistence(timeout: 10), "the switch on the second screen")
        scrollOnboardingSwitchClearOfButtons(toggle, in: app)
        XCTAssertEqual(toggle.value as? String, "0", "off by default")
        XCTAssertGreaterThanOrEqual(toggle.frame.height, 44)
        XCTAssertTrue(toggle.label.contains("Count my shelf in combined statistics"), toggle.label)
        XCTAssertTrue(app.buttons["info-onboarding-shelf-statistics"].exists, "the full text is behind the info icon")
        switchTo("1", toggle)
        app.buttons["onboarding-finish"].tap()
        XCTAssertTrue(UITestKit.waitForStubAnswers(paths: ["put-shelf-stats-true": 1], in: app), "the profile write did not carry the choice: \(UITestKit.element("ui-test-stub-traffic", in: app).label)")

        openSettings(app)
        let row = app.switches["settings-shelf-statistics"]
        XCTAssertTrue(UITestKit.scrollUntilHittable(row, in: app, attempts: 10), "the Settings row")
        XCTAssertEqual(row.value as? String, "1")
        switchTo("0", row)
        XCTAssertTrue(UITestKit.waitForStubAnswers(paths: ["put-shelf-stats-false": 1], in: app), "the withdrawal was not written")
        XCTAssertEqual(row.value as? String, "0", "the stub confirmed off")
    }

    /// Off in onboarding (the default): the write says false, and Settings shows off.
    @MainActor
    func testOffInOnboardingStaysOff() throws {
        let app = launchNewPerson()
        let toggle = app.switches["onboarding-shelf-statistics"]
        XCTAssertTrue(toggle.waitForExistence(timeout: 10))
        XCTAssertEqual(toggle.value as? String, "0")
        app.buttons["onboarding-finish"].tap()
        XCTAssertTrue(UITestKit.waitForStubAnswers(paths: ["put-shelf-stats-false": 1], in: app), "the profile write did not say false")
        openSettings(app)
        let row = app.switches["settings-shelf-statistics"]
        XCTAssertTrue(UITestKit.scrollUntilHittable(row, in: app, attempts: 10))
        XCTAssertEqual(row.value as? String, "0")
        switchTo("1", row)
        XCTAssertTrue(UITestKit.waitForStubAnswers(paths: ["put-shelf-stats-true": 1], in: app), "turning it on in Settings was not written")
    }

    /// A person of before sees the choice once, with nothing pre-set, and never again.
    @MainActor
    func testAPersonOfBeforeSeesTheChoiceOnce() throws {
        let launch = ["-CupmarkUITestShelfStatisticsChoice", "on"]
        let first = UITestKit.launch(screen: "shelf", extraArguments: launch)
        let title = UITestKit.element("shelf-statistics-choice-title", in: first)
        XCTAssertTrue(title.waitForExistence(timeout: 30), "the choice")
        let toggle = first.switches["shelf-statistics-choice-switch"]
        XCTAssertTrue(toggle.waitForExistence(timeout: 10))
        XCTAssertEqual(toggle.value as? String, "0", "nothing is pre-set")
        let done = first.buttons["shelf-statistics-choice-done"]
        XCTAssertGreaterThanOrEqual(done.frame.height, 44)
        switchTo("1", toggle)
        done.tap()
        XCTAssertTrue(UITestKit.waitUntilClosed(UITestKit.element("shelf-statistics-choice", in: first), behind: first.buttons["shelf-scan"]), "the choice is closed")
        openSettings(first)
        let row = first.switches["settings-shelf-statistics"]
        XCTAssertTrue(UITestKit.scrollUntilHittable(row, in: first, attempts: 10))
        XCTAssertEqual(row.value as? String, "1", "the choice is what Settings shows")
        first.terminate()

        let second = UITestKit.launch(screen: "shelf", extraArguments: launch + ["-CupmarkUITestSharingKeepMarker"])
        let scan = second.buttons["shelf-scan"]
        XCTAssertTrue(UITestKit.isAbsentOnceSettled(UITestKit.element("shelf-statistics-choice", in: second), anchor: scan), "once only")
    }

    /// When the sharing notice is due too, the choice waits for it and then comes, once the notice has closed.
    @MainActor
    func testTheChoiceFollowsTheSharingNotice() throws {
        let app = UITestKit.launch(
            screen: "shelf",
            extraArguments: ["-CupmarkUITestShelfStatisticsChoice", "on", "-CupmarkUITestSharing", "on", "-CupmarkUITestSharingServer", "on"]
        )
        let confirm = app.buttons["sharing-notice-confirm"]
        XCTAssertTrue(confirm.waitForExistence(timeout: 30), "the notice comes first")
        XCTAssertFalse(UITestKit.element("shelf-statistics-choice", in: app).exists, "one sheet at a time")
        confirm.tap()
        XCTAssertTrue(UITestKit.element("shelf-statistics-choice-title", in: app).waitForExistence(timeout: 15), "the choice follows the notice")
        app.buttons["shelf-statistics-choice-done"].tap()
        XCTAssertTrue(UITestKit.waitUntilClosed(UITestKit.element("shelf-statistics-choice", in: app), behind: app.buttons["shelf-scan"]), "the choice is closed")
    }
}
