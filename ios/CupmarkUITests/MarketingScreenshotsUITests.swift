import XCTest

/// Marketing screenshots (not a test of behaviour). Skipped unless `CUPMARK_MARKETING_SHOTS=1`, so the smoke set,
/// the full suite and the nightly run are unaffected. Run through `scripts/marketing/take-screenshots.sh`, which passes
/// the variables with the `TEST_RUNNER_` prefix. Every shot is attached to the result and, when `CUPMARK_SHOTS_DIR` is set,
/// written there as a PNG. The data is the app's own made-up test data (Settings > Test data, ADR 0091), added through
/// the screens; nothing is typed (invariant 1), no note is involved; with `CUPMARK_MARKETING_BAGS_DIR` the test bags get made-up names and front photos
/// (`MarketingBags`, Debug only).
final class MarketingScreenshotsUITests: XCTestCase {
    override func setUpWithError() throws {
        continueAfterFailure = false
        try XCTSkipUnless(ProcessInfo.processInfo.environment["CUPMARK_MARKETING_SHOTS"] == "1", "marketing screenshots are taken on request only")
    }

    // MARK: Helpers

    @MainActor
    private func launch(language: String) -> XCUIApplication {
        let app = XCUIApplication()
        let locale = language == "de" ? "de_DE" : "en_US"
        app.launchArguments = [
            UITestKit.screenArgument, "shelf", "-CupmarkUITestEmptyShelf",
            "-CupmarkUITestEntitlement", "subscribed", "-CupmarkUITestRankings", "ok", "-CupmarkUITestCommunity", "ok",
            UITestKit.noAnimationsArgument, "-CupmarkNoParticles",            "-AppleLanguages", "(\(language))", "-AppleLocale", locale,
        ]
        // Made-up bags with names and front photos (ADR 0091 addendum 2026-12-14), when the script names their folder.
        if let bags = ProcessInfo.processInfo.environment["CUPMARK_MARKETING_BAGS_DIR"], !bags.isEmpty {
            app.launchArguments += ["-CupmarkMarketingBags", bags]
        }
        app.launch()
        return app
    }

    /// Settings > Test data > Add test bags and brews, then back to the title screen.
    @MainActor
    private func addTestData(_ app: XCUIApplication) {
        let gear = app.buttons["shelf-settings"]
        XCTAssertTrue(gear.waitForExistence(timeout: 30), "the shelf did not appear")
        gear.tap()
        let row = UITestKit.element("settings-test-data", in: app)
        XCTAssertTrue(UITestKit.element("settings-heading-your-data", in: app).waitForExistence(timeout: 30))
        XCTAssertTrue(UITestKit.scrollToMiddle(row, in: app, attempts: 25))
        row.tap()
        let add = UITestKit.element("test-data-add", in: app)
        XCTAssertTrue(add.waitForExistence(timeout: 10))
        add.tap()
        XCTAssertTrue(UITestKit.element("test-data-result", in: app).waitForExistence(timeout: 10))
        // Back twice: the Test data screen, then Settings.
        for _ in 0..<2 {
            app.navigationBars.buttons.firstMatch.tap()
        }
        XCTAssertTrue(app.buttons["shelf-scan"].waitForExistence(timeout: 15))
    }

    private func shotsDirectory() -> URL? {
        guard let path = ProcessInfo.processInfo.environment["CUPMARK_SHOTS_DIR"], !path.isEmpty else {
            return nil
        }
        let url = URL(fileURLWithPath: path, isDirectory: true)
        try? FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
        return url
    }

    /// Waits until the screen has settled (positive sign: three looks of the screen in a row are the same picture; at
    /// most `settle` seconds, as the pause was), then takes the picture of the whole screen.
    @MainActor
    private func capture(_ name: String, settle: TimeInterval = 1.5) {
        UITestKit.waitUntilSettled(timeout: settle) { XCUIScreen.main.screenshot().pngRepresentation }
        let shot = XCUIScreen.main.screenshot()
        let attachment = XCTAttachment(screenshot: shot)
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
        if let directory = shotsDirectory() {
            try? shot.pngRepresentation.write(to: directory.appendingPathComponent("\(name).png"))
        }
    }

