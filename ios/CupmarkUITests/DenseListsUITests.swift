import XCTest

/// Dense browse lists (M7-T105, owner 2026-12-07): the rows of the countries, the roasters of a country, the roasters near
/// me and a roaster's coffees, counted on a screen with made-up long lists (`-CupmarkUITestCataloguePick many`). A row
/// counts when it is whole on the screen, between the navigation bar and the bottom edge. The counts are printed
/// ("ROWCOUNT ...") so the pull request can quote them; the asserts are the smallest the dense rows must reach. On an
/// iPhone 16 (393 x 852 pt) before M7-T105 the same screens showed 5 countries, 6 roasters, 3 coffees (with the roaster's
/// header above) and 5 roasters near me; the countries here have one letter each, the worst case for the letter rows.
///
/// Taps from the title screen: Browse roasters (1), a country (2), a roaster (3).
final class DenseListsUITests: XCTestCase {
    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    private let countryID = "01JD00000000000000000000K5"
    private let roasterID = "01JD00000000000000000000R5"

    /// The number of rows whose identifier is `prefix` and a 26 character id, whole on the screen below the bar.
    @MainActor
    private func visibleRows(_ prefix: String, in app: XCUIApplication) -> Int {
        let predicate = NSPredicate(format: "identifier MATCHES %@", "^" + prefix + "[0-9A-Z]{26}$")
        let window = app.windows.firstMatch.frame
        let top = app.navigationBars.firstMatch.frame.maxY
        let rows = app.descendants(matching: .any).matching(predicate).allElementsBoundByIndex
        var seen = Set<String>()
        for row in rows {
            let frame = row.frame
            if frame.minY >= top - 1 && frame.maxY <= window.maxY + 1 && frame.height > 0 {
                seen.insert(row.identifier)
            }
        }
        return seen.count
    }

    /// The smallest count for the screen at hand. The limits were set on an iPhone 16 (852 pt high); a 667 pt phone (iPhone SE)
    /// has the same bars above and below, so it shows fewer whole rows. `compact` is the limit for a window under 800 pt; the
    /// tall limit is not lowered.
    @MainActor
    private func smallest(_ tall: Int, compact: Int, in app: XCUIApplication) -> Int {
        app.windows.firstMatch.frame.height < 800 ? compact : tall
    }

    @MainActor
    private func report(_ name: String, _ count: Int) {
        print("ROWCOUNT \(name) \(count)")
    }

