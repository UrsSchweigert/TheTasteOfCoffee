import XCTest

/// The accessibility pass (M2-T33, docs/04 Non-functional: Dynamic Type and VoiceOver on every
/// control). Each test starts the app on one screen with the Debug-only launch argument
/// `-CupmarkUITestScreen` (`UITestLaunch` in the app: an in-memory store with fixture data, a
/// stub API, a fake sign-in; no network, no Keychain) and runs `performAccessibilityAudit()`
/// at the default text size and at the largest accessibility size. One test per screen; the
/// activity names the size.
///
/// The audits REPORT and do not fail the build (owner, 2026-11-26: the app needs the
/// essentials, not a full accessibility certification). Apple's checker is unsure about
/// system-styled SwiftUI text and its findings go to the log as `AUDIT-ISSUE` lines, to be
/// judged on a device in M2-T34. Because they only report, they do not run on pull requests:
/// CI skips `AccessibilityAuditTests`, and `.github/workflows/ios-audits.yml` runs that class
/// weekly and on demand. `AccessibilityAuditTests` has no assertion of its own: a screen that
/// does not appear is printed as an `AUDIT-ISSUE` line. What gates every pull request is in
/// `AccessibilityVoiceOverTests`: the smoke tests (each screen appears in UI-test mode, and the
/// timer starts), back navigation and the VoiceOver label and value tests. Keep every
/// assertion out of `AccessibilityAuditTests`: CI skips that class, so it would not gate.
///
/// The language is pinned to English so the values read in the VoiceOver tests are known.
/// Nothing is typed anywhere (invariant 1): the tests only tap, swipe and drag.
class AccessibilityUITestCase: XCTestCase {
    /// `UIPreferredContentSizeCategoryName` values: the default size ("Large") and the largest
    /// accessibility size.
    fileprivate enum TextSize: String, CaseIterable {
        case standard = "UICTContentSizeCategoryL"
        case largestAccessibility = "UICTContentSizeCategoryAccessibilityXXXL"
    }

    /// The raw values of `UITestLaunch.Screen` in the app. The UI-test bundle cannot import the
    /// app, so they are written here once.
    fileprivate enum Screen: String {
        case signIn = "sign-in"
        case notConfigured = "not-configured"
        case onboarding
        case shelf
        case scannerFallback = "scanner-fallback"
        case lookupResult = "lookup-result"
        case beanEntry = "bean-entry"
        case beanDetail = "bean-detail"
        case brewForm = "brew-form"
        case timer
        case rating
        case noteRowLater = "note-row-later"
        case noteRowAfterBrew = "note-row-after-brew"
        case ratingAtNote = "rating-at-note"
        case ratingLater = "rating-later"
        case recipes
        case statistics
        case settings
        case beanRating = "bean-rating"
        case explore
    }

    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    @MainActor
    fileprivate func launch(_ screen: Screen, size: TextSize, extraArguments: [String] = []) -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = [
            "-CupmarkUITestScreen", screen.rawValue,
            "-AppleLanguages", "(en)",
            "-AppleLocale", "en_US",
            // M2-T54: no animations, so no query waits for one to settle.
            UITestKit.noAnimationsArgument,
        ] + extraArguments
        // The default size is the simulator's own. Pinning any size, even the default one, makes
        // the audit report every text as unable to change its size.
        if size != .standard {
            app.launchArguments += ["-UIPreferredContentSizeCategoryName", size.rawValue]
        }
        // The audits look at all eight rows of a rating (M14-T18 folds seven of them when the bag has a rating).
        if screen.rawValue.hasPrefix("rating") {
            app.launchArguments.append(UITestKit.ratingRowsOpenArgument)
        }
        app.launch()
        return app
    }

    /// Waits for `element` and fails when it does not come.
    @MainActor
    fileprivate func expectExistence(_ element: XCUIElement, _ message: String) {
        XCTAssertTrue(element.waitForExistence(timeout: 10), message)
    }

    /// Scrolls the screen until `element` can be tapped; stops at the end of the scroll
    /// (`UITestKit.scrollUntilHittable`). This base-class helper holds an XCTAssertTrue; the
    /// audit class only calls it from the timer's `prepare` and has no assertion of its own.
    @MainActor
    fileprivate func scrollUntilHittable(_ element: XCUIElement, in app: XCUIApplication, attempts: Int = 15) throws {
        XCTAssertTrue(UITestKit.scrollUntilHittable(element, in: app, attempts: attempts), element.exists ? "\(element) exists but is not hittable after scrolling" : "\(element) is not on screen after scrolling")
    }
}

/// One audit per screen, at two text sizes. Report-only; see the note above.
final class AccessibilityAuditTests: AccessibilityUITestCase {
    // MARK: - The audited screens

    @MainActor
    func testSignInPassesTheAudit() throws {
        try auditAtBothSizes(.signIn) { app in app.buttons["sign-in-with-apple"] }
    }

