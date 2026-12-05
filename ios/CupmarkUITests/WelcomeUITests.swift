import XCTest

/// The welcome (M2-T124) over the title screen: what it says for the first month running, over and subscribed, "View
/// plans" to the paywall, "Watch how it works" while there is a video, "Do not show again" kept for the next start,
/// and the video row of Settings. The launch keeps the choice in a throwaway suite (`-CupmarkUITestWelcome`), emptied
/// with `-CupmarkUITestWelcomeReset`; without the argument the welcome never appears, as in every other UI test. Run on
/// the small phone too. Nothing is typed.
final class WelcomeUITests: XCTestCase {
    private let welcome = "-CupmarkUITestWelcome"
    private let reset = "-CupmarkUITestWelcomeReset"
    private let video = "-CupmarkUITestExplainerVideo"
    private let entitlement = "-CupmarkUITestEntitlement"

    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    @MainActor
    private func screen(in app: XCUIApplication) -> XCUIElement {
        UITestKit.element("welcome", in: app)
    }

    @MainActor
    private func firstMonth(in app: XCUIApplication) -> XCUIElement {
        UITestKit.element("welcome-first-month", in: app)
    }

    /// Taps the switch itself (its right end), as a person does.
    @MainActor
    private func flip(_ toggle: XCUIElement, in app: XCUIApplication) {
        XCTAssertTrue(UITestKit.scrollUntilHittable(toggle, in: app), "the switch is out of reach")
        toggle.coordinate(withNormalizedOffset: CGVector(dx: 0.9, dy: 0.5)).tap()
    }

