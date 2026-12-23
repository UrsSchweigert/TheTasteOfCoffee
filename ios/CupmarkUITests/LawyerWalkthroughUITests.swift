import XCTest

/// The walkthrough of the lawyer preview as one person does it (ADR 0112, 0113, 0114; `-CupmarkUITestLawyerPreview on`), on
/// the stubbed network: in three launches, so that each stays well inside the time allowance. First the sharing part: the
/// first start with nothing ticked, a brew that stays on the phone, all three answers in Settings (uploads start), one
/// answer off again (no further upload). Then offers and the first coach use: the offers switch with its "Werbung" note,
/// and the AI terms at the first coach tap ("Not now", then agree). Last the withdrawal. The app has no Deals row, list or
/// offer card on a screen yet, so the offers part is the Settings switch and its note. Nothing is typed (invariant 1).
final class LawyerWalkthroughUITests: XCTestCase {
    private let build = ["-CupmarkUITestLawyerPreview", "on"]
    /// Every write of a coffee, a bag, a brew or a recipe, as the stub notes it.
    private let uploads = ["/brews#post", "/brews#put", "/shelf#post", "/shelf#put", "/beans#post", "/recipes#post"]

    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    // MARK: - Helpers

    @MainActor
    private func traffic(_ app: XCUIApplication) -> String {
        UITestKit.element("ui-test-stub-traffic", in: app).label
    }

    /// How often the stub noted `path`, whatever the host's path prefix.
    @MainActor
    private func count(_ path: String, in app: XCUIApplication) -> Int {
        traffic(app).split(separator: " ").reduce(0) { total, word in
            let pair = word.split(separator: "=", maxSplits: 1)
            guard pair.count == 2, pair[0].hasSuffix(path) else {
                return total
            }
            return total + (Int(pair[1]) ?? 0)
        }
    }

    @MainActor
    private func assertNothingUploaded(_ app: XCUIApplication) {
        XCTAssertTrue(UITestKit.waitForCalm { traffic(app) }, "the stub's traffic did not come to rest")
        for upload in uploads {
            XCTAssertEqual(count(upload, in: app), 0, "\(upload) was sent: \(traffic(app))")
        }
    }

    /// The consent screen with its three boxes, none ticked, and the offers switch off; then Continue.
    @MainActor
    private func continueWithNothingTicked(_ app: XCUIApplication) {
        XCTAssertTrue(UITestKit.element("consent-title", in: app).waitForExistence(timeout: 30), "the consent screen did not appear")
        for name in ["community", "shelf", "roasters"] {
            XCTAssertEqual(UITestKit.element("consent-box-\(name)", in: app).value as? String, "Not ticked", name)
        }
        XCTAssertEqual(UITestKit.element("consent-offers", in: app).value as? String, "0", "offers are off")
        app.buttons["consent-continue"].tap()
    }

    /// Opens the brew form of the home screen, saves it and waits for the rating.
    @MainActor
    private func brew(_ app: XCUIApplication) {
        let addBrew = app.buttons["home-add-brew"]
        XCTAssertTrue(UITestKit.scrollUntilHittable(addBrew, in: app), "Add Brew")
        addBrew.tap()
        let save = app.buttons["brew-save"]
        XCTAssertTrue(save.waitForExistence(timeout: 15), "the brew form did not open")
        save.tap()
        XCTAssertTrue(app.buttons["rating-save-pill"].waitForExistence(timeout: 15), "the rating did not open")
    }

    /// Gives the Overall score (and with `tooSour` a high acidity, so the card has something to say) and saves.
    @MainActor
    private func rate(_ app: XCUIApplication, tooSour: Bool = false) {
        UITestKit.scoreOverall(in: app)
        if tooSour {
            let acidity = app.segmentedControls["Acidity"].firstMatch
            XCTAssertTrue(UITestKit.scrollUntilHittable(acidity, in: app), "the Acidity intensity is out of reach")
            acidity.buttons["High"].tap()
        }
        let pill = app.buttons["rating-save-pill"]
        let enabled = XCTNSPredicateExpectation(predicate: NSPredicate(format: "isEnabled == true"), object: pill)
        XCTAssertEqual(XCTWaiter().wait(for: [enabled], timeout: 10), .completed, "Overall did not enable Save")
        pill.tap()
        XCTAssertTrue(UITestKit.element("rating-result", in: app).waitForExistence(timeout: 15), "the rating did not close")
    }

    /// Closes the card after a rating (it may have closed by itself) and waits for the home screen.
    @MainActor
    private func closeResult(_ app: XCUIApplication) {
        let done = app.buttons["rating-result-done"]
        if done.exists {
            done.tap()
        }
        XCTAssertTrue(app.buttons["home-add-brew"].waitForExistence(timeout: 15), "back on the home screen")
    }

