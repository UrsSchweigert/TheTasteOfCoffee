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

    /// Swiping reaches every tile, the last ones too: the page value follows what is seen, and
    /// the last bag ends at the leading side of the carousel instead of being stuck at the right.
    @MainActor
    func testSwipingReachesTheLastBagAndThePageValueFollows() throws {
        let app = requireShelf()
        let pages = UITestKit.element("home-carousel-pages", in: app)
        XCTAssertTrue(pages.waitForExistence(timeout: 10))
        let start = pages.value as? String ?? ""
        let total = try XCTUnwrap(Int(start.components(separatedBy: " of ").last ?? ""), "the page value is '1 of N': \(start)")
        XCTAssertGreaterThan(total, 1)

        let bags = app.buttons.matching(identifier: "home-bag-tile")
        XCTAssertTrue(bags.firstMatch.waitForExistence(timeout: 10))
        for _ in 0..<(total + 1) {
            if (pages.value as? String ?? "") == "\(total) of \(total)" {
                break
            }
            // The carousel itself, not a tile that may already have scrolled out of view.
            app.scrollViews.containing(.button, identifier: "home-bag-tile").firstMatch.swipeLeft()
        }
        let reached = expectation(for: NSPredicate(format: "value == %@", "\(total) of \(total)"), evaluatedWith: pages)
        XCTAssertEqual(XCTWaiter().wait(for: [reached], timeout: 10), .completed, "swiping did not reach the last tile: \(pages.value as? String ?? "none")")
        let last = bags.element(boundBy: total - 2)
        XCTAssertTrue(last.isHittable, "the last bag is in view")
        // At the leading side, right after the previous arrow (its width, the margin and a small tolerance).
        let previousArrow = app.buttons["home-carousel-previous"]
        XCTAssertLessThanOrEqual(last.frame.minX, previousArrow.frame.maxX + 12 + 8, "the last bag is at the leading edge, which is what the selection reports")
        XCTAssertFalse(app.buttons["home-carousel-next"].isEnabled)
    }

    /// A bag tile opens the same entry screen as its card (a value link in the carousel).
    @MainActor
    func testABagTileOpensTheBagScreen() throws {
        let app = requireShelf()
        let tile = app.buttons.matching(identifier: "home-bag-tile").firstMatch
        XCTAssertTrue(tile.waitForExistence(timeout: 10), "no bag tile")
        tile.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
        XCTAssertTrue(UITestKit.element("shelf-entry-brews", in: app).waitForExistence(timeout: 15), "tapping the bag tile did not open the bag screen")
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
        // Whatever element type SwiftUI picks for a link (as the gallery tests do).
        let tiles = app.descendants(matching: .any).matching(identifier: "home-recent-photo")
        let first = tiles.firstMatch

        // The strip sits above the bottom bar, outside the list: it exists at once and must be
        // inside the window and above the bar.
        XCTAssertTrue(first.waitForExistence(timeout: 10), "the photo strip does not exist; the shelf tree:\n\(Self.treeSummary(app))")
        let window = app.windows.firstMatch.frame
        let bar = app.buttons["shelf-settings"]
        XCTAssertTrue(
            window.contains(first.frame) && first.frame.maxY <= bar.frame.minY,
            "the photo tile is not above the bottom bar (tile \(first.frame), bar \(bar.frame), window \(window)); the shelf tree:\n\(Self.treeSummary(app))"
        )
        XCTAssertEqual(tiles.count, 3, "the fixture holds three photos, so three tiles")
        let label = first.label
        XCTAssertTrue(label.contains(" bag, "), "the tile is labelled with method, bag and date: \(label)")
        // Taps that do not land are retried, as the gallery tests do (BrewPhotoViewerUITests.tap):
        // a tap at the tile's centre, then the element's own tap when it is hittable, then a tap
        // off the centre. The attempt that opened the viewer is recorded in the activity name, so a
        // tile that needs more than one attempt is visible in the log.
        // Attached, not asserted: what XCUITest thinks of the tile and which images are on screen.
        let images = app.images.allElementsBoundByIndex.map { "\($0.label) \($0.frame)" }.joined(separator: "\n")
        let note = XCTAttachment(string: "tile hittable before tap: \(first.isHittable)\nimages:\n\(images)")
        note.name = "the photo tile before the tap"
        note.lifetime = .keepAlways
        add(note)
        let viewer = UITestKit.element("gallery-viewer-photo", in: app)
        var openedOnAttempt: Int?
        var attempts: [String] = []
        for attempt in 1...3 {
            switch attempt {
            case 1:
                first.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
            case 2:
                if first.isHittable {
                    first.tap()
                } else {
                    attempts.append("attempt 2: the tile is not hittable, tapped off the centre instead")
                    first.coordinate(withNormalizedOffset: CGVector(dx: 0.4, dy: 0.4)).tap()
                }
            default:
                first.coordinate(withNormalizedOffset: CGVector(dx: 0.3, dy: 0.3)).tap()
            }
            if viewer.waitForExistence(timeout: 4) {
                openedOnAttempt = attempt
                break
            }
            // Pushed at all? A pushed screen's bar has a back button that is not the shelf's gallery link.
            let back = app.navigationBars.buttons
                .matching(NSPredicate(format: "label != 'Photo Gallery'")).firstMatch
            attempts.append("attempt \(attempt): viewer missing, a back button is present: \(back.exists)")
        }
        guard let opened = openedOnAttempt else {
            let galleryIDs = app.descendants(matching: .any)
                .matching(NSPredicate(format: "identifier BEGINSWITH 'gallery-'"))
                .allElementsBoundByIndex.map(\.identifier)
            let bars = app.navigationBars.allElementsBoundByIndex.map(\.identifier)
            XCTFail("""
                tapping the photo tile did not open the viewer in three attempts.
                \(attempts.joined(separator: "\n"))
                navigation bars: \(bars);
                'gallery-' identifiers present: \(galleryIDs);
                the shelf tree:\n\(Self.treeSummary(app))
                """)
            return
        }
        XCTContext.runActivity(named: "the photo tile opened the viewer on attempt \(opened)") { _ in }
        // The label is method, bag and date. The newest photo is on the first brew, whose two photos
        // share it, so the label tells the newest tile's brew from the third photo's (another
        // method) but cannot tell the two photos of one brew apart.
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

    /// The lines of the accessibility tree that name a cell or an identifier, at most 200, so a
    /// failure shows what the list holds without a truncated dump.
    @MainActor
    private static func treeSummary(_ app: XCUIApplication) -> String {
        app.debugDescription
            .split(separator: "\n")
            .filter { $0.contains("identifier:") || $0.contains("Cell") }
            .prefix(200)
            .joined(separator: "\n")
    }
}
