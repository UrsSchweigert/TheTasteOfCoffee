import XCTest

/// Regression (M14-T56): a CoffeeDB roaster opened from the title screen's nearby strip, and one of its coffees tapped,
/// must open the coffee's page at once. The build of M14-T48 to M14-T55 froze here (the watchdog ended the app), with the
/// roaster's long list of coffees behind the Home screen. The launch uses the made-up long lists (`many`) and the
/// fixture's Potsdam roaster, so nothing is typed and nothing is sent.
final class RoasterCoffeeOpenUITests: XCTestCase {
    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    @MainActor
    private func firstElement(prefix: String, suffix: String, in app: XCUIApplication) -> XCUIElement {
        let predicate = NSPredicate(format: "identifier BEGINSWITH %@ AND identifier ENDSWITH %@", prefix, suffix)
        return app.descendants(matching: .any).matching(predicate).firstMatch
    }

    @MainActor
    func testTappingACoffeeOfANearbyRoasterOpensItsPageAtOnce() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: ["-CupmarkUITestNearby", "mixed", "-CupmarkUITestCataloguePick", "many", "-CupmarkUITestLongRoaster", "-CupmarkUITestEntitlement", "subscribed", "-CupmarkUITestRankings", "many"])
        // The strip's CoffeeDB tile (the roaster of the fixture's Potsdam place).
        let roaster = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH %@ AND NOT (identifier ENDSWITH %@)", "nearby-roaster-", "-credit")).firstMatch
        XCTAssertTrue(UITestKit.scrollUntilHittable(roaster, in: app, attempts: 25), "the roaster tile of the strip is on screen")
        roaster.tap()
        // The roaster's page: its long list of coffees.
        // The coffee's "learn" button opens its page (the row's own identifier is a container).
        let coffee = firstElement(prefix: "catalogue-browse-coffee-", suffix: "-learn", in: app)
        XCTAssertTrue(coffee.waitForExistence(timeout: 20), "the roaster's coffees are listed")
        coffee.tap()
        // The coffee's page opens; a freeze here would end the app before this answer.
        XCTAssertTrue(UITestKit.element("catalogue-coffee-page-name", in: app).waitForExistence(timeout: 20), "the coffee's page opens")
    }
}
