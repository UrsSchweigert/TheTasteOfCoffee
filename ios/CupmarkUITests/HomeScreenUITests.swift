import XCTest

/// The title screen (M2-T55) on the `shelf` launch: the scan tile first in the carousel, the
/// two pill buttons, the last photo tiles and the bottom bar. The fixture store holds bags and
/// three brew photos. The existing identifiers `shelf-scan`, `shelf-statistics` and
/// `shelf-settings` stay, so the other tests keep finding them. Nothing is typed (invariant 1).
final class HomeScreenUITests: XCTestCase {
    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    @MainActor
    private func requireShelf() -> XCUIApplication {
        let app = UITestKit.launch(screen: "shelf")
        XCTAssertTrue(app.buttons.matching(identifier: "shelf-entry-row").firstMatch.waitForExistence(timeout: 30), "the shelf did not appear")
        return app
    }

    @MainActor
    func testTheScanTileIsFirstAndTheArrowsPageTheCarousel() throws {
        let app = requireShelf()
        let scan = app.buttons["shelf-scan"]
        XCTAssertTrue(scan.waitForExistence(timeout: 10))
        XCTAssertEqual(scan.label, "Scan a bag", "the tile keeps the label of the old row")
        XCTAssertGreaterThanOrEqual(scan.frame.height, 44)

        let pages = UITestKit.element("home-carousel-pages", in: app)
        XCTAssertTrue(pages.waitForExistence(timeout: 10), "the fixture has bags, so the carousel is paged")
        XCTAssertTrue((pages.value as? String ?? "").hasPrefix("1 of "), "the scan tile is page 1: \(pages.value as? String ?? "none")")

        let previous = app.buttons["home-carousel-previous"]
        let next = app.buttons["home-carousel-next"]
        XCTAssertFalse(previous.isEnabled, "nothing before the scan tile")
        next.tap()
        let moved = NSPredicate(format: "value BEGINSWITH '2 of '")
        let reached = expectation(for: moved, evaluatedWith: pages)
        XCTAssertEqual(XCTWaiter().wait(for: [reached], timeout: 10), .completed, "the next arrow moved to page 2")
        XCTAssertTrue(previous.isEnabled)
        XCTAssertTrue(app.buttons["home-bag-tile"].firstMatch.exists, "a bag tile is there after the scan tile")
    }

    @MainActor
    func testCupShotAndAddBrewAreThere() throws {
        let app = requireShelf()
        let cupShot = app.buttons["home-cup-shot"]
        let addBrew = app.buttons["home-add-brew"]
        XCTAssertTrue(cupShot.waitForExistence(timeout: 10))
        XCTAssertTrue(addBrew.waitForExistence(timeout: 10))
        XCTAssertEqual(cupShot.label, "Cup Shot")
        XCTAssertEqual(addBrew.label, "Add Brew")
        XCTAssertGreaterThanOrEqual(cupShot.frame.height, 44)
        XCTAssertGreaterThanOrEqual(addBrew.frame.height, 44)
        // The simulator has no camera: the Cup Shot says so instead of opening nothing.
        XCTAssertFalse(cupShot.isEnabled, "no camera on the simulator")
        XCTAssertTrue(addBrew.isEnabled, "the fixture shelf has bags")
        XCTAssertTrue(UITestKit.element("home-cup-shot-target", in: app).exists, "the brew for the photo is shown")

        // Add Brew is the existing brew sheet.
        addBrew.tap()
        XCTAssertTrue(app.buttons["brew-save"].waitForExistence(timeout: 15), "the brew form did not open")
    }

    @MainActor
    func testTheLastPhotoTilesOpenTheViewer() throws {
        let app = requireShelf()
        let tiles = app.buttons.matching(identifier: "home-recent-photo")
        let first = tiles.firstMatch
        XCTAssertTrue(UITestKit.scrollUntilHittable(first, in: app), "the photo tiles did not come into view")
        XCTAssertEqual(tiles.count, 3, "the fixture holds three photos, so three tiles")
        let label = first.label
        XCTAssertTrue(label.contains(" bag, "), "the tile is labelled with method, bag and date: \(label)")
        first.tap()
        let viewer = UITestKit.element("gallery-viewer-photo", in: app)
        XCTAssertTrue(viewer.waitForExistence(timeout: 10), "the viewer did not open")
        XCTAssertEqual(viewer.label, label)
    }

    @MainActor
    func testTheBottomBarOpensStatisticsAndSettings() throws {
        let app = requireShelf()
        let statistics = app.buttons["shelf-statistics"]
        let settings = app.buttons["shelf-settings"]
        XCTAssertTrue(statistics.waitForExistence(timeout: 10))
        XCTAssertTrue(settings.waitForExistence(timeout: 10))
        XCTAssertGreaterThanOrEqual(statistics.frame.height, 44)
        XCTAssertGreaterThanOrEqual(settings.frame.height, 44)
        settings.tap()
        XCTAssertTrue(app.navigationBars["Settings"].waitForExistence(timeout: 15), "Settings did not open")
        app.navigationBars.buttons.firstMatch.tap()
        XCTAssertTrue(statistics.waitForExistence(timeout: 10))
        statistics.tap()
        XCTAssertTrue(UITestKit.element("statistics", in: app).waitForExistence(timeout: 15), "Statistics did not open")
    }
}
