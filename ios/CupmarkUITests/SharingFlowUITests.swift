import XCTest

/// The whole sharing flow of ADR 0102 in one test, on the stubbed network (`-CupmarkUITestSharingNetwork`): the real
/// sign-in, onboarding, store, outbox, sync and pull, and a stub that answers the profile and the three lists.
///
/// 1. A new free person signs in: onboarding's second screen explains the sharing and has no switch and no tick box;
///    Settings shows the explanation and "View plans", no switch.
/// 2. A subscriber turns the switch off: the profile write carries `sharing_opt_out: true`. The stub then answers as the
///    server does after the subscription ended; the next pull (the app comes back to the foreground) clears the opt-out,
///    sends `false`, and the notice appears once. Nothing is typed (invariant 1).
final class SharingFlowUITests: XCTestCase {
    private let build = ["-CupmarkUITestSharing", "on"]
    private let empty = "-CupmarkUITestEmptyShelf"

    override func setUp() {
        super.setUp()
        continueAfterFailure = false
    }

    @MainActor
    func testFromANewFreePersonToASubscriberWhoOptsOutAndLapses() throws {
        try walkAsANewFreePerson()
        try walkAsASubscriber()
    }

    // MARK: - A new free person

    @MainActor
    private func walkAsANewFreePerson() throws {
        let app = UITestKit.launch(
            screen: "sign-in",
            extraArguments: [UITestKit.signInSucceedsArgument, empty, UITestKit.trafficArgument] + build + ["-CupmarkUITestSharingNetwork", "new"]
        )
        let signIn = app.buttons["sign-in-with-apple"]
        XCTAssertTrue(signIn.waitForExistence(timeout: 30), "the sign-in screen did not appear")
        signIn.tap()
        let next = app.buttons["onboarding-next"]
        XCTAssertTrue(next.waitForExistence(timeout: 30), "onboarding did not follow the sign-in")
        next.tap()

        // The second screen: three lines, the info icon, no switch and no tick box, no Skip.
        XCTAssertTrue(UITestKit.element("onboarding-line-shared", in: app).waitForExistence(timeout: 10), "the sharing screen")
        XCTAssertTrue(UITestKit.element("onboarding-line-seen", in: app).exists)
        XCTAssertTrue(UITestKit.element("onboarding-line-never", in: app).exists)
        XCTAssertFalse(app.switches["onboarding-consent-agree"].exists, "no tick box for the ratings")
        XCTAssertEqual(app.switches["onboarding-shelf-statistics"].value as? String, "0")
        XCTAssertFalse(app.buttons["onboarding-skip"].exists, "the sharing screen cannot be skipped")
        XCTAssertTrue(app.buttons["info-onboarding-sharing"].exists)
        app.buttons["onboarding-finish"].tap()

        // The first write of the profile says nothing about an opt-out: the rule is not known to the phone yet.
        let gear = app.buttons["shelf-settings"]
        XCTAssertTrue(gear.waitForExistence(timeout: 30), "the home screen did not follow onboarding")
        XCTAssertTrue(UITestKit.waitForStubAnswers(paths: ["put-opt-out-none": 1], in: app), "the profile was not written: \(UITestKit.element("ui-test-stub-traffic", in: app).label)")
        XCTAssertFalse(UITestKit.element("sharing-notice", in: app).exists, "a new person gets no notice")
        gear.tap()

        XCTAssertTrue(UITestKit.element("settings-heading-your-data", in: app).waitForExistence(timeout: 30), "Settings did not appear")
        let plans = app.buttons["settings-sharing-plans"]
        XCTAssertTrue(UITestKit.scrollUntilHittable(plans, in: app, attempts: 10), "View plans")
        let explanation = UITestKit.element("settings-sharing-explanation", in: app)
        XCTAssertTrue(explanation.label.contains("Subscribers can switch sharing off"), explanation.label)
        XCTAssertFalse(app.switches["settings-sharing"].exists, "no switch without a subscription")
        XCTAssertFalse(app.switches["settings-consent"].exists, "no opt-in switch either")
        plans.tap()
        XCTAssertTrue(app.buttons["paywall-plan-annual"].waitForExistence(timeout: 10), "View plans opens the plans")
        app.terminate()
    }