    @MainActor
    func testRowsOnAScreenOfTheBrowseLists() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: ["-CupmarkUITestCataloguePick", "many"])
        let browse = app.buttons["home-explore-browse"]
        XCTAssertTrue(browse.waitForExistence(timeout: 30))
        XCTAssertTrue(UITestKit.scrollUntilHittable(browse, in: app))
        browse.tap()

        let germany = app.buttons["catalogue-country-\(countryID)"]
        XCTAssertTrue(germany.waitForExistence(timeout: 15))
        // The world map stands above the rows and scrolls away with them: the rows are counted once it has gone.
        app.swipeUp()
        let countries = visibleRows("catalogue-country-", in: app)
        report("countries", countries)
        XCTAssertGreaterThanOrEqual(countries, smallest(8, compact: 7, in: app), "countries on a screen")
        app.swipeDown()
        XCTAssertTrue(UITestKit.scrollUntilHittable(germany, in: app), "Germany is back in reach")
        germany.tap()

        let roaster = app.buttons["catalogue-roaster-\(roasterID)"]
        XCTAssertTrue(roaster.waitForExistence(timeout: 15))
        let roasters = visibleRows("catalogue-roaster-", in: app)
        report("roasters", roasters)
        XCTAssertGreaterThanOrEqual(roasters, smallest(13, compact: 10, in: app), "roasters on a screen")
        roaster.tap()

        XCTAssertTrue(UITestKit.element("catalogue-browse-roaster", in: app).waitForExistence(timeout: 15))
        XCTAssertTrue(UITestKit.element("catalogue-browse-coffee-\(UITestKitIDs.pickCoffee)", in: app).waitForExistence(timeout: 15))
        let coffees = visibleRows("catalogue-browse-coffee-", in: app)
        report("coffees", coffees)
        XCTAssertGreaterThanOrEqual(coffees, smallest(6, compact: 4, in: app), "coffees on a screen, with the header of the page")
        let screenshot = XCTAttachment(screenshot: app.screenshot())
        screenshot.name = "dense-roaster-page"
        screenshot.lifetime = .keepAlways
        add(screenshot)
    }

    @MainActor
    func testRowsOnTheNearMeScreen() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: ["-CupmarkUITestNearby", "places", "-CupmarkUITestCataloguePick", "many"])
        let near = app.buttons["home-explore-near"]
        // The "New today" cards sit above Explore (M7-T102), so the row is not built until it is scrolled to.
        XCTAssertTrue(UITestKit.scrollUntilHittable(near, in: app, attempts: 25))
        near.tap()
        XCTAssertTrue(UITestKit.element("near-me-within-header", in: app).waitForExistence(timeout: 20))
        XCTAssertTrue(app.buttons["near-me-roaster-\(roasterID)"].waitForExistence(timeout: 10))
        // The CoffeeDB rows and the Apple Maps rows between them (M7-T123) are the list's rows.
        let apple = app.buttons.matching(identifier: "near-me-apple").allElementsBoundByIndex.filter { app.windows.firstMatch.frame.contains($0.frame) }.count
        let rows = visibleRows("near-me-roaster-", in: app) + apple
        report("near-me", rows)
        // 10 since M14-T72: the sort control and the filter field (with the cafés switch) take two rows at the top.
        XCTAssertGreaterThanOrEqual(rows, smallest(10, compact: 8, in: app), "roasters near me on a screen")
        let screenshot = XCTAttachment(screenshot: app.screenshot())
        screenshot.name = "dense-near-me"
        screenshot.lifetime = .keepAlways
        add(screenshot)
    }

    /// "Data by coffeeDB" on a coffee row of the roaster page has a hit area of at least 44 pt that overlaps neither capsule
    /// button nor the text beside it, at the default text size and at a large one (extra extra large).
    @MainActor
    private func checkCreditApartFromButtons(category: String?) throws {
        var extra = ["-CupmarkUITestCataloguePick", "ok"]
        if let category {
            extra += ["-UIPreferredContentSizeCategoryName", category]
        }
        let app = UITestKit.launch(screen: "shelf", extraArguments: extra)
        let browse = app.buttons["home-explore-browse"]
        XCTAssertTrue(browse.waitForExistence(timeout: 30))
        XCTAssertTrue(UITestKit.scrollUntilHittable(browse, in: app))
        browse.tap()
        let germany = app.buttons["catalogue-country-\(countryID)"]
        XCTAssertTrue(germany.waitForExistence(timeout: 15))
        germany.tap()
        let roaster = app.buttons["catalogue-roaster-\(roasterID)"]
        XCTAssertTrue(roaster.waitForExistence(timeout: 15))
        roaster.tap()
        let id = "catalogue-browse-coffee-\(UITestKitIDs.pickCoffee)"
        let text = UITestKit.element(id, in: app)
        XCTAssertTrue(text.waitForExistence(timeout: 15))
        let learn = app.buttons["\(id)-learn"]
        let add = app.buttons["\(id)-add"]
        let credit = UITestKit.element("\(id)-credit", in: app)
        XCTAssertTrue(learn.exists && add.exists && credit.exists)
        let creditFrame = credit.frame
        // A hair of tolerance: the frame is a float (43.99999999999997 for a 44 pt target).
        XCTAssertGreaterThanOrEqual(creditFrame.height, 44 - 0.01, "the credit keeps a 44 pt target")
        for (name, other) in [("Learn more", learn.frame), ("Add to shelf", add.frame), ("the name and labels", text.frame)] {
            XCTAssertFalse(creditFrame.intersects(other), "the credit \(creditFrame) overlaps \(name) \(other)")
        }
        XCTAssertFalse(learn.frame.intersects(add.frame), "the two buttons do not overlap")
    }

    @MainActor
    func testTheCreditStaysApartFromTheButtonsAtTheDefaultSize() throws {
        try checkCreditApartFromButtons(category: nil)
    }

    @MainActor
    func testTheCreditStaysApartFromTheButtonsAtALargeTextSize() throws {
        try checkCreditApartFromButtons(category: "UICTContentSizeCategoryXXL")
    }

    /// M7-T107: a roaster row keeps its credit on one line beside the name, 44 pt high, apart from the name button, at the
    /// default and at a large text size; rows keep at least 8 whole roasters on a screen.
    @MainActor
    private func checkRoasterRow(category: String?) throws {
        var extra = ["-CupmarkUITestCataloguePick", "many"]
        if let category {
            extra += ["-UIPreferredContentSizeCategoryName", category]
        }
        let app = UITestKit.launch(screen: "shelf", extraArguments: extra)
        let browse = app.buttons["home-explore-browse"]
        XCTAssertTrue(browse.waitForExistence(timeout: 30))
        XCTAssertTrue(UITestKit.scrollUntilHittable(browse, in: app))
        browse.tap()
        let germany = app.buttons["catalogue-country-\(countryID)"]
        XCTAssertTrue(germany.waitForExistence(timeout: 15))
        germany.tap()
        let id = "catalogue-roaster-\(roasterID)"
        let button = app.buttons[id]
        XCTAssertTrue(button.waitForExistence(timeout: 15))
        let credit = UITestKit.element("\(id)-credit", in: app)
        XCTAssertTrue(credit.exists)
        // 0.01 pt of slack: the height is a fraction below 44 at some scroll offsets (M14-T32, the letter row above).
        XCTAssertGreaterThanOrEqual(credit.frame.height, 44 - 0.01, "the credit keeps a 44 pt target")
        XCTAssertFalse(credit.frame.intersects(button.frame), "the credit \(credit.frame) overlaps the row button \(button.frame)")
    }

    @MainActor
    func testARoasterRowCreditStaysApartAtTheDefaultSize() throws {
        try checkRoasterRow(category: nil)
    }

    @MainActor
    func testARoasterRowCreditStaysApartAtALargeTextSize() throws {
        try checkRoasterRow(category: "UICTContentSizeCategoryXXL")
    }
}

/// The id of the made-up coffee of the fixtures.
private enum UITestKitIDs {
    static let pickCoffee = "01JD00000000000000000000P1"
}
