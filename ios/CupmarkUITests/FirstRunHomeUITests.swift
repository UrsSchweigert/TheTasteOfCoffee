import XCTest

/// The first-run home screen (M14-T13, review N7): with no bag and no brew, the shelf with one large invitation
/// ("Add your first bag", the same action as the "Add a bag" tile) and "New today"; nothing else. With the first bag
/// every block appears as before. `-CupmarkUITestEmptyShelf` starts the `shelf` launch with an empty store; the stub
/// API answers the day's coffees and the pick flow (`-CupmarkUITestCataloguePick ok`). The rule is a unit test
/// (`HomeBlocksTests`). Nothing is typed (invariant 1).
final class FirstRunHomeUITests: XCTestCase {
    private let empty = "-CupmarkUITestEmptyShelf"
    private let pick = ["-CupmarkUITestCataloguePick", "ok"]

    /// What the first-run layout leaves out, by identifier.
    private let absentOnFirstRun = [
        "home-add-brew", "home-cup-shot", "nearby-permission-button", "nearby-tile", "home-explore-near", "home-community-header",
        "home-explore-community",
        "shelf-all-bags", "home-your-week", "shelf-photo-gallery", "home-bag-tile",
    ]

    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    /// Scrolls the list to its end, so a block further down would have been built and found.
    @MainActor
    private func scrollToTheEnd(_ app: XCUIApplication) {
        var before = ""
        for _ in 0..<8 {
            let now = UITestKit.fingerprint(app)
            if now == before {
                return
            }
            before = now
            // In the left margin: a drag at the right edge can catch the scroll indicator.
            let start = app.windows.firstMatch.coordinate(withNormalizedOffset: CGVector(dx: 0.06, dy: 0.75))
            let end = app.windows.firstMatch.coordinate(withNormalizedOffset: CGVector(dx: 0.06, dy: 0.3))
            start.press(forDuration: 0.05, thenDragTo: end)
        }
    }

