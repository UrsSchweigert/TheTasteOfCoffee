import XCTest

/// The three screens of the sharing rule (ADR 0102): onboarding's second screen, the Settings row and the one-time
/// notice. A UI-test launch has the build switch off unless `-CupmarkUITestSharing on` asks for it, and the server's
/// `sharing` answer is a stub (`-CupmarkUITestSharingServer on`), so the cases with a switch off see today's screens.
final class SharingScreensUITests: XCTestCase {
    private let buildOn = ["-CupmarkUITestSharing", "on"]
    private let serverOn = ["-CupmarkUITestSharingServer", "on"]
    private let entitlementArgument = "-CupmarkUITestEntitlement"
    private let bothOn = ["-CupmarkUITestSharing", "on", "-CupmarkUITestSharingServer", "on"]

    override func setUp() {
        super.setUp()
        continueAfterFailure = false
    }

    // MARK: - Onboarding

    @MainActor
    func testWithTheSwitchOnSkipOnTheFirstScreenLandsOnTheSharingScreenWhichCannotBeSkipped() throws {
        let app = UITestKit.launch(screen: "onboarding", extraArguments: buildOn)
        let skip = app.buttons["onboarding-skip"]
        XCTAssertTrue(skip.waitForExistence(timeout: 30), "onboarding did not appear")
        XCTAssertFalse(UITestKit.element("onboarding-line-shared", in: app).exists, "screen one first")

        skip.tap()

        let shared = UITestKit.element("onboarding-line-shared", in: app)
        XCTAssertTrue(shared.waitForExistence(timeout: 10), "Skip lands on the sharing screen")
        XCTAssertTrue(UITestKit.element("onboarding-line-seen", in: app).exists)
        XCTAssertTrue(UITestKit.element("onboarding-line-never", in: app).exists)
        XCTAssertTrue(UITestKit.element("onboarding-sharing-subscribers-off", in: app).exists, "the line about subscribers")
        XCTAssertFalse(app.switches["onboarding-consent-agree"].exists, "no switch and no tick box for the ratings (the shelf statistics switch is a separate choice)")
        XCTAssertFalse(app.buttons["onboarding-skip"].exists, "the sharing screen has no Skip")
        XCTAssertTrue(app.buttons["info-onboarding-sharing"].exists, "the full text is one tap away")
        XCTAssertGreaterThanOrEqual(app.buttons["onboarding-finish"].frame.height, 44, "a 44 point button")

        app.buttons["onboarding-finish"].tap()
        XCTAssertTrue(app.buttons["shelf-scan"].waitForExistence(timeout: 10), "Continue leads to the shelf")
    }

    @MainActor
    func testWithTheSwitchOnTheFullTextOpensBehindTheInfoIcon() throws {
        let app = UITestKit.launch(screen: "onboarding", extraArguments: buildOn)
        let next = app.buttons["onboarding-next"]
        XCTAssertTrue(next.waitForExistence(timeout: 30), "onboarding did not appear")
        next.tap()
        let info = app.buttons["info-onboarding-sharing"]
        XCTAssertTrue(info.waitForExistence(timeout: 10))
        XCTAssertTrue(info.label.contains("More about"), "VoiceOver names what the icon explains: \(info.label)")
        info.tap()
        let text = UITestKit.element("info-onboarding-sharing-text", in: app)
        XCTAssertTrue(text.waitForExistence(timeout: 10), "the full text")
        XCTAssertTrue(text.label.contains("negotiate deals and discounts with roasters"), "the full text names the purpose")
    }

    @MainActor
    func testWithTheSwitchOffTheSecondScreenIsToday() throws {
        for extra in [[], serverOn] as [[String]] {
            let app = UITestKit.launch(screen: "onboarding", extraArguments: extra)
            let first = app.buttons["onboarding-next"]
            XCTAssertTrue(first.waitForExistence(timeout: 30), "onboarding did not appear")
            first.tap()
            XCTAssertTrue(app.buttons["onboarding-finish"].waitForExistence(timeout: 10))
            XCTAssertEqual(app.switches.firstMatch.value as? String, "0", "the agree control, off by default")
            XCTAssertTrue(app.buttons["onboarding-skip"].exists, "Skip is on every page")
            XCTAssertTrue(app.buttons["info-onboarding-consent"].exists)
            XCTAssertFalse(app.buttons["info-onboarding-sharing"].exists)
            app.terminate()
        }
    }