    @MainActor
    private func openSettings(_ app: XCUIApplication) {
        let gear = app.buttons["shelf-settings"]
        XCTAssertTrue(UITestKit.scrollUntilHittable(gear, in: app), "the gear is not in reach")
        gear.tap()
        XCTAssertTrue(UITestKit.element("settings-heading-your-data", in: app).waitForExistence(timeout: 15), "Settings did not appear")
    }

    @MainActor
    private func closeSettings(_ app: XCUIApplication) {
        app.navigationBars.buttons.firstMatch.tap()
        XCTAssertTrue(app.buttons["home-add-brew"].waitForExistence(timeout: 15), "back on the home screen")
    }

    @MainActor
    private func settingsSwitch(_ identifier: String, in app: XCUIApplication) -> XCUIElement {
        let element = app.switches[identifier]
        XCTAssertTrue(UITestKit.scrollUntilHittable(element, in: app, attempts: 12), identifier)
        _ = UITestKit.settledFrame(of: element)
        return element
    }

    /// One tap on the switch itself (the right end of the row, as the label does not toggle it).
    @MainActor
    private func tapSwitch(_ identifier: String, in app: XCUIApplication) {
        settingsSwitch(identifier, in: app).coordinate(withNormalizedOffset: CGVector(dx: 0.9, dy: 0.5)).tap()
    }

    @MainActor
    private func waitForSwitch(_ identifier: String, toBe value: String, in app: XCUIApplication) {
        let changed = XCTNSPredicateExpectation(predicate: NSPredicate(format: "value == %@", value), object: app.switches[identifier])
        XCTAssertEqual(XCTWaiter().wait(for: [changed], timeout: 5), .completed, "\(identifier) should be \(value)")
    }

    /// Turns a sharing or offers switch on through its confirm sheet; returns the sheet's text.
    @MainActor
    @discardableResult
    private func turnOn(_ name: String, in app: XCUIApplication) -> String {
        let identifier = "settings-sharing-\(name)"
        tapSwitch(identifier, in: app)
        let confirm = app.buttons["sharing-turn-on-confirm"]
        XCTAssertTrue(confirm.waitForExistence(timeout: 10), "no confirm sheet for \(name)")
        let text = UITestKit.element("sharing-turn-on-text", in: app).label
        confirm.tap()
        XCTAssertTrue(confirm.waitForNonExistence(timeout: 5), "the sheet did not close")
        waitForSwitch(identifier, toBe: "1", in: app)
        return text
    }

    // MARK: - Sharing

    @MainActor
    func testFirstStartStaysOnThePhoneUntilAllThreeAnswersAndStopsAgainWithOneOff() throws {
        let app = UITestKit.launch(
            screen: "sign-in",
            extraArguments: [UITestKit.signInSucceedsArgument, UITestKit.trafficArgument] + build
                + ["-CupmarkUITestSharingNetwork", "new"]
        )

        // The first start: page one, the screen with nothing ticked, Continue, sign in.
        let next = app.buttons["onboarding-next"]
        XCTAssertTrue(next.waitForExistence(timeout: 30), "onboarding page one is first")
        next.tap()
        continueWithNothingTicked(app)
        let signIn = app.buttons["sign-in-with-apple"]
        XCTAssertTrue(signIn.waitForExistence(timeout: 15), "sign-in follows the screen")
        signIn.tap()
        XCTAssertTrue(app.buttons["home-add-brew"].waitForExistence(timeout: 30), "the home screen did not follow")
        XCTAssertTrue(UITestKit.waitForStubAnswers(paths: ["put-answers-000": 1], in: app), "the answers were written: \(traffic(app))")

        // Log and rate: it stays on the phone.
        brew(app)
        rate(app)
        closeResult(app)
        assertNothingUploaded(app)

        // All three in Settings, each after its confirm sheet: the uploads start.
        openSettings(app)
        for name in ["community", "shelf", "roasters"] {
            turnOn(name, in: app)
        }
        XCTAssertTrue(UITestKit.waitForStubAnswers(paths: ["put-answers-111": 1], in: app), "the three answers were written: \(traffic(app))")
        XCTAssertTrue(UITestKit.waitForStubAnswers(paths: ["/brews#post": 1], in: app), "the held brew is uploaded: \(traffic(app))")

        // One off again, at once and without a sheet: a new brew is not uploaded.
        tapSwitch("settings-sharing-shelf", in: app)
        waitForSwitch("settings-sharing-shelf", toBe: "0", in: app)
        XCTAssertFalse(UITestKit.element("sharing-turn-on", in: app).exists, "no sheet to turn off")
        XCTAssertTrue(UITestKit.waitForStubAnswers(paths: ["put-answers-101": 1], in: app), "the withdrawal was written: \(traffic(app))")
        closeSettings(app)
        XCTAssertTrue(UITestKit.waitForCalm { traffic(app) }, "the stub's traffic did not come to rest")
        let before = uploads.map { count($0, in: app) }
        brew(app)
        rate(app)
        closeResult(app)
        XCTAssertTrue(UITestKit.waitForCalm { traffic(app) }, "the stub's traffic did not come to rest")
        XCTAssertEqual(uploads.map { count($0, in: app) }, before, "no further upload: \(traffic(app))")
    }

