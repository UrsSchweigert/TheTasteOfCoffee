import XCTest

/// The Explore section of the title screen (M7-T85, ADR 0070 point 2): a header and card rows between the nearby
/// strips and "Your bags", and no Explore row in Settings any more. The stub API answers the made-up countries
/// (`-CupmarkUITestCataloguePick ok`); nothing is typed (invariant 1).
final class ExploreSectionUITests: XCTestCase {
    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    @MainActor
    private func element(_ identifier: String, in app: XCUIApplication) -> XCUIElement {
        UITestKit.element(identifier, in: app)
    }

    /// With the lookup on, the section shows "Browse roasters" and the community row, above "Your bags"; Settings has
    /// Statistics first and no Explore row.
    @MainActor
    func testTheTitleScreenHasExploreAndSettingsDoesNot() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: ["-CupmarkUITestCataloguePick", "ok"])
        let header = element("home-explore-header", in: app)
        XCTAssertTrue(UITestKit.scrollUntilHittable(header, in: app), "no Explore header on the title screen")
        let browse = app.buttons["home-explore-browse"]
        XCTAssertTrue(browse.waitForExistence(timeout: 15), "Browse roasters shows once the lookup answered ok")
        let community = app.buttons["home-explore-community"]
        XCTAssertTrue(community.exists, "the community row is always there")
        XCTAssertGreaterThanOrEqual(browse.frame.height, 44, "a 44 point target")
        XCTAssertGreaterThanOrEqual(community.frame.height, 44, "a 44 point target")
        XCTAssertLessThan(header.frame.minY, browse.frame.minY, "the header is above its rows")
        XCTAssertLessThan(browse.frame.minY, community.frame.minY, "Browse roasters before the community row")
        let bags = element("shelf-bags-header", in: app)
        XCTAssertTrue(UITestKit.scrollUntilHittable(bags, in: app), "Your bags")
        XCTAssertTrue(community.exists, "the community row is still in the tree beside Your bags")
        XCTAssertLessThan(community.frame.minY, bags.frame.minY, "Explore sits above Your bags")

        UITestKit.scrollToTop(app, until: app.buttons["shelf-scan"])
        let gear = app.buttons["shelf-settings"]
        XCTAssertTrue(gear.waitForExistence(timeout: 10))
        gear.tap()
        XCTAssertTrue(app.buttons["shelf-statistics"].waitForExistence(timeout: 15), "Statistics stays in Settings")
        XCTAssertFalse(element("settings-explore", in: app).exists, "Explore left Settings")
    }

    /// With the lookup off, the free rows are hidden and the community row stays, so the section never disappears.
    @MainActor
    func testTheFreeRowsAreHiddenWhileTheLookupIsOff() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: ["-CupmarkUITestCataloguePick", "off"])
        let community = app.buttons["home-explore-community"]
        XCTAssertTrue(UITestKit.scrollUntilHittable(community, in: app), "the community row is always shown")
        XCTAssertFalse(app.buttons["home-explore-browse"].waitForExistence(timeout: 3), "no browse row while the lookup is off")
        XCTAssertFalse(app.buttons["home-explore-near"].exists)
    }
}