    @MainActor
    func testANewPersonWhoJustFinishedOnboardingSeesNoNotice() throws {
        let app = UITestKit.launch(screen: "onboarding", extraArguments: bothOn)
        let next = app.buttons["onboarding-next"]
        XCTAssertTrue(next.waitForExistence(timeout: 30), "onboarding did not appear")
        next.tap()
        app.buttons["onboarding-finish"].tap()
        let scan = app.buttons["shelf-scan"]
        XCTAssertTrue(UITestKit.isAbsentOnceSettled(UITestKit.element("sharing-notice", in: app), anchor: scan), "no notice for a new person")
    }

    // MARK: - Settings

    @MainActor
    private func openSettings(extra: [String]) -> XCUIApplication {
        let app = UITestKit.launch(screen: "settings", extraArguments: extra)
        XCTAssertTrue(UITestKit.element("settings-heading-your-data", in: app).waitForExistence(timeout: 30), "Settings did not appear")
        return app
    }

    @MainActor
    func testASubscriberHasTheSwitchOnByDefaultAndCanTurnItOffAndOn() throws {
        let app = openSettings(extra: bothOn + [entitlementArgument, "subscribed"])
        let toggle = app.switches["settings-sharing"]
        XCTAssertTrue(UITestKit.scrollUntilHittable(toggle, in: app, attempts: 10), "the subscriber's switch")
        XCTAssertEqual(toggle.value as? String, "1", "sharing is on by default")
        XCTAssertGreaterThanOrEqual(toggle.frame.height, 44)
        XCTAssertTrue(UITestKit.element("settings-sharing-message", in: app).exists, "the explanation of what turning it off does")
        XCTAssertFalse(app.buttons["settings-sharing-plans"].exists, "no View plans for a subscriber")
        XCTAssertFalse(app.switches["settings-consent"].exists, "the row stands once")

        flip(toggle, to: "0", in: app)
        flip(toggle, to: "1", in: app)
    }

    /// One tap on the switch itself (the right end of the row, as the label does not toggle it), then waits for `expected`.
    @MainActor
    private func flip(_ toggle: XCUIElement, to expected: String, in app: XCUIApplication) {
        toggle.coordinate(withNormalizedOffset: CGVector(dx: 0.9, dy: 0.5)).tap()
        let changed = XCTNSPredicateExpectation(predicate: NSPredicate(format: "value == %@", expected), object: toggle)
        XCTAssertEqual(XCTWaiter().wait(for: [changed], timeout: 5), .completed, "the switch is \(toggle.value as? String ?? "none"), expected \(expected)")
    }

    @MainActor
    func testFreeAndTrialPeopleGetTheExplanationAndViewPlansAndNoSwitch() throws {
        for (state, extra) in [("free", [String]()), ("trial", ["-CupmarkUITestTrialDaysLeft", "20"])] {
            let app = openSettings(extra: bothOn + [entitlementArgument, state] + extra)
            let explanation = UITestKit.element("settings-sharing-explanation", in: app)
            XCTAssertTrue(UITestKit.scrollUntilHittable(app.buttons["settings-sharing-plans"], in: app, attempts: 10), "\(state): View plans")
            XCTAssertTrue(explanation.exists, "\(state): the explanation")
            XCTAssertFalse(app.switches["settings-sharing"].exists, "\(state): no switch")
            XCTAssertFalse(app.switches["settings-consent"].exists, "\(state): no opt-in switch either")
            XCTAssertTrue(explanation.label.contains("Subscribers can switch sharing off"), "\(state): \(explanation.label)")

            app.buttons["settings-sharing-plans"].tap()
            XCTAssertTrue(app.buttons["paywall-plan-annual"].waitForExistence(timeout: 10), "\(state): the paywall opens")
            app.terminate()
        }
    }

    @MainActor
    func testWithASwitchOffTheRowIsTheOptInAsToday() throws {
        for (name, extra) in [("both off", [String]()), ("build only", buildOn), ("server only", serverOn)] {
            let app = openSettings(extra: extra + [entitlementArgument, "subscribed"])
            let toggle = app.switches["settings-consent"]
            XCTAssertTrue(UITestKit.scrollUntilHittable(toggle, in: app, attempts: 10), "\(name): the opt-in switch")
            XCTAssertEqual(toggle.value as? String, "0", "\(name): off by default")
            XCTAssertFalse(app.switches["settings-sharing"].exists, "\(name)")
            XCTAssertFalse(app.buttons["settings-sharing-plans"].exists, "\(name)")
            app.terminate()
        }
    }

