import XCTest

/// The sharing group, the offers switch and the AI coach terms in Settings, and Help me brew with and without the terms
/// (ADR 0112, 0113, 0114; `-CupmarkUITestLawyerPreview on`). `-CupmarkUITestSharingAnswers all|none` gives the screen's store
/// the three answers; `-CupmarkUITestCoachConsent on` the yes to the coach and its terms. Nothing is typed (invariant 1).
final class ConsentSettingsUITests: XCTestCase {
    private let build = ["-CupmarkUITestLawyerPreview", "on"]

    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    @MainActor
    private func openSettings(_ extra: [String]) -> XCUIApplication {
        let app = UITestKit.launch(screen: "settings", extraArguments: build + extra)
        XCTAssertTrue(UITestKit.element("settings-heading-your-data", in: app).waitForExistence(timeout: 30), "Settings did not appear")
        return app
    }

    /// One tap on the switch itself (the right end of the row, as the label does not toggle it), then waits for `expected`.
    @MainActor
    private func flip(_ toggle: XCUIElement, to expected: String) {
        toggle.coordinate(withNormalizedOffset: CGVector(dx: 0.9, dy: 0.5)).tap()
        let changed = XCTNSPredicateExpectation(predicate: NSPredicate(format: "value == %@", expected), object: toggle)
        XCTAssertEqual(XCTWaiter().wait(for: [changed], timeout: 5), .completed, "the switch is \(toggle.value as? String ?? "none"), expected \(expected)")
    }

    @MainActor
    private func toggle(_ name: String, in app: XCUIApplication) -> XCUIElement {
        let element = app.switches["settings-sharing-\(name)"]
        XCTAssertTrue(UITestKit.scrollUntilHittable(element, in: app, attempts: 12), "the \(name) switch")
        _ = UITestKit.settledFrame(of: element)
        return element
    }

    // MARK: - The sharing switches

    @MainActor
    func testTheGroupStandsOnceWithFourSwitchesOffAndTheOldRowsAreGone() throws {
        let app = openSettings(["-CupmarkUITestSharingAnswers", "none"])
        XCTAssertTrue(UITestKit.scrollUntilHittable(UITestKit.element("settings-sharing-heading", in: app), in: app, attempts: 12))
        XCTAssertEqual(UITestKit.element("settings-sharing-heading", in: app).label, "Sharing")
        for name in ["community", "shelf", "roasters", "offers"] {
            let element = toggle(name, in: app)
            XCTAssertEqual(element.value as? String, "0", "\(name) is off at first")
            XCTAssertGreaterThanOrEqual(element.frame.height, 44, "\(name) is at least 44 pt")
            XCTAssertFalse(element.label.isEmpty, "\(name) has a label")
        }
        XCTAssertEqual(toggle("community", in: app).label, "Your coffees and ratings in the community numbers")
        XCTAssertFalse(app.switches["settings-consent"].exists, "the old consent row is gone")
        XCTAssertFalse(app.switches["settings-shelf-statistics"].exists, "the old shelf statistics row is gone")
        XCTAssertFalse(app.switches["settings-sharing"].exists)
        let info = app.buttons["info-settings-sharing"]
        XCTAssertTrue(info.exists, "withdrawing is explained in plain words behind the icon")
        XCTAssertGreaterThanOrEqual(info.frame.height, 44)
        info.tap()
        XCTAssertTrue(UITestKit.element("info-settings-sharing-text", in: app).waitForExistence(timeout: 10))
        XCTAssertTrue(UITestKit.element("info-settings-sharing-text", in: app).label.contains("Turning this off stops new sharing now."))
        app.buttons["info-settings-sharing-close"].tap()
        XCTAssertTrue(UITestKit.element("settings-offers-note", in: app).label.contains("Werbung"))
        XCTAssertFalse(app.textFields.firstMatch.exists, "nothing is typed")
    }

