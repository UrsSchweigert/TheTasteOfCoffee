import XCTest

/// The order of the bags (M2-T78, ADR 0041) on the `shelf` launch (two bags, never ordered): the
/// first bag of the scene is the default for Add Brew, and "Move down" on it makes the other bag
/// the one Add Brew opens with. The move is taken from the bag's context menu (a long press), the
/// same move as its VoiceOver action; XCTest cannot run a custom accessibility action. The rules
/// are in the unit tests (`ShelfOrderTests`). One launch; nothing is typed (invariant 1).
final class BagOrderUITests: XCTestCase {
    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    /// The bag's name in a tile's label ("Name, Overall 6.9").
    private func name(_ label: String) -> String {
        label.components(separatedBy: ", Overall").first ?? label
    }

    @MainActor
    private func waitFor(_ format: String, _ argument: String, on element: XCUIElement, timeout: TimeInterval = 10) -> Bool {
        let reached = XCTNSPredicateExpectation(predicate: NSPredicate(format: format, argument), object: element)
        return XCTWaiter().wait(for: [reached], timeout: timeout) == .completed
    }

    /// Opens Add Brew, reads which bag the form is on, and closes the form again (Cancel).
    @MainActor
    private func bagAddBrewOpensWith(_ app: XCUIApplication) -> String {
        let addBrew = app.buttons["home-add-brew"]
        XCTAssertTrue(addBrew.waitForExistence(timeout: 10))
        XCTAssertTrue(UITestKit.scrollUntilHittable(addBrew, in: app), "Add Brew is not in reach")
        addBrew.tap()
        let bean = UITestKit.element("brew-bean", in: app)
        XCTAssertTrue(bean.waitForExistence(timeout: 15), "the brew form did not open")
        let label = bean.label
        let cancel = app.buttons["brew-cancel"]
        XCTAssertTrue(cancel.waitForExistence(timeout: 5))
        cancel.tap()
        let gone = XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == false"), object: bean)
        XCTAssertEqual(XCTWaiter().wait(for: [gone], timeout: 10), .completed, "the brew form did not close")
        return label
    }

    @MainActor
    func testMoveDownOnTheFirstBagChangesTheBagAddBrewOpensWith() throws {
        let app = UITestKit.launch(screen: "shelf")
        let tiles = app.buttons.matching(identifier: "home-bag-tile")
        XCTAssertTrue(tiles.firstMatch.waitForExistence(timeout: 30), "the shelf did not appear")
        XCTAssertEqual(tiles.count, 2, "the fixture has two bags")
        let first = name(tiles.element(boundBy: 0).label)
        let second = name(tiles.element(boundBy: 1).label)
        XCTAssertNotEqual(first, second, "the fixture's bags have different names")

        // The default: the first bag of the scene.
        let before = bagAddBrewOpensWith(app)
        XCTAssertTrue(before.contains(first), "Add Brew opens with the first bag: \(before) vs \(first)")

        // "Move down" in the first bag's context menu; it has no "Move up".
        let tile = tiles.element(boundBy: 0)
        XCTAssertTrue(UITestKit.scrollUntilHittable(tile, in: app), "the first bag is not in reach")
        let moveDown = app.buttons.matching(NSPredicate(format: "label == %@", "Move down")).firstMatch
        for _ in 0..<3 where !moveDown.exists {
            tile.press(forDuration: 1.5)
            _ = moveDown.waitForExistence(timeout: 5)
        }
        XCTAssertTrue(moveDown.exists, "the bag has no Move down in its menu")
        XCTAssertFalse(app.buttons.matching(NSPredicate(format: "label == %@", "Move up")).firstMatch.exists, "the first bag cannot move up")
        moveDown.tap()

        // The other bag is first in the scene now, and Add Brew opens with it.
        XCTAssertTrue(waitFor("label BEGINSWITH %@", second, on: tiles.element(boundBy: 0)), "the bags did not change places")
        let after = bagAddBrewOpensWith(app)
        XCTAssertTrue(after.contains(second), "Add Brew opens with the moved-up bag: \(after) vs \(second)")
    }
}
