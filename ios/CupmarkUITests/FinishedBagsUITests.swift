import XCTest

/// A bag can be finished (M2-T68) and Add Brew can change the bag (M2-T70), on the `shelf` launch
/// (two bags in the fixture). Two tests, one launch each: the unit tests (`BagChoiceTests`) hold the
/// rules; these show the wiring. Nothing is typed (invariant 1).
final class FinishedBagsUITests: XCTestCase {
    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    @MainActor
    private func requireShelf() -> XCUIApplication {
        // The title screen (M14-T20: the list of bags is behind the row "All bags", which the tests open when they need it).
        let app = UITestKit.launch(screen: "shelf")
        XCTAssertTrue(app.buttons["shelf-scan"].waitForExistence(timeout: 30), "the shelf did not appear")
        return app
    }

    /// Back from "All bags" to the title screen.
    @MainActor
    private func backToTitleScreen(_ app: XCUIApplication) {
        while app.navigationBars.count > 0, !app.buttons["shelf-scan"].exists {
            app.navigationBars.buttons.firstMatch.tap()
        }
        // The title screen comes back where it was left: scrolled down to "All bags" at the end of its list. Since the
        // Highlight keeps its place while it loads (M14-T78) the list is longer than a window, so the scene with
        // `shelf-scan` is above the window and the list no longer builds it: scroll back to the top first.
        XCTAssertTrue(UITestKit.element("shelf-title", in: app).waitForExistence(timeout: 10), "the title screen")
        UITestKit.scrollToTop(app, until: app.buttons["shelf-scan"])
        XCTAssertTrue(app.buttons["shelf-scan"].waitForExistence(timeout: 10), "the title screen")
    }

    /// Swipes `row` to the left until the action button named `label` shows, and taps it. The swipe
    /// action is a plain tinted button; identifiers do not survive on swipe actions, so it is found by
    /// its label (as in `AveragesInContextUITests`).
    @MainActor
    private func swipeAndTap(_ label: String, on row: XCUIElement, in app: XCUIApplication) -> Bool {
        let action = app.buttons.matching(NSPredicate(format: "label == %@", label)).firstMatch
        for attempt in 0..<4 {
            guard UITestKit.scrollShelfRowIntoReach(row, in: app) else {
                continue
            }
            if !action.exists {
                if attempt % 2 == 0 {
                    row.swipeLeft(velocity: .slow)
                } else {
                    let start = row.coordinate(withNormalizedOffset: CGVector(dx: 0.9, dy: 0.5))
                    let end = row.coordinate(withNormalizedOffset: CGVector(dx: 0.4, dy: 0.5))
                    start.press(forDuration: 0.1, thenDragTo: end)
                }
            }
            if action.waitForExistence(timeout: 5), action.isHittable {
                XCTAssertGreaterThanOrEqual(action.frame.height, 44 - 0.01, "the swipe action is at least 44 points high")
                action.tap()
                return true
            }
        }
        return false
    }

    @MainActor
    private func waitForCount(_ query: XCUIElementQuery, _ count: Int, timeout: TimeInterval = 10) -> Bool {
        let reached = expectation(for: NSPredicate(format: "count == %d", count), evaluatedWith: query)
        return XCTWaiter().wait(for: [reached], timeout: timeout) == .completed
    }