    @MainActor
    func testTheTrialWelcomeOffersThePlansTheVideoAndClosesToTheTitleScreen() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: [welcome, reset, video, entitlement, "trial", "-CupmarkUITestTrialDaysLeft", "20"])
        XCTAssertTrue(screen(in: app).waitForExistence(timeout: 30), "the welcome did not appear")
        XCTAssertTrue(app.navigationBars["Welcome to Cupmark"].exists)
        let month = firstMonth(in: app)
        XCTAssertTrue(month.label.contains("Your first month is running"), month.label)
        XCTAssertTrue(app.staticTexts["After the first month, two ways to go on"].exists)
        XCTAssertTrue(app.staticTexts["Subscription, monthly or yearly"].exists)

        let plans = app.buttons["welcome-view-plans"]
        XCTAssertTrue(UITestKit.scrollUntilHittable(plans, in: app), "View plans")
        XCTAssertEqual(plans.label, "View plans")
        plans.tap()
        XCTAssertTrue(app.buttons["paywall-plan-annual"].waitForExistence(timeout: 10), "the plans")
        app.buttons["paywall-not-now"].tap()
        XCTAssertTrue(screen(in: app).waitForExistence(timeout: 10), "back on the welcome")

        let link = UITestKit.element("welcome-video", in: app)
        XCTAssertTrue(UITestKit.scrollUntilHittable(link, in: app), "the video link")
        XCTAssertTrue(link.label.contains("Watch how it works"), link.label)

        let toggle = app.switches["welcome-do-not-show"]
        XCTAssertTrue(toggle.exists)
        XCTAssertEqual(toggle.label, "Do not show again")
        XCTAssertEqual(toggle.value as? String, "0", "unticked at first")

        app.buttons["welcome-close"].tap()
        XCTAssertTrue(app.buttons["shelf-scan"].waitForExistence(timeout: 10), "the title screen")
        XCTAssertFalse(screen(in: app).exists)
    }

    /// Unticked it comes again at the next start; ticked it does not.
    @MainActor
    func testDoNotShowAgainIsKeptForTheNextStart() throws {
        var app = UITestKit.launch(screen: "shelf", extraArguments: [welcome, reset, entitlement, "trial"])
        XCTAssertTrue(screen(in: app).waitForExistence(timeout: 30), "the first start")
        app.buttons["welcome-close"].tap()
        app.terminate()

        app = UITestKit.launch(screen: "shelf", extraArguments: [welcome, entitlement, "trial"])
        XCTAssertTrue(screen(in: app).waitForExistence(timeout: 30), "unticked: again at the next start")
        let toggle = app.switches["welcome-do-not-show"]
        flip(toggle, in: app)
        XCTAssertEqual(toggle.value as? String, "1", "ticked")
        app.buttons["welcome-close"].tap()
        app.terminate()

        app = UITestKit.launch(screen: "shelf", extraArguments: [welcome, entitlement, "trial"])
        XCTAssertTrue(app.buttons["shelf-scan"].waitForExistence(timeout: 30), "the title screen")
        XCTAssertFalse(screen(in: app).waitForExistence(timeout: 5), "ticked: not at the next start")
    }

    /// After the first month and when subscribed the first month is never said to run, and the video link is hidden
    /// without a video.
    @MainActor
    func testAfterTheFirstMonthAndSubscribedTheMonthIsNotSaidToRun() throws {
        for (state, title) in [("free", "Your first month is not running"), ("expired", "Your first month is not running"), ("subscribed", "You have a subscription")] {
            let app = UITestKit.launch(screen: "shelf", extraArguments: [welcome, reset, entitlement, state])
            XCTAssertTrue(screen(in: app).waitForExistence(timeout: 30), "\(state): the welcome")
            let month = firstMonth(in: app)
            let shows = NSPredicate(format: "label CONTAINS %@", title)
            _ = XCTWaiter().wait(for: [XCTNSPredicateExpectation(predicate: shows, object: month)], timeout: 10)
            XCTAssertTrue(month.label.contains(title), "\(state): \(month.label)")
            XCTAssertFalse(month.label.contains("is running"), "\(state): \(month.label)")
            XCTAssertTrue(app.staticTexts["Two ways to use Cupmark"].exists, state)
            XCTAssertEqual(app.buttons["welcome-view-plans"].exists, state != "subscribed", "\(state): View plans")
            XCTAssertFalse(UITestKit.element("welcome-video", in: app).exists, "\(state): no video, no link")
            app.terminate()
        }
    }

    @MainActor
    func testWithoutTheLaunchArgumentTheTitleScreenHasNoWelcome() throws {
        let app = UITestKit.launch(screen: "shelf")
        XCTAssertTrue(app.buttons["shelf-scan"].waitForExistence(timeout: 30))
        XCTAssertFalse(screen(in: app).waitForExistence(timeout: 3))
    }

    /// The video is a row of Settings while there is one, and no row without.
    @MainActor
    func testSettingsHasTheVideoRowOnlyWhileThereIsAVideo() throws {
        var app = UITestKit.launch(screen: "settings", extraArguments: [video])
        XCTAssertTrue(app.switches["settings-consent"].waitForExistence(timeout: 30), "Settings")
        let row = UITestKit.element("settings-explainer-video", in: app)
        XCTAssertTrue(UITestKit.scrollUntilHittable(row, in: app, attempts: 25), "the video row")
        XCTAssertTrue(row.label.contains("Watch how it works"), row.label)
        XCTAssertGreaterThanOrEqual(row.frame.height, 44)
        app.terminate()

        app = UITestKit.launch(screen: "settings")
        XCTAssertTrue(app.switches["settings-consent"].waitForExistence(timeout: 30), "Settings")
        let sources = UITestKit.element("settings-sources", in: app)
        XCTAssertTrue(UITestKit.scrollUntilHittable(sources, in: app, attempts: 25), "the row below it")
        XCTAssertFalse(UITestKit.element("settings-explainer-video", in: app).exists, "no video, no row")
    }

    /// German at the largest text size: every control is reached by scrolling and none is cut off at the sides.
    @MainActor
    func testTheWelcomeFitsInGermanAtTheLargestTextSize() throws {
        let app = XCUIApplication()
        app.launchArguments = [
            UITestKit.screenArgument, "shelf", welcome, reset, video, entitlement, "trial", "-CupmarkUITestTrialDaysLeft", "20",
            UITestKit.noAnimationsArgument, "-CupmarkNoParticles", "-AppleLanguages", "(de)", "-AppleLocale", "de_DE",
            "-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL",
        ]
        app.launch()
        XCTAssertTrue(screen(in: app).waitForExistence(timeout: 30), "the welcome")
        let window = app.windows.firstMatch.frame
        for control in [app.buttons["welcome-view-plans"], UITestKit.element("welcome-video", in: app), app.switches["welcome-do-not-show"]] {
            XCTAssertTrue(UITestKit.scrollUntilHittable(control, in: app, attempts: 25), "out of reach: \(control.identifier)")
            XCTAssertGreaterThanOrEqual(control.frame.minX, window.minX, control.identifier)
            XCTAssertLessThanOrEqual(control.frame.maxX, window.maxX, control.identifier)
            XCTAssertGreaterThanOrEqual(control.frame.height, 44, control.identifier)
        }
        XCTAssertEqual(app.switches["welcome-do-not-show"].label, "Nicht mehr anzeigen")
    }
}
