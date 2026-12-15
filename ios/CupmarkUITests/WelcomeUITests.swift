import XCTest

/// The welcome (M2-T124) over the title screen: what it says for the first month running, over and subscribed, "View
/// plans" to the paywall, "Watch how it works" while there is a video, that it shows once and opens from its row in
/// Settings afterwards (M14-T10), and the video row of Settings. The launch keeps "seen" in a throwaway suite
/// (`-CupmarkUITestWelcome`), emptied with `-CupmarkUITestWelcomeReset`; without the argument the welcome never
/// appears, as in every other UI test. Run on the small phone too. Nothing is typed.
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

    @MainActor
    func testTheTrialWelcomeOffersThePlansTheVideoAndClosesToTheTitleScreen() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: [welcome, reset, video, entitlement, "trial", "-CupmarkUITestTrialDaysLeft", "20"])
        XCTAssertTrue(screen(in: app).waitForExistence(timeout: 30), "the welcome did not appear")
        XCTAssertTrue(app.navigationBars["Welcome to Mokiva"].exists)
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

        // No switch (M14-T10): the welcome shows once.
        XCTAssertFalse(app.switches["welcome-do-not-show"].exists, "no Do not show again")
        XCTAssertEqual(app.switches.count, 0, "no switch on the welcome")

        app.buttons["welcome-close"].tap()
        XCTAssertTrue(app.buttons["shelf-scan"].waitForExistence(timeout: 10), "the title screen")
        XCTAssertFalse(screen(in: app).exists)
    }

    /// It shows once (M14-T10): the second launch has no welcome and needs no tap to close one; the row in the
    /// subscription group of Settings opens the same sheet with the same content.
    @MainActor
    func testTheWelcomeShowsOnceAndOpensFromSettings() throws {
        var app = UITestKit.launch(screen: "shelf", extraArguments: [welcome, reset, entitlement, "trial"])
        XCTAssertTrue(screen(in: app).waitForExistence(timeout: 30), "the first start")
        XCTAssertTrue(firstMonth(in: app).label.contains("Your first month"), firstMonth(in: app).label)
        app.buttons["welcome-close"].tap()
        app.terminate()

        app = UITestKit.launch(screen: "shelf", extraArguments: [welcome, entitlement, "trial"])
        XCTAssertTrue(app.buttons["shelf-scan"].waitForExistence(timeout: 30), "the title screen")
        // Offers are decided synchronously in onAppear (ShelfScreen+Lifecycle.swift:37-39), so once the shelf stands it is settled.
        XCTAssertTrue(UITestKit.isAbsentOnceSettled(screen(in: app), anchor: app.buttons["shelf-scan"]), "the second launch has no welcome")

        // 0 taps to reach the home screen; the welcome is in Settings.
        app.buttons["shelf-settings"].tap()
        XCTAssertTrue(UITestKit.element("settings-heading-your-data", in: app).waitForExistence(timeout: 15), "Settings")
        let row = app.buttons["settings-welcome"]
        XCTAssertTrue(UITestKit.scrollUntilHittable(row, in: app, attempts: 25), "the welcome's row")
        XCTAssertEqual(row.label, "What is free and what a subscription adds")
        XCTAssertGreaterThanOrEqual(row.frame.height, 44)
        // In the subscription group: under the subscription's state.
        let state = UITestKit.element("settings-subscription-state", in: app)
        if state.exists {
            XCTAssertLessThan(state.frame.minY, row.frame.minY, "the row belongs to the subscription group")
        }
        row.tap()
        XCTAssertTrue(screen(in: app).waitForExistence(timeout: 10), "the welcome opens from Settings")
        XCTAssertTrue(app.navigationBars["Welcome to Mokiva"].exists)
        let month = firstMonth(in: app)
        let shows = NSPredicate(format: "label CONTAINS %@", "Your first month is running")
        _ = XCTWaiter().wait(for: [XCTNSPredicateExpectation(predicate: shows, object: month)], timeout: 10)
        XCTAssertTrue(month.label.contains("Your first month is running"), "the same content: \(month.label)")
        XCTAssertTrue(app.staticTexts["Subscription, monthly or yearly"].exists)
        XCTAssertTrue(app.buttons["welcome-view-plans"].exists)
        app.buttons["welcome-close"].tap()
        XCTAssertTrue(row.waitForExistence(timeout: 10), "back in Settings")
        XCTAssertFalse(screen(in: app).exists)

        // Still not at the next start.
        app.terminate()
        app = UITestKit.launch(screen: "shelf", extraArguments: [welcome, entitlement, "trial"])
        XCTAssertTrue(app.buttons["shelf-scan"].waitForExistence(timeout: 30), "the title screen")
        // Offers are decided synchronously in onAppear (ShelfScreen+Lifecycle.swift:37-39), so once the shelf stands it is settled.
        XCTAssertTrue(UITestKit.isAbsentOnceSettled(screen(in: app), anchor: app.buttons["shelf-scan"]), "opening it from Settings does not bring it back")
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
            XCTAssertTrue(app.staticTexts["Two ways to use Mokiva"].exists, state)
            XCTAssertEqual(app.buttons["welcome-view-plans"].exists, state != "subscribed", "\(state): View plans")
            XCTAssertFalse(UITestKit.element("welcome-video", in: app).exists, "\(state): no video, no link")
            app.terminate()
        }
    }

    @MainActor
    func testWithoutTheLaunchArgumentTheTitleScreenHasNoWelcome() throws {
        let app = UITestKit.launch(screen: "shelf")
        XCTAssertTrue(app.buttons["shelf-scan"].waitForExistence(timeout: 30))
        // Offers are decided synchronously in onAppear (ShelfScreen+Lifecycle.swift:37-39), so once the shelf stands it is settled.
        XCTAssertTrue(UITestKit.isAbsentOnceSettled(screen(in: app), anchor: app.buttons["shelf-scan"]))
    }

    /// The video is a row of Settings while there is one, and no row without.
    @MainActor
    func testSettingsHasTheVideoRowOnlyWhileThereIsAVideo() throws {
        var app = UITestKit.launch(screen: "settings", extraArguments: [video])
        XCTAssertTrue(UITestKit.element("settings-heading-your-data", in: app).waitForExistence(timeout: 30), "Settings")
        let row = UITestKit.element("settings-explainer-video", in: app)
        XCTAssertTrue(UITestKit.scrollUntilHittable(row, in: app, attempts: 25), "the video row")
        XCTAssertTrue(row.label.contains("Watch how it works"), row.label)
        XCTAssertGreaterThanOrEqual(row.frame.height, 44)
        app.terminate()

        app = UITestKit.launch(screen: "settings")
        XCTAssertTrue(UITestKit.element("settings-heading-your-data", in: app).waitForExistence(timeout: 30), "Settings")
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
        for control in [app.buttons["welcome-view-plans"], UITestKit.element("welcome-video", in: app)] {
            XCTAssertTrue(UITestKit.scrollUntilHittable(control, in: app, attempts: 25), "out of reach: \(control.identifier)")
            XCTAssertGreaterThanOrEqual(control.frame.minX, window.minX, control.identifier)
            XCTAssertLessThanOrEqual(control.frame.maxX, window.maxX, control.identifier)
            XCTAssertGreaterThanOrEqual(control.frame.height, 44, control.identifier)
        }
        XCTAssertEqual(app.switches.count, 0, "no switch")
    }
}
