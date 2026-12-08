import XCTest

/// The swipe on the bag screen's title area (M2-T144) on the `shelf` launch (two bags): it turns to the neighbouring
/// bag in the shelf's order, does not wrap around, is never refused (a stored bag writes each change at once, M2-T168),
/// leaves vertical scrolling alone, and "back" returns to where the person came from. Nothing is typed (invariant 1).
final class BagSwipeUITests: XCTestCase {
    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    /// Opens the shelf's first bag from its tile and returns the app.
    @MainActor
    private func openFirstBag() -> XCUIApplication {
        let app = UITestKit.launch(screen: "shelf")
        let tiles = app.buttons.matching(identifier: "home-bag-tile")
        XCTAssertTrue(tiles.firstMatch.waitForExistence(timeout: 30), "the shelf has no bag")
        // The left-most tile is the first bag; `firstMatch` sometimes gave the one on the right.
        let tile = tiles.allElementsBoundByIndex.min { lhs, rhs in lhs.frame.minX < rhs.frame.minX } ?? tiles.firstMatch
        XCTAssertTrue(UITestKit.openBag(fromTile: tile, in: app), "the bag's menu did not open")
        XCTAssertTrue(UITestKit.element("shelf-entry-brew", in: app).waitForExistence(timeout: 10), "the bag did not open")
        return app
    }

    @MainActor
    private func drag(_ element: XCUIElement, x: CGFloat, y: CGFloat = 0, velocity: XCUIGestureVelocity = .default) {
        let start = element.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
        let end = start.withOffset(CGVector(dx: x, dy: y))
        start.press(forDuration: 0.02, thenDragTo: end, withVelocity: velocity, thenHoldForDuration: 0)
    }

    /// The name at the top, once it reads (or no longer reads) `label`.
    @MainActor
    private func waitForName(_ label: String, is wanted: Bool = true, in app: XCUIApplication) -> Bool {
        let name = UITestKit.element("shelf-entry-bean", in: app)
        let format = wanted ? "label == %@" : "label != %@"
        let reached = XCTNSPredicateExpectation(predicate: NSPredicate(format: format, label), object: name)
        return XCTWaiter().wait(for: [reached], timeout: 10) == .completed
    }

    @MainActor
    private func keepScreenshot(_ app: XCUIApplication, _ name: String) {
        let screenshot = XCTAttachment(screenshot: app.screenshot())
        screenshot.name = name
        screenshot.lifetime = .keepAlways
        add(screenshot)
    }

    @MainActor
    func testASwipeOnTheTitleTurnsToTheNeighbouringBagWithoutWrappingAndBackReturns() throws {
        let app = openFirstBag()
        let name = UITestKit.element("shelf-entry-bean", in: app)
        let first = name.label

        // No bag before the first one: the area springs back.
        drag(name, x: 160)
        Thread.sleep(forTimeInterval: 1)
        XCTAssertEqual(name.label, first, "a swipe before the first bag changed the bag or left the screen")
        XCTAssertTrue(app.buttons["shelf-entry-brew"].exists)
        // Nor does a quick flick leave the screen (iOS 26 and later also go back on a swipe in the content).
        name.swipeRight(velocity: .fast)
        Thread.sleep(forTimeInterval: 1)
        XCTAssertTrue(app.buttons["shelf-entry-brew"].exists, "a flick to the right on the first bag left the screen")
        XCTAssertEqual(name.label, first)

        drag(name, x: -160)
        XCTAssertTrue(waitForName(first, is: false, in: app), "a swipe to the left did not show the next bag")
        let second = name.label
        XCTAssertTrue(app.buttons["shelf-entry-brew"].exists, "the next bag's screen is complete")
        keepScreenshot(app, "bag-swipe-second-bag")

        // No wrap-around at the end.
        drag(name, x: -160)
        Thread.sleep(forTimeInterval: 1)
        XCTAssertEqual(name.label, second, "a swipe past the last bag changed the bag")

        drag(name, x: 160)
        XCTAssertTrue(waitForName(first, in: app), "a swipe to the right did not show the bag before")

        // A swipe that starts on the score turns too and does not open "My brews".
        let score = app.buttons["coffee-summary"]
        if score.exists {
            drag(score, x: -160)
            XCTAssertTrue(waitForName(second, in: app), "a swipe on the score did not turn the bag")
        } else {
            drag(name, x: -160)
            XCTAssertTrue(waitForName(second, in: app))
        }

        // One "back" returns to the title screen, however often the bag was turned.
        app.navigationBars.buttons.firstMatch.tap()
        XCTAssertTrue(app.buttons["shelf-scan"].waitForExistence(timeout: 10), "back did not show the shelf")
        XCTAssertEqual(app.navigationBars.count, 0)
    }

