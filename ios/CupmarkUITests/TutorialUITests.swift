import XCTest

/// The brew tutorial from the brew form (M10-T6, ADR 0082 as amended by ADR 0092): choose a method, open "How to brew",
/// go to the last step, close, and the brew can still be saved. Methods are picked from the menu by their English label;
/// nothing is typed (invariant 1). Taps of this flow: Add Brew, the menu, the method, How to brew, six Next, Close, Save.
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

    // MARK: - The first tutorial is free (M12-T29)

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

    /// A free person whose most brewed basic method is espresso (the fixtures): the moka pot's tutorial is paid, so "How to
    /// brew" stays visible and opens the plans; "Not now" brings the form back and the brew still saves.
    @MainActor
    func testAFreePersonSeesThePlansForASecondTutorial() throws {
        let app = UITestKit.launch(screen: "shelf")
        let howTo = chooseMethod("Moka pot", in: app)
        howTo.tap()
        XCTAssertTrue(app.buttons["paywall-not-now"].waitForExistence(timeout: 10), "a paid tutorial did not open the plans")
        XCTAssertFalse(UITestKit.element("tutorial-step-count", in: app).exists, "the paid tutorial opened for a free person")
        app.buttons["paywall-not-now"].tap()
        let save = app.buttons["brew-save"]
        XCTAssertTrue(save.waitForExistence(timeout: 10), "the brew form did not come back after the plans")
        XCTAssertTrue(howTo.exists, "How to brew is gone after the plans")
    }

    /// A person in the trial opens the moka pot's tutorial as any other.
    @MainActor
    func testAPersonInTheTrialOpensEveryTutorial() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: ["-CupmarkUITestEntitlement", "trial"])
        let howTo = chooseMethod("Moka pot", in: app)
        howTo.tap()
        XCTAssertTrue(UITestKit.element("tutorial-step-count", in: app).waitForExistence(timeout: 10), "the trial did not open the tutorial")
        XCTAssertFalse(app.buttons["paywall-not-now"].exists, "the plans opened in the trial")
    }
}