    /// Mark finished by the swipe action: the bag leaves the scene and the group "Finished" lists
    /// it; put it back by the swipe action; mark finished again by the switch on the bag screen.
    /// One launch.
    @MainActor
    func testAFinishedBagLeavesTheSceneAndIsListedUnderFinishedAndCanBePutBack() throws {
        let app = requireShelf()
        let tiles = app.buttons.matching(identifier: "home-bag-tile")
        XCTAssertTrue(tiles.firstMatch.waitForExistence(timeout: 10))
        let bagCount = tiles.count
        XCTAssertEqual(bagCount, 2, "the fixture has two bags")
        let rows = app.buttons.matching(identifier: "shelf-entry-row")
        let finishedRows = app.buttons.matching(identifier: "shelf-finished-row")
        XCTAssertEqual(finishedRows.count, 0)

        // The swipe action on a card of the list "All bags".
        XCTAssertTrue(UITestKit.expandBags(in: app), "All bags did not open")
        XCTAssertTrue(rows.firstMatch.waitForExistence(timeout: 30), "the list did not appear")
        XCTAssertTrue(swipeAndTap("Mark as finished", on: rows.element(boundBy: 0), in: app), "no swipe action on the bag card")
        backToTitleScreen(app)
        XCTAssertTrue(waitForCount(tiles, bagCount - 1), "the bag did not leave the scene")
        // The group "Finished" starts collapsed (M2-T82): open it before looking at its cards.
        XCTAssertTrue(UITestKit.expandFinished(in: app), "the Finished group did not open")
        // The finished cards are a subsection of "Your bags" (M2-T173): right under the current bag cards, one short scroll.
        XCTAssertTrue(UITestKit.scrollUntilHittable(finishedRows.firstMatch, in: app), "the finished card did not come into view")
        XCTAssertTrue(waitForCount(finishedRows, 1), "the bag is not under Finished")
        // The place (M2-T173): the sub-header comes after the last current bag card and before its finished cards.
        let subheader = app.buttons["shelf-finished-header"]
        XCTAssertEqual(subheader.value as? String, "Expanded")
        XCTAssertGreaterThanOrEqual(subheader.frame.height, 44 - 0.01)
        XCTAssertLessThan(subheader.frame.minY, finishedRows.firstMatch.frame.minY, "the sub-header is above its cards")
        let lastCurrent = rows.element(boundBy: rows.count - 1)
        XCTAssertGreaterThan(rows.count, 0, "the other bag is still current")
        if lastCurrent.isHittable {
            XCTAssertLessThanOrEqual(lastCurrent.frame.maxY, subheader.frame.minY + 0.01, "the sub-header is under the current bags")
        }
        // Add Brew is on the title screen: the other bag is still there for it.
        backToTitleScreen(app)
        let addBrew = UITestKit.element("home-add-brew", in: app)
        XCTAssertTrue(addBrew.waitForExistence(timeout: 10), "Add Brew is not on the title screen")
        XCTAssertTrue(addBrew.isEnabled, "the other bag is still there for Add Brew")
        XCTAssertTrue(UITestKit.expandFinished(in: app), "the Finished group did not open again")
        XCTAssertTrue(UITestKit.scrollUntilHittable(finishedRows.firstMatch, in: app), "the finished card did not come back into view")

        // Put back by the swipe action of the finished card.
        XCTAssertTrue(swipeAndTap("Put back on the shelf", on: finishedRows.element(boundBy: 0), in: app), "no swipe action on the finished card")
        XCTAssertTrue(waitForCount(finishedRows, 0), "the finished card did not leave the group")
        backToTitleScreen(app)
        XCTAssertTrue(waitForCount(tiles, bagCount), "the bag did not come back to the scene")

        // The switch on the bag screen: it writes at once.
        XCTAssertTrue(UITestKit.expandBags(in: app), "All bags did not open")
        let row = rows.element(boundBy: 0)
        XCTAssertTrue(UITestKit.scrollShelfRowIntoReach(row, in: app))
        row.tap()
        let finished = UITestKit.element("shelf-entry-finished", in: app)
        XCTAssertTrue(UITestKit.element("shelf-entry-brew", in: app).waitForExistence(timeout: 15), "the bag screen did not open")
        XCTAssertTrue(UITestKit.scrollUntilHittable(finished, in: app), "the bag screen has no Finished switch in reach")
        XCTAssertEqual(finished.label, "Finished")
        // A toggle button in the action row (M2-T118): tap it and wait for the value; retry when a tap does not land.
        var isOn = false
        for _ in 0..<3 where !isOn {
            XCTAssertTrue(UITestKit.scrollUntilHittable(finished, in: app), "the button did not come into view")
            XCTAssertGreaterThanOrEqual(finished.frame.height, 44 - 0.01)
            finished.tap()
            let on = XCTNSPredicateExpectation(predicate: NSPredicate(format: "value == %@", "On"), object: finished)
            isOn = XCTWaiter().wait(for: [on], timeout: 3) == .completed
        }
        XCTAssertTrue(isOn, "the button did not turn on: \(finished.value as? String ?? "none")")
        backToTitleScreen(app)
        XCTAssertTrue(waitForCount(tiles, bagCount - 1, timeout: 15), "the bag did not leave the scene")
        XCTAssertTrue(UITestKit.expandFinished(in: app), "the Finished group did not open")
        XCTAssertTrue(UITestKit.scrollUntilHittable(finishedRows.firstMatch, in: app), "the finished card did not come into view")
        XCTAssertTrue(waitForCount(finishedRows, 1), "the bag is not under Finished")
    }

