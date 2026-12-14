import XCTest

/// "Rate Mokiva" in Settings and the A to Z rail and recents of the roaster and coffee lists (M4-T58, M14-T32 a). The
/// App Store page is opened through a fake opener of the UI-test build (nothing leaves the app), the lists are the stub
/// API's made-up ones, and nothing is typed (invariant 1).
///
/// Taps: Settings, then the Rate row (1 tap). Finding a roaster far down a long list: Browse roasters (1), a country (2),
/// a rail letter (3), the roaster (4); before the rail the same took a long scroll.
final class RateAndRailUITests: XCTestCase {
    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    private let pickCountry = "01JD00000000000000000000K5"
    private let pickCoffee = "01JD00000000000000000000P1"
    private let pickRoaster = "01JD00000000000000000000R5"

    /// With an App Store id the row is in About, is 44 points or more and opens the write-review page.
    @MainActor
    func testSettingsHasARateRowThatOpensTheWriteReviewPage() throws {
        let app = UITestKit.launch(screen: "settings", extraArguments: ["-CupmarkUITestAppStoreID"])
        XCTAssertTrue(UITestKit.element("settings-heading-your-data", in: app).waitForExistence(timeout: 30), "Settings")
        let row = UITestKit.element("settings-rate-app", in: app)
        XCTAssertTrue(UITestKit.scrollUntilHittable(row, in: app, attempts: 25), "the rate row")
        XCTAssertTrue(row.label.contains("Rate Mokiva"), row.label)
        XCTAssertGreaterThanOrEqual(row.frame.height, 44)
        row.tap()
        let opened = UITestKit.element("ui-test-opened-url", in: app)
        XCTAssertTrue(opened.waitForExistence(timeout: 10), "the fake opener took the address")
        XCTAssertTrue(opened.label.contains("action=write-review"), opened.label)
        XCTAssertTrue(opened.label.hasPrefix("https://apps.apple.com/app/id"), opened.label)
    }

    /// Without an App Store id (the build settings today) the row is not shown.
    @MainActor
    func testWithoutAnAppStoreIDThereIsNoRateRow() throws {
        let app = UITestKit.launch(screen: "settings")
        XCTAssertTrue(UITestKit.element("settings-heading-your-data", in: app).waitForExistence(timeout: 30), "Settings")
        let sources = UITestKit.element("settings-sources", in: app)
        XCTAssertTrue(UITestKit.scrollUntilHittable(sources, in: app, attempts: 25), "a row of About")
        XCTAssertFalse(UITestKit.element("settings-rate-app", in: app).exists)
    }

