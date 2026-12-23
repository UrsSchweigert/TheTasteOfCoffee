import XCTest

/// "What's new" (M7-T136): after an update the screen opens over the title screen, "Got it" closes it, a relaunch shows it again until the
/// switch "Do not show again for this version" is ticked (M7-T143), a first install (the welcome shows) has none, and Settings opens it again. The launch keeps the version last
/// shown in a throwaway suite (`-CupmarkUITestWhatsNew`, emptied by `-CupmarkUITestWhatsNewReset`); without the
/// argument the screen never appears, as in every other UI test. Nothing is typed.
final class WhatsNewUITests: XCTestCase {
    private let whatsNew = "-CupmarkUITestWhatsNew"
    private let reset = "-CupmarkUITestWhatsNewReset"
    private let hidden = "-CupmarkUITestWhatsNewHidden"

    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    @MainActor
    private func screen(in app: XCUIApplication) -> XCUIElement {
        UITestKit.element("whats-new", in: app)
    }

    @MainActor
    func testAfterAnUpdateTheScreenShowsAndGotItClosesIt() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: [whatsNew, reset, hidden, "0.0.1 (1)"])
        XCTAssertTrue(screen(in: app).waitForExistence(timeout: 30), "What's new did not appear after an update")
        XCTAssertTrue(app.navigationBars["What's new"].exists)
        let lines = app.descendants(matching: .any).matching(identifier: "whats-new-line")
        XCTAssertTrue(lines.firstMatch.waitForExistence(timeout: 5))
        XCTAssertTrue((2...4).contains(lines.count), "two to four lines: \(lines.count)")
        let close = app.buttons["whats-new-close"]
        XCTAssertTrue(UITestKit.scrollUntilHittable(close, in: app), "Got it is out of reach")
        XCTAssertEqual(close.label, "Got it")
        XCTAssertGreaterThanOrEqual(close.frame.height, 44 - 0.01)
        close.tap()
        XCTAssertTrue(app.buttons["shelf-scan"].waitForExistence(timeout: 10), "the title screen")
        XCTAssertFalse(screen(in: app).exists)

        // M7-T143: without the tick, the next start shows it again.
        app.terminate()
        let again = UITestKit.launch(screen: "shelf", extraArguments: [whatsNew])
        XCTAssertTrue(screen(in: again).waitForExistence(timeout: 30), "What's new did not show again at the next start")
    }

    /// M14-T55: the sheet shows the newest release of the notes file in the build, not the first release's lines that
    /// every build showed while the lines were looked up by the unchanged short version. The expected words are the
    /// newest release's first line in `WhatsNewNotes.json` (read from the file, so no update is needed with a new release).
    @MainActor
    func testTheSheetShowsTheNewestReleaseOfTheBuild() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: [whatsNew, reset, hidden, "0.0.1 (1)"])
        XCTAssertTrue(screen(in: app).waitForExistence(timeout: 30), "What's new did not appear after an update")
        let lines = app.descendants(matching: .any).matching(identifier: "whats-new-line")
        XCTAssertTrue(lines.firstMatch.waitForExistence(timeout: 5))
        let first = lines.element(boundBy: 0).label
        XCTAssertEqual(first, try newestFirstLine(), "the newest release: '\(first)'")
        XCTAssertFalse(first.contains("Rate faster"), "not the first release's lines")
    }

    /// M7-T143: the same, closed by a swipe down instead of Got it.
    @MainActor
    func testTheTickHidesItWhenTheSheetIsSwipedAway() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: [whatsNew, reset, hidden, "0.0.1 (1)"])
        XCTAssertTrue(screen(in: app).waitForExistence(timeout: 30), "What's new did not appear")
        let hide = app.switches["whats-new-hide"]
        XCTAssertTrue(UITestKit.scrollUntilHittable(hide, in: app), "the switch is out of reach")
        hide.tap()
        let bar = app.navigationBars["What's new"].coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
        bar.press(forDuration: 0.1, thenDragTo: app.windows.firstMatch.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.98)))
        XCTAssertTrue(UITestKit.waitUntilClosed(screen(in: app), behind: app.buttons["shelf-scan"]), "the sheet did not close")
        app.terminate()
        let again = UITestKit.launch(screen: "shelf", extraArguments: [whatsNew])
        XCTAssertTrue(again.buttons["shelf-scan"].waitForExistence(timeout: 30), "the title screen")
        // Offers are decided synchronously in onAppear (ShelfScreen+Lifecycle.swift:37-39), so once the shelf stands it is settled.
        XCTAssertTrue(UITestKit.isAbsentOnceSettled(screen(in: again), anchor: again.buttons["shelf-scan"]), "What's new showed after it was hidden for this version")
    }

    /// M7-T143: with "Do not show again for this version" ticked, Got it closes it and the next start has none.
    @MainActor
    func testTheTickHidesItAtTheNextStart() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: [whatsNew, reset, hidden, "0.0.1 (1)"])
        XCTAssertTrue(screen(in: app).waitForExistence(timeout: 30), "What's new did not appear")
        let hide = app.switches["whats-new-hide"]
        XCTAssertTrue(UITestKit.scrollUntilHittable(hide, in: app), "the switch is out of reach")
        XCTAssertEqual(hide.label, "Do not show again for this version")
        hide.tap()
        let close = app.buttons["whats-new-close"]
        XCTAssertTrue(UITestKit.scrollUntilHittable(close, in: app))
        close.tap()
        XCTAssertTrue(app.buttons["shelf-scan"].waitForExistence(timeout: 10), "the title screen")
        app.terminate()
        let again = UITestKit.launch(screen: "shelf", extraArguments: [whatsNew])
        XCTAssertTrue(again.buttons["shelf-scan"].waitForExistence(timeout: 30), "the title screen")
        // Offers are decided synchronously in onAppear (ShelfScreen+Lifecycle.swift:37-39), so once the shelf stands it is settled.
        XCTAssertTrue(UITestKit.isAbsentOnceSettled(screen(in: again), anchor: again.buttons["shelf-scan"]), "What's new showed after it was hidden for this version")
    }

    @MainActor
    func testAFirstInstallShowsNothing() throws {
        // The welcome is the first-install signal: it shows, and What's new does not, now or at the next start.
        let app = UITestKit.launch(screen: "shelf", extraArguments: [whatsNew, reset, "-CupmarkUITestWelcome", "-CupmarkUITestWelcomeReset"])
        XCTAssertTrue(UITestKit.element("welcome", in: app).waitForExistence(timeout: 30), "the welcome did not appear")
        app.buttons["welcome-close"].tap()
        XCTAssertTrue(app.buttons["shelf-scan"].waitForExistence(timeout: 10), "the title screen")
        // Offers are decided synchronously in onAppear (ShelfScreen+Lifecycle.swift:37-39), so once the shelf stands it is settled.
        XCTAssertTrue(UITestKit.isAbsentOnceSettled(screen(in: app), anchor: app.buttons["shelf-scan"]), "What's new on a first install")
        app.terminate()
        let again = UITestKit.launch(screen: "shelf", extraArguments: [whatsNew, "-CupmarkUITestWelcome"])
        XCTAssertTrue(again.buttons["shelf-scan"].waitForExistence(timeout: 30), "the title screen")
        // Offers are decided synchronously in onAppear (ShelfScreen+Lifecycle.swift:37-39), so once the shelf stands it is settled.
        XCTAssertTrue(UITestKit.isAbsentOnceSettled(screen(in: again), anchor: again.buttons["shelf-scan"]), "What's new at the second start")
    }

    @MainActor
    func testSettingsOpensItAgainWithoutTheButton() throws {
        let app = UITestKit.launch(screen: "settings")
        XCTAssertTrue(UITestKit.element("settings-heading-your-data", in: app).waitForExistence(timeout: 30), "Settings did not appear")
        let row = UITestKit.element("settings-whats-new", in: app)
        XCTAssertTrue(UITestKit.scrollUntilHittable(row, in: app, attempts: 25), "the What's new row did not come into view")
        XCTAssertGreaterThanOrEqual(row.frame.height, 44 - 0.01)
        row.tap()
        XCTAssertTrue(screen(in: app).waitForExistence(timeout: 10), "the screen did not open from Settings")
        XCTAssertTrue(UITestKit.element("whats-new-line", in: app).exists)
        XCTAssertFalse(app.buttons["whats-new-close"].exists, "the pushed screen has the back button, not Got it")
    }

    /// The lines wrap at the largest text size and stay inside the window.
    @MainActor
    func testAtTheLargestTextSizeTheLinesWrapInsideTheWindow() throws {
        let app = UITestKit.launch(
            screen: "shelf",
            extraArguments: [whatsNew, reset, hidden, "0.0.1 (1)", "-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"]
        )
        XCTAssertTrue(screen(in: app).waitForExistence(timeout: 30), "What's new did not appear")
        let window = app.windows.firstMatch.frame
        let line = app.descendants(matching: .any).matching(identifier: "whats-new-line").firstMatch
        XCTAssertTrue(line.waitForExistence(timeout: 5))
        XCTAssertGreaterThanOrEqual(line.frame.minX, window.minX)
        XCTAssertLessThanOrEqual(line.frame.maxX, window.maxX)
        XCTAssertTrue(UITestKit.scrollUntilHittable(app.buttons["whats-new-close"], in: app, attempts: 25), "Got it is reachable")
    }

    /// The English text of the first line of the newest release, read from the notes file and the string catalogue.
    private func newestFirstLine() throws -> String {
        let app = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("Cupmark")
        let notes = try JSONSerialization.jsonObject(with: Data(contentsOf: app.appendingPathComponent("WhatsNew/WhatsNewNotes.json"))) as? [String: Any]
        let releases = try XCTUnwrap(notes?["releases"] as? [[String: Any]])
        // The launch has every build switch off, so a release that needs one is skipped.
        let shown = releases.filter { $0["requires"] == nil }
        let newest = try XCTUnwrap(shown.max { ($0["release"] as? Int ?? 0) < ($1["release"] as? Int ?? 0) })
        let key = try XCTUnwrap((newest["lines"] as? [String])?.first)
        let catalogue = try JSONSerialization.jsonObject(with: Data(contentsOf: app.appendingPathComponent("Localizable.xcstrings"))) as? [String: Any]
        let strings = try XCTUnwrap(catalogue?["strings"] as? [String: Any])
        let entry = try XCTUnwrap(strings[key] as? [String: Any])
        let localizations = try XCTUnwrap(entry["localizations"] as? [String: Any])
        let en = try XCTUnwrap(localizations["en"] as? [String: Any])
        let unit = try XCTUnwrap(en["stringUnit"] as? [String: Any])
        return try XCTUnwrap(unit["value"] as? String)
    }
}