    @MainActor
    func testTurningOnAsksFirstAndCancelLeavesItOffThenConfirmTurnsItOn() throws {
        let app = openSettings(["-CupmarkUITestSharingAnswers", "none"])
        let community = toggle("community", in: app)
        XCTAssertEqual(community.value as? String, "0")

        community.coordinate(withNormalizedOffset: CGVector(dx: 0.9, dy: 0.5)).tap()
        let title = UITestKit.element("sharing-turn-on-title", in: app)
        XCTAssertTrue(title.waitForExistence(timeout: 10), "the sheet did not come")
        XCTAssertEqual(title.label, "Turn this on?")
        XCTAssertTrue(UITestKit.element("sharing-turn-on-text", in: app).label.contains("I agree that my coffees and ratings go into the community numbers."))
        app.buttons["sharing-turn-on-cancel"].tap()
        XCTAssertFalse(title.waitForExistence(timeout: 2), "Not now closes the sheet")
        XCTAssertEqual(toggle("community", in: app).value as? String, "0", "cancel leaves the answer unchanged")

        toggle("community", in: app).coordinate(withNormalizedOffset: CGVector(dx: 0.9, dy: 0.5)).tap()
        XCTAssertTrue(app.buttons["sharing-turn-on-confirm"].waitForExistence(timeout: 10))
        app.buttons["sharing-turn-on-confirm"].tap()
        let changed = XCTNSPredicateExpectation(predicate: NSPredicate(format: "value == %@", "1"), object: toggle("community", in: app))
        XCTAssertEqual(XCTWaiter().wait(for: [changed], timeout: 5), .completed, "confirm turns the switch on")
        XCTAssertEqual(toggle("shelf", in: app).value as? String, "0", "no other switch moved")
        XCTAssertEqual(toggle("roasters", in: app).value as? String, "0")
    }

    @MainActor
    func testTurningOffAppliesAtOnceWithNoSheet() throws {
        let app = openSettings(["-CupmarkUITestSharingAnswers", "all"])
        for name in ["community", "shelf", "roasters"] {
            let element = toggle(name, in: app)
            XCTAssertEqual(element.value as? String, "1", "\(name) is on with all answers")
            flip(element, to: "0")
            XCTAssertFalse(UITestKit.element("sharing-turn-on", in: app).exists, "no sheet to turn off")
        }
    }

    @MainActor
    func testTheOtherAnswersStayWhileOneGoesOff() throws {
        let app = openSettings(["-CupmarkUITestSharingAnswers", "all"])
        flip(toggle("shelf", in: app), to: "0")
        XCTAssertEqual(toggle("community", in: app).value as? String, "1")
        XCTAssertEqual(toggle("roasters", in: app).value as? String, "1")
    }

    @MainActor
    func testTheOffersSwitchTurnsOnAfterTheSheetAndOffAtOnce() throws {
        let app = openSettings(["-CupmarkUITestSharingAnswers", "none"])
        let offers = toggle("offers", in: app)
        XCTAssertEqual(offers.value as? String, "0")
        offers.coordinate(withNormalizedOffset: CGVector(dx: 0.9, dy: 0.5)).tap()
        XCTAssertTrue(UITestKit.element("sharing-turn-on-text", in: app).waitForExistence(timeout: 10))
        XCTAssertTrue(UITestKit.element("sharing-turn-on-text", in: app).label.contains("Werbung"), "the same note as the onboarding switch")
        app.buttons["sharing-turn-on-confirm"].tap()
        let on = XCTNSPredicateExpectation(predicate: NSPredicate(format: "value == %@", "1"), object: toggle("offers", in: app))
        XCTAssertEqual(XCTWaiter().wait(for: [on], timeout: 5), .completed)
        flip(toggle("offers", in: app), to: "0")
    }

    // MARK: - The buttons of the sheets

    /// The button is on the screen as a whole and can be tapped: nothing of it is cut off at an edge.
    @MainActor
    private func assertFullyOnScreen(_ button: XCUIElement, in app: XCUIApplication, _ message: String) {
        XCTAssertTrue(button.waitForExistence(timeout: 10), message)
        let frame = UITestKit.settledFrame(of: button)
        let window = app.windows.firstMatch.frame
        XCTAssertTrue(window.contains(frame), "\(message): \(frame) is not inside \(window)")
        XCTAssertTrue(button.isHittable, message)
    }