    @MainActor
    func testNotConfiguredPassesTheAudit() throws {
        // The root's navigation bar, then the message under it.
        try auditAtBothSizes(.notConfigured, prepare: { app in
            _ = app.staticTexts.firstMatch.waitForExistence(timeout: 5)
        }, ready: { app in app.navigationBars.firstMatch })
    }

    @MainActor
    func testOnboardingPassesTheAudit() throws {
        // Onboarding shows once the root has waited for the server's profile (5 s, no pull here).
        try auditAtBothSizes(.onboarding, timeout: 30) { app in app.buttons["onboarding-next"] }
    }

    @MainActor
    func testShelfPassesTheAudit() throws {
        // The bag cards are audited too: "Your bags" starts collapsed (M2-T82).
        try auditAtBothSizes(.shelf, prepare: { app in _ = UITestKit.expandBags(in: app) }) { app in app.buttons["shelf-scan"] }
    }

    /// A long roaster list with its A to Z rail (M14-T32): Browse roasters, then the country with 26 roasters. Report-only
    /// like the others; the rail's absence at the accessibility size is gated in `AccessibilityVoiceOverTests`.
    @MainActor
    func testTheLongRoasterListPassesTheAudit() throws {
        try auditAtBothSizes(
            .shelf,
            extraArguments: ["-CupmarkUITestCataloguePick", "many", "-CupmarkUITestLetterRoasters"],
            prepare: { app in
                let browse = app.buttons["home-explore-browse"]
                try scrollUntilHittable(browse, in: app, attempts: 40)
                browse.tap()
                let country = app.buttons["catalogue-country-01JD00000000000000000000K5"]
                // The world map stands above the rows: at the largest text size the row starts below the first screen
                // and the lazy list has not built it, so wait for the list (its map) and scroll to the row.
                _ = UITestKit.element("catalogue-country-map", in: app).waitForExistence(timeout: 15)
                try scrollUntilHittable(country, in: app)
                country.tap()
                _ = app.buttons["catalogue-roaster-01JD00000000000000000000R5"].waitForExistence(timeout: 15)
            }
        ) { app in app.buttons["shelf-settings"] }
    }

    @MainActor
    func testScannerFallbackPassesTheAudit() throws {
        try auditAtBothSizes(.scannerFallback) { app in app.buttons["scanner-pick-list"] }
    }

    @MainActor
    func testLookupResultPassesTheAudit() throws {
        try auditAtBothSizes(.lookupResult) { app in app.buttons["shelf-entry-save"] }
    }

    @MainActor
    func testPickListEntryPassesTheAudit() throws {
        try auditAtBothSizes(.beanEntry) { app in app.buttons["bean-entry-save"] }
    }

    @MainActor
    func testBrewFormPassesTheAudit() throws {
        try auditAtBothSizes(.brewForm) { app in app.buttons["brew-save"] }
    }

    @MainActor
    func testRunningTimerPassesTheAudit() throws {
        try auditAtBothSizes(.timer, prepare: { app in
            // The timer is further down the form: scroll to it and start it.
            let start = app.buttons["brew-timer-start"]
            try scrollUntilHittable(start, in: app)
            start.tap()
            // The smoke test in AccessibilityVoiceOverTests gates on the timer starting.
            _ = app.buttons["brew-timer-stop"].waitForExistence(timeout: 5)
        }, ready: { app in app.buttons["brew-save"] })
    }

    @MainActor
    func testRatingPassesTheAudit() throws {
        try auditAtBothSizes(.rating) { app in app.buttons["rating-save"] }
    }

    /// The paywall sheet (M4-T22), opened from the locked note of the rating outside the logging flow.
    @MainActor
    func testPaywallPassesTheAudit() throws {
        try auditAtBothSizes(.noteRowLater, prepare: { app in
            let upgrade = app.buttons["note-upgrade"]
            try scrollUntilHittable(upgrade, in: app)
            upgrade.tap()
            _ = app.buttons["paywall-plan-annual"].waitForExistence(timeout: 10)
        }, ready: { app in app.buttons["note-upgrade"] })
    }

    @MainActor
    func testRecipesPassTheAudit() throws {
        try auditAtBothSizes(.recipes) { app in app.buttons["recipe-row"].firstMatch }
    }

    @MainActor
    func testStatisticsPassTheAudit() throws {
        // The first row of the list (the total of brews).
        try auditAtBothSizes(.statistics) { app in app.cells.firstMatch }
    }

    @MainActor
    func testSettingsPassTheAudit() throws {
        try auditAtBothSizes(.settings) { app in app.switches["settings-consent"] }
    }

