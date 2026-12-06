import XCTest

/// A coffee picked from CoffeeDB on the bean screens (M7-T16): the coffee's name names the bag, the roaster with its
/// city and country stands on the bag screen, and both carry the credit "Data by coffeeDB" as links that open only on
/// a tap (no link is followed here). Without a roaster in the answer (the lookup switched off) the kept name and its
/// credit stay and nothing says error. Made-up fixtures on the Debug-only store and stub API; nothing is typed.
final class CatalogueCoffeeUITests: XCTestCase {
    private let coffee = "Cupmark Test Lot"

    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    @MainActor
    private func attach(_ app: XCUIApplication, named name: String) {
        let screenshot = XCTAttachment(screenshot: app.screenshot())
        screenshot.name = name
        screenshot.lifetime = .keepAlways
        add(screenshot)
    }

    /// Opens the bag of the catalogue coffee from the shelf list.
    @MainActor
    private func openCatalogueBag(mode: String) -> XCUIApplication {
        let app = UITestKit.launch(screen: "shelf", extraArguments: ["-CupmarkUITestCatalogueCoffee", mode])
        XCTAssertTrue(UITestKit.expandBags(in: app))
        let row = app.buttons.matching(identifier: "shelf-entry-row").containing(.staticText, identifier: coffee).firstMatch
        XCTAssertTrue(UITestKit.scrollShelfRowIntoReach(row, in: app), "the bag of the catalogue coffee is in the list")
        row.tap()
        let name = UITestKit.element("shelf-entry-bean", in: app)
        XCTAssertTrue(name.waitForExistence(timeout: 15), "the bag screen did not open")
        XCTAssertEqual(name.label, coffee, "the coffee's name names the bag")
        return app
    }

    @MainActor
    private func assertTapTarget(_ identifier: String, in app: XCUIApplication) {
        let link = UITestKit.element(identifier, in: app)
        XCTAssertTrue(UITestKit.scrollUntilHittable(link, in: app, attempts: 25), "\(identifier) is not in reach")
        XCTAssertGreaterThanOrEqual(link.frame.height, 44 - 0.01, "\(identifier) is lower than 44 points")
    }

    @MainActor
    func testTheBagOfACatalogueCoffeeShowsItsRoasterAndTheCredits() throws {
        let app = openCatalogueBag(mode: "roaster")
        // The roaster is read when the bag is shown, and named under the coffee.
        let maker = UITestKit.element("bag-maker", in: app)
        XCTAssertTrue(maker.waitForExistence(timeout: 15), "the roaster is not under the name")
        XCTAssertEqual(maker.label, "Cupmark Test Roasters")

        let roaster = UITestKit.element("catalogue-roaster", in: app)
        XCTAssertTrue(UITestKit.scrollUntilHittable(roaster, in: app, attempts: 25), "the roaster is not on the bag screen")
        XCTAssertEqual(roaster.label, "Roaster, Cupmark Test Roasters, Testville")
        XCTAssertEqual(roaster.value as? String, "Germany")
        XCTAssertEqual(UITestKit.element("catalogue-coffee", in: app).label, "Coffee, \(coffee)")
        for identifier in ["catalogue-coffee-credit", "catalogue-roaster-website", "catalogue-roaster-credit"] {
            assertTapTarget(identifier, in: app)
        }
        XCTAssertEqual(UITestKit.element("catalogue-roaster-credit", in: app).label, "Data by coffeeDB")
        XCTAssertEqual(UITestKit.element("catalogue-coffee-credit", in: app).label, "Data by coffeeDB")
        XCTAssertFalse(UITestKit.element("shelf-entry-error", in: app).exists)
        attach(app, named: "bag-catalogue-roaster")
    }

    @MainActor
    func testWithoutARoasterTheBagKeepsTheNameAndItsCreditWithoutAnError() throws {
        let app = openCatalogueBag(mode: "no-roaster")
        assertTapTarget("catalogue-coffee-credit", in: app)
        XCTAssertFalse(UITestKit.element("catalogue-roaster", in: app).exists, "no roaster without one in the answer")
        XCTAssertFalse(UITestKit.element("catalogue-roaster-credit", in: app).exists)
        XCTAssertFalse(UITestKit.element("bag-maker", in: app).exists)
        XCTAssertFalse(UITestKit.element("shelf-entry-error", in: app).exists, "no error")
        attach(app, named: "bag-catalogue-no-roaster")
    }

    @MainActor
    func testTheBeanDetailShowsTheRoasterAndNoOpenFoodFactsText() throws {
        let app = UITestKit.launch(screen: "bean-detail", extraArguments: ["-CupmarkUITestCatalogueCoffee", "roaster"])
        let roaster = UITestKit.element("catalogue-roaster", in: app)
        XCTAssertTrue(roaster.waitForExistence(timeout: 30), "the bean detail shows no roaster")
        XCTAssertEqual(roaster.label, "Roaster, Cupmark Test Roasters, Testville")
        assertTapTarget("catalogue-roaster-credit", in: app)
        XCTAssertFalse(app.staticTexts["Cupmark Test Blend"].exists, "no Open Food Facts text")
    }
}
