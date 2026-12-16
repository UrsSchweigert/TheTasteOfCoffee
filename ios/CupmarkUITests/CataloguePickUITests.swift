import XCTest

/// The pick flow of a bag without a barcode (M7-T27, ADR 0067): "No barcode? Pick the roaster" beside "Describe the
/// coffee instead", then the country, the roaster and the coffee, then the one confirm screen of the add flow
/// (M2-T101). The stub API answers made-up countries, roasters and coffees (`-CupmarkUITestCataloguePick`); nothing
/// reaches CoffeeDB or any network, and nothing is typed (invariant 1).
///
/// Taps from the scanner: the entry (1), a country (2), a roaster (3), a coffee (4), "Add to Shelf" (5); with the
/// shelf's "+" that opens the scanner, 6 taps and 5 screens (scanner, countries, roasters, coffees, confirm).
final class CataloguePickUITests: XCTestCase {
    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    @MainActor
    private func element(_ identifier: String, in app: XCUIApplication) -> XCUIElement {
        app.descendants(matching: .any).matching(identifier: identifier).firstMatch
    }

    private let pickCountry = "01JD00000000000000000000K5"
    private let pickRoaster = "01JD00000000000000000000R5"
    private let secondRoaster = "01JD00000000000000000000R6"
    private let pickCoffee = "01JD00000000000000000000P1"
    private let oldCoffee = "01JD00000000000000000000P2"

    /// The whole flow: country, roaster (whose list reads its second page only when scrolled to), coffee, then the
    /// confirm screen with the coffee's name, its roaster, the credits and the prefilled picks; one tap saves the bag.
    @MainActor
    func testABagWithoutABarcodeIsPickedByCountryRoasterAndCoffee() throws {
        let app = UITestKit.launch(screen: "scanner-fallback", extraArguments: ["-CupmarkUITestCataloguePick", "ok"])
        XCTAssertTrue(app.buttons["scanner-pick-list"].waitForExistence(timeout: 30), "the scanner did not appear")
        let entry = app.buttons["scanner-pick-roaster"]
        XCTAssertTrue(entry.waitForExistence(timeout: 15), "the pick entry is offered once the server answered ok")
        XCTAssertEqual(entry.label, "No barcode? Pick the roaster")
        // The primary pill (M14-T9): above "Describe the coffee instead", under the title "Add a bag".
        XCTAssertTrue(app.navigationBars["Add a bag"].exists, "the scanner is titled as the home tile")
        XCTAssertLessThan(entry.frame.minY, app.buttons["scanner-pick-list"].frame.minY, "the pick flow comes before describing")
        XCTAssertGreaterThanOrEqual(entry.frame.height, 44)
        entry.tap()

        // The countries, named and sorted for the app's language: Germany before Kenya.
        let germany = app.buttons["catalogue-country-\(pickCountry)"]
        XCTAssertTrue(germany.waitForExistence(timeout: 15), "the country list did not appear")
        let kenya = app.buttons["catalogue-country-01JD00000000000000000000K6"]
        XCTAssertTrue(kenya.exists)
        XCTAssertLessThan(germany.frame.minY, kenya.frame.minY, "A to Z for the locale")
        XCTAssertTrue(germany.label.contains("Germany"))
        germany.tap()

        // The roasters in the server's order, with a credit each; the second page comes as the list is scrolled.
        let roaster = app.buttons["catalogue-roaster-\(pickRoaster)"]
        XCTAssertTrue(roaster.waitForExistence(timeout: 15), "the roaster list did not appear")
        XCTAssertTrue(element("catalogue-roaster-\(pickRoaster)-credit", in: app).exists, "each roaster carries Data by coffeeDB")
        XCTAssertTrue(UITestKit.scrollToMiddle(app.buttons["catalogue-roaster-\(secondRoaster)"], in: app), "the next page was read on scrolling")
        XCTAssertTrue(UITestKit.scrollToMiddle(roaster, in: app), "back to the first roaster")
        roaster.tap()

        // The coffees: only offered ones are listed (contract 0.24.0), without any "no longer offered" tag.
        let coffee = app.buttons["catalogue-coffee-\(pickCoffee)"]
        XCTAssertTrue(coffee.waitForExistence(timeout: 15), "the coffee list did not appear")
        XCTAssertFalse(app.buttons["catalogue-coffee-\(oldCoffee)"].exists, "a coffee no longer offered is not listed")
        XCTAssertFalse(app.staticTexts["No longer offered"].exists, "no tag")
        XCTAssertTrue(element("catalogue-coffee-\(pickCoffee)-credit", in: app).exists, "each coffee carries Data by coffeeDB")
        XCTAssertTrue(element("catalogue-picture", in: app).waitForExistence(timeout: 20), "the coffee's picture on its row (M7-T94)")
        coffee.tap()

        // The one confirm screen: the name, the roaster and the credits, the picks prefilled.
        let save = app.buttons["catalogue-confirm-save"]
        XCTAssertTrue(save.waitForExistence(timeout: 15), "the confirm screen did not follow the coffee")
        XCTAssertEqual(element("catalogue-confirm-name", in: app).label, "Cupmark Pick Lot")
        XCTAssertTrue(element("catalogue-confirm-picture", in: app).waitForExistence(timeout: 20), "the coffee's picture at the top (M7-T94)")
        XCTAssertTrue(element("catalogue-roaster", in: app).exists, "the roaster is named")
        XCTAssertTrue(element("catalogue-coffee-credit", in: app).exists, "the coffee's credit")
        XCTAssertTrue(element("catalogue-roaster-credit", in: app).exists, "the roaster's credit")
        let origin = app.buttons["catalogue-confirm-origin"]
        XCTAssertTrue(UITestKit.scrollToMiddle(origin, in: app), "the origin row of Details")
        XCTAssertNotEqual(origin.value as? String, "Not set", "the origin is prefilled from the coffee")
        XCTAssertFalse(app.textFields.firstMatch.exists, "nothing is typed")
        let screenshot = XCTAttachment(screenshot: app.screenshot())
        screenshot.name = "catalogue-confirm"
        screenshot.lifetime = .keepAlways
        add(screenshot)

        XCTAssertTrue(save.isHittable || UITestKit.scrollUntilHittable(save, in: app), "Add to Shelf is reachable")
        save.tap()
        XCTAssertTrue(element("ui-test-flow-saved", in: app).waitForExistence(timeout: 30), "the bag was not saved by the one tap")
        XCTAssertFalse(app.buttons["shelf-entry-save"].exists, "no second add-bag screen")
    }