    /// Settings with the coach row and its credits (the stub says the coach is available).
    @MainActor
    func testSettingsWithTheCoachRowsPassTheAudit() throws {
        try auditAtBothSizes(
            .settings,
            extraArguments: ["-CupmarkUITestEntitlement", "trial", "-CupmarkUITestCoach", "available", "-CupmarkUITestCoachConsent", "on"],
            prepare: { app in
                let coach = app.switches["settings-coach"]
                try scrollUntilHittable(coach, in: app, attempts: 25)
            }
        ) { app in app.switches["settings-consent"] }
    }

    /// The "Next time" card with the coach button and its credits, at both sizes.
    @MainActor
    func testTheCoachCardPassesTheAudit() throws {
        try auditAtBothSizes(
            .shelf,
            extraArguments: ["-CupmarkUITestEntitlement", "trial", "-CupmarkUITestCoach", "available", "-CupmarkUITestKeepRatingResult"],
            prepare: { app in try openTheCoachCard(in: app) }
        ) { app in app.buttons["shelf-scan"] }
    }

    /// The coach's consent sheet, opened by the first tap on the button, at both sizes.
    @MainActor
    func testTheCoachConsentSheetPassesTheAudit() throws {
        try auditAtBothSizes(
            .shelf,
            extraArguments: ["-CupmarkUITestEntitlement", "trial", "-CupmarkUITestCoach", "available", "-CupmarkUITestKeepRatingResult"],
            prepare: { app in
                try openTheCoachCard(in: app)
                try scrollUntilHittable(app.buttons["coach-explain"], in: app, attempts: 30)
                app.buttons["coach-explain"].tap()
                _ = app.buttons["coach-consent-agree"].waitForExistence(timeout: 10)
            }
        ) { app in app.buttons["shelf-scan"] }
    }

    /// Rates a repeat brew as too sour and waits for the coach button on the result card.
    @MainActor
    private func openTheCoachCard(in app: XCUIApplication) throws {
        let addBrew = app.buttons["home-add-brew"]
        try scrollUntilHittable(addBrew, in: app, attempts: 40)
        addBrew.tap()
        app.buttons["brew-save"].tap()
        // At the accessibility size the rows stand far below each other (the fold is not built yet), and the intensity
        // is a pushed list instead of segments (`IntensityPicker`).
        let isLargest = app.launchArguments.contains(TextSize.largestAccessibility.rawValue)
        if !isLargest {
            _ = app.buttons["rating-fold"].waitForExistence(timeout: 15)
        }
        UITestKit.scoreOverall(in: app)
        if isLargest {
            let acidity = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Acidity")).firstMatch
            try scrollUntilHittable(acidity, in: app, attempts: 40)
            acidity.tap()
            let high = app.buttons["High"].firstMatch
            expectExistence(high, "no list of levels")
            high.tap()
        } else {
            let acidity = app.segmentedControls["Acidity"].firstMatch
            try scrollUntilHittable(acidity, in: app)
            acidity.buttons["High"].tap()
        }
        app.buttons["rating-save-pill"].tap()
        _ = app.buttons["coach-explain"].waitForExistence(timeout: 15)
    }

    /// The bean rating control (M2-T139) on its own screen: its hit regions and clipping at both sizes.
    @MainActor
    func testTheBeanRatingControlPassesTheAudit() throws {
        try auditAtBothSizes(.beanRating) { app in app.descendants(matching: .any)["bean-rating"] }
    }

    /// Explore (M4-T25), without answers for its reads: the locked or failed state, the coffees and the notes.
    @MainActor
    func testExplorePassesTheAudit() throws {
        // The title bar: a list row may be below the fold at the largest text size.
        try auditAtBothSizes(.explore) { app in app.navigationBars["Explore"] }
    }

    /// Launches `screen` at each size, waits for `ready`, runs `prepare` and audits.
    @MainActor
    private func auditAtBothSizes(
        _ screen: Screen,
        timeout: TimeInterval = 15,
        extraArguments: [String] = [],
        prepare: (XCUIApplication) throws -> Void = { _ in },
        ready: (XCUIApplication) -> XCUIElement
    ) throws {
        for size in TextSize.allCases {
            try XCTContext.runActivity(named: "\(screen.rawValue) at \(size.rawValue)") { _ in
                let app = launch(screen, size: size, extraArguments: extraArguments)
                // Report, never fail: the smoke tests in AccessibilityVoiceOverTests gate on the screen appearing.
                if !ready(app).waitForExistence(timeout: timeout) {
                    print("AUDIT-ISSUE screen=\(screen.rawValue) size=\(size.rawValue) type=none detail=screen was not shown, not audited")
                    app.terminate()
                    return
                }
                try prepare(app)
                // At the pinned largest size the Dynamic Type check cannot work: the size no longer
                // changes. The other checks (clipping, hit regions, contrast) still run.
                var types = XCUIAccessibilityAuditType.all
                if size == .largestAccessibility {
                    types.remove(.dynamicType)
                } else {
                    // At the default size the clipping check only predicts ("may be clipped at
                    // larger Dynamic Type sizes") and flags system text and fixed-height labels
                    // that grow fine. The run at the largest size checks real clipping.
                    types.remove(.textClipped)
                }
                try app.performAccessibilityAudit(for: types) { issue in
                    let ignored = AccessibilityAuditTests.isKnownFalsePositive(issue, in: app)
                    if !ignored {
                        // Reported, not failed (see the type's comment).
                        // The failure message alone does not say which element it is about.
                        let element = issue.element
                        print(
                            "AUDIT-ISSUE screen=\(screen.rawValue) size=\(size.rawValue)",
                            "type=\(issue.auditType.rawValue)",
                            "detail=\(issue.detailedDescription)",
                            "element=\(element?.elementType.rawValue ?? 0)",
                            "id=\(element?.identifier ?? "-")",
                            "label=\(element?.label ?? "-")",
                            "frame=\(element?.frame ?? .zero)",
                            "issue=\(String(describing: issue))"
                        )
                    }
                    return true
                }
                app.terminate()
            }
        }
    }

