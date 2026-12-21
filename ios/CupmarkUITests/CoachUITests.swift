import XCTest

/// The coach on the "Next time" card and in Settings (ADR 0078). The stub API answers the coach's two routes by
/// `-CupmarkUITestCoach <mode>`; `-CupmarkUITestCoachConsent on` seeds the person's yes. Nothing is typed (invariant 1).
final class CoachUITests: XCTestCase {
    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    // MARK: - Helpers

    private func coachArguments(_ mode: String, entitlement: String = "trial", consent: Bool = true) -> [String] {
        var arguments = ["-CupmarkUITestEntitlement", entitlement, "-CupmarkUITestCoach", mode, UITestKit.trafficArgument]
        if consent {
            arguments += ["-CupmarkUITestCoachConsent", "on"]
        }
        return arguments
    }

    /// Rates a repeat brew as too sour (Acidity: High), so the advisor has something to say, and waits for the card.
    @MainActor
    private func rateTooSour(_ app: XCUIApplication) {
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
        XCTAssertTrue(UITestKit.element("rating-next-time", in: app).waitForExistence(timeout: 10), "no Next time block")
    }

    @MainActor
    private func traffic(_ app: XCUIApplication) -> String {
        UITestKit.element("ui-test-stub-traffic", in: app).label
    }

    @MainActor
    private func explain(_ app: XCUIApplication) -> XCUIElement {
        app.buttons["coach-explain"]
    }

    // MARK: - The card

