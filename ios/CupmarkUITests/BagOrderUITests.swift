import XCTest

/// The order of the bags (M2-T78, ADR 0041) on the `shelf` launch (two bags, never ordered): the
/// first bag of the scene is the default for Add Brew, and "Set as primary" in the top box of the other bag's screen
/// makes it the one Add Brew opens with (M2-T178; Move up and Move down stay on the shelf's tiles, whose VoiceOver
/// actions XCTest cannot run; `HomeBagTileActionTests` covers them). A tap on a tile opens the bag (M14-T6, ADR 0074 c):
/// the small menu of M2-T123 with "Set as primary" and "More" is gone.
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
        UITestKit.poll(timeout: timeout, interval: 0.5) { tilesInOrder(app).first?.label.hasPrefix(name) == true }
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
        XCTAssertTrue(UITestKit.waitUntilClosed(bean, behind: addBrew), "the brew form did not close")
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

    /// "Set as primary" in the top box of the bag screen (M2-T178): the second bag has the button, the first bag shows
    /// the label "Primary" and no button. A tap writes at once, the button turns into the label, the bag is the first tile
    /// and Add Brew opens with it. One launch.
    @MainActor
    func testSetAsPrimaryInTheTopBoxMakesTheBagTheFirstOne() throws {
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

        // The first bag: the label, no button.
        XCTAssertTrue(UITestKit.scrollUntilHittable(ordered[0], in: app), "the first bag is not in reach")
        XCTAssertTrue(UITestKit.openBag(fromTile: ordered[0], in: app), "one tap on the tile did not open the bag")
        XCTAssertTrue(UITestKit.element("shelf-entry-brew", in: app).waitForExistence(timeout: 15), "the bag screen did not open")
        XCTAssertTrue(UITestKit.element("shelf-entry-primary", in: app).exists, "the first bag says it is primary")
        XCTAssertEqual(UITestKit.element("shelf-entry-primary", in: app).label, "Primary")
        XCTAssertFalse(UITestKit.element("shelf-entry-make-primary", in: app).exists, "no button on the first bag")
        app.navigationBars.buttons.firstMatch.tap()

        // The second bag: the button.
        let secondTile = tilesInOrder(app)[1]
        XCTAssertTrue(UITestKit.scrollUntilHittable(secondTile, in: app), "the second bag is not in reach")
        XCTAssertTrue(UITestKit.openBag(fromTile: secondTile, in: app), "one tap on the tile did not open the bag")
        let button = UITestKit.element("shelf-entry-make-primary", in: app)
        XCTAssertTrue(button.waitForExistence(timeout: 15), "the second bag has no Set as primary")
        XCTAssertEqual(button.label, "Set as primary")
        XCTAssertGreaterThanOrEqual(button.frame.height, 44 - 0.01)
        XCTAssertFalse(UITestKit.element("shelf-entry-primary", in: app).exists)
        XCTAssertFalse(UITestKit.element("form-order-header", in: app).exists, "Order in shelf is gone")
        XCTAssertFalse(UITestKit.element("shelf-entry-move-up", in: app).exists)
        XCTAssertFalse(UITestKit.element("shelf-entry-move-down", in: app).exists)
        button.tap()
        let label = UITestKit.element("shelf-entry-primary", in: app)
        XCTAssertTrue(label.waitForExistence(timeout: 10), "the button did not turn into the label")
        XCTAssertFalse(button.exists)
        app.navigationBars.buttons.firstMatch.tap()

        XCTAssertTrue(waitForFirstTile(app, named: second), "the bags did not change places")
        let after = bagAddBrewOpensWith(app)
        XCTAssertTrue(after.contains(second), "Add Brew opens with the primary bag: \(after) vs \(second)")
    }

    /// One tap on the second bag opens its screen (M14-T6): no menu, no "More"; back on the shelf nothing changed, so
    /// opening a bag never reorders. "Set as primary" is on that screen (the test above).
    @MainActor
    func testOneTapOnATileOpensTheBagAndThereIsNoMenu() throws {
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
        // Exactly one tap.
        secondTile.tap()
        XCTAssertTrue(UITestKit.element("shelf-entry-brew", in: app).waitForExistence(timeout: 15), "one tap did not open the bag")
        XCTAssertFalse(app.buttons["home-bag-menu-primary"].exists, "the tile's menu is gone")
        XCTAssertFalse(app.buttons["home-bag-menu-more"].exists, "the tile's menu is gone")
        XCTAssertFalse(app.buttons["More"].exists, "no More entry")
        // The screen is the tapped bag's, and "Set as primary" is there.
        let bean = UITestKit.element("shelf-entry-bean", in: app)
        XCTAssertTrue(bean.waitForExistence(timeout: 10))
        XCTAssertTrue(bean.label.contains(second), "the bag screen is not the tapped bag's: \(bean.label) vs \(second)")
        XCTAssertTrue(UITestKit.element("shelf-entry-make-primary", in: app).exists, "Set as primary is on the bag screen")
        attachDiagnostics(app, "the bag a tile opens")
        app.navigationBars.buttons.firstMatch.tap()

        XCTAssertTrue(waitForFirstTile(app, named: first), "opening a bag changed the order")
        XCTAssertEqual(tilesInOrder(app).map { name($0.label) }, [first, second])
    }

    /// "Set as primary" on a bag of the second page: the shelf goes to the first page, where the bag now stands
    /// first (M2-T153). Pages of two tiles, so the fixture's second bag is alone on the second page.
    @MainActor
    func testSetAsPrimaryOnTheSecondPageShowsTheFirstPageWithTheBag() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: ["-CupmarkTilesPerPage", "2"])
        let tiles = app.buttons.matching(identifier: "home-bag-tile")
        XCTAssertTrue(tiles.firstMatch.waitForExistence(timeout: 30), "the shelf did not appear")
        XCTAssertEqual(tiles.count, 1, "one bag on the first page")
        let first = name(tiles.firstMatch.label)
        let next = app.buttons["home-carousel-next"]
        XCTAssertTrue(UITestKit.scrollUntilHittable(next, in: app), "the arrow is not in reach")
        next.tap()
        let scan = app.buttons["shelf-scan"]
        // Positive sign: the bag of page 2 has arrived (its label changed) and stands still; the scan tile is then gone.
        XCTAssertTrue(UITestKit.poll(timeout: 10) { tiles.firstMatch.exists && name(tiles.firstMatch.label) != first }, "the second page is not shown")
        UITestKit.waitUntilSettled(tiles.firstMatch)
        XCTAssertFalse(scan.exists, "the second page is not shown")
        XCTAssertEqual(tiles.count, 1)
        let second = name(tiles.firstMatch.label)
        XCTAssertNotEqual(first, second)

        // One tap opens the bag (M14-T6); "Set as primary" is in its top box (M2-T178).
        XCTAssertTrue(UITestKit.openBag(fromTile: tiles.firstMatch, in: app), "one tap on the tile did not open the bag")
        let primary = app.buttons["shelf-entry-make-primary"]
        XCTAssertTrue(primary.waitForExistence(timeout: 15), "the bag screen has no Set as primary")
        primary.tap()
        XCTAssertTrue(UITestKit.element("shelf-entry-primary", in: app).waitForExistence(timeout: 10), "the button did not turn into the label")
        app.navigationBars.buttons.firstMatch.tap()

        XCTAssertTrue(scan.waitForExistence(timeout: 10), "the shelf did not go to the first page")
        XCTAssertTrue(waitForFirstTile(app, named: second), "the bag does not stand first there")
        XCTAssertTrue(tiles.firstMatch.isHittable)
        XCTAssertGreaterThan(tiles.firstMatch.frame.minX, scan.frame.minX, "after the scan tile")
        XCTAssertEqual(tiles.count, 1, "only the first page is built")
        XCTAssertFalse(app.buttons["home-carousel-previous"].isEnabled, "it is the first page")
        attachDiagnostics(app, "after Set as primary from the second page")
    }

    /// The primary bag opens with one tap too, and shows "Primary" and no button. A long press is not a command: it
    /// does not reorder the bags (whether it counts as a tap is the system's choice; it may open the bag).
    @MainActor
    func testThePrimaryBagOpensWithOneTapAndALongPressDoesNotReorder() throws {
        let app = UITestKit.launch(screen: "shelf")
        let tiles = app.buttons.matching(identifier: "home-bag-tile")
        XCTAssertTrue(tiles.firstMatch.waitForExistence(timeout: 30), "the shelf did not appear")
        let ordered = tilesInOrder(app)
        XCTAssertEqual(ordered.count, 2)
        let first = name(ordered[0].label)
        let second = name(ordered[1].label)

        // A long press is not a command: the order stays.
        let other = ordered[1]
        XCTAssertTrue(UITestKit.scrollUntilHittable(other, in: app), "the second bag is not in reach")
        other.press(forDuration: 1.0)
        if UITestKit.element("shelf-entry-brew", in: app).waitForExistence(timeout: 3) {
            app.navigationBars.buttons.firstMatch.tap()
            XCTAssertTrue(tiles.firstMatch.waitForExistence(timeout: 10), "the shelf did not come back")
        }
        XCTAssertFalse(app.buttons["home-bag-menu-more"].exists, "the tile's menu is gone")
        XCTAssertEqual(tilesInOrder(app).map { name($0.label) }, [first, second], "a long press reordered the bags")

        let firstTile = tilesInOrder(app)[0]
        XCTAssertTrue(UITestKit.scrollUntilHittable(firstTile, in: app), "the first bag is not in reach")
        firstTile.tap()
        XCTAssertTrue(UITestKit.element("shelf-entry-brew", in: app).waitForExistence(timeout: 15), "one tap did not open the primary bag")
        XCTAssertFalse(app.buttons["home-bag-menu-more"].exists, "the tile's menu is gone")
        XCTAssertTrue(UITestKit.element("shelf-entry-primary", in: app).exists, "the first bag says it is primary")
        XCTAssertFalse(UITestKit.element("shelf-entry-make-primary", in: app).exists, "no button on the primary bag")
    }
}