    @MainActor
    private func attachScreenshot(_ name: String, of app: XCUIApplication) {
        let attachment = XCTAttachment(screenshot: app.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }

    /// Opens the turn-on sheet of the community switch and of the offers switch: both buttons are whole without scrolling.
    @MainActor
    private func assertTurnOnSheetsShowBothButtons(_ app: XCUIApplication, language: String) {
        XCTAssertTrue(UITestKit.element("settings-heading-your-data", in: app).waitForExistence(timeout: 30), "Settings did not appear")
        for name in ["community", "offers"] {
            toggle(name, in: app).coordinate(withNormalizedOffset: CGVector(dx: 0.9, dy: 0.5)).tap()
            let confirm = app.buttons["sharing-turn-on-confirm"]
            let cancel = app.buttons["sharing-turn-on-cancel"]
            assertFullyOnScreen(confirm, in: app, "Turn on, \(name), \(language)")
            assertFullyOnScreen(cancel, in: app, "Not now, \(name), \(language)")
            attachScreenshot("turn-on-\(name)-\(language)", of: app)
            cancel.tap()
            XCTAssertTrue(cancel.waitForNonExistence(timeout: 5), "Not now closes the sheet")
        }
    }

    @MainActor
    func testTheTurnOnSheetShowsBothButtonsInFullInEnglish() throws {
        let app = UITestKit.launch(screen: "settings", extraArguments: build + ["-CupmarkUITestSharingAnswers", "none"])
        assertTurnOnSheetsShowBothButtons(app, language: "en")
    }

    @MainActor
    func testTheTurnOnSheetShowsBothButtonsInFullInGerman() throws {
        let app = UITestKit.launch(screen: "settings", extraArguments: build + ["-CupmarkUITestSharingAnswers", "none"], language: "de", locale: "de_DE")
        assertTurnOnSheetsShowBothButtons(app, language: "de")
    }

    @MainActor
    func testAtLargeTextTheSheetScrollsToBothButtons() throws {
        let size = ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXL"]
        let app = UITestKit.launch(screen: "settings", extraArguments: build + ["-CupmarkUITestSharingAnswers", "none"] + size)
        XCTAssertTrue(UITestKit.element("settings-heading-your-data", in: app).waitForExistence(timeout: 30), "Settings did not appear")
        toggle("community", in: app).coordinate(withNormalizedOffset: CGVector(dx: 0.9, dy: 0.5)).tap()
        let cancel = app.buttons["sharing-turn-on-cancel"]
        XCTAssertTrue(UITestKit.element("sharing-turn-on-title", in: app).waitForExistence(timeout: 10), "the sheet did not come")
        XCTAssertTrue(UITestKit.scrollUntilHittable(cancel, in: app, attempts: 12), "Not now is in reach")
        for _ in 0..<3 where !app.windows.firstMatch.frame.contains(cancel.frame) {
            app.swipeUp()
        }
        assertFullyOnScreen(cancel, in: app, "Not now at large text")
        attachScreenshot("turn-on-large-text", of: app)
    }

    @MainActor
    func testTheTermsSheetScrollsToNotNowInFull() throws {
        let app = openSettings(["-CupmarkUITestSharingAnswers", "all"])
        aiSwitchTap(app)
        let notNow = app.buttons["aiterms-notnow"]
        XCTAssertTrue(UITestKit.element("aiterms-title", in: app).waitForExistence(timeout: 10), "the terms sheet")
        for _ in 0..<6 where !(notNow.exists && notNow.isHittable && app.windows.firstMatch.frame.contains(notNow.frame)) {
            app.swipeUp()
        }
        assertFullyOnScreen(notNow, in: app, "Not now on the terms")
        attachScreenshot("terms-not-now", of: app)
    }

    // MARK: - The AI coach terms in Settings

    @MainActor
    func testTheTermsRowShowsTheTermsAndTheSwitchNeedsTheBoxToAgree() throws {
        let app = openSettings(["-CupmarkUITestSharingAnswers", "all"])
        XCTAssertEqual(toggle("community", in: app).value as? String, "1", "the sharing answers are as seeded")
        let aiSwitch = app.switches["settings-aiterms-switch"]
        XCTAssertTrue(UITestKit.scrollUntilHittable(aiSwitch, in: app, attempts: 12), "the AI coach switch")
        XCTAssertEqual(aiSwitch.label, "Use the AI coach")
        XCTAssertEqual(aiSwitch.value as? String, "0", "off until the person agrees")
        XCTAssertGreaterThanOrEqual(aiSwitch.frame.height, 44)
        XCTAssertTrue(UITestKit.element("settings-aiterms-off-note", in: app).label.contains("The AI coach stays off."), "the note and the description of what is off")

        // Reading the terms from the row, without agreeing.
        let row = app.buttons["settings-aiterms-row"]
        XCTAssertTrue(UITestKit.scrollUntilHittable(row, in: app, attempts: 12))
        row.tap()
        XCTAssertTrue(UITestKit.element("aiterms-title", in: app).waitForExistence(timeout: 10))
        XCTAssertEqual(UITestKit.element("aiterms-title", in: app).label, "Before you use the AI coach")
        for name in ["what", "coffee", "personal", "sent", "credits", "choice"] {
            XCTAssertTrue(UITestKit.element("aiterms-item-\(name)", in: app).exists, "the item \(name)")
        }
        app.buttons["aiterms-notnow"].tap()
        XCTAssertFalse(UITestKit.element("aiterms-title", in: app).waitForExistence(timeout: 2))

        // Agree: the button is off until the box is ticked.
        aiSwitchTap(app)
        let agree = app.buttons["aiterms-agree"]
        XCTAssertTrue(agree.waitForExistence(timeout: 10), "the terms sheet")
        XCTAssertFalse(agree.isEnabled, "disabled until the box is ticked")
        let box = UITestKit.element("aiterms-box", in: app)
        XCTAssertEqual(box.value as? String, "Not ticked")
        XCTAssertGreaterThanOrEqual(box.frame.height, 44)
        box.tap()
        XCTAssertEqual(box.value as? String, "Ticked")
        XCTAssertTrue(agree.isEnabled, "enabled with the box ticked")
        agree.tap()
        let on = XCTNSPredicateExpectation(predicate: NSPredicate(format: "value == %@", "1"), object: app.switches["settings-aiterms-switch"])
        XCTAssertEqual(XCTWaiter().wait(for: [on], timeout: 5), .completed, "the switch shows the answer")
        XCTAssertFalse(UITestKit.element("settings-aiterms-off-note", in: app).exists, "no note while the coach is on")

        // The terms can be read again after agreeing, with one button.
        let again = app.buttons["settings-aiterms-row"]
        XCTAssertTrue(UITestKit.scrollUntilHittable(again, in: app, attempts: 12))
        again.tap()
        XCTAssertTrue(app.buttons["aiterms-done"].waitForExistence(timeout: 10), "review mode has Done")
        XCTAssertFalse(app.buttons["aiterms-agree"].exists)
        app.buttons["aiterms-done"].tap()

        // Withdrawing is at once, without a sheet.
        flip(app.switches["settings-aiterms-switch"], to: "0")
        XCTAssertFalse(UITestKit.element("aiterms-title", in: app).exists)
        XCTAssertTrue(UITestKit.element("settings-aiterms-off-note", in: app).waitForExistence(timeout: 5))
    }

    @MainActor
    private func aiSwitchTap(_ app: XCUIApplication) {
        let aiSwitch = app.switches["settings-aiterms-switch"]
        XCTAssertTrue(UITestKit.scrollUntilHittable(aiSwitch, in: app, attempts: 12))
        aiSwitch.coordinate(withNormalizedOffset: CGVector(dx: 0.9, dy: 0.5)).tap()
    }

    @MainActor
    func testWithTheSwitchOffSettingsIsAsBefore() throws {
        let app = UITestKit.launch(screen: "settings", extraArguments: [])
        XCTAssertTrue(UITestKit.element("settings-heading-your-data", in: app).waitForExistence(timeout: 30))
        XCTAssertTrue(UITestKit.scrollUntilHittable(app.switches["settings-consent"], in: app, attempts: 12), "the opt-in switch as before")
        XCTAssertTrue(app.switches["settings-shelf-statistics"].exists, "the shelf statistics switch as before")
        XCTAssertFalse(app.switches["settings-sharing-community"].exists)
        XCTAssertFalse(app.switches["settings-aiterms-switch"].exists)
    }

    // MARK: - Help me brew

    private func guideArguments(consent: Bool) -> [String] {
        var arguments = build + ["-CupmarkUITestSharingAnswers", "all"] + [
            "-CupmarkUITestEntitlement", "trial", "-CupmarkUITestCoach", "available", UITestKit.trafficArgument,
            "-CupmarkUITestBrewGuideGap", "0.3",
        ]
        if consent {
            arguments += ["-CupmarkUITestCoachConsent", "on"]
        }
        return arguments
    }

    @MainActor
    private func openGuide(_ app: XCUIApplication) {
        let addBrew = app.buttons["home-add-brew"]
        XCTAssertTrue(addBrew.waitForExistence(timeout: 30), "the home screen did not appear")
        addBrew.tap()
        XCTAssertTrue(app.buttons["brew-save"].waitForExistence(timeout: 15), "the brew form did not open")
        let picker = UITestKit.element("brew-method", in: app)
        XCTAssertTrue(UITestKit.scrollUntilHittable(picker, in: app), "the method is not in reach")
        picker.tap()
        let espresso = app.buttons["Espresso (portafilter)"].firstMatch
        XCTAssertTrue(espresso.waitForExistence(timeout: 10), "the method menu did not open")
        espresso.tap()
        let help = app.buttons["brew-help"]
        XCTAssertTrue(help.waitForExistence(timeout: 10), "no Help me brew")
        XCTAssertTrue(UITestKit.scrollUntilHittable(help, in: app))
        help.tap()
    }

    @MainActor
    func testHelpMeBrewWithoutTheAnswerAsksForTheTermsAndSendsNothing() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: guideArguments(consent: false))
        openGuide(app)
        let notNow = app.buttons["aiterms-notnow"]
        XCTAssertTrue(notNow.waitForExistence(timeout: 10), "the terms sheet comes first")
        XCTAssertFalse(app.buttons["aiterms-agree"].isEnabled)
        XCTAssertFalse(app.buttons["coach-consent-agree"].exists, "not the older consent sheet")
        notNow.tap()
        XCTAssertTrue(UITestKit.element("guide-terms-off-note", in: app).waitForExistence(timeout: 10), "the note and the description")
        XCTAssertTrue(UITestKit.element("tutorial-step-text", in: app).exists, "the plain step text stays")
        XCTAssertFalse(UITestKit.element("guide-coach-text", in: app).exists, "no coach words")
        XCTAssertFalse(UITestKit.element("guide-question", in: app).exists, "no question field")
        XCTAssertTrue(app.buttons["guide-next"].exists, "the steps still work")
        app.buttons["guide-next"].tap()
        XCTAssertFalse(UITestKit.element("guide-question", in: app).exists)
        XCTAssertTrue(UITestKit.waitForCalm { UITestKit.element("ui-test-stub-traffic", in: app).label }, "the stub's traffic did not come to rest")
        XCTAssertFalse(UITestKit.element("ui-test-stub-traffic", in: app).label.contains("/coach/brew_steps"), "a request went out: \(UITestKit.element("ui-test-stub-traffic", in: app).label)")
    }

    @MainActor
    func testHelpMeBrewWithTheTermsAgreedInTheSheetThenAsks() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: guideArguments(consent: false))
        openGuide(app)
        let box = UITestKit.element("aiterms-box", in: app)
        XCTAssertTrue(box.waitForExistence(timeout: 10))
        box.tap()
        app.buttons["aiterms-agree"].tap()
        XCTAssertTrue(UITestKit.element("guide-coach-text", in: app).waitForExistence(timeout: 20), "the coach words after the yes")
        XCTAssertTrue(UITestKit.element("guide-question", in: app).exists, "the question field with the answer")
    }

    @MainActor
    func testHelpMeBrewWithTheAnswerAsksAtOnceAsToday() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: guideArguments(consent: true))
        openGuide(app)
        XCTAssertFalse(app.buttons["aiterms-agree"].exists, "the answer was seeded: no sheet")
        XCTAssertTrue(UITestKit.element("guide-coach-text", in: app).waitForExistence(timeout: 20))
        XCTAssertTrue(UITestKit.element("guide-question", in: app).waitForExistence(timeout: 10))
    }
}
