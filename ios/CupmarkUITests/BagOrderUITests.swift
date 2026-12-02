import XCTest

/// The order of the bags (M2-T78, ADR 0041) on the `shelf` launch (two bags, never ordered): the
/// first bag of the scene is the default for Add Brew, and "Move down" on its bag screen makes the
/// other bag the one Add Brew opens with ("Move up" brings it back). The buttons are the same move
/// as the tiles' VoiceOver actions, which XCTest cannot run. A long press on a tile makes that bag
/// the default and first (M2-T85; the drag of M2-T78 was dropped), a quick tap still opens it.
/// The rules are in the unit tests (`ShelfOrderTests`). One launch; nothing is typed (invariant 1).
final class BagOrderUITests: XCTestCase {
    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    /// The bag's name in a tile's label ("Name, Overall 6.9").
    private func name(_ label: String) -> String {
        label.components(separatedBy: ", Overall").first ?? label
    }

    /// The bag tiles from left to right. The accessibility order of the tiles is not their visual
    /// order (the query returned them reversed on iOS 18.6), so every test orders them by position.
    @MainActor
    private func tilesInOrder(_ app: XCUIApplication) -> [XCUIElement] {
        app.buttons.matching(identifier: "home-bag-tile").allElementsBoundByIndex.sorted { $0.frame.minX < $1.frame.minX }
    }

    /// Polls until the left-most tile's label begins with `name`.
    @MainActor
    private func waitForFirstTile(_ app: XCUIApplication, named name: String, timeout: TimeInterval = 15) -> Bool {
        let deadline = Date().addingTimeInterval(timeout)
        while Date() < deadline {
            if tilesInOrder(app).first?.label.hasPrefix(name) == true {
                return true
            }
            Thread.sleep(forTimeInterval: 0.5)
        }
        return false
    }

