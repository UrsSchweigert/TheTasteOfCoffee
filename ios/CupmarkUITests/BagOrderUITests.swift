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

    /// The first element of any type whose label is `label` (a menu item need not be a button).
    @MainActor
    private func labelled(_ label: String, in app: XCUIApplication) -> XCUIElement {
        app.descendants(matching: .any).matching(NSPredicate(format: "label == %@", label)).firstMatch
    }

    /// The shelf launch with animations on: a context menu is presented with an animation, and the
    /// menu test that passes (`BrewPhotoGalleryUITests`) launches the same way. Otherwise as
    /// `UITestKit.launch`: the screen argument, English.
    @MainActor
    private func launchShelfWithAnimations() -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = [
            UITestKit.screenArgument, "shelf",
            "-AppleLanguages", "(en)",
            "-AppleLocale", "en_US",
        ]
        app.launch()
        return app
    }

    /// The long-press menu of a bag tile (an extra to the bag screen's buttons, see below).
    @MainActor
    func testMoveDownOnTheFirstBagChangesTheBagAddBrewOpensWith() throws {
        let app = launchShelfWithAnimations()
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
        let moveDown = labelled("Move down", in: app)
        let moveUp = labelled("Move up", in: app)
        // A tile's element frame can be wider than its card and start off screen (run 46383477067:
        // {{-35.1, 101}, {463.3, 174.9}}), so its normalized centre lay on the other bag. Press points
        // on the visible part of the first tile, left to right, right of the scan tile; the menu says
        // which bag was pressed: the first has "Move down" and no "Move up".
        let window = app.windows.firstMatch.frame
        let scan = UITestKit.element("shelf-scan", in: app)
        let frame = tile.frame
        let left = max(frame.minX, window.minX, scan.exists ? scan.frame.maxX : window.minX) + 30
        let right = min(frame.maxX, window.maxX) - 10
        let origin = app.coordinate(withNormalizedOffset: .zero)
        var x = left
        var pressed: [CGFloat] = []
        while x <= right, !moveDown.exists {
            // The frame again: a status-bar tap may have scrolled the list.
            origin.withOffset(CGVector(dx: x, dy: tile.frame.midY)).press(forDuration: 1.2)
            pressed.append(x)
            _ = moveDown.waitForExistence(timeout: 4)
            if moveUp.exists {
                // The press landed on the other bag: stop, the diagnostics below say where.
                break
            }
            if !moveDown.exists {
                // No menu, or one that did not finish presenting: tap the status bar to dismiss it.
                app.coordinate(withNormalizedOffset: CGVector(dx: 0.05, dy: 0.02)).tap()
            }
            x += 40
        }
        if !moveDown.exists || moveUp.exists {
            let frames = tiles.allElementsBoundByIndex.map { "\($0.label): \($0.frame)" }.joined(separator: "; ")
            print("bag tiles: \(frames); scan: \(scan.frame); window: \(window); pressed x: \(pressed)")
            attachDiagnostics(app, "context menu: tiles \(frames); pressed x \(pressed)")
        }
        XCTAssertTrue(moveDown.exists, "the first bag has no Move down in its menu")
        XCTAssertFalse(moveUp.exists, "the menu is not the first bag's: it offers Move up")
        moveDown.tap()

        // The other bag is first in the scene now, and Add Brew opens with it.
        XCTAssertTrue(waitFor("label BEGINSWITH %@", second, on: tiles.element(boundBy: 0)), "the bags did not change places")
        let after = bagAddBrewOpensWith(app)
        XCTAssertTrue(after.contains(second), "Add Brew opens with the moved-up bag: \(after) vs \(second)")
    }

    /// Taps a button of the bag screen's "Order on the shelf" section, after scrolling to it.
    @MainActor
    private func tapOrderButton(_ identifier: String, in app: XCUIApplication) {
        let button = UITestKit.element(identifier, in: app)
        // The top of the bag screen first: the section is further down in a lazy list.
        XCTAssertTrue(UITestKit.element("shelf-entry-brew", in: app).waitForExistence(timeout: 15), "the bag screen did not open")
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
        let first = name(tiles.element(boundBy: 0).label)
        let second = name(tiles.element(boundBy: 1).label)
        XCTAssertNotEqual(first, second, "the fixture's bags have different names")

        // Open the first bag from its tile and move it down.
        let firstTile = tiles.element(boundBy: 0)
        XCTAssertTrue(UITestKit.scrollUntilHittable(firstTile, in: app), "the first bag is not in reach")
        firstTile.tap()
        tapOrderButton("shelf-entry-move-down", in: app)
        XCTAssertTrue(waitFor("label BEGINSWITH %@", second, on: tiles.element(boundBy: 0), timeout: 15), "the bags did not change places")
        let afterDown = bagAddBrewOpensWith(app)
        XCTAssertTrue(afterDown.contains(second), "Add Brew opens with the other bag: \(afterDown) vs \(second)")

        // The same bag, now second: its card in the shelf list (whose order does not change), then Move up.
        let row = app.buttons.matching(identifier: "shelf-entry-row").matching(NSPredicate(format: "label CONTAINS %@", first)).firstMatch
        XCTAssertTrue(UITestKit.scrollShelfRowIntoReach(row, in: app), "the moved bag's card is not in reach")
        row.tap()
        tapOrderButton("shelf-entry-move-up", in: app)
        UITestKit.scrollToTop(app, until: tiles.firstMatch)
        XCTAssertTrue(waitFor("label BEGINSWITH %@", first, on: tiles.element(boundBy: 0), timeout: 15), "the bag did not come back to the front")
        let afterUp = bagAddBrewOpensWith(app)
        XCTAssertTrue(afterUp.contains(first), "Add Brew opens with the first bag again: \(afterUp) vs \(first)")
    }
}