    /// Add Brew starts with the selected bag; tapping the bag lists the current bags as cards; one
    /// tap on the other bag returns to the form; the brew is saved on it (the rating screen shows
    /// its bean). Taps: Add Brew, the bag, the other card, Save: four, then the rating.
    @MainActor
    func testAddBrewChangesTheBagWithOneTapAndSavesOnIt() throws {
        let app = requireShelf()
        let addBrew = app.buttons["home-add-brew"]
        XCTAssertTrue(addBrew.waitForExistence(timeout: 10))
        addBrew.tap()
        let bean = UITestKit.element("brew-bean", in: app)
        XCTAssertTrue(bean.waitForExistence(timeout: 15), "the brew form did not open")
        let before = bean.label
        XCTAssertTrue(before.hasPrefix("Bag: "), "the bag row says which bag is selected: \(before)")
        XCTAssertGreaterThanOrEqual(bean.frame.height, 44 - 0.01)
        bean.tap()

        let cards = app.buttons.matching(identifier: "brew-bag-choice")
        XCTAssertTrue(cards.firstMatch.waitForExistence(timeout: 10), "the list of bags did not open")
        XCTAssertEqual(cards.count, 2, "both fixture bags are current")
        XCTAssertEqual(cards.allElementsBoundByIndex.filter(\.isSelected).count, 1, "one card is selected")
        let other = try XCTUnwrap(cards.allElementsBoundByIndex.first { !$0.isSelected }, "the other card")
        XCTAssertGreaterThanOrEqual(other.frame.height, 44 - 0.01)
        // The card's label is the bag's name, with ", Overall 6.9" when it has a score.
        let name = other.label.components(separatedBy: ", Overall").first ?? other.label
        other.tap()

        // Back on the form, with the other bag.
        let save = app.buttons["brew-save"]
        XCTAssertTrue(save.waitForExistence(timeout: 10))
        XCTAssertTrue(save.isEnabled, "the method stays, so the brew can be saved")
        XCTAssertNotEqual(bean.label, before, "the form shows the other bag")
        XCTAssertTrue(bean.label.contains(name), "the form shows the card's bag: \(bean.label) vs \(name)")
        save.tap()

        // The rating of the new brew names the bag it was saved on.
        let rated = UITestKit.element("rating-bean", in: app)
        XCTAssertTrue(rated.waitForExistence(timeout: 15), "the rating did not open")
        XCTAssertTrue(rated.label.contains(name), "the brew is on the chosen bag: \(rated.label)")
        // The rating screen reads the bag from the saved brew (`RatingFormModel.bean`), so this is the
        // brew's own bag; the unit test `BagChoiceTests` checks the other bag's brew list and the first
        // bag's empty one. A UI check of the Brews list would add a launch-sized detour, so none here.
    }
}