    @MainActor
    func testThePreviewSwitchChangesTheRowWithTheTier() throws {
        // A free account on the shelf; the notice for a person of before is confirmed first.
        let app = UITestKit.launch(screen: "shelf", extraArguments: bothOn + [entitlementArgument, "free"])
        let confirm = app.buttons["sharing-notice-confirm"]
        XCTAssertTrue(confirm.waitForExistence(timeout: 30), "the notice")
        confirm.tap()
        let title = UITestKit.element("shelf-title", in: app)
        XCTAssertTrue(title.waitForExistence(timeout: 30), "the title")

        title.tap(withNumberOfTaps: 3, numberOfTouches: 1)
        XCTAssertTrue(UITestKit.element("offer-preview-banner", in: app).waitForExistence(timeout: 10), "the preview's paid view")
        openSettings(app)
        XCTAssertTrue(UITestKit.scrollUntilHittable(app.switches["settings-sharing"], in: app, attempts: 10), "the paid view shows the switch")
        app.navigationBars.buttons.firstMatch.tap()

        XCTAssertTrue(title.waitForExistence(timeout: 10))
        title.tap(withNumberOfTaps: 3, numberOfTouches: 1)
        openSettings(app)
        XCTAssertTrue(UITestKit.scrollUntilHittable(app.buttons["settings-sharing-plans"], in: app, attempts: 10), "the free view shows View plans")
        XCTAssertFalse(app.switches["settings-sharing"].exists)
    }

    @MainActor
    private func openSettings(_ app: XCUIApplication) {
        let gear = app.buttons["shelf-settings"]
        XCTAssertTrue(gear.waitForExistence(timeout: 30), "the gear")
        gear.tap()
        XCTAssertTrue(UITestKit.element("settings-heading-your-data", in: app).waitForExistence(timeout: 30), "Settings did not appear")
    }

    // MARK: - The notice

    @MainActor
    func testAPersonOfBeforeSeesTheTesterNoticeOnceAndOKEndsIt() throws {
        let first = UITestKit.launch(screen: "shelf", extraArguments: bothOn)
        let title = UITestKit.element("sharing-notice-title", in: first)
        XCTAssertTrue(title.waitForExistence(timeout: 30), "the notice")
        XCTAssertEqual(title.label, "How sharing works now")
        XCTAssertTrue(UITestKit.element("sharing-notice-message", in: first).label.contains("Subscribers can switch sharing off in Settings"))
        let confirm = first.buttons["sharing-notice-confirm"]
        XCTAssertGreaterThanOrEqual(confirm.frame.height, 44)
        XCTAssertEqual(confirm.label, "Got it")
        confirm.tap()
        XCTAssertTrue(UITestKit.waitUntilClosed(UITestKit.element("sharing-notice", in: first), behind: first.buttons["shelf-scan"]), "the notice is closed")
        first.terminate()

        // The next start keeps the marker of the phone: it does not come back.
        let second = UITestKit.launch(screen: "shelf", extraArguments: bothOn + ["-CupmarkUITestSharingKeepMarker"])
        let scan = second.buttons["shelf-scan"]
        XCTAssertTrue(UITestKit.isAbsentOnceSettled(UITestKit.element("sharing-notice", in: second), anchor: scan), "once only")
    }

    @MainActor
    func testTheLapseTextWinsWhenBothApply() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: bothOn + ["-CupmarkUITestSharingLapse"])
        let title = UITestKit.element("sharing-notice-title", in: app)
        XCTAssertTrue(title.waitForExistence(timeout: 30), "the notice")
        XCTAssertEqual(title.label, "Your subscription ended")
        app.buttons["sharing-notice-confirm"].tap()
        XCTAssertTrue(UITestKit.waitUntilClosed(UITestKit.element("sharing-notice", in: app), behind: app.buttons["shelf-scan"]), "one sheet, one confirm")
        XCTAssertTrue(UITestKit.staysAbsent(UITestKit.element("sharing-notice", in: app), for: 2), "the tester text does not follow")
    }

    @MainActor
    func testNoNoticeWithASwitchOff() throws {
        for (name, extra) in [("both off", [String]()), ("build only", buildOn), ("server only", serverOn), ("server only with a lapse", serverOn + ["-CupmarkUITestSharingLapse"])] {
            let app = UITestKit.launch(screen: "shelf", extraArguments: extra)
            let scan = app.buttons["shelf-scan"]
            XCTAssertTrue(UITestKit.isAbsentOnceSettled(UITestKit.element("sharing-notice", in: app), anchor: scan), "\(name): no notice")
            app.terminate()
        }
    }
}