    /// The audit's findings this app cannot fix, each for a stated reason. The others are
    /// printed as `AUDIT-ISSUE` lines.
    @MainActor
    private static func isKnownFalsePositive(_ issue: XCUIAccessibilityAuditIssue, in app: XCUIApplication) -> Bool {
        // Two verdicts of the audit are its own uncertainty, not a failure, and are reported
        // for system-styled SwiftUI text only (section headers and footers, navigation bar
        // buttons, empty-state descriptions: text the app does not colour or size itself, and
        // that scales with the system): "Contrast nearly passed" (a marginal
        // ratio against the system's semantic secondary colour) and "Dynamic Type font sizes
        // are partially unsupported". A real "Contrast failed" or "not supported" is still reported.
        let verdict = issue.compactDescription
        if issue.auditType == .contrast, verdict.localizedCaseInsensitiveContains("nearly passed") {
            return true
        }
        if issue.auditType == .dynamicType, verdict.localizedCaseInsensitiveContains("partially unsupported") {
            return true
        }
        guard let element = issue.element, element.exists else {
            return false
        }
        switch issue.auditType {
        case .contrast:
            // A disabled control is dimmed on purpose (Save before every score is set, Reset
            // with no time to reset). WCAG 1.4.3 exempts inactive user interface components.
            // The audit often reports the text inside a disabled button, and that text is
            // enabled on its own: look at the button around it.
            return !element.isEnabled
                || isInside(element, anyOf: app.buttons.matching(NSPredicate(format: "isEnabled == false")))
        case .hitRegion:
            // UIKit draws the segments of a segmented control and the buttons of a stepper at
            // its own fixed height; the app does not size them. Only these system controls.
            // The letters of the A to Z rail (M14-T32) are small like the system's section index, so that 26 letters fit
            // beside the list; they are also reached by dragging along the rail and by the section headings, and the
            // rail is not drawn at accessibility text sizes.
            return [.segmentedControl, .stepper].contains(element.elementType)
                || isInside(element, anyOf: app.segmentedControls)
                || isInside(element, anyOf: app.steppers)
                || element.identifier.hasPrefix("catalogue-index-")
        case .textClipped:
            // The navigation bar truncates its own inline title and back button title at the
            // largest sizes, and shows them in full in the large content viewer on a long
            // press. Only text inside a navigation bar.
            return isInside(element, anyOf: app.navigationBars)
        default:
            return false
        }
    }

    @MainActor
    private static func isInside(_ element: XCUIElement, anyOf containers: XCUIElementQuery) -> Bool {
        let frame = element.frame
        return containers.allElementsBoundByIndex.contains { container in container.frame.contains(frame) }
    }
}

/// Gating UI tests: each screen appears (smoke), the timer starts, back navigation, and the
/// VoiceOver label, value and adjusting of controls.
final class AccessibilityVoiceOverTests: AccessibilityUITestCase {
    // MARK: - Smoke: every screen appears in UI-test mode
    //
    // The audits are skipped on pull requests and never fail, so these tests keep the check that
    // each screen starts and shows its main control (and that the timer starts) in the gate.
    // No audit: one launch at the standard size each. Same ready elements as the audits.

    @MainActor
    private func appears(_ screen: Screen, timeout: TimeInterval = 15, ready: (XCUIApplication) -> XCUIElement) {
        let app = launch(screen, size: .standard)
        XCTAssertTrue(ready(app).waitForExistence(timeout: timeout), "\(screen.rawValue) did not appear")
    }

    @MainActor
    func testSignInAppears() throws {
        appears(.signIn) { app in app.buttons["sign-in-with-apple"] }
    }

    @MainActor
    func testNotConfiguredAppears() throws {
        let app = launch(.notConfigured, size: .standard)
        // The root's navigation bar, then the message under it.
        XCTAssertTrue(app.navigationBars.firstMatch.waitForExistence(timeout: 15), "not-configured did not appear")
        XCTAssertTrue(app.staticTexts.firstMatch.waitForExistence(timeout: 5), "the message did not appear")
    }