    @MainActor
    private func firstBagTile(_ app: XCUIApplication) -> XCUIElement {
        let tiles = app.buttons.matching(identifier: "home-bag-tile")
        XCTAssertTrue(tiles.firstMatch.waitForExistence(timeout: 30), "no bag tile")
        return tiles.allElementsBoundByIndex.sorted { $0.frame.minX < $1.frame.minX }[0]
    }

    @MainActor
    private func openBrewForm(_ app: XCUIApplication) {
        let tile = firstBagTile(app)
        XCTAssertTrue(UITestKit.scrollUntilHittable(tile, in: app))
        XCTAssertTrue(UITestKit.openBag(fromTile: tile, in: app))
        let brew = UITestKit.element("shelf-entry-brew", in: app)
        XCTAssertTrue(UITestKit.scrollUntilHittable(brew, in: app))
        brew.tap()
        XCTAssertTrue(app.buttons["brew-save"].waitForExistence(timeout: 15), "the brew form did not open")
    }

    // MARK: Shots

    /// Title screen, bag, Add Brew form, number sheet (English only) and the rating, in `language`.
    @MainActor
    private func mainFlow(language: String) {
        let app = launch(language: language)
        addTestData(app)
        // The bags' looks are made from their photos after the test data is added.
        capture("01-shelf-\(language)", settle: 5)

        let tile = firstBagTile(app)
        XCTAssertTrue(UITestKit.scrollUntilHittable(tile, in: app))
        XCTAssertTrue(UITestKit.openBag(fromTile: tile, in: app))
        capture("05-bag-\(language)")

        let brew = UITestKit.element("shelf-entry-brew", in: app)
        XCTAssertTrue(UITestKit.scrollUntilHittable(brew, in: app))
        brew.tap()
        let save = app.buttons["brew-save"]
        XCTAssertTrue(save.waitForExistence(timeout: 15))
        capture("02-add-brew-\(language)")

        if language == "en" {
            let dose = app.steppers["brew-dose"]
            if UITestKit.scrollUntilHittable(dose, in: app) {
                dose.coordinate(withNormalizedOffset: CGVector(dx: 0.3, dy: 0.5)).tap()
                if app.staticTexts["brew-number-value"].waitForExistence(timeout: 10) {
                    capture("03-number-sheet-en")
                    app.buttons["brew-number-done"].tap()
                }
            }
        }

        save.tap()
        XCTAssertTrue(app.buttons["rating-save-pill"].waitForExistence(timeout: 15), "the rating did not open")
        UITestKit.scoreOverall(in: app)
        capture("04-rating-\(language)")
    }

    @MainActor
    func testEnglishMainFlow() throws {
        mainFlow(language: "en")
    }

    @MainActor
    func testGermanMainFlow() throws {
        mainFlow(language: "de")
    }

    /// "Your week" (the statistics) and Explore, which the title screen's two cards open.
    @MainActor
    func testEnglishStatisticsAndExplore() throws {
        let app = launch(language: "en")
        addTestData(app)

        let week = app.buttons["home-your-week"]
        XCTAssertTrue(UITestKit.scrollUntilHittable(week, in: app))
        week.tap()
        capture("06-statistics-en", settle: 3)
        app.navigationBars.buttons.firstMatch.tap()

        let explore = app.buttons["home-explore-community"]
        XCTAssertTrue(UITestKit.scrollUntilHittable(explore, in: app))
        explore.tap()
        XCTAssertTrue(UITestKit.element("explore-rank-row", in: app).waitForExistence(timeout: 15), "Explore did not open")
        capture("07-explore-en", settle: 2)
    }
}