    /// From the home screen (M14-T9): "Add a bag" (1), "No barcode? Pick the roaster" (2), a country (3), a roaster (4),
    /// a coffee (5), "Add to Shelf" (6): the 6 taps of the flow as before, on the visible primary pill.
    @MainActor
    func testFromTheHomeTileABagWithoutABarcodeTakesSixTaps() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: ["-CupmarkUITestCataloguePick", "ok"])
        let tile = app.buttons["shelf-scan"]
        XCTAssertTrue(tile.waitForExistence(timeout: 30), "the home screen")
        XCTAssertEqual(tile.label, "Add a bag")
        var taps = 0
        tile.tap()
        taps += 1
        let entry = app.buttons["scanner-pick-roaster"]
        XCTAssertTrue(entry.waitForExistence(timeout: 30), "the pick entry under the camera")
        XCTAssertLessThan(entry.frame.minY, app.buttons["scanner-pick-list"].frame.minY, "the primary pill comes first")
        entry.tap()
        taps += 1
        let germany = app.buttons["catalogue-country-\(pickCountry)"]
        XCTAssertTrue(germany.waitForExistence(timeout: 15), "the country list")
        germany.tap()
        taps += 1
        let roaster = app.buttons["catalogue-roaster-\(pickRoaster)"]
        XCTAssertTrue(roaster.waitForExistence(timeout: 15), "the roaster list")
        roaster.tap()
        taps += 1
        let coffee = app.buttons["catalogue-coffee-\(pickCoffee)"]
        XCTAssertTrue(coffee.waitForExistence(timeout: 15), "the coffee list")
        coffee.tap()
        taps += 1
        let save = app.buttons["catalogue-confirm-save"]
        XCTAssertTrue(save.waitForExistence(timeout: 15), "the confirm screen")
        XCTAssertTrue(save.isHittable || UITestKit.scrollUntilHittable(save, in: app), "Add to Shelf is reachable")
        save.tap()
        taps += 1
        XCTAssertEqual(taps, 6, "Add a bag, the pick entry, country, roaster, coffee, Add to Shelf")
        // Back on the home screen, with the new bag on the shelf.
        XCTAssertTrue(tile.waitForExistence(timeout: 30), "the flow closed to the home screen")
        XCTAssertFalse(app.buttons["catalogue-confirm-save"].exists)
        XCTAssertFalse(app.textFields.firstMatch.exists, "nothing is typed")
    }

    /// The lookup switched off (`not_available`): no pick entry, and describing works as before.
    @MainActor
    func testThePickEntryIsNotOfferedWhileTheLookupIsOff() throws {
        let app = UITestKit.launch(screen: "scanner-fallback", extraArguments: ["-CupmarkUITestCataloguePick", "off", "-CupmarkUITestBeanCreated", UITestKit.trafficArgument])
        let describe = app.buttons["scanner-pick-list"]
        XCTAssertTrue(describe.waitForExistence(timeout: 30), "the scanner did not appear")
        // Positive sign: the stub answered the check of the lookup (the list of countries), "not available"; the entry stays away.
        XCTAssertTrue(UITestKit.waitForStubAnswers(paths: ["/roaster_countries": 1], in: app), "the check of the lookup was not answered")
        XCTAssertFalse(app.buttons["scanner-pick-roaster"].exists, "no pick entry while the lookup is off")
        describe.tap()
        XCTAssertTrue(app.buttons["bean-entry-save"].waitForExistence(timeout: 30), "the describe screen did not appear")
    }

    /// A roaster with no offered coffee says so in one sentence and still offers "Describe the coffee instead".
    @MainActor
    func testARoasterWithNoOfferedCoffeeSaysSoAndOffersDescribing() throws {
        let app = UITestKit.launch(screen: "scanner-fallback", extraArguments: ["-CupmarkUITestCataloguePick", "ok"])
        let entry = app.buttons["scanner-pick-roaster"]
        XCTAssertTrue(entry.waitForExistence(timeout: 30), "the pick entry")
        entry.tap()
        let germany = app.buttons["catalogue-country-\(pickCountry)"]
        XCTAssertTrue(germany.waitForExistence(timeout: 15))
        germany.tap()
        let second = app.buttons["catalogue-roaster-\(secondRoaster)"]
        XCTAssertTrue(UITestKit.scrollToMiddle(second, in: app), "the second page was read on scrolling")
        second.tap()
        let empty = element("catalogue-pick-empty", in: app)
        XCTAssertTrue(empty.waitForExistence(timeout: 15), "the empty list says so")
        XCTAssertEqual(empty.label, "This roaster offers no coffees at CoffeeDB right now.")
        XCTAssertTrue(app.buttons["catalogue-pick-describe"].exists, "Describe the coffee instead stays")
    }
}