    // MARK: - A subscriber

    @MainActor
    private func walkAsASubscriber() throws {
        let app = UITestKit.launch(
            screen: "shelf",
            extraArguments: [empty, UITestKit.trafficArgument] + build
                + ["-CupmarkUITestSharingNetwork", "existing", "-CupmarkUITestEntitlement", "subscribed"]
        )
        // A person from before: the first answer of the stub brings the notice about the new rule once.
        let confirm = app.buttons["sharing-notice-confirm"]
        XCTAssertTrue(confirm.waitForExistence(timeout: 30), "the notice for a person of before")
        confirm.tap()
        let gear = app.buttons["shelf-settings"]
        XCTAssertTrue(UITestKit.waitUntilClosed(UITestKit.element("sharing-notice", in: app), behind: gear), "the notice is closed")
        gear.tap()

        XCTAssertTrue(UITestKit.element("settings-heading-your-data", in: app).waitForExistence(timeout: 30), "Settings did not appear")
        let toggle = app.switches["settings-sharing"]
        XCTAssertTrue(UITestKit.scrollUntilHittable(toggle, in: app, attempts: 10), "the subscriber's switch")
        XCTAssertEqual(toggle.value as? String, "1", "sharing is on by default")
        XCTAssertFalse(app.buttons["settings-sharing-plans"].exists, "no View plans for a subscriber")

        // The switch off: the write carries the opt-out.
        toggle.coordinate(withNormalizedOffset: CGVector(dx: 0.9, dy: 0.5)).tap()
        let off = XCTNSPredicateExpectation(predicate: NSPredicate(format: "value == %@", "0"), object: toggle)
        XCTAssertEqual(XCTWaiter().wait(for: [off], timeout: 5), .completed, "the switch did not turn off")
        XCTAssertTrue(UITestKit.waitForStubAnswers(paths: ["put-opt-out-true": 1], in: app), "the write did not carry the opt-out")

        // The stub now answers as the server does after the subscription ended; the next pull learns it.
        XCUIDevice.shared.press(.home)
        app.activate()
        let title = UITestKit.element("sharing-notice-title", in: app)
        XCTAssertTrue(title.waitForExistence(timeout: 30), "the notice that the subscription ended")
        XCTAssertEqual(title.label, "Your subscription ended")
        app.buttons["sharing-notice-confirm"].tap()
        let sheet = UITestKit.element("sharing-notice", in: app)
        XCTAssertTrue(UITestKit.poll(timeout: 10) { !sheet.exists }, "the notice is closed")

        // The opt-out is gone: the next write says `false`, and Settings shows the explanation, not the switch.
        XCTAssertTrue(UITestKit.waitForStubAnswers(paths: ["put-opt-out-false": 1], in: app), "the write after the lapse did not say false")
        XCTAssertTrue(UITestKit.scrollUntilHittable(app.buttons["settings-sharing-plans"], in: app, attempts: 10), "View plans after the lapse")
        XCTAssertFalse(app.switches["settings-sharing"].exists)

        // Once only: another pull brings no second notice.
        let before = UITestKit.stubAnswered(in: app)
        XCUIDevice.shared.press(.home)
        app.activate()
        XCTAssertTrue(UITestKit.waitForStubAnswers(atLeast: before + 4, in: app), "the pull after coming back did not run")
        XCTAssertTrue(UITestKit.staysAbsent(UITestKit.element("sharing-notice", in: app), for: 1), "the notice came back")
        XCTAssertFalse(app.textFields.firstMatch.exists, "nothing is typed")
    }
}
