import XCTest

/// "More Artisans" with the globe under the roaster strip, and the "Community" section (M7-T124; the Explore section of
/// M7-T85 is gone). The stub API answers the made-up countries (`-CupmarkUITestCataloguePick ok`); nothing is typed
/// (invariant 1).
final class ExploreSectionUITests: XCTestCase {
    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    @MainActor
    private func element(_ identifier: String, in app: XCUIApplication) -> XCUIElement {
        UITestKit.element(identifier, in: app)
    }

    /// With the lookup on: the row "More Artisans" and the globe, then "Community" with the rankings, above "Your bags";
    /// no Explore header, and Settings has Statistics first and no Explore row.
    @MainActor
    func testTheTitleScreenHasTheRowAndCommunityAndSettingsDoesNot() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: ["-CupmarkUITestCataloguePick", "ok"])
        let browse = app.buttons["home-explore-browse"]
        XCTAssertTrue(browse.waitForExistence(timeout: 30), "the globe shows once the lookup answered ok")
        let header = element("home-community-header", in: app)
        XCTAssertTrue(UITestKit.scrollUntilHittable(header, in: app), "no Community header on the title screen")
        XCTAssertFalse(element("home-explore-header", in: app).exists, "the Explore section is gone")
        let community = app.buttons["home-explore-community"]
        XCTAssertTrue(community.waitForExistence(timeout: 10), "the community row is always there")
        XCTAssertGreaterThanOrEqual(community.frame.height, 44 - 0.01, "a 44 point target")
        XCTAssertLessThan(header.frame.minY, community.frame.minY, "the header is above its row")
        let bags = element("shelf-all-bags", in: app)
        XCTAssertTrue(UITestKit.scrollUntilHittable(bags, in: app), "All bags")
        XCTAssertTrue(community.exists, "the community row is still in the tree beside All bags")
        XCTAssertLessThan(community.frame.minY, bags.frame.minY, "Community sits above the All bags row")

        UITestKit.scrollToTop(app, until: app.buttons["shelf-scan"])
        let gear = app.buttons["shelf-settings"]
        XCTAssertTrue(gear.waitForExistence(timeout: 10))
        gear.tap()
        XCTAssertTrue(UITestKit.element("settings-heading-your-data", in: app).waitForExistence(timeout: 15), "Settings opened")
        XCTAssertFalse(app.buttons["shelf-statistics"].exists, "Statistics left Settings (M14-T20)")
        XCTAssertFalse(element("settings-explore", in: app).exists, "Explore left Settings")
    }

    /// With the lookup off, the globe is hidden; "More Artisans" and the community row stay.
    @MainActor
    func testWithTheLookupOffMoreArtisansAndCommunityStay() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: ["-CupmarkUITestCataloguePick", "off", UITestKit.trafficArgument])
        let near = app.buttons["home-explore-near"]
        XCTAssertTrue(UITestKit.scrollUntilHittable(near, in: app), "More Artisans is always shown")
        // Positive sign: the stub answered the check of the lookup (the list of countries), "not available".
        XCTAssertTrue(UITestKit.waitForStubAnswers(paths: ["/roaster_countries": 1], in: app), "the check of the lookup was not answered")
        XCTAssertFalse(app.buttons["home-explore-browse"].exists, "no globe while the lookup is off")
        XCTAssertTrue(UITestKit.scrollUntilHittable(app.buttons["home-explore-community"], in: app), "the community row")
    }

    /// A free user reaches the rankings screen from "Community" and sees its locked state (a paid user sees the
    /// rankings: `ExploreUITests`).
    @MainActor
    func testAFreeUserSeesTheLockedStateFromCommunity() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: ["-CupmarkUITestEntitlement", "free"])
        let community = app.buttons["home-explore-community"]
        XCTAssertTrue(community.waitForExistence(timeout: 30))
        XCTAssertTrue(UITestKit.scrollUntilHittable(community, in: app))
        community.tap()
        XCTAssertTrue(element("explore-upgrade", in: app).waitForExistence(timeout: 15), "the locked state")
    }

    /// M7-T112: both names fit the row at the largest text size. The title wraps instead of being cut: the row is
    /// inside the window and grows with the text; the globe has a row of its own under it (M14-T40). The screenshots are for the eye.
    @MainActor
    func testMoreArtisansFitsTheRowAtTheLargestTextSizeInBothLanguages() throws {
        for (language, name) in [("en", "More Artisans"), ("de", "Weitere Artisan Röstereien")] {
            let app = XCUIApplication()
            app.launchArguments = [
                UITestKit.screenArgument, "shelf", "-CupmarkUITestCataloguePick", "ok", UITestKit.noAnimationsArgument, "-CupmarkNoParticles",
                "-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL",
                "-AppleLanguages", "(\(language))", "-AppleLocale", language == "de" ? "de_DE" : "en_US",
            ]
            app.launch()
            let near = app.buttons["home-explore-near"]
            let globe = app.buttons["home-explore-browse"]
            // At this size the row is far below the window, and the title screen is a lazy list that builds a row
            // only near the window: wait for the screen, then scroll to the row.
            XCTAssertTrue(app.buttons["shelf-scan"].waitForExistence(timeout: 30), "\(language): the title screen did not appear")
            XCTAssertTrue(UITestKit.scrollUntilHittable(near, in: app, attempts: 30), "\(language): the row did not appear")
            XCTAssertTrue(UITestKit.scrollToMiddle(near, in: app), "\(language): the row is out of reach")
            XCTAssertEqual(near.label, name)
            let window = app.windows.firstMatch.frame
            XCTAssertGreaterThanOrEqual(near.frame.minX, window.minX - 0.5, "\(language): the row starts inside the window")
            XCTAssertLessThanOrEqual(globe.frame.maxX, window.maxX + 0.5, "\(language): the row ends inside the window")
            // At accessibility sizes the globe has a row of its own under "More Artisans" (M14-T40).
            XCTAssertLessThanOrEqual(near.frame.maxY, globe.frame.minY + 1, "\(language): the globe's row is under the name")
            XCTAssertGreaterThanOrEqual(near.frame.height, 44 - 0.01)
            let screenshot = XCTAttachment(screenshot: app.screenshot())
            screenshot.name = "explore row, largest text, \(language)"
            screenshot.lifetime = .keepAlways
            add(screenshot)
            app.terminate()
        }
    }

    /// M7-T97: one row, "More Artisans" about 80% and the globe about 20% of the width; each button opens its own
    /// screen (the globe: the countries of "Browse roasters").
    @MainActor
    func testOneRowHoldsRoastersNearMeAndTheGlobeAndEachOpensItsOwnScreen() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: ["-CupmarkUITestCataloguePick", "ok"])
        let near = app.buttons["home-explore-near"]
        let globe = app.buttons["home-explore-browse"]
        XCTAssertTrue(near.waitForExistence(timeout: 30), "More Artisans is on the title screen")
        XCTAssertTrue(UITestKit.scrollUntilHittable(near, in: app), "the row is out of reach")
        XCTAssertTrue(globe.waitForExistence(timeout: 30), "the globe is part of the same row")
        XCTAssertEqual(near.label, "More Artisans")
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
        XCTAssertTrue(UITestKit.element("near-me-locating", in: app).waitForExistence(timeout: 15) || app.navigationBars["More Artisans"].waitForExistence(timeout: 15), "the near-me screen opened")
    }
}
