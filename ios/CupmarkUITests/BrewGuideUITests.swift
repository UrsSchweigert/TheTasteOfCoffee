import XCTest

/// "Help me brew" from the brew form (ADR 0078 addendum of 2026-12-20). The stub API answers the coach's routes by
/// `-CupmarkUITestCoach <mode>`; `-CupmarkUITestCoachConsent on` seeds the person's yes and
/// `-CupmarkUITestBrewGuideGap` shortens the 10 seconds between two requests. Methods are picked from the menu by their
/// English label; nothing is typed (invariant 1). Taps of the guided brew: Add Brew, the menu, the method, Help me brew, six
/// Next step, Done, Save. The repeat-brew path (Add Brew, Save, rate, save) does not change: the button is an extra row.
final class BrewGuideUITests: XCTestCase {
    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    private func arguments(
        _ mode: String,
        entitlement: String = "trial",
        consent: Bool = true,
        extra: [String] = []
    ) -> [String] {
        var arguments = [
            "-CupmarkUITestEntitlement", entitlement, "-CupmarkUITestCoach", mode, UITestKit.trafficArgument,
            "-CupmarkUITestBrewGuideGap", "0.3",
        ] + extra
        if consent {
            arguments += ["-CupmarkUITestCoachConsent", "on"]
        }
        return arguments
    }

    /// Add Brew, Espresso chosen from the menu.
    @MainActor
    private func openEspressoForm(_ app: XCUIApplication) {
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
        XCTAssertTrue(app.buttons["brew-how-to"].waitForExistence(timeout: 10), "How to brew is not offered")
    }

    @MainActor
    private func waitForStepCount(_ expected: String, in app: XCUIApplication) -> Bool {
        let counter = UITestKit.element("guide-step-count", in: app)
        let shown = NSPredicate(format: "label == %@", expected)
        return XCTWaiter().wait(for: [XCTNSPredicateExpectation(predicate: shown, object: counter)], timeout: 10) == .completed
    }

    @MainActor
    private func tapWhenHittable(_ identifier: String, in app: XCUIApplication) {
        let button = app.buttons[identifier]
        XCTAssertTrue(button.waitForExistence(timeout: 10), "no \(identifier)")
        XCTAssertTrue(UITestKit.scrollUntilHittable(button, in: app), "\(identifier) is not in reach")
        XCTAssertGreaterThanOrEqual(button.frame.height, 44, "\(identifier) is smaller than 44 pt")
        button.tap()
    }

    @MainActor
    private func traffic(_ app: XCUIApplication) -> String {
        UITestKit.element("ui-test-stub-traffic", in: app).label
    }

    @MainActor
    private func waitForCoachText(in app: XCUIApplication) -> XCUIElement {
        let text = UITestKit.element("guide-coach-text", in: app)
        XCTAssertTrue(text.waitForExistence(timeout: 20), "no coach text on this step")
        return text
    }

    // MARK: - With answers

