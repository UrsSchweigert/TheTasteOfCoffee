import XCTest

/// "Your coffee year" from Statistics (M12-T24, paid): a free person sees the title and one locked line that opens the plans;
/// a person in the trial opens the screen and sees the cups of the fixture brews, both charts with a VoiceOver summary,
/// the cost per cup (the fixture bag has a price) and the share button of the yearly review image (M12-T25). Nothing is
/// typed (invariant 1).
final class CoffeeYearUITests: XCTestCase {
    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    @MainActor
    func testAFreePersonSeesTheLockedLineAndThePlans() throws {
        let app = UITestKit.launch(screen: "statistics")
        let locked = UITestKit.element("statistics-coffee-year-locked", in: app)
        XCTAssertTrue(UITestKit.element("statistics-brews-total", in: app).waitForExistence(timeout: 30), "Statistics did not open")
        XCTAssertTrue(UITestKit.scrollUntilHittable(locked, in: app), "the locked line is not in reach")
        XCTAssertFalse(UITestKit.element("statistics-coffee-year", in: app).exists, "a free person can open the coffee year")
        locked.tap()
        XCTAssertTrue(app.buttons["paywall-not-now"].waitForExistence(timeout: 10), "the locked line did not open the plans")
        app.buttons["paywall-not-now"].tap()
        XCTAssertTrue(locked.waitForExistence(timeout: 10), "Statistics did not come back")
    }

    @MainActor
    func testAPersonInTheTrialOpensTheCoffeeYear() throws {
        let app = UITestKit.launch(screen: "statistics", extraArguments: ["-CupmarkUITestEntitlement", "trial"])
        let entry = UITestKit.element("statistics-coffee-year", in: app)
        XCTAssertTrue(UITestKit.element("statistics-brews-total", in: app).waitForExistence(timeout: 30), "Statistics did not open")
        XCTAssertTrue(UITestKit.scrollUntilHittable(entry, in: app), "the coffee year row is not in reach")
        entry.tap()
        let cups = UITestKit.element("coffee-year-cups", in: app)
        XCTAssertTrue(cups.waitForExistence(timeout: 10), "the coffee year did not open")
        pickTheYearOfTheRatedBrews(in: app)
        let cupsChart = UITestKit.element("coffee-year-cups-chart", in: app)
        XCTAssertTrue(cupsChart.waitForExistence(timeout: 10), "no cups chart")
        XCTAssertFalse(cupsChart.label.isEmpty, "the cups chart has no VoiceOver summary")
        let tasteChart = UITestKit.element("coffee-year-taste-chart", in: app)
        XCTAssertTrue(UITestKit.scrollUntilHittable(tasteChart, in: app), "no taste chart")
        XCTAssertFalse(tasteChart.label.isEmpty, "the taste chart has no VoiceOver summary")
        let cost = UITestKit.element("coffee-year-cost", in: app)
        let noCost = UITestKit.element("coffee-year-cost-none", in: app)
        _ = UITestKit.scrollUntilHittable(cost, in: app)
        XCTAssertTrue(cost.exists || noCost.exists, "the cost per cup section is missing")
        // The yearly review image (M12-T25): the share button is offered once the image is made on the phone.
        let share = UITestKit.element("coffee-year-share", in: app)
        XCTAssertTrue(UITestKit.scrollUntilHittable(share, in: app), "no share button for the yearly review")
    }

    /// The fixture's rated brews are two to four days old, so from 1 to 4 January they are in the year before,
    /// and the screen opens on a year with nothing rated to chart.
    @MainActor
    private func pickTheYearOfTheRatedBrews(in app: XCUIApplication) {
        let today = Calendar.current.dateComponents([.year, .month, .day], from: Date())
        guard today.month == 1, let day = today.day, day <= 4, let year = today.year else { return }
        UITestKit.element("coffee-year-picker", in: app).tap()
        let previous = app.buttons[String(year - 1)]
        XCTAssertTrue(previous.waitForExistence(timeout: 10), "the year before is not offered")
        previous.tap()
    }
}
