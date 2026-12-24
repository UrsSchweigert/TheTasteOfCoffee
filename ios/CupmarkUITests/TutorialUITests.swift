import XCTest

/// The brew tutorial from the brew form (M10-T6, ADR 0082 as amended by ADR 0092): choose a method, open "How to brew",
/// go to the last step, close, and the brew can still be saved. Methods are picked from the menu by their English label;
/// nothing is typed (invariant 1). Taps of this flow: Add Brew, the menu, the method, How to brew, six Next, Close, Save.
/// The repeat-brew path (Add Brew, Save, rate, save) does not pass through the guide.
///
/// The coach in the guide: the stub API answers its routes by `-CupmarkUITestCoach <mode>`;
/// `-CupmarkUITestCoachConsent on` seeds the person's yes and `-CupmarkUITestBrewGuideGap` shortens the 10 seconds between
/// two requests.
final class TutorialUITests: XCTestCase {
    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    /// Waits until the step counter shows `expected`, e.g. "Step 2 of 7".
    @MainActor
    private func waitForStepCount(_ expected: String, in app: XCUIApplication) -> Bool {
        let counter = UITestKit.element("tutorial-step-count", in: app)
        let shown = NSPredicate(format: "label == %@", expected)
        let wait = XCTNSPredicateExpectation(predicate: shown, object: counter)
        return XCTWaiter().wait(for: [wait], timeout: 10) == .completed
    }

    /// Waits until the Next button exists and can be tapped. The page changes and the button is rebuilt with it, so a
    /// tap sent straight after a query can reach an element that is already gone ("no longer valid").
    @MainActor
    private func waitForNextToBeHittable(in app: XCUIApplication) -> Bool {
        let next = app.buttons["tutorial-next"]
        let hittable = NSPredicate(format: "exists == true AND isHittable == true")
        let wait = XCTNSPredicateExpectation(predicate: hittable, object: next)
        return XCTWaiter().wait(for: [wait], timeout: 10) == .completed
    }

    /// From the title screen: Add Brew, a method chosen from the menu, and How to brew tapped; the tutorial is open at step 1.
    @MainActor
    private func openTheTutorialOfEspresso(in app: XCUIApplication) {
        let addBrew = app.buttons["home-add-brew"]
        XCTAssertTrue(addBrew.waitForExistence(timeout: 30), "the home screen did not appear")
        addBrew.tap()
        XCTAssertTrue(app.buttons["brew-save"].waitForExistence(timeout: 15), "the brew form did not open")
        let picker = UITestKit.element("brew-method", in: app)
        XCTAssertTrue(UITestKit.scrollUntilHittable(picker, in: app), "the method is not in reach")
        picker.tap()
        // The menu item of the method, by its full English label (as EspressoCupUITests picks it).
        let espresso = app.buttons["Espresso (portafilter)"].firstMatch
        XCTAssertTrue(espresso.waitForExistence(timeout: 10), "the method menu did not open")
        espresso.tap()
        let howTo = app.buttons["brew-how-to"]
        XCTAssertTrue(howTo.waitForExistence(timeout: 10), "How to brew is not offered after the method is chosen")
        howTo.tap()
        XCTAssertTrue(waitForStepCount("Step 1 of 7", in: app), "the tutorial did not open at its first step")
    }

    /// The tutorial sheet passes the system accessibility audit (labels, hit regions, text clipping, Dynamic Type) at the
    /// standard size and at the largest accessibility size, where the picture shrinks and the text wraps.
    @MainActor
    func testTheTutorialPassesTheAccessibilityAuditAtBothTextSizes() throws {
        for size in ["UICTContentSizeCategoryL", "UICTContentSizeCategoryAccessibilityXXXL"] {
            let app = UITestKit.launch(screen: "shelf", extraArguments: ["-UIPreferredContentSizeCategoryName", size])
            openTheTutorialOfEspresso(in: app)
            // Card 1 shows the hero; the audit runs on card 2 as well, which shows its own step picture (M10-T82).
            try audit(app, size: size)
            // At the accessibility sizes the buttons scroll with the card, so Next may need a scroll first.
            let next = app.buttons["tutorial-next"]
            XCTAssertTrue(next.waitForExistence(timeout: 10), "no Next on step 1 at \(size)")
            XCTAssertTrue(UITestKit.scrollUntilHittable(next, in: app), "Next is not in reach on step 1 at \(size)")
            next.tap()
            XCTAssertTrue(waitForStepCount("Step 2 of 7", in: app), "the tutorial did not reach step 2")
            try audit(app, size: size)
            app.terminate()
        }
    }

