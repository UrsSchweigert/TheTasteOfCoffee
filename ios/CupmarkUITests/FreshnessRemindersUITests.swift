import XCTest

/// Freshness reminders in Settings (M12-T26, paid): a free person sees the title and one locked line that opens the
/// plans; a person in the trial sees the switch, off by default. The switch is not turned on here, so no test meets the
/// system permission dialog. Nothing is typed (invariant 1).
final class FreshnessRemindersUITests: XCTestCase {
    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    @MainActor
    func testAFreePersonSeesTheTitleAndTheLockedLine() throws {
        let app = UITestKit.launch(screen: "settings")
        XCTAssertTrue(UITestKit.element("settings-heading-your-data", in: app).waitForExistence(timeout: 30), "Settings did not appear")
        let locked = UITestKit.element("settings-freshness-locked", in: app)
        XCTAssertTrue(UITestKit.scrollUntilHittable(locked, in: app), "the locked line is not in reach")
        XCTAssertTrue(UITestKit.element("settings-freshness-title", in: app).exists, "no title above the locked line")
        XCTAssertFalse(UITestKit.element("settings-freshness-toggle", in: app).exists, "a free person has the switch")
        locked.tap()
        XCTAssertTrue(app.buttons["paywall-not-now"].waitForExistence(timeout: 10), "the locked line did not open the plans")
        app.buttons["paywall-not-now"].tap()
        XCTAssertTrue(locked.waitForExistence(timeout: 10), "Settings did not come back")
    }

    @MainActor
    func testAPersonInTheTrialSeesTheSwitchOff() throws {
        let app = UITestKit.launch(screen: "settings", extraArguments: ["-CupmarkUITestEntitlement", "trial"])
        XCTAssertTrue(UITestKit.element("settings-heading-your-data", in: app).waitForExistence(timeout: 30), "Settings did not appear")
        let toggle = app.switches["settings-freshness-toggle"]
        XCTAssertTrue(UITestKit.scrollUntilHittable(toggle, in: app), "the switch is not in reach")
        XCTAssertEqual(toggle.value as? String, "0", "the reminders are on by default")
        XCTAssertFalse(UITestKit.element("settings-freshness-locked", in: app).exists, "a person in the trial sees the locked line")
        XCTAssertFalse(UITestKit.element("settings-freshness-days", in: app).exists, "the days show while the switch is off")
    }
}
