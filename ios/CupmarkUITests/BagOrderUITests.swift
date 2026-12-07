import XCTest

/// The order of the bags (M2-T78, ADR 0041) on the `shelf` launch (two bags, never ordered): the
/// first bag of the scene is the default for Add Brew, and "Set as primary" in the top box of the other bag's screen
/// makes it the one Add Brew opens with (M2-T178; Move up and Move down stay on the shelf's tiles, whose VoiceOver
/// actions XCTest cannot run). A tap on a tile opens a small menu at
/// the tile (M2-T123): "Set as primary" moves the bag first, "More" opens it; the primary bag's menu
/// has only "More".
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
        XCTAssertTrue(UITestKit.openBag(fromTile: ordered[0], in: app), "the tile's menu did not offer More")
        XCTAssertTrue(UITestKit.element("shelf-entry-brew", in: app).waitForExistence(timeout: 15), "the bag screen did not open")
        XCTAssertTrue(UITestKit.element("shelf-entry-primary", in: app).exists, "the first bag says it is primary")
        XCTAssertEqual(UITestKit.element("shelf-entry-primary", in: app).label, "Primary")
        XCTAssertFalse(UITestKit.element("shelf-entry-make-primary", in: app).exists, "no button on the first bag")
        app.navigationBars.buttons.firstMatch.tap()

        // The second bag: the button.
        let secondTile = tilesInOrder(app)[1]
        XCTAssertTrue(UITestKit.scrollUntilHittable(secondTile, in: app), "the second bag is not in reach")
        XCTAssertTrue(UITestKit.openBag(fromTile: secondTile, in: app), "the tile's menu did not offer More")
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

    /// A tap on the second bag opens the menu at its tile with both entries and nothing else happens;
    /// "Set as primary" makes it the first bag, which Add Brew opens with, and does not open it.
    @MainActor
    func testSetAsPrimaryInTheTilesMenuMakesTheBagTheFirstOne() throws {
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
        let tileFrame = secondTile.frame
        secondTile.tap()
        let primary = app.buttons["home-bag-menu-primary"]
        let more = app.buttons["home-bag-menu-more"]
        XCTAssertTrue(primary.waitForExistence(timeout: 10), "the menu did not open")
        XCTAssertTrue(more.exists)
        XCTAssertEqual(primary.label, "Set as primary")
        XCTAssertEqual(more.label, "More")
        XCTAssertGreaterThanOrEqual(primary.frame.height, 44 - 0.01)
        XCTAssertGreaterThanOrEqual(more.frame.height, 44 - 0.01)
        XCTAssertFalse(UITestKit.element("shelf-entry-brew", in: app).exists, "the tap opened the bag, not the menu")
        // At the tile: the menu starts under the tile's middle and spans its centre line.
        XCTAssertGreaterThan(primary.frame.minY, tileFrame.midY, "the menu is below the tile")
        XCTAssertLessThan(primary.frame.minY, tileFrame.maxY + 60, "the menu is at the tile")
        XCTAssertLessThanOrEqual(primary.frame.minX, tileFrame.midX)
        XCTAssertGreaterThanOrEqual(primary.frame.maxX, tileFrame.midX)
        attachDiagnostics(app, "the tile menu")

        primary.tap()
        XCTAssertTrue(waitForFirstTile(app, named: second), "Set as primary did not make the bag the first one")
        XCTAssertTrue(more.waitForNonExistence(timeout: 10), "the menu stayed open")
        XCTAssertFalse(UITestKit.element("shelf-entry-brew", in: app).exists, "Set as primary opened the bag")
        let after = bagAddBrewOpensWith(app)
        XCTAssertTrue(after.contains(second), "Add Brew opens with the primary bag: \(after) vs \(second)")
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
        XCTAssertTrue(scan.waitForNonExistence(timeout: 10), "the second page is not shown")
        XCTAssertEqual(tiles.count, 1)
        let second = name(tiles.firstMatch.label)
        XCTAssertNotEqual(first, second)

        tiles.firstMatch.tap()
        let primary = app.buttons["home-bag-menu-primary"]
        XCTAssertTrue(primary.waitForExistence(timeout: 10), "the menu did not open")
        primary.tap()

        XCTAssertTrue(scan.waitForExistence(timeout: 10), "the shelf did not go to the first page")
        XCTAssertTrue(waitForFirstTile(app, named: second), "the bag does not stand first there")
        XCTAssertTrue(tiles.firstMatch.isHittable)
        XCTAssertGreaterThan(tiles.firstMatch.frame.minX, scan.frame.minX, "after the scan tile")
        XCTAssertEqual(tiles.count, 1, "only the first page is built")
        XCTAssertFalse(app.buttons["home-carousel-previous"].isEnabled, "it is the first page")
        attachDiagnostics(app, "after Set as primary from the second page")
    }

    /// The primary bag's menu holds only "More"; a tap outside closes it without opening anything,
    /// and "More" opens the bag screen. A long press does not reorder the bags any more.
    @MainActor
    func testThePrimaryBagsMenuHasOnlyMoreAndATapOutsideClosesIt() throws {
        let app = UITestKit.launch(screen: "shelf")
        let tiles = app.buttons.matching(identifier: "home-bag-tile")
        XCTAssertTrue(tiles.firstMatch.waitForExistence(timeout: 30), "the shelf did not appear")
        let ordered = tilesInOrder(app)
        XCTAssertEqual(ordered.count, 2)
        let first = name(ordered[0].label)
        let second = name(ordered[1].label)

        let firstTile = ordered[0]
        XCTAssertTrue(UITestKit.scrollUntilHittable(firstTile, in: app), "the first bag is not in reach")
        firstTile.tap()
        let primary = app.buttons["home-bag-menu-primary"]
        let more = app.buttons["home-bag-menu-more"]
        XCTAssertTrue(more.waitForExistence(timeout: 10), "the menu did not open")
        XCTAssertFalse(primary.exists, "the primary bag offers only More")

        // Outside: low on the screen, where the popover is not.
        app.windows.firstMatch.coordinate(withNormalizedOffset: CGVector(dx: 0.9, dy: 0.9)).tap()
        XCTAssertTrue(more.waitForNonExistence(timeout: 10), "a tap outside did not close the menu")
        XCTAssertTrue(UITestKit.element("shelf-title", in: app).exists, "still on the shelf")
        XCTAssertFalse(UITestKit.element("shelf-entry-brew", in: app).exists, "the tap outside opened the bag")

        // A long press is not a command: the order stays.
        let other = tilesInOrder(app)[1]
        other.press(forDuration: 1.0)
        if more.waitForExistence(timeout: 3) {
            app.windows.firstMatch.coordinate(withNormalizedOffset: CGVector(dx: 0.9, dy: 0.9)).tap()
            XCTAssertTrue(more.waitForNonExistence(timeout: 10))
        }
        XCTAssertEqual(tilesInOrder(app).map { name($0.label) }, [first, second], "a long press reordered the bags")

        XCTAssertTrue(UITestKit.openBag(fromTile: tilesInOrder(app)[0], in: app), "no More in the menu")
        XCTAssertTrue(UITestKit.element("shelf-entry-brew", in: app).waitForExistence(timeout: 15), "More did not open the bag")
        XCTAssertFalse(more.exists, "the menu stayed over the bag screen")
    }
}