    /// No keyboard comes up by itself; with it up, the step's text can still be scrolled into view.
    @MainActor
    func testNoKeyboardBeforeTheTapAndTheStepTextIsInReachWhileTyping() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: coachArguments("available"))
        let field = openTheGuideWithTheField(app)
        XCTAssertFalse(app.keyboards.firstMatch.exists, "a keyboard is up before the tap")
        field.tap()
        let keyboard = app.keyboards.firstMatch
        XCTAssertTrue(keyboard.waitForExistence(timeout: 15), "no keyboard")
        assertAskIsFreeAboveTheKeyboard(app)
        let text = UITestKit.element("tutorial-step-text", in: app)
        let window = app.windows.firstMatch.frame
        var reached = false
        for _ in 0..<6 where !reached {
            let top = app.navigationBars.firstMatch.frame.maxY
            if text.frame.minY >= top, text.frame.minY < keyboard.frame.minY - 44 {
                reached = true
                break
            }
            // A drag down that ends above the keyboard, so it scrolls and does not close it.
            let from = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: (top + 20 - window.minY) / window.height))
            let to = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: (keyboard.frame.minY - 80 - window.minY) / window.height))
            from.press(forDuration: 0.05, thenDragTo: to)
        }
        XCTAssertTrue(reached, "step text \(text.frame), keyboard \(keyboard.frame)")
        XCTAssertTrue(keyboard.exists, "scrolling closed the keyboard")
    }

    /// The most times the Dynamic Type check looks at one text before its verdict counts.
    private static let dynamicTypeLooks = 3

    /// Runs the system audit on the tutorial as it is on screen. Returning true from the handler ignores an issue;
    /// anything else fails the audit. Two things do not fail it:
    ///
    /// - Contrast reported on an element without a frame (SwiftUI's own zero-size nodes, seen on the sheet). Contrast on
    ///   an element that has a frame fails.
    /// - "Dynamic Type font sizes are partially unsupported" that the audit does not repeat. The check measures: it
    ///   switches the app through the twelve text sizes, waits a fixed time after each, and reads the font each text
    ///   is drawn with. When the app has not redrawn a text in that time (a busy Mac, seen in a full run with two
    ///   simulators and never when the test runs alone), two sizes read the same font and the audit calls the text
    ///   partly unsupported, although it follows the text size. So a text with this verdict is looked at again, with the
    ///   Dynamic Type check alone, and fails only when every look reports it: a text that really stops growing at
    ///   some size is reported every time. "Dynamic Type font sizes are unsupported" fails at once.
    @MainActor
    private func audit(_ app: XCUIApplication, size: String) throws {
        var doubted = Set<String>()
        try app.performAccessibilityAudit { issue in
            let hasNoFrame = issue.element?.frame == .zero
            if issue.auditType.contains(.contrast) && hasNoFrame {
                return true
            }
            if Self.isPartlyUnsupportedDynamicType(issue) {
                doubted.insert(Self.name(of: issue))
                print("AUDIT-RECHECK tutorial size=\(size) look=1 \(Self.describe(issue))")
                return true
            }
            // Printed so a failure names the element in the log.
            print("AUDIT-FAIL tutorial size=\(size) \(Self.describe(issue))")
            return false
        }
        var look = 1
        while !doubted.isEmpty && look < Self.dynamicTypeLooks {
            look += 1
            var reportedAgain = Set<String>()
            try app.performAccessibilityAudit(for: .dynamicType) { issue in
                if Self.isPartlyUnsupportedDynamicType(issue) {
                    reportedAgain.insert(Self.name(of: issue))
                    print("AUDIT-RECHECK tutorial size=\(size) look=\(look) \(Self.describe(issue))")
                    return true
                }
                print("AUDIT-FAIL tutorial size=\(size) \(Self.describe(issue))")
                return false
            }
            doubted.formIntersection(reportedAgain)
        }
        XCTAssertTrue(
            doubted.isEmpty,
            "Dynamic Type font sizes are partially unsupported in each of \(Self.dynamicTypeLooks) looks at \(size): \(doubted.sorted())"
        )
    }

    /// The audit's verdict that depends on how fast the app redraws (see `audit`): only this one, by its type and words.
    private static func isPartlyUnsupportedDynamicType(_ issue: XCUIAccessibilityAuditIssue) -> Bool {
        issue.auditType == .dynamicType && issue.compactDescription.localizedCaseInsensitiveContains("partially unsupported")
    }

    /// What tells one text from another between two looks: its identifier and what it says. Not its frame, which
    /// moves when the card scrolls.
    @MainActor
    private static func name(of issue: XCUIAccessibilityAuditIssue) -> String {
        "\(issue.element?.identifier ?? "-")|\(issue.element?.label ?? "-")"
    }

    @MainActor
    private static func describe(_ issue: XCUIAccessibilityAuditIssue) -> String {
        "verdict=\(issue.compactDescription) detail=\(issue.detailedDescription) id=\(issue.element?.identifier ?? "-") label=\(issue.element?.label ?? "-") frame=\(issue.element?.frame ?? .zero)"
    }

    /// Every card shows a picture above its text (M10-T82): the picture is decorative for VoiceOver, so it is not in the
    /// accessibility tree; its space is seen as the text starting well below the top of the pager.
    @MainActor
    func testEveryCardShowsAPictureAboveItsText() throws {
        let app = UITestKit.launch(screen: "shelf")
        openTheTutorialOfEspresso(in: app)
        let pager = UITestKit.element("tutorial-pager", in: app)
        for step in 1...3 {
            let text = UITestKit.element("tutorial-step-text", in: app)
            XCTAssertTrue(text.waitForExistence(timeout: 10), "no step text on step \(step)")
            XCTAssertGreaterThan(text.frame.minY - pager.frame.minY, 150, "no picture above the text of step \(step)")
            XCTAssertFalse(app.images["tutorial-picture"].exists, "the picture must be decorative for VoiceOver")
            guard step < 3 else { break }
            XCTAssertTrue(waitForNextToBeHittable(in: app), "no Next on step \(step)")
            app.buttons["tutorial-next"].tap()
            XCTAssertTrue(waitForStepCount("Step \(step + 1) of 7", in: app))
        }
    }

    @MainActor
    func testChooseAMethodOpenTheTutorialToTheLastStepCloseAndSaveTheBrew() throws {
        let app = UITestKit.launch(screen: "shelf")
        let addBrew = app.buttons["home-add-brew"]
        XCTAssertTrue(addBrew.waitForExistence(timeout: 30), "the home screen did not appear")

        addBrew.tap()
        let save = app.buttons["brew-save"]
        XCTAssertTrue(save.waitForExistence(timeout: 15), "the brew form did not open")

        // Choose a method from the menu (one tap to open it, one to choose). The form may open with a default method,
        // so the entry is checked after the choice.
        let picker = UITestKit.element("brew-method", in: app)
        XCTAssertTrue(UITestKit.scrollUntilHittable(picker, in: app), "the method is not in reach")
        picker.tap()
        // The menu item of the method, by its full English label (as EspressoCupUITests picks it).
        let espresso = app.buttons["Espresso (portafilter)"].firstMatch
        XCTAssertTrue(espresso.waitForExistence(timeout: 10), "the method menu did not open")
        espresso.tap()

        // The entry follows the method and opens its tutorial.
        let howTo = app.buttons["brew-how-to"]
        XCTAssertTrue(howTo.waitForExistence(timeout: 10), "How to brew is not offered after the method is chosen")
        howTo.tap()
        XCTAssertTrue(waitForStepCount("Step 1 of 7", in: app), "the tutorial did not open at its first step")

        // Go to the last step: seven steps, six times Next. The last card has no Next.
        for step in 2...7 {
            XCTAssertTrue(waitForNextToBeHittable(in: app), "no Next before step \(step)")
            app.buttons["tutorial-next"].tap()
            XCTAssertTrue(waitForStepCount("Step \(step) of 7", in: app), "the tutorial did not reach step \(step)")
        }
        XCTAssertFalse(app.buttons["tutorial-next"].exists, "the last step still offers Next")

        // Close: the brew form is back, and the brew saves as before.
        app.buttons["tutorial-close"].tap()
        XCTAssertTrue(save.waitForExistence(timeout: 10), "the brew form did not come back after the tutorial")
        XCTAssertFalse(app.buttons["tutorial-close"].exists, "the tutorial is still open")
        XCTAssertTrue(howTo.exists, "the entry is gone after the tutorial")
        XCTAssertTrue(save.isEnabled, "the brew cannot be saved after the tutorial")
        save.tap()

        let later = app.buttons["rating-later"]
        XCTAssertTrue(later.waitForExistence(timeout: 15), "the rating did not follow the save")
        later.tap()
        XCTAssertTrue(addBrew.waitForExistence(timeout: 15), "the rating did not close")
    }

    /// The server cannot be reached (the UI-test stub answers 503 to `GET /tutorials`, M10-T22, M10-T23): the tutorial opens
    /// with its shipped text, nothing waits or shows an error, and the brew still saves.
    @MainActor
    func testTheTutorialShowsItsShippedTextWhenTheServerCannotBeReachedAndTheBrewSaves() throws {
        let app = UITestKit.launch(screen: "shelf")
        openTheTutorialOfEspresso(in: app)
        let text = UITestKit.element("tutorial-step-text", in: app)
        XCTAssertTrue(text.waitForExistence(timeout: 10), "the step text is not shown")
        XCTAssertFalse(text.label.isEmpty, "the step text is empty")
        app.buttons["tutorial-close"].tap()
        let save = app.buttons["brew-save"]
        XCTAssertTrue(save.waitForExistence(timeout: 10), "the brew form did not come back")
        XCTAssertTrue(save.isEnabled, "the brew cannot be saved after the tutorial")
        save.tap()
        let later = app.buttons["rating-later"]
        XCTAssertTrue(later.waitForExistence(timeout: 15), "the rating did not follow the save")
    }

    // MARK: - One guide for everyone (ADR 0116)

    /// From the title screen: Add Brew and a method chosen from the menu by its English label; "How to brew" is shown.
    @MainActor
    private func chooseMethod(_ label: String, in app: XCUIApplication) -> XCUIElement {
        let addBrew = app.buttons["home-add-brew"]
        XCTAssertTrue(addBrew.waitForExistence(timeout: 30), "the home screen did not appear")
        addBrew.tap()
        XCTAssertTrue(app.buttons["brew-save"].waitForExistence(timeout: 15), "the brew form did not open")
        let picker = UITestKit.element("brew-method", in: app)
        XCTAssertTrue(UITestKit.scrollUntilHittable(picker, in: app), "the method is not in reach")
        picker.tap()
        let item = app.buttons[label].firstMatch
        XCTAssertTrue(item.waitForExistence(timeout: 10), "the method menu did not open")
        item.tap()
        let howTo = app.buttons["brew-how-to"]
        XCTAssertTrue(howTo.waitForExistence(timeout: 10), "How to brew is not offered for \(label)")
        return howTo
    }

    private func coachArguments(_ mode: String, entitlement: String = "trial", consent: Bool = true, extra: [String] = []) -> [String] {
        var arguments = [
            "-CupmarkUITestEntitlement", entitlement, "-CupmarkUITestCoach", mode, UITestKit.trafficArgument,
            "-CupmarkUITestBrewGuideGap", "0.3",
        ] + extra
        if consent {
            arguments += ["-CupmarkUITestCoachConsent", "on"]
        }
        return arguments
    }

    @MainActor
    private func traffic(_ app: XCUIApplication) -> String {
        UITestKit.element("ui-test-stub-traffic", in: app).label
    }

    /// A free person, coach and all, opens a method that is not their most brewed one: every step, no lock, no plans, no
    /// row, no field, and the coach is never asked for anything.
    @MainActor
    func testAFreePersonOpensEveryGuideAndTheCoachIsNeverAsked() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: coachArguments("available", entitlement: "free", consent: false))
        let howTo = chooseMethod("Moka pot", in: app)
        howTo.tap()
        XCTAssertTrue(UITestKit.element("tutorial-step-count", in: app).waitForExistence(timeout: 10), "the guide did not open")
        XCTAssertFalse(app.buttons["paywall-not-now"].exists, "the plans opened")
        XCTAssertTrue(UITestKit.element("tutorial-step-text", in: app).exists)
        XCTAssertTrue(waitForNextToBeHittable(in: app))
        app.buttons["tutorial-next"].tap()
        XCTAssertTrue(UITestKit.element("tutorial-step-text", in: app).waitForExistence(timeout: 5))
        XCTAssertFalse(app.buttons["tutorial-coach-terms"].exists)
        XCTAssertFalse(app.textFields["guide-question"].exists)
        XCTAssertFalse(traffic(app).contains("/coach/"), traffic(app))
    }

    /// With the coach off, not reachable at the status read or not stubbed at all there is no field, no row and no error.
    @MainActor
    func testACoachThatIsOffOrOfflineGivesNoFieldAndNoError() throws {
        for mode in ["unavailable", "status_offline"] {
            let app = UITestKit.launch(screen: "shelf", extraArguments: coachArguments(mode, consent: false))
            openTheTutorialOfEspresso(in: app)
            XCTAssertTrue(UITestKit.element("tutorial-step-text", in: app).waitForExistence(timeout: 10))
            XCTAssertTrue(UITestKit.poll(timeout: 15) { self.traffic(app).contains("/coach/status") }, "\(mode): the status was not read")
            XCTAssertFalse(app.textFields["guide-question"].exists, mode)
            XCTAssertFalse(app.buttons["tutorial-coach-terms"].exists, mode)
            XCTAssertFalse(UITestKit.element("brew-error", in: app).exists, mode)
            XCTAssertFalse(traffic(app).contains("/coach/brew_steps"), traffic(app))
            app.terminate()
        }
    }

    // MARK: - The typed question (ADR 0109)

    /// The guide of Espresso, open with the field in reach.
    @MainActor
    private func openTheGuideWithTheField(_ app: XCUIApplication) -> XCUIElement {
        openTheTutorialOfEspresso(in: app)
        let field = app.textFields["guide-question"]
        XCTAssertTrue(field.waitForExistence(timeout: 15), "no question field")
        XCTAssertTrue(UITestKit.scrollUntilHittable(field, in: app), "the field is not in reach")
        return field
    }

    @MainActor
    private func waitUntilEnabled(_ element: XCUIElement) -> Bool {
        let enabled = NSPredicate(format: "isEnabled == true")
        return XCTWaiter().wait(for: [XCTNSPredicateExpectation(predicate: enabled, object: element)], timeout: 15) == .completed
    }

    /// With the keyboard up: the field, the count and the whole of Ask are between the navigation bar and the keyboard,
    /// and the strip is not there to lie over them. At the accessibility text sizes (`stripScrolls`) the strip is part of
    /// the scroll content, so it may exist but must not overlap Ask.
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
        XCTAssertGreaterThanOrEqual(ask.frame.height, 43.9, file: file, line: line)  // 44 pt, less float rounding
        let next = app.buttons["tutorial-next"]
        if stripScrolls {
            XCTAssertFalse(next.exists && next.frame.intersects(ask.frame), "Next lies over Ask", file: file, line: line)
        } else {
            XCTAssertFalse(next.exists, "the strip is up while typing", file: file, line: line)
        }
    }

    /// A tap on the screen point in the middle of Ask: whatever lies there gets it, and nothing scrolls first.
    @MainActor
    private func tapAskWhereItIs(_ app: XCUIApplication, stripScrolls: Bool = false) {
        assertAskIsFreeAboveTheKeyboard(app, stripScrolls: stripScrolls)
        app.buttons["guide-question-ask"].coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
    }

    /// Closes the keyboard as a person does, with a drag down onto it. The drag starts just above the keyboard and is
    /// short: a long one scrolls to the top and then pulls the whole sheet down.
    @MainActor
    private func closeKeyboard(_ app: XCUIApplication) {
        let window = app.windows.firstMatch.frame
        let above = app.keyboards.firstMatch.frame.minY - 60
        let start = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: (above - window.minY) / window.height))
        let end = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.98))
        start.press(forDuration: 0.05, thenDragTo: end)
        XCTAssertTrue(UITestKit.poll(timeout: 10) { !app.keyboards.firstMatch.exists }, "the drag did not close the keyboard")
    }

    @MainActor
    private func tapNext(_ app: XCUIApplication, to step: Int) {
        let next = app.buttons["tutorial-next"]
        XCTAssertTrue(next.waitForExistence(timeout: 10), "no Next before step \(step)")
        XCTAssertTrue(UITestKit.scrollUntilHittable(next, in: app))
        next.tap()
        XCTAssertTrue(waitForStepCount("Step \(step) of 7", in: app), "the guide did not reach step \(step)")
    }

    @MainActor
    private func questionCount(_ app: XCUIApplication) -> String {
        UITestKit.element("guide-question-count", in: app).label
    }

    /// A paid person types and asks: the answer under its AI label, the credits left, and after Next an empty field.
    @MainActor
    func testTypeAskAnswerShownWithItsLabelAndCredits() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: coachArguments("available"))
        let field = openTheGuideWithTheField(app)
        XCTAssertFalse(traffic(app).contains("/coach/brew_steps"), "opening the guide sent a request: \(traffic(app))")
        let ask = app.buttons["guide-question-ask"]
        XCTAssertFalse(ask.isEnabled, "Ask is on while the field is empty")
        field.tap()
        field.typeText("Is my grind too fine?")
        XCTAssertEqual(questionCount(app), "21 of 300 characters")
        XCTAssertTrue(waitUntilEnabled(ask), "Ask did not turn on")
        tapAskWhereItIs(app)
        let answer = UITestKit.element("guide-question-answer", in: app)
        XCTAssertTrue(answer.waitForExistence(timeout: 20), "no answer to the question")
        XCTAssertTrue(answer.label.hasPrefix("Written by AI. It can be wrong."), answer.label)
        XCTAssertTrue(answer.label.contains("A slightly finer grind"), answer.label)
        XCTAssertTrue(UITestKit.element("tutorial-step-text", in: app).exists, "the fixed text stays")
        XCTAssertTrue(waitForStepCount("Step 1 of 7", in: app), "the tap on Ask moved the guide")
        tapNext(app, to: 2)
        XCTAssertFalse(UITestKit.element("guide-question-answer", in: app).exists, "the answer of the step left is gone")
        XCTAssertEqual(questionCount(app), "0 of 300 characters")
    }

    /// Types one question and asks it with the keyboard's send key, then waits for the field or its end.
    @MainActor
    private func ask(_ app: XCUIApplication, _ question: String) {
        let field = app.textFields["guide-question"]
        XCTAssertTrue(field.waitForExistence(timeout: 15), "no field for \(question)")
        XCTAssertTrue(UITestKit.scrollUntilHittable(field, in: app), "the field is not in reach")
        XCTAssertEqual(questionCount(app), "0 of 300 characters", "the field is not empty")
        field.tap()
        field.typeText(question)
        XCTAssertTrue(waitUntilEnabled(app.buttons["guide-question-ask"]), "Ask did not turn on")
        field.typeText("\n")
    }

    @MainActor
    private func waits(for text: String, in element: XCUIElement) -> Bool {
        let shown = NSPredicate(format: "label CONTAINS %@", text)
        return XCTWaiter().wait(for: [XCTNSPredicateExpectation(predicate: shown, object: element)], timeout: 20) == .completed
    }

    /// A question and two follow-ups: the field comes back empty with the number left, the latest answer shows under its
    /// label, the third question uses the field up, and the next step starts with three again.
    @MainActor
    func testTwoFollowUpsUseTheFieldUpAndTheNextStepStartsAgain() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: coachArguments("available"))
        _ = openTheGuideWithTheField(app)
        let left = UITestKit.element("guide-questions-left", in: app)
        XCTAssertEqual(left.label, "Questions left at this step: 3")
        ask(app, "Is my grind too fine?")
        let answer = UITestKit.element("guide-question-answer", in: app)
        XCTAssertTrue(answer.waitForExistence(timeout: 20), "no answer")
        XCTAssertTrue(waits(for: "A slightly finer grind", in: answer), answer.label)
        XCTAssertTrue(waits(for: "step: 2", in: left), left.label)
        ask(app, "And if it still fails?")
        XCTAssertTrue(waits(for: "one step finer again", in: answer), answer.label)
        XCTAssertTrue(answer.label.hasPrefix("Written by AI. It can be wrong."), answer.label)
        XCTAssertTrue(waits(for: "step: 1", in: left), left.label)
        ask(app, "And then?")
        XCTAssertTrue(app.textFields["guide-question"].waitForNonExistence(timeout: 20), "a fourth question is offered")
        XCTAssertTrue(answer.exists, "the latest answer stays")
        XCTAssertTrue(UITestKit.element("guide-credits", in: app).exists, "the credits left stay under it")
        tapNext(app, to: 2)
        XCTAssertTrue(app.textFields["guide-question"].waitForExistence(timeout: 10), "the next step has no field")
        XCTAssertEqual(left.label, "Questions left at this step: 3")
        XCTAssertFalse(answer.exists)
    }

    /// The buttons and a swipe both forget a typed draft, and so does closing the guide.
    @MainActor
    func testADraftIsForgottenByNextBySwipeAndByClose() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: coachArguments("available"))
        var field = openTheGuideWithTheField(app)
        field.tap()
        field.typeText("Is the water too hot?")
        XCTAssertEqual(questionCount(app), "21 of 300 characters")
        closeKeyboard(app)
        tapNext(app, to: 2)
        XCTAssertEqual(questionCount(app), "0 of 300 characters")
        field = app.textFields["guide-question"]
        XCTAssertTrue(UITestKit.scrollUntilHittable(field, in: app))
        field.tap()
        field.typeText("Too hot?")
        closeKeyboard(app)
        UITestKit.element("tutorial-pager", in: app).swipeRight()
        XCTAssertTrue(waitForStepCount("Step 1 of 7", in: app), "the swipe did not go back")
        XCTAssertEqual(questionCount(app), "0 of 300 characters")
        field = app.textFields["guide-question"]
        XCTAssertTrue(UITestKit.scrollUntilHittable(field, in: app))
        field.tap()
        field.typeText("Too hot?")
        closeKeyboard(app)
        app.buttons["tutorial-close"].tap()
        let howTo = app.buttons["brew-how-to"]
        XCTAssertTrue(howTo.waitForExistence(timeout: 10), "the guide did not close")
        howTo.tap()
        XCTAssertTrue(app.textFields["guide-question"].waitForExistence(timeout: 10))
        XCTAssertEqual(questionCount(app), "0 of 300 characters")
    }

    /// The keyboard's send key asks, and the strip is back.
    @MainActor
    func testTheSendKeyAsksTheQuestion() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: coachArguments("available"))
        let field = openTheGuideWithTheField(app)
        field.tap()
        field.typeText("Is my grind too fine?")
        XCTAssertTrue(waitUntilEnabled(app.buttons["guide-question-ask"]), "Ask did not turn on")
        field.typeText("\n")
        XCTAssertTrue(UITestKit.element("guide-question-answer", in: app).waitForExistence(timeout: 20), "send did not ask")
        XCTAssertTrue(app.buttons["tutorial-next"].waitForExistence(timeout: 10), "Next did not come back")
    }

    /// The 301st character is not accepted.
    @MainActor
    func testTheFieldStopsAt300() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: coachArguments("available"))
        let field = openTheGuideWithTheField(app)
        field.tap()
        field.typeText(String(repeating: "a", count: 305))
        XCTAssertEqual(questionCount(app), "300 of 300 characters")
        XCTAssertEqual((field.value as? String)?.count, 300, "the 301st character was accepted")
    }

    /// At the largest accessibility size the field, the count and Ask are free above the keyboard, and the screen passes
    /// the contrast audit.
    @MainActor
    func testAskIsFreeAboveTheKeyboardAtTheLargestTextSize() throws {
        let app = UITestKit.launch(
            screen: "shelf",
            extraArguments: coachArguments("available", extra: ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"])
        )
        openTheTutorialOfEspresso(in: app)
        let field = app.textFields["guide-question"]
        XCTAssertTrue(field.waitForExistence(timeout: 15), "no question field")
        // The screen as it opens: scrolled further, the long hint lies partly under the navigation bar and the audit reads
        // the bar's pixels as its background.
        try app.performAccessibilityAudit(for: .contrast) { issue in
            // Text the audit cannot place (no frame) is not judged.
            if issue.element?.frame == .zero { return true }
            // Printed so a failure names the element in the log.
            print("AUDIT-FAIL guide \(Self.describe(issue))")
            return false
        }
        XCTAssertTrue(UITestKit.scrollUntilHittable(field, in: app), "the field is not in reach")
        field.tap()
        field.typeText("Too hot?")
        XCTAssertTrue(waitUntilEnabled(app.buttons["guide-question-ask"]), "Ask did not turn on")
        tapAskWhereItIs(app, stripScrolls: true)
        XCTAssertTrue(UITestKit.element("guide-question-answer", in: app).waitForExistence(timeout: 20), "no answer")
    }

    /// A question that is not about coffee gets the app's own line, and no error banner.
    @MainActor
    func testAQuestionNotAboutCoffeeGetsTheFixedLine() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: coachArguments("not_coffee"))
        let field = openTheGuideWithTheField(app)
        field.tap()
        field.typeText("What is the capital of France?")
        XCTAssertTrue(waitUntilEnabled(app.buttons["guide-question-ask"]))
        tapAskWhereItIs(app)
        let answer = UITestKit.element("guide-question-answer", in: app)
        XCTAssertTrue(answer.waitForExistence(timeout: 20))
        XCTAssertEqual(answer.label, "I can only help with coffee.")
        XCTAssertFalse(UITestKit.element("brew-error", in: app).exists)
    }

    // MARK: - The rating as the guide closes (ADR 0117)

    @MainActor
    private func askOnce(_ app: XCUIApplication) {
        let field = openTheGuideWithTheField(app)
        field.tap()
        field.typeText("Too hot?")
        XCTAssertTrue(waitUntilEnabled(app.buttons["guide-question-ask"]), "Ask did not turn on")
        tapAskWhereItIs(app)
        XCTAssertTrue(UITestKit.element("guide-question-answer", in: app).waitForExistence(timeout: 20), "no answer")
    }

    /// After an answer Close asks once; "Not now" sends nothing and closes the guide.
    @MainActor
    func testCloseAfterAnAnswerAsksAndNotNowSendsNothing() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: coachArguments("available"))
        askOnce(app)
        app.buttons["tutorial-close"].tap()
        let notNow = app.buttons["rating-not-now"]
        XCTAssertTrue(notNow.waitForExistence(timeout: 10), "no rating sheet")
        XCTAssertGreaterThanOrEqual(app.buttons["rating-helpful"].frame.height, 44)
        notNow.tap()
        XCTAssertTrue(app.buttons["brew-how-to"].waitForExistence(timeout: 10), "the guide did not close")
        XCTAssertTrue(UITestKit.poll(timeout: 10) { !app.buttons["tutorial-close"].exists }, "the guide is still there")
        XCTAssertFalse(traffic(app).contains("/coach/ratings"), traffic(app))
    }

    /// Not helpful and Skip: one request without a reason, then the guide closes.
    @MainActor
    func testNotHelpfulAndSkipAtTheEndOfTheGuide() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: coachArguments("available"))
        askOnce(app)
        app.buttons["tutorial-close"].tap()
        let notHelpful = app.buttons["rating-not-helpful"]
        XCTAssertTrue(notHelpful.waitForExistence(timeout: 10), "no rating sheet")
        notHelpful.tap()
        let skip = app.buttons["rating-skip"]
        XCTAssertTrue(skip.waitForExistence(timeout: 10), "no reason form")
        XCTAssertTrue(app.textViews["rating-reason"].exists)
        skip.tap()
        XCTAssertTrue(UITestKit.waitForStubAnswers(paths: ["brew_guide-not_helpful-none": 1], in: app), traffic(app))
        XCTAssertTrue(UITestKit.poll(timeout: 10) { !app.buttons["tutorial-close"].exists }, "the guide did not close")
    }

    /// Without an answer the guide closes at once, and a step change never asks.
    @MainActor
    func testCloseWithoutAnAnswerAsksNothing() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: coachArguments("available"))
        _ = openTheGuideWithTheField(app)
        tapNext(app, to: 2)
        XCTAssertFalse(app.buttons["rating-not-now"].exists)
        app.buttons["tutorial-close"].tap()
        XCTAssertTrue(app.buttons["brew-how-to"].waitForExistence(timeout: 10), "the guide did not close")
        XCTAssertFalse(app.buttons["rating-not-now"].exists)
        XCTAssertFalse(traffic(app).contains("/coach/ratings"), traffic(app))
    }
}
