import XCTest

/// "What's new" (M7-T136): after an update the screen opens once over the title screen, "Got it" closes it, a relaunch has
/// none, a first install (the welcome shows) has none, and Settings opens it again. The launch keeps the version last
/// shown in a throwaway suite (`-CupmarkUITestWhatsNew`, emptied by `-CupmarkUITestWhatsNewReset`); without the
/// argument the screen never appears, as in every other UI test. Nothing is typed.
final class WhatsNewUITests: XCTestCase {
    private let whatsNew = "-CupmarkUITestWhatsNew"
    private let reset = "-CupmarkUITestWhatsNewReset"
    private let lastShown = "-CupmarkUITestWhatsNewLastShown"

    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    @MainActor
    private func screen(in app: XCUIApplication) -> XCUIElement {
        UITestKit.element("whats-new", in: app)
    }

    @MainActor
    func testAfterAnUpdateTheScreenShowsOnceAndGotItClosesIt() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: [whatsNew, reset, lastShown, "0.0.1 (1)"])
        XCTAssertTrue(screen(in: app).waitForExistence(timeout: 30), "What's new did not appear after an update")
        XCTAssertTrue(app.navigationBars["What's new"].exists)
        let lines = app.descendants(matching: .any).matching(identifier: "whats-new-line")
        XCTAssertTrue(lines.firstMatch.waitForExistence(timeout: 5))
        XCTAssertTrue((2...4).contains(lines.count), "two to four lines: \(lines.count)")
        let close = app.buttons["whats-new-close"]
        XCTAssertTrue(UITestKit.scrollUntilHittable(close, in: app), "Got it is out of reach")
        XCTAssertEqual(close.label, "Got it")
        XCTAssertGreaterThanOrEqual(close.frame.height, 44 - 0.01)
        close.tap()
        XCTAssertTrue(app.buttons["shelf-scan"].waitForExistence(timeout: 10), "the title screen")
        XCTAssertFalse(screen(in: app).exists)

        // Once per version: the next launch (the version is kept) has no screen.
        app.terminate()
        let again = UITestKit.launch(screen: "shelf", extraArguments: [whatsNew])
        XCTAssertTrue(again.buttons["shelf-scan"].waitForExistence(timeout: 30), "the title screen")
        XCTAssertFalse(screen(in: again).waitForExistence(timeout: 3), "What's new showed twice for one version")
    }

    @MainActor
    func testAFirstInstallShowsNothing() throws {
        // The welcome is the first-install signal: it shows, and What's new does not, now or at the next start.
        let app = UITestKit.launch(screen: "shelf", extraArguments: [whatsNew, reset, "-CupmarkUITestWelcome", "-CupmarkUITestWelcomeReset"])
        XCTAssertTrue(UITestKit.element("welcome", in: app).waitForExistence(timeout: 30), "the welcome did not appear")
        app.buttons["welcome-close"].tap()
        XCTAssertTrue(app.buttons["shelf-scan"].waitForExistence(timeout: 10), "the title screen")
        XCTAssertFalse(screen(in: app).waitForExistence(timeout: 3), "What's new on a first install")
        app.terminate()
        let again = UITestKit.launch(screen: "shelf", extraArguments: [whatsNew, "-CupmarkUITestWelcome"])
        XCTAssertTrue(again.buttons["shelf-scan"].waitForExistence(timeout: 30), "the title screen")
        XCTAssertFalse(screen(in: again).waitForExistence(timeout: 3), "What's new at the second start")
    }

    @MainActor
    func testSettingsOpensItAgainWithoutTheButton() throws {
        let app = UITestKit.launch(screen: "settings")
        XCTAssertTrue(UITestKit.element("settings-heading-your-data", in: app).waitForExistence(timeout: 30), "Settings did not appear")
        let row = UITestKit.element("settings-whats-new", in: app)
        XCTAssertTrue(UITestKit.scrollUntilHittable(row, in: app, attempts: 25), "the What's new row did not come into view")
        XCTAssertGreaterThanOrEqual(row.frame.height, 44 - 0.01)
        row.tap()
        XCTAssertTrue(screen(in: app).waitForExistence(timeout: 10), "the screen did not open from Settings")
        XCTAssertTrue(UITestKit.element("whats-new-line", in: app).exists)
        XCTAssertFalse(app.buttons["whats-new-close"].exists, "the pushed screen has the back button, not Got it")
    }

    /// The lines wrap at the largest text size and stay inside the window.
    @MainActor
    func testAtTheLargestTextSizeTheLinesWrapInsideTheWindow() throws {
        let app = UITestKit.launch(
            screen: "shelf",
            extraArguments: [whatsNew, reset, lastShown, "0.0.1 (1)", "-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"]
        )
        XCTAssertTrue(screen(in: app).waitForExistence(timeout: 30), "What's new did not appear")
        let window = app.windows.firstMatch.frame
        let line = app.descendants(matching: .any).matching(identifier: "whats-new-line").firstMatch
        XCTAssertTrue(line.waitForExistence(timeout: 5))
        XCTAssertGreaterThanOrEqual(line.frame.minX, window.minX)
        XCTAssertLessThanOrEqual(line.frame.maxX, window.maxX)
        XCTAssertTrue(UITestKit.scrollUntilHittable(app.buttons["whats-new-close"], in: app, attempts: 25), "Got it is reachable")
    }
}