    // MARK: - Offers and the coach

    /// A person in the trial with a coach to ask, past the consent screen with nothing ticked.
    @MainActor
    private func launchForTheCoach(_ extra: [String] = []) -> XCUIApplication {
        let app = UITestKit.launch(
            screen: "shelf",
            extraArguments: [
                "-CupmarkUITestEntitlement", "trial", "-CupmarkUITestCoach", "available", UITestKit.trafficArgument,
                "-CupmarkUITestSharingNetwork", "existing",
            ] + build + extra
        )
        continueWithNothingTicked(app)
        XCTAssertTrue(app.buttons["home-add-brew"].waitForExistence(timeout: 30), "the home screen did not follow")
        return app
    }

    @MainActor
    func testOffersAreMarkedWerbungAndTheFirstCoachUseAsksForTheTerms() throws {
        let app = launchForTheCoach()

        // Offers on: the sheet and the note under the switch say "Werbung".
        openSettings(app)
        let sheetText = turnOn("offers", in: app)
        XCTAssertTrue(sheetText.contains("Werbung"), sheetText)
        XCTAssertTrue(UITestKit.element("settings-offers-note", in: app).label.contains("Werbung"))
        XCTAssertTrue(UITestKit.waitForStubAnswers(paths: ["put-offers-1": 1], in: app), "the offers answer was written: \(traffic(app))")
        closeSettings(app)

        // The first coach tap: the terms. "Not now" sends nothing.
        brew(app)
        rate(app, tooSour: true)
        let explain = app.buttons["coach-explain"]
        XCTAssertTrue(explain.waitForExistence(timeout: 15), "no Explain button")
        explain.tap()
        let notNow = app.buttons["aiterms-notnow"]
        XCTAssertTrue(notNow.waitForExistence(timeout: 10), "no terms sheet")
        notNow.tap()
        XCTAssertTrue(notNow.waitForNonExistence(timeout: 5))
        XCTAssertEqual(count("/coach/explanations#asked", in: app), 0, "a request went out without a yes: \(traffic(app))")

        // Again: tick, agree, and the coach answers.
        XCTAssertTrue(explain.waitForExistence(timeout: 5), "the button stays")
        explain.tap()
        let box = UITestKit.element("aiterms-box", in: app)
        XCTAssertTrue(box.waitForExistence(timeout: 10), "the terms sheet comes again")
        box.tap()
        app.buttons["aiterms-agree"].tap()
        XCTAssertTrue(UITestKit.element("coach-answer", in: app).waitForExistence(timeout: 30), "no answer after the yes")
        XCTAssertEqual(count("/coach/explanations#asked", in: app), 1, traffic(app))
    }

    @MainActor
    func testWithdrawingTheTermsTurnsTheCoachOff() throws {
        // The person agreed earlier.
        let app = launchForTheCoach(["-CupmarkUITestCoachConsent", "on"])

        // Withdraw in Settings: the coach is off again.
        openSettings(app)
        waitForSwitch(settingsSwitch("settings-aiterms-switch", in: app).identifier, toBe: "1", in: app)
        tapSwitch("settings-aiterms-switch", in: app)
        waitForSwitch("settings-aiterms-switch", toBe: "0", in: app)
        XCTAssertTrue(UITestKit.element("settings-aiterms-off-note", in: app).waitForExistence(timeout: 5))
        XCTAssertTrue(UITestKit.waitForStubAnswers(paths: ["put-ai-coach-false": 1], in: app), "the withdrawal was written: \(traffic(app))")
        closeSettings(app)

        brew(app)
        rate(app, tooSour: true)
        let explain = app.buttons["coach-explain"]
        XCTAssertTrue(explain.waitForExistence(timeout: 15), "no Explain button")
        explain.tap()
        let notNow = app.buttons["aiterms-notnow"]
        XCTAssertTrue(notNow.waitForExistence(timeout: 10), "withdrawn: the terms are asked again")
        XCTAssertFalse(UITestKit.element("coach-answer", in: app).exists, "no coach words")
        XCTAssertEqual(count("/coach/explanations#asked", in: app), 0, "a request went out after the withdrawal: \(traffic(app))")
    }
}