    @MainActor
    private func printTiles(_ app: XCUIApplication) {
        print("TILES", tilesInOrder(app).map { "\($0.label) x=\($0.frame.minX)" })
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

    /// Attaches the accessibility tree and a screenshot, so a failed run explains itself in the
    /// job log (as `StatisticsMethodPickerUITests` does).
    @MainActor
    private func attachDiagnostics(_ app: XCUIApplication, _ name: String) {
        print(app.debugDescription)
        let tree = XCTAttachment(string: app.debugDescription)
        tree.name = name
        tree.lifetime = .keepAlways
        add(tree)
        let screenshot = XCTAttachment(screenshot: app.screenshot())
        screenshot.name = "\(name) (screenshot)"
        screenshot.lifetime = .keepAlways
        add(screenshot)
    }

    /// Taps a button of the bag screen's "Order on the shelf" section, after scrolling to it.
    @MainActor
    private func tapOrderButton(_ identifier: String, in app: XCUIApplication) {
        let button = UITestKit.element(identifier, in: app)
        // The top of the bag screen first: the section is further down in a lazy list.
        XCTAssertTrue(UITestKit.element("shelf-entry-brew", in: app).waitForExistence(timeout: 15), "the bag screen did not open")
        // The order group starts closed (M2-T110).
        XCTAssertTrue(UITestKit.expandFormSection("form-order", in: app), "the order group did not open")
        if !UITestKit.scrollUntilHittable(button, in: app) {
            attachDiagnostics(app, "missing: \(identifier)")
        }
        XCTAssertTrue(button.isHittable, "\(identifier) is not in reach")
        XCTAssertTrue(button.isEnabled, "\(identifier) can move the bag")
        XCTAssertGreaterThanOrEqual(button.frame.height, 44 - 0.01)
        button.tap()
        // Written at once: the bag is now at the other end, so this button is disabled.
        let disabled = XCTNSPredicateExpectation(predicate: NSPredicate(format: "isEnabled == false"), object: button)
        XCTAssertEqual(XCTWaiter().wait(for: [disabled], timeout: 10), .completed, "\(identifier) did not move the bag")
        app.navigationBars.buttons.firstMatch.tap()
    }

    /// The reliable path, without a long press: "Move down" on the first bag's screen, then "Move up"
    /// on the same bag (now second); each time the first tile and Add Brew follow. One launch.
    @MainActor
    func testMoveDownAndMoveUpOnTheBagScreenChangeTheBagAddBrewOpensWith() throws {
        let app = UITestKit.launch(screen: "shelf")
        let tiles = app.buttons.matching(identifier: "home-bag-tile")
        XCTAssertTrue(tiles.firstMatch.waitForExistence(timeout: 30), "the shelf did not appear")
        XCTAssertEqual(tiles.count, 2, "the fixture has two bags")
        printTiles(app)
        let ordered = tilesInOrder(app)
        XCTAssertEqual(ordered.count, 2)
        let first = name(ordered[0].label)
        let second = name(ordered[1].label)
        XCTAssertNotEqual(first, second, "the fixture's bags have different names")

        // Open the first bag from its tile and move it down.
        let firstTile = tilesInOrder(app)[0]
        XCTAssertTrue(UITestKit.scrollUntilHittable(firstTile, in: app), "the first bag is not in reach")
        firstTile.tap()
        tapOrderButton("shelf-entry-move-down", in: app)
        XCTAssertTrue(waitForFirstTile(app, named: second), "the bags did not change places")
        let afterDown = bagAddBrewOpensWith(app)
        XCTAssertTrue(afterDown.contains(second), "Add Brew opens with the other bag: \(afterDown) vs \(second)")

        // The same bag, now second: its card in the shelf list (whose order does not change), then Move up.
        // The card is in "Your bags", which starts collapsed (M2-T82).
        XCTAssertTrue(UITestKit.expandBags(in: app), "the bag section did not open")
        let row = app.buttons.matching(identifier: "shelf-entry-row").matching(NSPredicate(format: "label CONTAINS %@", first)).firstMatch
        XCTAssertTrue(UITestKit.scrollShelfRowIntoReach(row, in: app), "the moved bag's card is not in reach")
        row.tap()
        tapOrderButton("shelf-entry-move-up", in: app)
        UITestKit.scrollToTop(app, until: tiles.firstMatch)
        XCTAssertTrue(waitForFirstTile(app, named: first), "the bag did not come back to the front")
        let afterUp = bagAddBrewOpensWith(app)
        XCTAssertTrue(afterUp.contains(first), "Add Brew opens with the first bag again: \(afterUp) vs \(first)")
    }

    /// A long press on the second bag makes it the first (the default, with the star) and does not
    /// open it; a quick tap on the tile then opens the bag screen. Nothing is dragged.
    @MainActor
    func testALongPressMakesTheBagTheDefaultAndATapStillOpensIt() throws {
        let app = UITestKit.launch(screen: "shelf")
        let tiles = app.buttons.matching(identifier: "home-bag-tile")
        XCTAssertTrue(tiles.firstMatch.waitForExistence(timeout: 30), "the shelf did not appear")
        XCTAssertEqual(tiles.count, 2, "the fixture has two bags")
        printTiles(app)
        let ordered = tilesInOrder(app)
        XCTAssertEqual(ordered.count, 2)
        let first = name(ordered[0].label)
        let second = name(ordered[1].label)
        XCTAssertNotEqual(first, second, "the fixture's bags have different names")

        let secondTile = ordered[1]
        XCTAssertTrue(UITestKit.scrollUntilHittable(secondTile, in: app), "the second bag is not in reach")
        secondTile.press(forDuration: 1.0)
        XCTAssertTrue(waitForFirstTile(app, named: second), "the long press did not make the bag the first one")
        // The release of the press must not open the bag (wait for a push that would be late).
        Thread.sleep(forTimeInterval: 2)
        XCTAssertFalse(UITestKit.element("shelf-entry-brew", in: app).exists, "the long press opened the bag")
        let afterPress = bagAddBrewOpensWith(app)
        XCTAssertTrue(afterPress.contains(second), "Add Brew opens with the long-pressed bag: \(afterPress) vs \(second)")

        // A quick tap still opens the bag.
        UITestKit.scrollToTop(app, until: tiles.firstMatch)
        let firstTile = tilesInOrder(app)[0]
        XCTAssertTrue(UITestKit.scrollUntilHittable(firstTile, in: app), "the first bag is not in reach")
        firstTile.tap()
        XCTAssertTrue(UITestKit.element("shelf-entry-brew", in: app).waitForExistence(timeout: 15), "a tap did not open the bag")
    }

    /// A press held for 3 s on the second bag makes it first and never opens it, however long the
    /// finger stays down.
    @MainActor
    func testALongHoldNeverOpensTheBag() throws {
        let app = UITestKit.launch(screen: "shelf")
        let tiles = app.buttons.matching(identifier: "home-bag-tile")
        XCTAssertTrue(tiles.firstMatch.waitForExistence(timeout: 30), "the shelf did not appear")
        XCTAssertEqual(tiles.count, 2, "the fixture has two bags")
        printTiles(app)
        let ordered = tilesInOrder(app)
        XCTAssertEqual(ordered.count, 2)
        let second = name(ordered[1].label)
        let secondTile = ordered[1]
        XCTAssertTrue(UITestKit.scrollUntilHittable(secondTile, in: app), "the second bag is not in reach")
        secondTile.press(forDuration: 3.0)
        Thread.sleep(forTimeInterval: 2)
        XCTAssertFalse(UITestKit.element("shelf-entry-brew", in: app).exists, "a long hold opened the bag")
        XCTAssertTrue(waitForFirstTile(app, named: second), "the long hold did not make the bag the first one")
    }
}