    @MainActor
    func testOnboardingAppears() throws {
        // Onboarding shows once the root has waited for the server's profile (5 s, no pull here).
        appears(.onboarding, timeout: 30) { app in app.buttons["onboarding-next"] }
    }

    @MainActor
    func testScannerFallbackAppears() throws {
        appears(.scannerFallback) { app in app.buttons["scanner-pick-list"] }
    }

    @MainActor
    func testLookupResultAppears() throws {
        appears(.lookupResult) { app in app.buttons["shelf-entry-save"] }
    }

    /// The A to Z rail is drawn at the default size and not at an accessibility text size (M14-T32): the letter rows remain.
    @MainActor
    func testTheRailIsShownAtTheDefaultSizeAndNotAtAnAccessibilitySize() throws {
        let extra = ["-CupmarkUITestCataloguePick", "many", "-CupmarkUITestLetterRoasters"]
        for (size, expected) in [(TextSize.standard, true), (TextSize.largestAccessibility, false)] {
            let app = launch(.shelf, size: size, extraArguments: extra)
            // At the accessibility size the Browse button is far down a lazy list: wait for the title screen, then scroll.
            XCTAssertTrue(app.buttons["shelf-settings"].waitForExistence(timeout: 30))
            let browse = app.buttons["home-explore-browse"]
            try scrollUntilHittable(browse, in: app, attempts: 40)
            browse.tap()
            let country = app.buttons["catalogue-country-01JD00000000000000000000K5"]
            // The world map stands above the rows: at the largest text size the row may start below the first screen, so wait
            // for the list (its map) and scroll to the row.
            XCTAssertTrue(UITestKit.element("catalogue-country-map", in: app).waitForExistence(timeout: 15))
            try scrollUntilHittable(country, in: app)
            country.tap()
            XCTAssertTrue(app.buttons["catalogue-roaster-01JD00000000000000000000R5"].waitForExistence(timeout: 15))
            XCTAssertEqual(UITestKit.element("catalogue-index", in: app).waitForExistence(timeout: expected ? 10 : 3), expected, "the rail at \(size.rawValue)")
            app.terminate()
        }
    }

    @MainActor
    func testTimerStarts() throws {
        let app = launch(.timer, size: .standard)
        XCTAssertTrue(app.buttons["brew-save"].waitForExistence(timeout: 15), "timer did not appear")
        // The timer is further down the form: scroll to it and start it.
        let start = app.buttons["brew-timer-start"]
        try scrollUntilHittable(start, in: app)
        start.tap()
        XCTAssertTrue(app.buttons["brew-timer-stop"].waitForExistence(timeout: 5), "the timer did not start")
    }

    /// The launch of the paywall's audit (M4-T22): the locked note row whose entry opens the paywall.
    @MainActor
    func testTheLockedNoteRowAppears() throws {
        appears(.noteRowLater) { app in app.buttons["note-upgrade"] }
    }

    @MainActor
    func testRecipesAppear() throws {
        appears(.recipes) { app in app.buttons["recipe-row"].firstMatch }
    }

    /// The launch of the bean rating control's audit (M2-T139).
    @MainActor
    func testTheBeanRatingControlAppears() throws {
        appears(.beanRating) { app in app.descendants(matching: .any)["bean-rating"] }
    }

    /// The launch of Explore's audit (M4-T25).
    @MainActor
    func testExploreAppears() throws {
        appears(.explore) { app in app.descendants(matching: .any)["explore-min-raters"] }
    }

    // The settings and statistics smoke checks moved into HomeScreenUITests.testTheGearOpensSettingsAndStatisticsIsNotARowInSettings
    // (M2-T76): that test opens both screens through the app's own navigation, and it runs on every pull request.
    // The launch-argument screens .settings and .statistics are still audited (AccessibilityAuditTests) and still
    // launched by StatisticsMethodPickerUITests (statistics). The recipes smoke test stays: its only longer test
    // (StartingPointsUITests) is skipped on pull requests, so a merge would take the gate away.

    // MARK: - Navigation