    /// A long roaster list has the rail; a tap on its last letter brings that section into view.
    @MainActor
    func testTheRoasterRailJumpsToALetter() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: ["-CupmarkUITestCataloguePick", "many", "-CupmarkUITestLetterRoasters"])
        let browse = app.buttons["home-explore-browse"]
        XCTAssertTrue(browse.waitForExistence(timeout: 30))
        XCTAssertTrue(UITestKit.scrollUntilHittable(browse, in: app))
        browse.tap()
        let germany = app.buttons["catalogue-country-\(pickCountry)"]
        XCTAssertTrue(germany.waitForExistence(timeout: 15))
        germany.tap()

        let rail = UITestKit.element("catalogue-index", in: app)
        XCTAssertTrue(rail.waitForExistence(timeout: 15), "a long list has the rail")
        XCTAssertEqual(rail.label, "A to Z index")
        let last = app.buttons["catalogue-roaster-01JD0000000000000000000R91"]
        XCTAssertFalse(last.isHittable, "the Z roaster is far down the list")
        let letter = app.buttons["catalogue-index-Z"]
        XCTAssertTrue(letter.exists)
        letter.tap()
        XCTAssertTrue(last.waitForExistence(timeout: 10))
        XCTAssertTrue(last.isHittable, "the rail letter scrolled to the Z section")
        XCTAssertFalse(app.textFields.firstMatch.exists, "nothing is typed")
    }

    /// The A to Z screen lists no interactive node without a label (M19-T16): every button has one, and the letter
    /// rows are headings with their letter.
    @MainActor
    func testTheRoasterListHasNoUnlabeledButton() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: ["-CupmarkUITestCataloguePick", "many", "-CupmarkUITestLetterRoasters"])
        let browse = app.buttons["home-explore-browse"]
        XCTAssertTrue(browse.waitForExistence(timeout: 30))
        XCTAssertTrue(UITestKit.scrollUntilHittable(browse, in: app))
        browse.tap()
        let germany = app.buttons["catalogue-country-\(pickCountry)"]
        XCTAssertTrue(germany.waitForExistence(timeout: 15))
        // The country A to Z list, then the roaster list.
        assertEveryButtonHasALabel(in: app, screen: "countries")
        germany.tap()
        XCTAssertTrue(UITestKit.element("catalogue-index", in: app).waitForExistence(timeout: 15), "a long list has the rail")
        assertEveryButtonHasALabel(in: app, screen: "roasters")
        XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label == 'A'")).firstMatch.exists, "a letter row is read as its letter")
    }

    /// VoiceOver reads the label, not the identifier.
    @MainActor
    private func assertEveryButtonHasALabel(in app: XCUIApplication, screen: String) {
        let unlabeled = app.buttons.allElementsBoundByIndex.filter { button in button.exists && button.label.isEmpty }
        XCTAssertTrue(unlabeled.isEmpty, "\(screen): buttons without a label: \(unlabeled.map(\.debugDescription))")
    }

    /// A short roaster list (the plain stub) has no rail and no letter rows.
    @MainActor
    func testAShortRoasterListHasNoRail() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: ["-CupmarkUITestCataloguePick", "ok"])
        let browse = app.buttons["home-explore-browse"]
        XCTAssertTrue(browse.waitForExistence(timeout: 30))
        XCTAssertTrue(UITestKit.scrollUntilHittable(browse, in: app))
        browse.tap()
        let germany = app.buttons["catalogue-country-\(pickCountry)"]
        XCTAssertTrue(germany.waitForExistence(timeout: 15))
        germany.tap()
        XCTAssertTrue(app.buttons["catalogue-roaster-\(pickRoaster)"].waitForExistence(timeout: 15))
        XCTAssertFalse(UITestKit.element("catalogue-index", in: app).exists)
    }

    /// A roaster's coffee list has no Recent section until a coffee was used for a bag.
    @MainActor
    func testWithoutAUsedCoffeeThereIsNoRecentSection() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: ["-CupmarkUITestCataloguePick", "ok"])
        openCoffeeList(in: app)
        XCTAssertTrue(app.buttons["catalogue-coffee-\(pickCoffee)"].waitForExistence(timeout: 15))
        XCTAssertFalse(UITestKit.element("catalogue-coffee-recent-heading", in: app).exists, "no use yet, no Recent section")
        XCTAssertFalse(app.buttons["catalogue-coffee-recent-\(pickCoffee)"].exists)
    }

    /// A coffee used for a bag shows at the top of its roaster's list, as a "Recent" entry above the A to Z rows.
    @MainActor
    func testACoffeeUsedForABagIsRecentInItsRoastersList() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: ["-CupmarkUITestCataloguePick", "ok", "-CupmarkUITestRecentCoffee"])
        openCoffeeList(in: app)
        XCTAssertTrue(UITestKit.element("catalogue-coffee-recent-heading", in: app).waitForExistence(timeout: 15), "the Recent section")
        let recent = app.buttons["catalogue-coffee-recent-\(pickCoffee)"]
        XCTAssertTrue(recent.exists, "the coffee is at the top")
        XCTAssertGreaterThanOrEqual(recent.frame.height, 44 - 0.01)
        let listed = app.buttons["catalogue-coffee-\(pickCoffee)"]
        XCTAssertTrue(listed.exists, "the list itself is unchanged")
        XCTAssertLessThan(recent.frame.minY, listed.frame.minY)
        XCTAssertFalse(app.textFields.firstMatch.exists, "nothing is typed")
        // A recent entry opens the coffee as the list's own row does (the same `choose`). The seeded bag already holds this
        // coffee, so the destination is the bag screen of the stored bean (M2-T101), not the confirm screen of a new bean.
        recent.tap()
        XCTAssertTrue(app.buttons["shelf-entry-save"].waitForExistence(timeout: 15), "the bag screen of the stored bean")
        XCTAssertFalse(app.buttons["catalogue-confirm-save"].exists)
    }

    /// Home, "Add a bag", the pick entry, a country and a roaster: the coffee list.
    @MainActor
    private func openCoffeeList(in app: XCUIApplication) {
        let tile = app.buttons["shelf-scan"]
        XCTAssertTrue(tile.waitForExistence(timeout: 30))
        tile.tap()
        let entry = app.buttons["scanner-pick-roaster"]
        XCTAssertTrue(entry.waitForExistence(timeout: 30))
        entry.tap()
        let germany = app.buttons["catalogue-country-\(pickCountry)"]
        XCTAssertTrue(germany.waitForExistence(timeout: 15))
        germany.tap()
        let roaster = app.buttons["catalogue-roaster-\(pickRoaster)"]
        XCTAssertTrue(roaster.waitForExistence(timeout: 15))
        roaster.tap()
    }
}
