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

    /// With the lookup on, the section shows one row, "Roasters near me" with the globe "Explore all", and the community row, above "Your bags"; Settings has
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
        XCTAssertGreaterThanOrEqual(browse.frame.height, 44 - 0.01, "a 44 point target")
        XCTAssertGreaterThanOrEqual(community.frame.height, 44 - 0.01, "a 44 point target")
        XCTAssertLessThan(header.frame.minY, browse.frame.minY, "the header is above its rows")
        XCTAssertLessThan(browse.frame.minY, community.frame.minY, "the lookup row is before the community row")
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

    /// M7-T97: one row, "Roasters near me" about 80% and the globe about 20% of the width; each button opens its own
    /// screen (the globe: the countries of "Browse roasters").
    @MainActor
    func testOneRowHoldsRoastersNearMeAndTheGlobeAndEachOpensItsOwnScreen() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: ["-CupmarkUITestCataloguePick", "ok"])
        let near = app.buttons["home-explore-near"]
        let globe = app.buttons["home-explore-browse"]
        XCTAssertTrue(near.waitForExistence(timeout: 30), "Roasters near me shows once the lookup answered ok")
        XCTAssertTrue(UITestKit.scrollUntilHittable(near, in: app), "the row is out of reach")
        XCTAssertTrue(globe.exists, "the globe is part of the same row")
        XCTAssertEqual(near.label, "Roasters near me")
        XCTAssertEqual(globe.label, "Explore all, browse roasters by country")
        XCTAssertGreaterThanOrEqual(near.frame.height, 44 - 0.01)
        XCTAssertGreaterThanOrEqual(globe.frame.width, 44 - 0.01)
        XCTAssertGreaterThanOrEqual(globe.frame.height, 44 - 0.01)
        XCTAssertEqual(near.frame.minY, globe.frame.minY, accuracy: 2, "one row")
        XCTAssertLessThan(near.frame.maxX, globe.frame.maxX + 1, "the globe is at the trailing end")
        let share = globe.frame.width / (near.frame.width + globe.frame.width)
        XCTAssertEqual(share, 0.2, accuracy: 0.03, "the globe has about a fifth of the row")

        globe.tap()
        XCTAssertTrue(app.buttons["catalogue-country-01JD00000000000000000000K5"].waitForExistence(timeout: 15), "the globe opens the countries")
        app.navigationBars.buttons.firstMatch.tap()
        XCTAssertTrue(UITestKit.scrollUntilHittable(near, in: app), "back on the title screen")
        near.tap()
        XCTAssertTrue(UITestKit.element("near-me-locating", in: app).waitForExistence(timeout: 15) || app.navigationBars["Roasters near me"].waitForExistence(timeout: 15), "the near-me screen opened")
    }
}
