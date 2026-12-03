import XCTest

/// The swipe on the shelf scene (M2-T123, ADR 0041) on the `shelf` launch (two bags) with two tiles
/// per page, so the scene has two pages: a horizontal swipe turns one page and never opens a bag, its
/// menu or the scanner, and a vertical swipe that starts on the scene still scrolls the list. That
/// the gesture works on a phone is the owner's check; this is the simulator's. Nothing is typed.
final class ShelfSwipeUITests: XCTestCase {
    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    @MainActor
    private func requireShelf() -> XCUIApplication {
        let app = UITestKit.launch(screen: "shelf", extraArguments: ["-CupmarkTilesPerPage", "2"])
        XCTAssertTrue(app.buttons["shelf-scan"].waitForExistence(timeout: 30), "the shelf did not appear")
        return app
    }

    /// Drags from the middle of `element` by `x` and `y` points.
    @MainActor
    private func drag(_ element: XCUIElement, x: CGFloat, y: CGFloat = 0, velocity: XCUIGestureVelocity = .default) {
        let start = element.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
        let end = start.withOffset(CGVector(dx: x, dy: y))
        start.press(forDuration: 0.02, thenDragTo: end, withVelocity: velocity, thenHoldForDuration: 0)
    }

    @MainActor
    private func waitForPage(_ page: String, of pages: XCUIElement) -> Bool {
        let reached = XCTNSPredicateExpectation(predicate: NSPredicate(format: "value == %@", page), object: pages)
        return XCTWaiter().wait(for: [reached], timeout: 10) == .completed
    }

    /// Neither a menu, a bag screen nor the scanner is up, also not a moment later.
    @MainActor
    private func assertNothingOpened(_ app: XCUIApplication, _ after: String) {
        XCTAssertFalse(app.buttons["home-bag-menu-more"].waitForExistence(timeout: 1.5), "\(after) opened a tile's menu")
        XCTAssertFalse(UITestKit.element("shelf-entry-brew", in: app).exists, "\(after) opened a bag")
        XCTAssertEqual(app.navigationBars.count, 0, "\(after) left the title screen")
    }

    @MainActor
    func testASwipeTurnsOnePageAndNeverOpensABagItsMenuOrTheScanner() throws {
        let app = requireShelf()
        let pages = UITestKit.element("home-carousel-pages", in: app)
        XCTAssertTrue(pages.waitForExistence(timeout: 10))
        XCTAssertEqual(pages.value as? String, "1 of 2")
        let scan = app.buttons["shelf-scan"]
        let bag = app.buttons.matching(identifier: "home-bag-tile").firstMatch
        let firstLabel = bag.label

        // Starting on a bag tile.
        drag(bag, x: -130)
        XCTAssertTrue(waitForPage("2 of 2", of: pages), "a swipe to the left did not turn the page: \(pages.value as? String ?? "none")")
        XCTAssertTrue(scan.waitForNonExistence(timeout: 10))
        XCTAssertNotEqual(bag.label, firstLabel)
        assertNothingOpened(app, "a swipe from a bag")

        // Past the last page: nothing happens.
        drag(bag, x: 150)
        XCTAssertTrue(waitForPage("1 of 2", of: pages), "a swipe to the right did not turn back")
        assertNothingOpened(app, "a swipe back")
        drag(bag, x: 150)
        assertNothingOpened(app, "a swipe before the first page")
        XCTAssertEqual(pages.value as? String, "1 of 2")

        // A quick flick from the scan tile pages too and does not scan.
        scan.swipeLeft(velocity: .fast)
        XCTAssertTrue(waitForPage("2 of 2", of: pages), "a flick from the scan tile did not turn the page")
        assertNothingOpened(app, "a flick from the scan tile")
        drag(bag, x: 150, velocity: .slow)
        XCTAssertTrue(waitForPage("1 of 2", of: pages), "a slow swipe did not turn back")
        assertNothingOpened(app, "a slow swipe")

        // Too short to page, and still not a tap: on a bag and on the scan tile.
        for x: CGFloat in [-25, 25, -35] {
            drag(bag, x: x)
            assertNothingOpened(app, "a short drag of \(x) on a bag")
            drag(scan, x: x)
            assertNothingOpened(app, "a short drag of \(x) on the scan tile")
        }
        XCTAssertEqual(pages.value as? String, "1 of 2")

        // The arrows still page, and a tap still opens the menu.
        app.buttons["home-carousel-next"].tap()
        XCTAssertTrue(waitForPage("2 of 2", of: pages), "the arrow stopped working")
        app.buttons["home-carousel-previous"].tap()
        XCTAssertTrue(waitForPage("1 of 2", of: pages))
        Thread.sleep(forTimeInterval: 0.5)
        bag.tap()
        XCTAssertTrue(app.buttons["home-bag-menu-more"].waitForExistence(timeout: 10), "a tap after the swipes did not open the menu")
    }

    @MainActor
    func testAVerticalSwipeThatStartsOnTheSceneStillScrollsTheList() throws {
        let app = requireShelf()
        // Open "Your bags", so the list is long enough to scroll.
        XCTAssertTrue(UITestKit.expandBags(in: app), "the bag section did not open")
        let pages = UITestKit.element("home-carousel-pages", in: app)
        let scan = app.buttons["shelf-scan"]
        let bag = app.buttons.matching(identifier: "home-bag-tile").firstMatch
        let top = scan.frame.minY
        for (element, name) in [(bag, "a bag"), (scan, "the scan tile")] {
            // All the way back: a partly hidden tile is still "hittable", so the position is checked.
            for _ in 0..<5 where !scan.exists || scan.frame.minY < top - 1 {
                UITestKit.scrollDown(app)
            }
            XCTAssertEqual(scan.frame.minY, top, accuracy: 1, "the list did not return to its top before the swipe from \(name)")
            XCTAssertTrue(element.isHittable, "\(name) is not in reach")
            let before = element.frame.minY
            drag(element, x: 20, y: -220)
            let moved = !element.exists || element.frame.minY < before - 40
            XCTAssertTrue(moved, "a vertical swipe from \(name) did not scroll the list: \(before)")
            assertNothingOpened(app, "a vertical swipe from \(name)")
            if pages.exists {
                XCTAssertEqual(pages.value as? String, "1 of 2", "a vertical swipe from \(name) turned the page")
            }
        }
    }
}