    /// M2-T40: back from a brew's rating shows the brew list, not an empty screen with a
    /// warning triangle. Uses the real shelf stack: bag, "Brews", a brew, Back.
    @MainActor
    func testBackFromARatingShowsTheBrewList() throws {
        let app = launch(.shelf, size: .standard)
        // The shelf's smoke check (it was testShelfAppears, M2-T63): the scan tile is there. It is on the title screen,
        // so this comes before "All bags" (M14-T20) opens the full list, which has no scan tile.
        XCTAssertTrue(app.buttons["shelf-scan"].waitForExistence(timeout: 30), "shelf did not appear")
        // The bag cards are on "All bags" (M14-T20).
        XCTAssertTrue(UITestKit.expandBags(in: app), "the bag section did not open")
        let rows = app.buttons.matching(identifier: "shelf-entry-row")
        XCTAssertTrue(rows.firstMatch.waitForExistence(timeout: 30), "the shelf did not appear")
        // The fixture's first bag has the brews; try each bag until one lists a brew.
        var opened = false
        XCTAssertTrue(UITestKit.scrollShelfRowIntoReach(rows.element(boundBy: 1), in: app), "a bag card did not come into view")
        for index in 0..<rows.count {
            XCTAssertTrue(UITestKit.scrollShelfRowIntoReach(rows.element(boundBy: index), in: app), "a bag card did not come into view")
            rows.element(boundBy: index).tap()
            XCTAssertTrue(app.buttons["shelf-entry-brew"].waitForExistence(timeout: 10), "the shelf entry did not open")
            // The link is in "Information", below the criteria diagram of a rated bag (M2-T198).
            let brews = app.buttons["shelf-entry-brews"]
            XCTAssertTrue(UITestKit.scrollUntilHittable(brews, in: app), "the bag has no link to its brews")
            brews.tap()
            if app.buttons["brew-list-row"].firstMatch.waitForExistence(timeout: 5) {
                opened = true
                break
            }
            app.navigationBars.buttons.firstMatch.tap()
            app.navigationBars.buttons.firstMatch.tap()
            XCTAssertTrue(rows.firstMatch.waitForExistence(timeout: 10))
        }
        XCTAssertTrue(opened, "no bag of the fixture lists a brew")
        app.buttons["brew-list-row"].firstMatch.tap()
        XCTAssertTrue(app.buttons["rating-save"].waitForExistence(timeout: 10), "the rating did not open")
        app.navigationBars.buttons.firstMatch.tap()
        XCTAssertTrue(app.buttons["brew-list-row"].firstMatch.waitForExistence(timeout: 10), "back from the rating did not show the brew list")
        XCTAssertFalse(app.buttons["rating-save"].exists, "the rating is still shown")
        XCTAssertFalse(app.buttons["shelf-entry-brews"].exists, "back went past the brew list to the shelf entry")
        XCTAssertFalse(app.images["exclamationmark.triangle"].exists, "a placeholder for a missing destination is shown")

        // M2-T76: the rating screen's delete flow (it was AveragesInContextUITests.testTheRatingScreenHasAVisibleDeleteButtonThatAsksFirst,
        // a launch of its own) continues from the brew list that is open now. It deletes a brew, so it is the last step.
        let list = app.buttons.matching(identifier: "brew-list-row")
        XCTAssertTrue(waitForRows(list, count: 4, timeout: 5), "the fixture bag has four brews, found \(list.count)")

        list.element(boundBy: 0).tap()
        let delete = app.buttons["rating-delete"]
        // The form builds only the rows near the window: wait for the toolbar, then scroll down.
        XCTAssertTrue(app.buttons["rating-save"].waitForExistence(timeout: 15), "the rating screen did not appear")
        XCTAssertTrue(UITestKit.scrollToMiddle(delete, in: app, band: 0.15...0.85), "the delete button is not in view")
        XCTAssertEqual(delete.label, "Delete Brew")
        XCTAssertGreaterThanOrEqual(delete.frame.height, 44, "the delete button is at least 44 points high")

        // Cancel keeps the brew: the screen stays.
        delete.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
        guard UITestKit.confirmationButton("Cancel", in: app, onMissing: { name in attachTree(app, name) }) != nil else {
            XCTFail("the confirmation did not appear")
            return
        }
        XCTAssertTrue(UITestKit.cancelConfirmation(in: app), "no Cancel button and no popover to dismiss")
        XCTAssertTrue(UITestKit.waitUntilClosed(UITestKit.confirmationCancel(in: app), behind: delete), "the confirmation did not close")
        XCTAssertTrue(app.buttons["rating-save"].exists, "Cancel left the rating screen")

        // Confirm removes the brew and returns to the list, which shows one brew fewer.
        XCTAssertTrue(UITestKit.scrollToMiddle(delete, in: app, band: 0.15...0.85), "the delete button is not in view the second time")
        delete.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
        guard let confirm = UITestKit.confirmationButton("Delete Brew", confirmIdentifier: "rating-delete-confirm", in: app, onMissing: { name in attachTree(app, name) }) else {
            XCTFail("the confirmation did not appear the second time")
            return
        }
        confirm.tap()
        XCTAssertTrue(list.firstMatch.waitForExistence(timeout: 10), "the brew list did not come back")
        if !waitForRows(list, count: 3) {
            attachTree(app, "the list after deleting from the rating screen")
        }
        XCTAssertEqual(list.count, 3, "the brew was not removed")
    }

    /// Waits until the brew list shows `count` rows.
    @MainActor
    private func waitForRows(_ list: XCUIElementQuery, count: Int, timeout: TimeInterval = 10) -> Bool {
        let reached = expectation(for: NSPredicate(format: "count == %d", count), evaluatedWith: list)
        return XCTWaiter().wait(for: [reached], timeout: timeout) == .completed
    }