    /// A stored bag writes each change at once (M2-T168): there is no Save, a swipe right after a change turns, and the
    /// change is there when the person swipes back.
    @MainActor
    func testAChangeIsKeptAcrossASwipeAndAVerticalSwipeScrolls() throws {
        let app = openFirstBag()
        let name = UITestKit.element("shelf-entry-bean", in: app)
        let first = name.label
        XCTAssertFalse(app.buttons["shelf-entry-save"].exists, "a stored bag has no Save")

        // A vertical drag from the title scrolls and turns nothing.
        let top = name.frame.minY
        drag(name, x: 20, y: -200)
        XCTAssertTrue(!name.exists || name.frame.minY < top - 40, "a vertical swipe from the title did not scroll")

        // A change: the roast date.
        let roast = app.switches["shelf-entry-roast-known"]
        XCTAssertTrue(UITestKit.scrollToMiddle(roast, in: app), "the roast date switch is not in reach")
        let before = roast.value as? String
        roast.switches.firstMatch.tap()
        let after = roast.value as? String
        XCTAssertNotEqual(after, before, "the switch did not change")

        UITestKit.scrollToTop(app, until: name, swipes: 12)
        XCTAssertTrue(name.isHittable)
        Thread.sleep(forTimeInterval: 1)
        drag(name, x: -160)
        XCTAssertTrue(waitForName(first, is: false, in: app), "the swipe did not turn after a change")
        XCTAssertFalse(app.staticTexts["bag-swipe-unsaved-text"].exists, "no hint about unsaved changes")
        keepScreenshot(app, "bag-swipe-after-change")

        drag(name, x: 160)
        XCTAssertTrue(waitForName(first, in: app), "the swipe back did not show the changed bag")
        let again = app.switches["shelf-entry-roast-known"]
        XCTAssertTrue(UITestKit.scrollToMiddle(again, in: app), "the roast date switch is not in reach again")
        XCTAssertEqual(again.value as? String, after, "the change was kept")
    }

    /// Scrolls until the whole name is below the navigation bar. A name that a flick left under the bar still counts as
    /// hittable (it has two lines beside the bag graphic since M2-T177), and a drag that starts there moves nothing.
    /// The pulls are in the left margin: right after a flick the scroll indicator still shows, and near the top of the
    /// screen it is where a pull in the right margin starts, so that pull moved the indicator and the screen ran to its
    /// end (the screen is longer since the diagram stands under the action bar, M2-T198).
    @MainActor
    private func scrollToRealTop(_ app: XCUIApplication, name: XCUIElement) -> Bool {
        let bar = app.navigationBars.firstMatch.frame.maxY
        var pulls = 0
        while pulls < 12, !name.exists || name.frame.minY < bar {
            pulls += 1
            UITestKit.scrollDown(app, leading: true)
        }
        return name.exists && name.isHittable && name.frame.minY >= bar
    }

    /// M2-T171: from iOS 18 a SwiftUI drag in a scroll view kept a quick vertical flick that began on the title from
    /// scrolling the screen. The title's swipe is a sideways pan now, so a flick, quick or slow, scrolls, and a sideways
    /// swipe still turns to the neighbouring bag.
    @MainActor
    func testAQuickOrSlowVerticalFlickFromTheTitleScrollsAndASidewaysSwipeStillTurns() throws {
        let app = openFirstBag()
        let name = UITestKit.element("shelf-entry-bean", in: app)
        let first = name.label
        let flicks: [(String, XCUIGestureVelocity)] = [("quick", .fast), ("slow", .slow), ("default", .default), ("quick again", .fast)]
        for (kind, velocity) in flicks {
            XCTAssertTrue(scrollToRealTop(app, name: name), "the title is not in reach before the \(kind) flick")
            let top = name.frame.minY
            drag(name, x: 12, y: -220, velocity: velocity)
            XCTAssertTrue(!name.exists || name.frame.minY < top - 40, "a \(kind) vertical flick from the title did not scroll the screen")
            // Something of the bag screen is still built: the action row, or (further down) "Information".
            XCTAssertTrue(app.buttons["shelf-entry-brew"].exists || app.buttons["form-information-header"].exists, "a \(kind) vertical flick left the bag screen")
            XCTAssertTrue(scrollToRealTop(app, name: name), "the title is not in reach after the \(kind) flick")
            XCTAssertEqual(name.label, first, "a \(kind) vertical flick turned the bag")
        }
        XCTAssertTrue(scrollToRealTop(app, name: name), "the title is not in reach after the flicks")
        drag(name, x: -160)
        XCTAssertTrue(waitForName(first, is: false, in: app), "a sideways swipe did not turn the bag after the flicks")
    }
}