    /// No bag and no brew: the invitation on the shelf and "New today"; no pill, strip, row, Community, "Your bags", Brew
    /// Shots or note. The invitation is one large button and opens the add flow.
    @MainActor
    func testWithNoBagTheHomeScreenIsOneInvitationAndNewToday() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: [empty] + pick)
        let invitation = app.buttons["shelf-scan"]
        XCTAssertTrue(invitation.waitForExistence(timeout: 30), "the home screen did not appear")
        XCTAssertEqual(invitation.label, "Add your first bag")
        let window = app.windows.firstMatch.frame
        XCTAssertGreaterThan(invitation.frame.width, window.width * 0.6, "one large invitation, not a tile: \(invitation.frame)")
        XCTAssertGreaterThanOrEqual(invitation.frame.height, 44)
        XCTAssertGreaterThanOrEqual(invitation.frame.minX, window.minX)
        XCTAssertLessThanOrEqual(invitation.frame.maxX, window.maxX)
        XCTAssertEqual(app.buttons.matching(identifier: "shelf-scan").count, 1, "one invitation")

        // "New today" stays (ADR 0073).
        XCTAssertTrue(UITestKit.element("home-new-today-header", in: app).waitForExistence(timeout: 20), "Highlight of the day is part of the first-run screen")
        XCTAssertEqual(app.buttons.matching(identifier: "home-new-today-card").count, 3)

        // Nothing else, here or further down.
        for identifier in absentOnFirstRun {
            XCTAssertFalse(UITestKit.element(identifier, in: app).exists, "\(identifier) is in the first-run layout")
        }
        for note in ["Nothing on your shelf yet. Add a bag to start.", "Add a bag first."] {
            XCTAssertFalse(app.staticTexts[note].exists, "an explanatory note is in the first-run layout: \(note)")
        }
        let screenshot = XCTAttachment(screenshot: app.screenshot())
        screenshot.name = "first-run home"
        screenshot.lifetime = .keepAlways
        add(screenshot)
        scrollToTheEnd(app)
        for identifier in absentOnFirstRun {
            XCTAssertFalse(UITestKit.element(identifier, in: app).exists, "\(identifier) is further down in the first-run layout")
        }
        UITestKit.scrollToTop(app, until: invitation)

        // The invitation is the tile's action: the add flow.
        XCTAssertTrue(invitation.isHittable, "the invitation is out of reach")
        invitation.tap()
        XCTAssertTrue(app.buttons["scanner-pick-list"].waitForExistence(timeout: 30), "the invitation did not open the add flow")
        XCTAssertTrue(app.navigationBars["Add a bag"].exists)
    }

    /// The first bag: added through the invitation, and the home screen has its blocks again, with the bag on the
    /// shelf beside the "Add a bag" tile.
    @MainActor
    func testWithTheFirstBagTheBlocksAppear() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: [empty] + pick)
        let tile = app.buttons["shelf-scan"]
        XCTAssertTrue(tile.waitForExistence(timeout: 30), "the home screen did not appear")
        XCTAssertEqual(tile.label, "Add your first bag")
        XCTAssertFalse(app.buttons["home-add-brew"].exists)

        tile.tap()
        let entry = app.buttons["scanner-pick-roaster"]
        XCTAssertTrue(entry.waitForExistence(timeout: 30), "the pick entry")
        entry.tap()
        let country = app.buttons["catalogue-country-01JD00000000000000000000K5"]
        XCTAssertTrue(country.waitForExistence(timeout: 15), "the country list")
        country.tap()
        let roaster = app.buttons["catalogue-roaster-01JD00000000000000000000R5"]
        XCTAssertTrue(roaster.waitForExistence(timeout: 15), "the roaster list")
        roaster.tap()
        let coffee = app.buttons["catalogue-coffee-01JD00000000000000000000P1"]
        XCTAssertTrue(coffee.waitForExistence(timeout: 15), "the coffee list")
        coffee.tap()
        let save = app.buttons["catalogue-confirm-save"]
        XCTAssertTrue(save.waitForExistence(timeout: 15), "the confirm screen")
        XCTAssertTrue(save.isHittable || UITestKit.scrollUntilHittable(save, in: app), "Add to Shelf is reachable")
        save.tap()

        // Back on the home screen: the tile is a tile again, the bag stands beside it, and the blocks are there.
        let addBrew = app.buttons["home-add-brew"]
        XCTAssertTrue(addBrew.waitForExistence(timeout: 30), "Add Brew did not appear with the first bag")
        XCTAssertTrue(tile.waitForExistence(timeout: 10))
        XCTAssertEqual(tile.label, "Add a bag", "the invitation is the tile again")
        XCTAssertLessThan(tile.frame.width, app.windows.firstMatch.frame.width * 0.5, "a tile, not the invitation")
        XCTAssertEqual(app.buttons.matching(identifier: "home-bag-tile").count, 1, "the first bag is on the shelf")
        XCTAssertTrue(UITestKit.scrollUntilHittable(app.buttons["shelf-all-bags"], in: app, attempts: 25), "All bags appeared")
        XCTAssertTrue(UITestKit.scrollUntilHittable(app.buttons["shelf-photo-gallery"], in: app, attempts: 25), "the Brew Shots appeared")
    }

    /// The fixture's shelf (two bags, brews) is not a first run: the tile and every block, as before.
    @MainActor
    func testAShelfWithBagsHasNoInvitation() throws {
        let app = UITestKit.launch(screen: "shelf")
        let tile = app.buttons["shelf-scan"]
        XCTAssertTrue(tile.waitForExistence(timeout: 30))
        XCTAssertEqual(tile.label, "Add a bag")
        XCTAssertTrue(app.buttons["home-add-brew"].exists, "Add Brew")
        XCTAssertFalse(app.staticTexts["Add your first bag"].exists)
    }
}