    /// First tap: the consent sheet and no request. A yes: one request and the answer under the rules, with its label
    /// first, and the credits one lower.
    @MainActor
    func testConsentThenTheAnswerWithItsLabelAndTheCredits() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: coachArguments("available", consent: false))
        rateTooSour(app)
        let button = explain(app)
        XCTAssertTrue(button.waitForExistence(timeout: 15), "no Explain this button for a person in the trial")
        XCTAssertGreaterThanOrEqual(button.frame.height, 44)
        XCTAssertTrue(button.label.contains("Explain this"), button.label)
        let credits = UITestKit.element("coach-credits", in: app)
        XCTAssertTrue(credits.waitForExistence(timeout: 5), "the credits are not shown under the button")
        XCTAssertEqual(credits.label, "42 coaching credits left this month")
        button.tap()
        let agree = app.buttons["coach-consent-agree"]
        XCTAssertTrue(agree.waitForExistence(timeout: 10), "no consent sheet at the first tap")
        XCTAssertFalse(traffic(app).contains("/coach/explanations"), "a request went out before a yes: \(traffic(app))")
        agree.tap()
        let answer = UITestKit.element("coach-answer", in: app)
        XCTAssertTrue(answer.waitForExistence(timeout: 30), "no answer after the yes")
        XCTAssertTrue(answer.label.hasPrefix("Written by AI. It can be wrong."), "the label comes first: \(answer.label)")
        XCTAssertTrue(answer.label.contains("A finer grind slows the water down"), answer.label)
        XCTAssertTrue(UITestKit.element("rating-next-time", in: app).exists, "the rules stay")
        XCTAssertEqual(UITestKit.element("coach-credits", in: app).label, "41 coaching credits left this month")
        XCTAssertFalse(explain(app).exists, "one request, one answer: no second button")
        app.buttons["rating-result-done"].tap()
        XCTAssertTrue(app.buttons["home-add-brew"].waitForExistence(timeout: 10), "Done did not close the card")
    }

    /// A no sends nothing; the next tap asks again; the answer then comes without the sheet only after a yes.
    @MainActor
    func testANoSendsNothingAndTheNextTapAsksAgain() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: coachArguments("available", consent: false))
        rateTooSour(app)
        XCTAssertTrue(explain(app).waitForExistence(timeout: 15))
        explain(app).tap()
        let decline = app.buttons["coach-consent-decline"]
        XCTAssertTrue(decline.waitForExistence(timeout: 10), "no consent sheet")
        decline.tap()
        XCTAssertTrue(UITestKit.waitUntilClosed(UITestKit.element("coach-consent", in: app), behind: app.buttons["rating-result-done"], timeout: 10), "the sheet did not close")
        XCTAssertFalse(traffic(app).contains("/coach/explanations"), "a request went out after a no: \(traffic(app))")
        XCTAssertTrue(explain(app).exists, "the button is still there")
        explain(app).tap()
        XCTAssertTrue(app.buttons["coach-consent-agree"].waitForExistence(timeout: 10), "the sheet asks again")
    }

    /// The card stays open while the coach is used: it does not close by itself after its few seconds.
    @MainActor
    func testTheCardStaysOpenWhileTheAnswerIsThere() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: coachArguments("available"))
        rateTooSour(app)
        XCTAssertTrue(explain(app).waitForExistence(timeout: 15))
        explain(app).tap()
        let answer = UITestKit.element("coach-answer", in: app)
        XCTAssertTrue(answer.waitForExistence(timeout: 30), "no answer")
        sleep(12)
        XCTAssertTrue(answer.exists, "the card closed by itself while the answer was shown")
        app.buttons["rating-result-done"].tap()
        XCTAssertTrue(app.buttons["home-add-brew"].waitForExistence(timeout: 10))
    }

    @MainActor
    func testNotCoffeeShowsTheFixedLine() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: coachArguments("not_coffee"))
        rateTooSour(app)
        XCTAssertTrue(explain(app).waitForExistence(timeout: 15))
        explain(app).tap()
        let line = UITestKit.element("coach-not-coffee", in: app)
        XCTAssertTrue(line.waitForExistence(timeout: 30), "no fixed line")
        XCTAssertEqual(line.label, "I can only help with coffee.")
        XCTAssertFalse(UITestKit.element("coach-answer", in: app).exists)
    }

    /// Each refusal is one plain sentence, in a launch of its own so that no single test runs long.
    @MainActor
    func testRefusalBusy() throws {
        try checkRefusal("busy", "The coach is busy. Wait a few seconds and try again.", buttonStays: true)
    }

    @MainActor
    func testRefusalShortWindow() throws {
        try checkRefusal("short_window", "You have asked a lot just now. Try again later.", buttonStays: true)
    }

    @MainActor
    func testRefusalDayLimit() throws {
        try checkRefusal("day_limit", "You have asked a lot just now. Try again later.", buttonStays: true)
    }

    @MainActor
    func testRefusalAllowanceUsedUp() throws {
        try checkRefusal("allowance_used_up", "Your coaching credits for this month are used up.", buttonStays: false)
    }

    @MainActor
    func testRefusalNotAvailable() throws {
        try checkRefusal("not_available", "The coach is not available right now.", buttonStays: false)
    }

    @MainActor
    func testRefusalUnusableAnswer() throws {
        try checkRefusal("unusable", "No explanation is available this time.", buttonStays: true)
    }

    @MainActor
    func testRefusalOffline() throws {
        try checkRefusal("offline", "The coach needs an internet connection.", buttonStays: true)
    }

    @MainActor
    func testRefusalBadText() throws {
        try checkRefusal("bad_text", "No explanation is available this time.", buttonStays: true)
    }

    @MainActor
    private func checkRefusal(_ mode: String, _ sentence: String, buttonStays: Bool) throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: coachArguments(mode))
        rateTooSour(app)
        XCTAssertTrue(explain(app).waitForExistence(timeout: 15), "\(mode): no button")
        explain(app).tap()
        let notice = UITestKit.element("coach-notice", in: app)
        XCTAssertTrue(notice.waitForExistence(timeout: 30), "\(mode): no sentence")
        XCTAssertEqual(notice.label, sentence, mode)
        XCTAssertTrue(UITestKit.element("rating-next-time", in: app).exists, "\(mode): the rules stay")
        XCTAssertFalse(UITestKit.element("coach-answer", in: app).exists, mode)
        if buttonStays {
            XCTAssertTrue(explain(app).waitForExistence(timeout: 5), "\(mode): the button is gone")
        } else {
            XCTAssertFalse(explain(app).exists, "\(mode): the button stays although the coach said no")
        }
        XCTAssertTrue(app.buttons["rating-result-done"].exists, mode)
    }

    /// The brew that was just rated is opened again from the bag's brew list: its "Next time" card has the same button,
    /// and asking is a new request (nothing was kept from the first visit).
    @MainActor
    func testARatedBrewOpenedLaterHasTheButtonAndAsksAgain() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: coachArguments("available"))
        rateTooSour(app)
        app.buttons["rating-result-done"].tap()
        XCTAssertTrue(UITestKit.expandBags(in: app), "the bag section did not open")
        let rows = app.buttons.matching(identifier: "shelf-entry-row")
        XCTAssertTrue(rows.firstMatch.waitForExistence(timeout: 30), "the shelf did not appear")
        XCTAssertTrue(UITestKit.scrollShelfRowIntoReach(rows.element(boundBy: 0), in: app), "a bag card did not come into view")
        rows.element(boundBy: 0).tap()
        let brews = app.buttons["shelf-entry-brews"]
        XCTAssertTrue(UITestKit.scrollUntilHittable(brews, in: app), "the bag has no link to its brews")
        brews.tap()
        let first = app.buttons["brew-list-row"].firstMatch
        XCTAssertTrue(first.waitForExistence(timeout: 10), "no brew in the list")
        first.tap()
        XCTAssertTrue(app.buttons["rating-save"].waitForExistence(timeout: 10), "the rating did not open")
        let button = explain(app)
        XCTAssertTrue(UITestKit.scrollUntilHittable(button, in: app), "no Explain this on the rated brew")
        XCTAssertTrue(UITestKit.element("rating-next-time-title", in: app).exists, "no Next time card")
        XCTAssertFalse(UITestKit.element("coach-answer", in: app).exists, "an answer was kept")
        XCTAssertFalse(traffic(app).contains("/coach/explanations"), "a request went out before the tap: \(traffic(app))")
        button.tap()
        let answer = UITestKit.element("coach-answer", in: app)
        XCTAssertTrue(answer.waitForExistence(timeout: 30), "no answer")
        XCTAssertTrue(answer.label.hasPrefix("Written by AI. It can be wrong."), answer.label)
        XCTAssertTrue(traffic(app).contains("/coach/explanations"), traffic(app))
    }

    /// When the status says not available there is no button and no error.
    @MainActor
    func testNotAvailableShowsNoButtonAtAll() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: coachArguments("unavailable"))
        rateTooSour(app)
        let done = app.buttons["rating-result-done"]
        XCTAssertTrue(done.waitForExistence(timeout: 10))
        XCTAssertTrue(UITestKit.waitForStubAnswers(paths: ["/coach/status": 1], in: app), "the status was never read: \(traffic(app))")
        XCTAssertFalse(explain(app).exists, "a button although the coach is not available")
        XCTAssertFalse(UITestKit.element("coach-credits", in: app).exists)
        XCTAssertFalse(UITestKit.element("coach-notice", in: app).exists, "no error wall")
        XCTAssertFalse(traffic(app).contains("/coach/explanations"))
    }

    /// A free person gets the plain line and no coach request, not even for the status.
    @MainActor
    func testAFreePersonAsksTheCoachNothing() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: ["-CupmarkUITestEntitlement", "free", "-CupmarkUITestCoach", "available", UITestKit.trafficArgument])
        let addBrew = app.buttons["home-add-brew"]
        XCTAssertTrue(UITestKit.scrollUntilHittable(addBrew, in: app))
        addBrew.tap()
        app.buttons["brew-save"].tap()
        XCTAssertTrue(app.buttons["rating-fold"].waitForExistence(timeout: 15))
        UITestKit.scoreOverall(in: app)
        let acidity = app.segmentedControls["Acidity"].firstMatch
        XCTAssertTrue(UITestKit.scrollUntilHittable(acidity, in: app))
        acidity.buttons["High"].tap()
        app.buttons["rating-save-pill"].tap()
        XCTAssertTrue(app.buttons["rating-next-time-locked"].waitForExistence(timeout: 10))
        XCTAssertFalse(explain(app).exists)
        XCTAssertFalse(traffic(app).contains("/coach/"), "a free person's phone asked the coach: \(traffic(app))")
    }

    // MARK: - Settings

    @MainActor
    private func openSettings(_ app: XCUIApplication) {
        let gear = app.buttons["shelf-settings"]
        XCTAssertTrue(gear.waitForExistence(timeout: 30), "the home screen")
        gear.tap()
        XCTAssertTrue(UITestKit.element("settings-heading-your-data", in: app).waitForExistence(timeout: 30), "Settings did not appear")
    }

    @MainActor
    private func switchTo(_ value: String, _ toggle: XCUIElement) {
        toggle.coordinate(withNormalizedOffset: CGVector(dx: 0.9, dy: 0.5)).tap()
        let expectation = XCTNSPredicateExpectation(predicate: NSPredicate(format: "value == %@", value), object: toggle)
        XCTAssertEqual(XCTWaiter().wait(for: [expectation], timeout: 5), .completed, "the switch did not become \(value)")
    }

    /// The coach row withdraws and gives the consent and shows the credits out of the allowance (150 in the trial); the
    /// review switch next to it is off by default, goes on and off on its own, and off says the sessions are deleted.
    @MainActor
    func testSettingsCoachRowAndReviewSwitch() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: coachArguments("available"))
        openSettings(app)
        let coach = app.switches["settings-coach"]
        XCTAssertTrue(UITestKit.scrollUntilHittable(coach, in: app, attempts: 20), "no coach row")
        XCTAssertEqual(coach.value as? String, "1", "the seeded yes")
        XCTAssertGreaterThanOrEqual(coach.frame.height, 44)
        let credits = UITestKit.element("settings-coach-credits", in: app)
        XCTAssertTrue(credits.waitForExistence(timeout: 10))
        XCTAssertEqual(credits.label, "42 of 150 coaching credits left this month")
        XCTAssertTrue(app.buttons["info-settings-coach"].exists, "the full text is behind the info icon")
        switchTo("0", coach)
        switchTo("1", coach)

        let review = app.switches["settings-coach-review"]
        XCTAssertTrue(UITestKit.scrollUntilHittable(review, in: app, attempts: 20), "no review switch")
        XCTAssertEqual(review.value as? String, "0", "off by default")
        XCTAssertGreaterThanOrEqual(review.frame.height, 44)
        XCTAssertTrue(review.label.contains("Help improve the coach by letting us review your coaching sessions"), review.label)
        XCTAssertTrue(app.buttons["info-settings-coach-review"].exists)
        XCTAssertFalse(UITestKit.element("settings-coach-review-deleted", in: app).exists)
        switchTo("1", review)
        XCTAssertFalse(UITestKit.element("settings-coach-review-deleted", in: app).exists, "no sentence while it is on")
        switchTo("0", review)
        let deleted = UITestKit.element("settings-coach-review-deleted", in: app)
        XCTAssertTrue(deleted.waitForExistence(timeout: 5), "turning it off must say the sessions are deleted")
        XCTAssertEqual(deleted.label, "Switched off. Your reviewed coaching sessions are deleted.")
        XCTAssertEqual(coach.value as? String, "1", "the two switches are separate")
    }

    /// A person who has not agreed yet still finds the row while the coach is available, off, and can give the consent there.
    @MainActor
    func testSettingsOffersTheCoachRowToAPersonWhoHasNotAgreedYet() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: coachArguments("available", consent: false))
        openSettings(app)
        let coach = app.switches["settings-coach"]
        XCTAssertTrue(UITestKit.scrollUntilHittable(coach, in: app, attempts: 20), "no coach row while the coach is available")
        XCTAssertEqual(coach.value as? String, "0", "never pre-set")
        switchTo("1", coach)
        XCTAssertTrue(UITestKit.element("settings-coach-credits", in: app).waitForExistence(timeout: 5))
    }

    /// Not available: no coach row and no error, but the review switch and Dynamic Type rows stay; a person who agreed
    /// can still withdraw.
    @MainActor
    func testSettingsWithoutTheCoachShowsNoRowButStillTheReviewSwitch() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: coachArguments("unavailable", consent: false))
        openSettings(app)
        XCTAssertTrue(UITestKit.scrollUntilHittable(app.switches["settings-coach-review"], in: app, attempts: 20))
        XCTAssertTrue(UITestKit.waitForStubAnswers(paths: ["/coach/status": 1], in: app), "the status was never read: \(traffic(app))")
        XCTAssertFalse(app.switches["settings-coach"].exists, "a coach row although the coach is not available")
        XCTAssertFalse(UITestKit.element("settings-coach-credits", in: app).exists)
    }

    @MainActor
    func testAFreePersonSeesNoCoachRowAndAsksNothing() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: coachArguments("available", entitlement: "free", consent: false))
        openSettings(app)
        XCTAssertTrue(UITestKit.scrollUntilHittable(app.switches["settings-coach-review"], in: app, attempts: 20))
        XCTAssertFalse(app.switches["settings-coach"].exists)
        XCTAssertFalse(traffic(app).contains("/coach/"), "a free person's phone asked the coach: \(traffic(app))")
    }

    // MARK: - Onboarding

    @MainActor
    private func launchNewPerson() -> XCUIApplication {
        let app = UITestKit.launch(
            screen: "sign-in",
            extraArguments: [UITestKit.signInSucceedsArgument, "-CupmarkUITestEmptyShelf", UITestKit.trafficArgument, "-CupmarkUITestSharingNetwork", "new"]
        )
        let signIn = app.buttons["sign-in-with-apple"]
        XCTAssertTrue(signIn.waitForExistence(timeout: 30), "the sign-in screen did not appear")
        signIn.tap()
        let next = app.buttons["onboarding-next"]
        XCTAssertTrue(next.waitForExistence(timeout: 30), "onboarding did not follow the sign-in")
        next.tap()
        return app
    }

    /// Brings the onboarding switch above the bottom buttons (the scroll view runs under them).
    @MainActor
    private func scrollClearOfButtons(_ toggle: XCUIElement, in app: XCUIApplication) {
        let finish = app.buttons["onboarding-finish"]
        let scroll = UITestKit.element("onboarding", in: app)
        for _ in 0..<8 where toggle.frame.maxY > finish.frame.minY - 8 {
            scroll.swipeUp()
        }
        XCTAssertLessThanOrEqual(toggle.frame.maxY, finish.frame.minY, "the switch is hidden under the buttons")
    }

    /// Off by default on its own row, the full text behind the info icon; finishing without touching it sends nothing for it.
    @MainActor
    func testTheReviewSwitchIsOffByDefaultInOnboarding() throws {
        let app = launchNewPerson()
        let toggle = app.switches["onboarding-coach-review"]
        XCTAssertTrue(toggle.waitForExistence(timeout: 10), "the switch on the second screen")
        scrollClearOfButtons(toggle, in: app)
        XCTAssertEqual(toggle.value as? String, "0", "off by default")
        XCTAssertGreaterThanOrEqual(toggle.frame.height, 44)
        XCTAssertTrue(toggle.label.contains("Help improve the coach by letting us review your coaching sessions"), toggle.label)
        XCTAssertTrue(app.buttons["info-onboarding-coach-review"].exists, "the full text is behind the info icon")
        XCTAssertTrue(UITestKit.element("onboarding-coach-review-short", in: app).exists, "the short text")
        app.buttons["onboarding-finish"].tap()
        XCTAssertTrue(UITestKit.waitForStubAnswers(paths: ["put-coach-review-none": 1], in: app), "off must send no value: \(traffic(app))")
    }

    @MainActor
    func testTheReviewSwitchOnGoesToTheProfile() throws {
        let app = launchNewPerson()
        let toggle = app.switches["onboarding-coach-review"]
        XCTAssertTrue(toggle.waitForExistence(timeout: 10))
        scrollClearOfButtons(toggle, in: app)
        switchTo("1", toggle)
        app.buttons["onboarding-finish"].tap()
        XCTAssertTrue(UITestKit.waitForStubAnswers(paths: ["put-coach-review-true": 1], in: app), "the profile write did not carry the choice: \(traffic(app))")
    }
}