    /// The guide walks all seven steps of Espresso with the coach's text under its label, the credits fall by one answer
    /// each, the fixed text stays on the safety steps, and after Done the brew is saved the same way.
    @MainActor
    func testTheGuideWalksEveryStepWithTheCoachsWordsAndTheBrewStillSaves() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: arguments("available"))
        openEspressoForm(app)
        XCTAssertTrue(app.buttons["brew-help"].waitForExistence(timeout: 10), "no Help me brew for a person in the trial")
        XCTAssertTrue(UITestKit.scrollUntilHittable(app.buttons["brew-help"], in: app))
        app.buttons["brew-help"].tap()
        XCTAssertTrue(waitForStepCount("Step 1 of 7", in: app), "the guide did not open at its first step")
        XCTAssertFalse(app.buttons["coach-consent-agree"].exists, "the consent was seeded: no sheet")
        XCTAssertFalse(app.buttons["guide-back"].exists, "no Back on the first step")
        let first = waitForCoachText(in: app)
        XCTAssertTrue(first.label.hasPrefix("Written by AI. It can be wrong."), "the label comes first: \(first.label)")
        XCTAssertTrue(first.label.contains("Take your time with this step"), first.label)
        XCTAssertTrue(UITestKit.element("tutorial-step-text", in: app).exists, "the first step is a safety step: its fixed text stays")
        XCTAssertEqual(UITestKit.element("guide-credits", in: app).label, "39 coaching credits left this month")
        for step in 2...7 {
            tapWhenHittable("guide-next", in: app)
            XCTAssertTrue(waitForStepCount("Step \(step) of 7", in: app), "the guide did not reach step \(step)")
            _ = waitForCoachText(in: app)
        }
        XCTAssertFalse(app.buttons["guide-next"].exists, "the last step has Done, not Next")
        // Back shows the kept answer at once and asks nothing: the traffic does not grow.
        let asked = traffic(app)
        tapWhenHittable("guide-back", in: app)
        XCTAssertTrue(waitForStepCount("Step 6 of 7", in: app))
        XCTAssertTrue(UITestKit.element("guide-coach-text", in: app).exists, "the kept answer shows on Back")
        XCTAssertEqual(traffic(app), asked, "going back sent a request")
        tapWhenHittable("guide-next", in: app)
        tapWhenHittable("guide-done", in: app)
        XCTAssertTrue(app.buttons["brew-save"].waitForExistence(timeout: 10), "Done did not return to the brew form")
        app.buttons["brew-save"].tap()
        XCTAssertTrue(app.buttons["rating-fold"].waitForExistence(timeout: 15), "the brew was not saved after Done")
    }

    /// The first use shows the consent sheet and sends nothing before the yes.
    @MainActor
    func testTheFirstUseShowsTheConsentAndSendsNothingBeforeTheYes() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: arguments("available", consent: false))
        openEspressoForm(app)
        tapWhenHittable("brew-help", in: app)
        let agree = app.buttons["coach-consent-agree"]
        XCTAssertTrue(agree.waitForExistence(timeout: 10), "no consent sheet at the first use")
        XCTAssertFalse(traffic(app).contains("/coach/brew_steps"), "a request went out before a yes: \(traffic(app))")
        agree.tap()
        _ = waitForCoachText(in: app)
    }

    /// A no sends nothing and the guide goes on with the fixed texts.
    @MainActor
    func testANoSendsNothingAndTheGuideGoesOnWithTheFixedTexts() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: arguments("available", consent: false))
        openEspressoForm(app)
        tapWhenHittable("brew-help", in: app)
        let decline = app.buttons["coach-consent-decline"]
        XCTAssertTrue(decline.waitForExistence(timeout: 10), "no consent sheet")
        decline.tap()
        XCTAssertTrue(waitForStepCount("Step 1 of 7", in: app))
        XCTAssertTrue(UITestKit.element("tutorial-step-text", in: app).waitForExistence(timeout: 5))
        tapWhenHittable("guide-next", in: app)
        XCTAssertTrue(waitForStepCount("Step 2 of 7", in: app))
        XCTAssertFalse(UITestKit.element("guide-coach-text", in: app).exists)
        XCTAssertFalse(traffic(app).contains("/coach/brew_steps"), traffic(app))
    }

    // MARK: - Every failure

    /// With the coach not available the fixed texts show on every step, with no error, and Done works.
    @MainActor
    func testEveryRequestFailingNotAvailableShowsTheFixedTextsAndDoneWorks() throws {
        try walkTheGuideWithEveryRequestFailing(mode: "not_available")
    }

    /// With the phone offline the fixed texts show on every step, with no error, and Done works.
    @MainActor
    func testEveryRequestFailingOfflineShowsTheFixedTextsAndDoneWorks() throws {
        try walkTheGuideWithEveryRequestFailing(mode: "offline")
    }

    /// With the brew limit reached the fixed texts show on every step, with no error, and Done works.
    @MainActor
    func testEveryRequestFailingBrewCapShowsTheFixedTextsAndDoneWorks() throws {
        try walkTheGuideWithEveryRequestFailing(mode: "brew_cap")
    }

    @MainActor
    private func walkTheGuideWithEveryRequestFailing(mode: String) throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: arguments(mode))
        openEspressoForm(app)
        tapWhenHittable("brew-help", in: app)
        for step in 1...7 {
            // The step count proves the guide opened (step 1) and that the last Next arrived (later steps).
            XCTAssertTrue(waitForStepCount("Step \(step) of 7", in: app), "\(mode): step \(step)")
            XCTAssertTrue(UITestKit.element("tutorial-step-text", in: app).waitForExistence(timeout: 5), "\(mode): no fixed text on step \(step)")
            XCTAssertFalse(UITestKit.element("guide-coach-text", in: app).exists, "\(mode): coach text on step \(step)")
            XCTAssertFalse(UITestKit.element("brew-error", in: app).exists, "\(mode): error on step \(step)")
            if step < 7 {
                tapWhenHittable("guide-next", in: app)
            }
        }
        tapWhenHittable("guide-done", in: app)
        XCTAssertTrue(app.buttons["brew-save"].waitForExistence(timeout: 10), "\(mode): Done did not return to the form")
    }

    // MARK: - Who sees it

    /// Free access sees How to brew and no Help me brew, and the coach is never asked.
    @MainActor
    func testFreeAccessSeesNoHelpMeBrewButton() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: arguments("available", entitlement: "free"))
        openEspressoForm(app)
        // Let the status read finish before looking for what must not be there.
        XCTAssertTrue(UITestKit.element("brew-how-to", in: app).exists)
        sleep(2)
        XCTAssertFalse(app.buttons["brew-help"].exists, "a free person sees Help me brew")
        XCTAssertFalse(traffic(app).contains("/coach/"), traffic(app))
    }

    /// A coach that says it is not available shows no button and no error.
    @MainActor
    func testACoachThatIsNotAvailableShowsNoButton() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: arguments("unavailable"))
        openEspressoForm(app)
        XCTAssertTrue(UITestKit.waitForStubAnswers(paths: ["/coach/status": 1], in: app), "the status was not read")
        XCTAssertFalse(app.buttons["brew-help"].exists)
        XCTAssertFalse(UITestKit.element("brew-error", in: app).exists)
    }

    // MARK: - Text size and colour

    /// At the largest accessibility size the buttons scroll with the card, stay at least 44 pt, and the colours of the
    /// screen pass the contrast audit.
    @MainActor
    func testTheGuideKeepsItsButtonsAndPassesTheContrastAuditAtTheLargestTextSize() throws {
        let app = UITestKit.launch(
            screen: "shelf",
            extraArguments: arguments("available", extra: ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"])
        )
        openEspressoForm(app)
        tapWhenHittable("brew-help", in: app)
        XCTAssertTrue(UITestKit.element("guide-step-count", in: app).waitForExistence(timeout: 15), "the guide did not open")
        _ = waitForCoachText(in: app)
        try app.performAccessibilityAudit(for: .contrast) { issue in
            // Text the audit cannot place (no frame) is not judged.
            issue.element?.frame == .zero
        }
        tapWhenHittable("guide-next", in: app)
        XCTAssertTrue(waitForStepCount("Step 2 of 7", in: app))
        XCTAssertTrue(app.buttons["guide-back"].waitForExistence(timeout: 5), "no Back on step 2")
    }

    // MARK: - The typed question (ADR 0109)

    /// Opens the guide on step 1 of Espresso with the first step answered and the Ask button's gap passed.
    @MainActor
    private func openGuideReadyToAsk(_ app: XCUIApplication, coachWordsStep: Bool = true) {
        openEspressoForm(app)
        tapWhenHittable("brew-help", in: app)
        XCTAssertTrue(waitForStepCount("Step 1 of 7", in: app))
        if coachWordsStep {
            _ = waitForCoachText(in: app)
        } else {
            XCTAssertTrue(UITestKit.poll(timeout: 15) { self.traffic(app).contains("/coach/brew_steps") }, "the step was not asked")
        }
    }

    @MainActor
    private func waitUntilEnabled(_ element: XCUIElement) -> Bool {
        let enabled = NSPredicate(format: "isEnabled == true")
        return XCTWaiter().wait(for: [XCTNSPredicateExpectation(predicate: enabled, object: element)], timeout: 15) == .completed
    }

    /// With the keyboard up: the field, the count and the whole of Ask are between the navigation bar and the keyboard,
    /// and the step strip is not there to lie over them. At the accessibility text sizes (`stripScrolls`) the strip is part
    /// of the scroll content, so it may exist but must not overlap Ask.
    @MainActor
    private func assertAskIsFreeAboveTheKeyboard(
        _ app: XCUIApplication,
        stripScrolls: Bool = false,
        file: StaticString = #filePath,
        line: UInt = #line
    ) {
        let keyboard = app.keyboards.firstMatch
        XCTAssertTrue(keyboard.waitForExistence(timeout: 15), "no keyboard", file: file, line: line)
        let field = app.textFields["guide-question"]
        let count = UITestKit.element("guide-question-count", in: app)
        let ask = app.buttons["guide-question-ask"]
        let inReach = UITestKit.poll(timeout: 10) {
            let top = app.navigationBars.firstMatch.frame.maxY
            let bottom = keyboard.frame.minY
            return [field, count, ask].allSatisfy { $0.frame.minY >= top && $0.frame.maxY <= bottom } && ask.isHittable
        }
        XCTAssertTrue(
            inReach,
            "field \(field.frame), count \(count.frame), Ask \(ask.frame), keyboard \(keyboard.frame)",
            file: file,
            line: line
        )
        XCTAssertGreaterThanOrEqual(ask.frame.height, 44, file: file, line: line)
        let next = app.buttons["guide-next"]
        if stripScrolls {
            XCTAssertFalse(next.exists && next.frame.intersects(ask.frame), "Next step lies over Ask", file: file, line: line)
        } else {
            XCTAssertFalse(next.exists, "the step strip is up while typing", file: file, line: line)
        }
    }

    /// A tap on the screen point in the middle of Ask: whatever lies there gets it, and nothing scrolls first.
    @MainActor
    private func tapAskWhereItIs(_ app: XCUIApplication, stripScrolls: Bool = false) {
        assertAskIsFreeAboveTheKeyboard(app, stripScrolls: stripScrolls)
        app.buttons["guide-question-ask"].coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
    }

    /// Closes the keyboard as a person does, with a drag down onto it. The drag starts just above the keyboard and is
    /// short: a long one scrolls to the top and then pulls the whole guide down.
    @MainActor
    private func closeKeyboard(_ app: XCUIApplication) {
        let window = app.windows.firstMatch.frame
        let above = app.keyboards.firstMatch.frame.minY - 60
        let start = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: (above - window.minY) / window.height))
        let end = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.98))
        start.press(forDuration: 0.05, thenDragTo: end)
        XCTAssertTrue(UITestKit.poll(timeout: 10) { !app.keyboards.firstMatch.exists }, "the drag did not close the keyboard")
    }

    /// Type, Ask, the answer shows under its AI label, the field is gone for the step, and after Next the field is empty.
    @MainActor
    func testTypeAskAnswerShownAndTheFieldIsEmptyAfterNext() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: arguments("available"))
        openGuideReadyToAsk(app)
        let field = app.textFields["guide-question"]
        XCTAssertTrue(UITestKit.scrollUntilHittable(field, in: app), "no question field")
        let ask = app.buttons["guide-question-ask"]
        XCTAssertFalse(ask.isEnabled, "Ask is on while the field is empty")
        XCTAssertGreaterThanOrEqual(ask.frame.height, 44)
        field.tap()
        field.typeText("Is my grind too fine?")
        XCTAssertEqual(UITestKit.element("guide-question-count", in: app).label, "21 of 300 characters")
        XCTAssertTrue(waitUntilEnabled(ask), "Ask did not turn on")
        tapAskWhereItIs(app)
        let answer = UITestKit.element("guide-question-answer", in: app)
        XCTAssertTrue(answer.waitForExistence(timeout: 20), "no answer to the question")
        XCTAssertTrue(answer.label.hasPrefix("Written by AI. It can be wrong."), answer.label)
        XCTAssertTrue(answer.label.contains("A slightly finer grind"), answer.label)
        XCTAssertFalse(app.textFields["guide-question"].exists, "one question per step: the field closes")
        XCTAssertTrue(waitForStepCount("Step 1 of 7", in: app), "the tap on Ask moved the guide")
        tapWhenHittable("guide-next", in: app)
        XCTAssertTrue(waitForStepCount("Step 2 of 7", in: app))
        let next = app.textFields["guide-question"]
        XCTAssertTrue(UITestKit.scrollUntilHittable(next, in: app), "the next step has its own field")
        XCTAssertEqual(UITestKit.element("guide-question-count", in: app).label, "0 of 300 characters")
    }

    /// On a small phone (the owner's is an iPhone SE class) the step text, the coach's words and the question field are in
    /// reach with no keyboard at the start and with the keyboard open, and Next step stays reachable.
    @MainActor
    func testTheSmallPhoneReachesTheStepTheCoachAndTheFieldWithAndWithoutTheKeyboard() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: arguments("available"))
        openGuideReadyToAsk(app)
        XCTAssertFalse(app.keyboards.firstMatch.exists, "the keyboard is up before anyone tapped the field")
        let step = UITestKit.element("tutorial-step-text", in: app)
        let coach = UITestKit.element("guide-coach-text", in: app)
        let field = app.textFields["guide-question"]
        let next = app.buttons["guide-next"]
        XCTAssertTrue(UITestKit.scrollUntilHittable(coach, in: app), "the coach's words are not in reach")
        XCTAssertTrue(UITestKit.scrollUntilHittable(field, in: app), "the question field is not in reach")
        XCTAssertTrue(next.isHittable, "Next step is not in reach")
        XCTAssertFalse(app.keyboards.firstMatch.exists, "the keyboard came without a tap")
        field.tap()
        XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 15), "no keyboard after the tap")
        XCTAssertTrue(field.isHittable, "the field is covered by the keyboard")
        assertAskIsFreeAboveTheKeyboard(app)
        XCTAssertTrue(UITestKit.scrollUntilHittable(step, in: app), "the step text is not in reach with the keyboard")
        XCTAssertTrue(UITestKit.scrollUntilHittable(coach, in: app), "the coach's words are not in reach with the keyboard")
        XCTAssertTrue(UITestKit.scrollUntilHittable(field, in: app), "the field is not in reach after scrolling with the keyboard")
        if app.keyboards.firstMatch.exists {
            closeKeyboard(app)
        }
        XCTAssertTrue(next.waitForExistence(timeout: 10) && next.isHittable, "Next step did not come back")
    }

    /// The keyboard's send key asks, and the step strip is back once the field is gone.
    @MainActor
    func testTheSendKeyAsksTheQuestion() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: arguments("available"))
        openGuideReadyToAsk(app)
        let field = app.textFields["guide-question"]
        XCTAssertTrue(UITestKit.scrollUntilHittable(field, in: app))
        field.tap()
        field.typeText("Is my grind too fine?")
        XCTAssertTrue(waitUntilEnabled(app.buttons["guide-question-ask"]), "Ask did not turn on")
        field.typeText("\n")
        XCTAssertTrue(UITestKit.element("guide-question-answer", in: app).waitForExistence(timeout: 20), "send did not ask")
        XCTAssertTrue(app.buttons["guide-next"].waitForExistence(timeout: 10), "Next step did not come back")
        XCTAssertTrue(waitForStepCount("Step 1 of 7", in: app))
    }

    /// At the largest accessibility size the field, the count and Ask are still free above the keyboard.
    @MainActor
    func testAskIsFreeAboveTheKeyboardAtTheLargestTextSize() throws {
        let app = UITestKit.launch(
            screen: "shelf",
            extraArguments: arguments("available", extra: ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"])
        )
        openGuideReadyToAsk(app)
        let field = app.textFields["guide-question"]
        XCTAssertTrue(UITestKit.scrollUntilHittable(field, in: app))
        field.tap()
        field.typeText("Too hot?")
        XCTAssertTrue(waitUntilEnabled(app.buttons["guide-question-ask"]), "Ask did not turn on")
        tapAskWhereItIs(app, stripScrolls: true)
        XCTAssertTrue(UITestKit.element("guide-question-answer", in: app).waitForExistence(timeout: 20), "no answer")
        XCTAssertTrue(waitForStepCount("Step 1 of 7", in: app), "the tap on Ask moved the guide")
    }

    /// The 301st character is not accepted, and a typed text is gone after the step changes.
    @MainActor
    func testTheFieldStopsAt300AndIsEmptyAfterTheStepChanges() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: arguments("available"))
        openGuideReadyToAsk(app)
        let field = app.textFields["guide-question"]
        XCTAssertTrue(UITestKit.scrollUntilHittable(field, in: app))
        field.tap()
        field.typeText(String(repeating: "a", count: 305))
        let counter = UITestKit.element("guide-question-count", in: app)
        XCTAssertEqual(counter.label, "300 of 300 characters")
        XCTAssertEqual((field.value as? String)?.count, 300, "the 301st character was accepted")
        closeKeyboard(app)
        tapWhenHittable("guide-next", in: app)
        XCTAssertTrue(waitForStepCount("Step 2 of 7", in: app))
        XCTAssertEqual(UITestKit.element("guide-question-count", in: app).label, "0 of 300 characters")
        tapWhenHittable("guide-back", in: app)
        XCTAssertTrue(waitForStepCount("Step 1 of 7", in: app))
        XCTAssertEqual(UITestKit.element("guide-question-count", in: app).label, "0 of 300 characters", "the text came back with Back")
    }

    /// A refused question leaves the fixed text and no error banner.
    @MainActor
    func testAQuestionThatFailsLeavesTheFixedTextAndNoError() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: arguments("not_coffee"))
        openGuideReadyToAsk(app, coachWordsStep: false)
        let field = app.textFields["guide-question"]
        XCTAssertTrue(UITestKit.scrollUntilHittable(field, in: app))
        field.tap()
        field.typeText("What is the capital of France?")
        let ask = app.buttons["guide-question-ask"]
        XCTAssertTrue(waitUntilEnabled(ask))
        tapAskWhereItIs(app)
        XCTAssertTrue(UITestKit.element("guide-question-answer", in: app).waitForExistence(timeout: 20))
        XCTAssertTrue(waitForStepCount("Step 1 of 7", in: app), "the tap on Ask moved the guide")
        XCTAssertEqual(UITestKit.element("guide-question-answer", in: app).label, "I can only help with coffee.")
        XCTAssertTrue(UITestKit.element("tutorial-step-text", in: app).exists)
        XCTAssertFalse(UITestKit.element("brew-error", in: app).exists)
    }

    /// A typed text is gone when the guide is closed and opened again.
    @MainActor
    func testTheFieldIsEmptyAfterTheGuideIsClosedAndOpenedAgain() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: arguments("available"))
        openGuideReadyToAsk(app)
        for step in 2...7 {
            tapWhenHittable("guide-next", in: app)
            XCTAssertTrue(waitForStepCount("Step \(step) of 7", in: app))
        }
        let field = app.textFields["guide-question"]
        XCTAssertTrue(UITestKit.scrollUntilHittable(field, in: app))
        field.tap()
        field.typeText("Is the water too hot?")
        XCTAssertEqual(UITestKit.element("guide-question-count", in: app).label, "21 of 300 characters")
        closeKeyboard(app)
        tapWhenHittable("guide-done", in: app)
        XCTAssertTrue(app.buttons["brew-help"].waitForExistence(timeout: 10), "the guide did not close")
        tapWhenHittable("brew-help", in: app)
        XCTAssertTrue(waitForStepCount("Step 1 of 7", in: app))
        XCTAssertEqual(UITestKit.element("guide-question-count", in: app).label, "0 of 300 characters")
    }
}