    /// Attaches the accessibility tree, so a failed run explains itself.
    @MainActor
    private func attachTree(_ app: XCUIApplication, _ name: String) {
        let attachment = XCTAttachment(string: app.debugDescription)
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }

    // MARK: - VoiceOver label, value and adjusting

    /// A score reads "<criterion>, <score> of 5" and moves along its scale (M2-T140: a row of beans, the adjustable
    /// element VoiceOver swipes up and down on; the swipes themselves are unit tests, `BeanRatingControlTests`). M2-T76:
    /// the rating's marker test (AveragesInContextUITests) reads the same row of the same screen and runs here, on the
    /// same launch: the label and the unset value, no marker yet, the first tap on a bean shows the marker, the value is
    /// on its scale, the next taps change the value and not the marker.
    @MainActor
    func testARatingScoreHasALabelAndAValueOnItsScale() throws {
        let app = launch(.rating, size: .standard)
        XCTAssertTrue(app.buttons["rating-save"].waitForExistence(timeout: 30), "rating did not appear")
        let row = app.descendants(matching: .any).matching(NSPredicate(format: "identifier BEGINSWITH %@", "rating-score-")).firstMatch
        XCTAssertTrue(row.waitForExistence(timeout: 10), "the rating has no row of beans")
        XCTAssertTrue(UITestKit.scrollToMiddle(row, in: app, band: 0.15...0.8), "the first row of beans did not scroll into view")
        let markers = app.descendants(matching: .any).matching(NSPredicate(format: "identifier BEGINSWITH %@", "rating-marker-"))
        XCTAssertFalse(row.label.isEmpty, "the score has no VoiceOver label")
        // Nothing is marked before a score is set, so the average cannot anchor the rating.
        XCTAssertEqual(row.value as? String, "Not rated", "an unrated brew's score is not set")
        XCTAssertEqual(markers.count, 0, "a marker is shown before a bean was tapped")
        XCTAssertGreaterThanOrEqual(row.frame.width, 5 * 44, "five beans of 44 points")

        // Tap the fourth bean, with retries (the first can be swallowed by a scroll in progress).
        var marker = markers.firstMatch
        for _ in 0..<3 where !marker.exists {
            Self.tap(bean: 4, of: row)
            _ = marker.waitForExistence(timeout: 5)
            marker = markers.firstMatch
        }
        if !marker.exists {
            attachTree(app, "missing: the marker after a tap on a bean")
        }
        XCTAssertTrue(marker.exists, "no marker after a bean was tapped")

        // Read as "Your average for this coffee, 3.5 of 5", beside the row's own value.
        let spoken = marker.label
        XCTAssertNotNil(
            spoken.range(of: #"^Your average for this coffee, \d+(\.\d)? of 5$"#, options: .regularExpression),
            "the marker is read as '\(spoken)'"
        )
        let value = try XCTUnwrap(row.value as? String, "the score has no VoiceOver value")
        XCTAssertEqual(value, "4.0 of 5", "the fourth bean")

        Self.tap(bean: 2, of: row)
        XCTAssertEqual(row.value as? String, "2.0 of 5", "a tap on another bean")
        Self.tap(bean: 2, of: row)
        XCTAssertEqual(row.value as? String, "1.5 of 5", "a second tap gives the half")

        // The marker is a fixed average: the taps change the value, not the marker.
        XCTAssertEqual(markers.firstMatch.label, spoken, "the marker followed the score")
        XCTAssertEqual(markers.count, 1, "only the row that was set has a marker")
        XCTAssertFalse(row.label.isEmpty, "the row lost its label after it was set")

        // The first tap on an unset row sets the bean under the finger.
        let rows = app.descendants(matching: .any).matching(NSPredicate(format: "identifier BEGINSWITH %@", "rating-score-"))
        for (index, bean) in [(1, 2), (2, 3), (3, 5)] {
            let other = rows.element(boundBy: index)
            XCTAssertTrue(UITestKit.scrollToMiddle(other, in: app, band: 0.15...0.8), "row \(index) did not scroll into view")
            XCTAssertEqual(other.value as? String, "Not rated", "row \(index) starts unset")
            Self.tap(bean: bean, of: other)
            XCTAssertEqual(other.value as? String, "\(bean).0 of 5", "the first tap on row \(index)")
        }
    }

    /// Taps the middle of bean `bean` (1 is the first) of a row of five beans.
    @MainActor
    static func tap(bean: Int, of row: XCUIElement) {
        let x = (Double(bean) - 0.5) / 5
        beans(of: row).coordinate(withNormalizedOffset: CGVector(dx: x, dy: 0.5)).tap()
    }

    /// The beans themselves. In a Form row the element of an unset row has the frame of the whole cell (title,
    /// question and beans, 370 by 128 points on an iPhone 18 Pro), and a tap at a fraction of it misses the bean it
    /// means; the beans are its first child of 44 points height (the frame the row has once it is set).
    @MainActor
    static func beans(of row: XCUIElement) -> XCUIElement {
        guard row.frame.height > 60 else {
            return row
        }
        let inner = row.children(matching: .other).firstMatch
        return inner.exists ? inner : row
    }

    /// A stepper reads its field and its value with the unit, and its increment sets it.
    @MainActor
    func testABrewStepperHasALabelAndAValueAndIncrements() throws {
        let app = launch(.brewForm, size: .standard)
        XCTAssertTrue(app.buttons["brew-save"].waitForExistence(timeout: 15), "brewForm did not appear")
        // The dose stepper by its identifier (M2-T169, issue #364). On iOS 27.2 the accessibility tree of a
        // launch sometimes (about 1 in 5) lists the minus and plus of every stepper as plain elements, with no
        // button and no identifier, for the whole launch; VoiceOver is not affected (the stepper itself is the
        // adjustable element with its label and value, checked below). The test used to fall back to
        // `app.steppers.firstMatch.buttons.element(boundBy: count - 1)`: a query that is resolved again at every
        // use, so with the dose row's buttons missing it named the water stepper's decrement, and the scroll
        // chased that ("brew-water-Decrement ... not hittable after scrolling").
        let stepper = app.steppers["brew-dose"]
        XCTAssertTrue(stepper.waitForExistence(timeout: 15), "the dose stepper is not on the screen")
        // SwiftUI composes the stepper's label from its title and its value, so it starts with the title.
        XCTAssertTrue(stepper.label.hasPrefix("Dose"), "the stepper's label is \(stepper.label)")
        // The blank form opens with the method's reference dose (M14-T36); until then it read "Not set" here.
        let opened = try XCTUnwrap(stepper.value as? String)
        XCTAssertTrue(opened.hasSuffix(" g"), "the dose is not read with its unit on opening: \(opened)")
        // On iOS 18.6 the stepper element's centre (its title and value) does not hit-test to the
        // stepper, so the element itself is never hittable; the button that is tapped is.
        let byIdentifier = app.buttons["brew-dose-Increment"]
        let tapPlus: () throws -> Void
        if byIdentifier.waitForExistence(timeout: 5) {
            try scrollUntilHittable(byIdentifier, in: app)
            tapPlus = { byIdentifier.tap() }
        } else {
            // The plus without its button: the stepper's children are the minus, then the plus (or one control with
            // both, minus leading). The last child's trailing quarter is the plus either way. Its frame is read once and
            // the place on the screen is tapped: the element query is resolved again at every use, and the tree can
            // gain its two buttons after the first tap, so that the same query then named the minus (issue #449).
            let children = stepper.children(matching: .any)
            let count = children.count
            XCTAssertGreaterThan(count, 0, "the dose stepper has no control")
            let frame = children.element(boundBy: count - 1).frame
            let window = app.windows.firstMatch.frame
            XCTAssertTrue(window.insetBy(dx: 0, dy: 120).contains(frame), "the dose stepper's plus is not in reach: \(frame)")
            let place = app.coordinate(withNormalizedOffset: .zero)
                .withOffset(CGVector(dx: frame.minX + frame.width * 0.75, dy: frame.midY))
            tapPlus = { place.tap() }
        }
        try tapPlus()
        let value = try XCTUnwrap(stepper.value as? String)
        XCTAssertTrue(value.hasSuffix(" g"), "the dose is not read with its unit: \(value)")
        // A second tap raises the number: the plus was tapped, not the minus (from "Not set" either sets a dose).
        let first = try XCTUnwrap(Self.leadingNumber(value), "no number in \(value)")
        try tapPlus()
        let raised = try XCTUnwrap(stepper.value as? String)
        let second = try XCTUnwrap(Self.leadingNumber(raised), "no number in \(raised)")
        XCTAssertGreaterThan(second, first, "the second tap did not raise the dose: \(value), then \(raised)")
    }

    /// The number a stepper's value starts with ("18 g", "18.5 g", German "18,5 g").
    private static func leadingNumber(_ value: String) -> Double? {
        let number = value.prefix { character in character.isNumber || character == "." || character == "," }
        return Double(number.replacingOccurrences(of: ",", with: "."))
    }

    /// A pick list reads its title as the label and the pick as the value.
    @MainActor
    func testAPickListHasALabelAndAValue() throws {
        let app = launch(.beanEntry, size: .standard)
        XCTAssertTrue(app.buttons["bean-entry-save"].waitForExistence(timeout: 15), "beanEntry did not appear")
        // The picks are the open card at the top, without a header (M2-T117).
        let origin = app.buttons["bean-entry-origin"]
        try scrollUntilHittable(origin, in: app)
        XCTAssertEqual(origin.label, "Origin")
        XCTAssertEqual(origin.value as? String, "Not set")
    }
}
