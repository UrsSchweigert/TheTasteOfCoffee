import XCTest

/// The hidden offer preview (M2-T175, removed by M2-T176). A UI-test build is a Debug build, so the gate is open: a
/// triple tap on the title switches the paid and the free view, with a banner, and Settings shows the other tier.
final class OfferPreviewUITests: XCTestCase {
    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    @MainActor
    func testATripleTapOnTheTitleSwitchesThePaidAndTheFreeView() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: ["-CupmarkUITestEntitlement", "free"])
        let title = UITestKit.element("shelf-title", in: app)
        XCTAssertTrue(title.waitForExistence(timeout: 30), "the title")
        let banner = UITestKit.element("offer-preview-banner", in: app)
        XCTAssertFalse(banner.exists, "off at the start")

        // Free account, first triple tap: the paid view.
        title.tap(withNumberOfTaps: 3, numberOfTouches: 1)
        XCTAssertTrue(banner.waitForExistence(timeout: 10), "the indicator")
        XCTAssertTrue(banner.label.contains("Preview: paid view"), banner.label)
        openSettings(app)
        let paidState = UITestKit.element("settings-subscription-state", in: app)
        XCTAssertTrue(UITestKit.scrollUntilHittable(paidState, in: app, attempts: 25), "the state row")
        XCTAssertTrue(paidState.label.contains("Subscribed"), paidState.label)
        XCTAssertFalse(app.buttons["settings-subscription-plans"].exists, "the paid view has no View plans")
        app.navigationBars.buttons.firstMatch.tap()

        // Second triple tap: the free view, with View plans back.
        XCTAssertTrue(title.waitForExistence(timeout: 10))
        title.tap(withNumberOfTaps: 3, numberOfTouches: 1)
        let freeLabel = NSPredicate(format: "label CONTAINS %@", "Preview: free view")
        XCTAssertEqual(XCTWaiter().wait(for: [XCTNSPredicateExpectation(predicate: freeLabel, object: banner)], timeout: 10), .completed, banner.label)
        openSettings(app)
        let freeState = UITestKit.element("settings-subscription-state", in: app)
        XCTAssertTrue(UITestKit.scrollUntilHittable(freeState, in: app, attempts: 25), "the state row")
        XCTAssertTrue(freeState.label.contains("Free"), freeState.label)
        XCTAssertTrue(UITestKit.scrollUntilHittable(app.buttons["settings-subscription-plans"], in: app, attempts: 25), "View plans is back")
    }

    @MainActor
    private func openSettings(_ app: XCUIApplication) {
        let gear = app.buttons["shelf-settings"]
        XCTAssertTrue(gear.waitForExistence(timeout: 30), "the gear")
        gear.tap()
        XCTAssertTrue(UITestKit.element("settings-heading-your-data", in: app).waitForExistence(timeout: 30), "Settings did not appear")
    }
}
