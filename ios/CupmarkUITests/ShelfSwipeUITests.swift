import XCTest

/// The swipe on the shelf scene (M2-T123, ADR 0041; M2-T143: the row follows the finger) on the `shelf` launch (two
/// bags) with two tiles per page, so the scene has two pages: a long swipe or a quick flick turns one page, a small
/// slow one springs back, and none opens a bag, its menu or the scanner, and a vertical swipe that starts on the scene still scrolls the list. That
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
        // Positive sign: the page counter stands still (the drag and its spring-back are over); then one look.
        let pages = UITestKit.element("home-carousel-pages", in: app)
        XCTAssertTrue(UITestKit.isAbsentOnceSettled(app.buttons["home-bag-menu-more"], anchor: pages), "\(after) opened a tile's menu")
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
        // Positive sign: the page 2 bag has arrived (its label changed) and stands still; the scan tile is then not built.
        XCTAssertTrue(UITestKit.poll(timeout: 10) { bag.label != firstLabel }, "the second page's bag did not arrive")
        UITestKit.waitUntilSettled(bag)
        XCTAssertFalse(scan.exists, "the first page's tiles are still built")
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

        // Short and slow (M2-T143: no flick): the row springs back, and it is still not a tap.
        let home = scan.frame
        for x: CGFloat in [-25, 25, -35] {
            drag(bag, x: x, velocity: XCUIGestureVelocity(80))
            assertNothingOpened(app, "a short drag of \(x) on a bag")
            drag(scan, x: x, velocity: XCUIGestureVelocity(80))
            assertNothingOpened(app, "a short drag of \(x) on the scan tile")
        }
        XCTAssertEqual(pages.value as? String, "1 of 2")
        XCTAssertEqual(scan.frame.minX, home.minX, accuracy: 1, "the first page did not spring back into place")

        // Short but quick: a flick turns the page.
        drag(bag, x: -60, velocity: .fast)
        XCTAssertTrue(waitForPage("2 of 2", of: pages), "a short flick did not turn the page")
        assertNothingOpened(app, "a short flick")
        // Positive sign: the page 2 bag stands still; the scan tile is then not built.
        UITestKit.waitUntilSettled(bag)
        XCTAssertFalse(scan.exists, "the first page's tiles are still built")
        // At the last page the shelf gives and springs back: a long pull leaves the page and its tiles.
        let lastBag = bag.frame
        drag(bag, x: -200, velocity: .slow)
        assertNothingOpened(app, "a pull past the last page")
        XCTAssertEqual(pages.value as? String, "2 of 2")
        XCTAssertEqual(bag.frame.minX, lastBag.minX, accuracy: 1, "the shelf did not spring back")
        drag(bag, x: 150)
        XCTAssertTrue(waitForPage("1 of 2", of: pages))

        // The arrows still page, and a tap still opens the bag (one tap, M14-T6).
        app.buttons["home-carousel-next"].tap()
        XCTAssertTrue(waitForPage("2 of 2", of: pages), "the arrow stopped working")
        app.buttons["home-carousel-previous"].tap()
        XCTAssertTrue(waitForPage("1 of 2", of: pages))
        UITestKit.waitUntilSettled(bag)
        bag.tap()
        XCTAssertTrue(UITestKit.element("shelf-entry-brew", in: app).waitForExistence(timeout: 15), "a tap after the swipes did not open the bag")
        XCTAssertFalse(app.buttons["home-bag-menu-more"].exists, "the tile's menu is gone")
    }

    @MainActor
    func testAVerticalSwipeThatStartsOnTheSceneStillScrollsTheList() throws {
        let app = requireShelf()
        // The title screen is long enough to scroll with "Your week", the strips and the rows at its end (M14-T20).
        let pages = UITestKit.element("home-carousel-pages", in: app)
        let scan = app.buttons["shelf-scan"]
        let bag = app.buttons.matching(identifier: "home-bag-tile").firstMatch
        let top = scan.frame.minY
        // A swipe at the default speed and a quick flick (M2-T170): before the sideways pan of iOS 18 a quick flick
        // from the scene never scrolled the list, and the default swipe only now and then, under load.
        let swipes: [(XCUIElement, String, XCUIGestureVelocity)] = [
            (bag, "a bag", .default), (scan, "the scan tile", .default),
            (bag, "a bag, quickly", .fast), (scan, "the scan tile, quickly", .fast),
        ]
        for (element, name, velocity) in swipes {
            // All the way back: a partly hidden tile is still "hittable", so the position is checked.
            for _ in 0..<5 where !scan.exists || scan.frame.minY < top - 1 {
                UITestKit.scrollDown(app)
            }
            XCTAssertEqual(scan.frame.minY, top, accuracy: 1, "the list did not return to its top before the swipe from \(name)")
            XCTAssertTrue(element.isHittable, "\(name) is not in reach")
            let before = element.frame.minY
            drag(element, x: 20, y: -220, velocity: velocity)
            let moved = !element.exists || element.frame.minY < before - 40
            XCTAssertTrue(moved, "a vertical swipe from \(name) did not scroll the list: \(before)")
            assertNothingOpened(app, "a vertical swipe from \(name)")
            if pages.exists {
                XCTAssertEqual(pages.value as? String, "1 of 2", "a vertical swipe from \(name) turned the page")
            }
        }
    }
}
