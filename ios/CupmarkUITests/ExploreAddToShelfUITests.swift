import XCTest

/// "Add to shelf" on the community page of a coffee. The `unowned` ranking holds the first fixture bean, which is on
/// the shelf, and one coffee that is not. Nothing is typed (invariant 1).
final class ExploreAddToShelfUITests: XCTestCase {
    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    /// From the title screen: the community bag, "Add to shelf", "Save": three taps. The page of that coffee then says
    /// it is on the shelf.
    @MainActor
    func testACommunityCoffeeIsAddedToTheShelfFromItsPage() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: [
            "-CupmarkUITestEntitlement", "subscribed", "-CupmarkUITestRankings", "unowned", "-CupmarkUITestCommunity", "full",
        ])
        let bags = app.buttons.matching(identifier: "home-community-bag")
        let newcomer = bags.matching(NSPredicate(format: "label CONTAINS %@", "Cupmark Test Newcomer")).firstMatch
        XCTAssertTrue(newcomer.waitForExistence(timeout: 30), "no community shelf")
        XCTAssertTrue(UITestKit.scrollUntilHittable(newcomer, in: app))
        newcomer.tap()

        let add = app.buttons["explore-bean-add"]
        XCTAssertTrue(add.waitForExistence(timeout: 15), "no Add to shelf on the community page")
        XCTAssertEqual(add.label, "Add to shelf, Cupmark Test Newcomer")
        XCTAssertGreaterThanOrEqual(add.frame.height, 44 - 0.01, "a 44 point target")
        XCTAssertTrue(UITestKit.element("explore-bean-overall", in: app).waitForExistence(timeout: 15))
        let screenshot = XCTAttachment(screenshot: app.screenshot())
        screenshot.name = "community-add"
        screenshot.lifetime = .keepAlways
        self.add(screenshot)
        add.tap()

        let save = app.buttons["shelf-entry-save"]
        XCTAssertTrue(save.waitForExistence(timeout: 15), "the bag screen did not open")
        save.tap()

        XCTAssertTrue(newcomer.waitForExistence(timeout: 15), "not back on the title screen")
        XCTAssertTrue(UITestKit.scrollUntilHittable(newcomer, in: app))
        newcomer.tap()
        XCTAssertTrue(UITestKit.element("explore-bean-on-shelf", in: app).waitForExistence(timeout: 15), "not shown as on the shelf")
        XCTAssertFalse(app.buttons["explore-bean-add"].exists, "a second bag is not offered")
    }
}
