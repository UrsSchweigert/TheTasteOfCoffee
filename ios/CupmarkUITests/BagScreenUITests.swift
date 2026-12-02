import XCTest

/// The bag screen, tidied (M2-T110): its groups start closed with a one-line header each, and a wrongly scanned bag
/// (the owner's orange juice) can be removed or swapped for another bean from the screen itself, in plain sight, while
/// a bag with brews keeps the rule of D14 (both off, the reason below). Runs on the `shelf` launch with the Debug-only
/// fixture store: one fixture bag has brews, the other has none. Nothing is typed (invariant 1); elements are found by
/// identifier.
final class BagScreenUITests: XCTestCase {
    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    @MainActor
    private func element(_ identifier: String, in app: XCUIApplication) -> XCUIElement {
        app.descendants(matching: .any).matching(identifier: identifier).firstMatch
    }

    /// Opens the shelf's bags one after the other until one has (or lacks) brews; true when it is open.
    @MainActor
    private func openBag(withBrews wanted: Bool, in app: XCUIApplication) -> Bool {
        guard UITestKit.expandBags(in: app) else {
            return false
        }
        let rows = app.buttons.matching(identifier: "shelf-entry-row")
        guard rows.firstMatch.waitForExistence(timeout: 30) else {
            return false
        }
        for index in 0..<rows.count {
            guard UITestKit.scrollShelfRowIntoReach(rows.element(boundBy: index), in: app) else {
                return false
            }
            rows.element(boundBy: index).tap()
            guard element("shelf-entry-brews", in: app).waitForExistence(timeout: 10) else {
                return false
            }
            let delete = element("shelf-entry-delete", in: app)
            // The bean group is below the brew buttons, in a lazy list: scroll to it (no gesture is needed).
            guard UITestKit.scrollUntilHittable(delete, in: app, attempts: 25) || delete.exists else {
                return false
            }
            if delete.isEnabled == !wanted {
                return true
            }
            app.navigationBars.buttons.firstMatch.tap()
            guard rows.firstMatch.waitForExistence(timeout: 10) else {
                return false
            }
        }
        return false
    }

    /// Every group of the bag screen is closed when the screen opens, shows a one-line header (one line is a header
    /// no taller than two lines of the title font, at the default text size) and opens on a tap.
    @MainActor
    func testTheGroupsOfTheBagScreenStartClosedWithOneLineHeaders() throws {
        let app = UITestKit.launch(screen: "shelf")
        XCTAssertTrue(openBag(withBrews: false, in: app), "a bag without brews did not open")

        for group in ["form-characteristics", "form-averages", "form-dates", "form-bag", "form-order"] {
            let header = app.buttons["\(group)-header"]
            if !UITestKit.scrollUntilHittable(header, in: app, attempts: 25) {
                // The order group is offered only with another bag to move past; the others always.
                XCTAssertEqual(group, "form-order", "\(group): the header is on the bag screen")
                continue
            }
            XCTAssertEqual(header.value as? String, "Collapsed", "\(group) starts collapsed")
            XCTAssertLessThan(header.frame.height, 90, "\(group): the header is one line: \(header.frame.height) points")
        }
        XCTAssertFalse(element("shelf-entry-purchase-date", in: app).exists, "the dates are inside the closed group")
        XCTAssertFalse(element("roast-swatch-row", in: app).exists, "the swatches are inside the closed group")

        XCTAssertTrue(UITestKit.expandFormSection("form-dates", in: app), "the dates open")
        XCTAssertTrue(UITestKit.scrollToMiddle(element("shelf-entry-purchase-date", in: app), in: app), "the purchase date shows once open")
        // And closes again.
        let header = app.buttons["form-dates-header"]
        XCTAssertTrue(UITestKit.scrollUntilHittable(header, in: app), "the dates header is in reach")
        header.tap()
        let closed = XCTNSPredicateExpectation(predicate: NSPredicate(format: "value == %@", "Collapsed"), object: header)
        XCTAssertEqual(XCTWaiter().wait(for: [closed], timeout: 10), .completed, "the dates close again")
    }

    /// A bag without brews can be removed from its screen: "Remove this bag" is a visible button near the top, asks
    /// first, and the bag is gone from the shelf afterwards. Cancelling keeps it.
    @MainActor
    func testABagWithoutBrewsCanBeRemovedAfterAskingFirst() throws {
        let app = UITestKit.launch(screen: "shelf")
        XCTAssertTrue(UITestKit.expandBags(in: app), "the bag section did not open")
        let rows = app.buttons.matching(identifier: "shelf-entry-row")
        XCTAssertTrue(rows.firstMatch.waitForExistence(timeout: 30), "the shelf did not appear")
        let before = rows.count
        let labelsBefore = rows.allElementsBoundByIndex.map(\.label)
        XCTAssertTrue(openBag(withBrews: false, in: app), "a bag without brews did not open")

        let remove = app.buttons["shelf-entry-delete"]
        XCTAssertEqual(remove.label, "Remove this bag")
        XCTAssertTrue(remove.isHittable, "the removal is a visible button on the screen, no gesture needed")
        XCTAssertGreaterThanOrEqual(remove.frame.height, 44 - 0.01)
        let change = app.buttons["shelf-entry-change-bean"]
        XCTAssertTrue(change.isHittable, "the bean choice is in plain sight too")
        XCTAssertTrue(change.label.contains("Choose a different bean"), "the link says what it does: \(change.label)")

        // It asks first (Cancel is tested on its own below).
        remove.tap()
        let confirm = UITestKit.confirmationButton("Remove this bag", in: app)
        XCTAssertNotNil(confirm, "no confirmation")
        XCTAssertTrue(app.staticTexts["Remove this bag from your shelf?"].waitForExistence(timeout: 5), "the confirmation asks first")
        confirm?.tap()

        XCTAssertTrue(UITestKit.expandBags(in: app), "the bag section did not open again")
        XCTAssertTrue(rows.firstMatch.waitForExistence(timeout: 30), "the shelf did not return")
        let gone = XCTNSPredicateExpectation(predicate: NSPredicate(format: "count == %d", before - 1), object: rows)
        XCTAssertEqual(XCTWaiter().wait(for: [gone], timeout: 10), .completed, "the bag is still on the shelf: \(rows.count) of \(before)")
        // The other bags are still there, in their order (M2-T112: the cards below close the gap, none is redrawn away).
        let labelsAfter = rows.allElementsBoundByIndex.map(\.label)
        XCTAssertEqual(labelsAfter.count, before - 1)
        XCTAssertTrue(labelsAfter.allSatisfy { labelsBefore.contains($0) }, "a bag other than the removed one changed: \(labelsAfter) from \(labelsBefore)")
    }

    /// Cancel on the removal of a bag keeps it (M2-T113): the confirmation has its own Cancel button; the bag screen
    /// stays, and the shelf still has every bag after going back.
    @MainActor
    func testCancelOnTheBagRemovalKeepsTheBag() throws {
        let app = UITestKit.launch(screen: "shelf")
        XCTAssertTrue(UITestKit.expandBags(in: app), "the bag section did not open")
        let rows = app.buttons.matching(identifier: "shelf-entry-row")
        XCTAssertTrue(rows.firstMatch.waitForExistence(timeout: 30), "the shelf did not appear")
        let before = rows.count
        XCTAssertTrue(openBag(withBrews: false, in: app), "a bag without brews did not open")

        let remove = app.buttons["shelf-entry-delete"]
        remove.tap()
        XCTAssertTrue(UITestKit.waitForConfirmation(in: app), "no confirmation")
        XCTAssertTrue(UITestKit.confirmationCancel(in: app).exists, "the confirmation has a Cancel button")
        XCTAssertTrue(UITestKit.cancelConfirmation(in: app))
        let closed = XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == false"), object: UITestKit.confirmationCancel(in: app))
        XCTAssertEqual(XCTWaiter().wait(for: [closed], timeout: 10), .completed, "the confirmation did not close")
        XCTAssertTrue(app.buttons["shelf-entry-delete"].exists, "Cancel left the bag screen")

        app.navigationBars.buttons.firstMatch.tap()
        XCTAssertTrue(UITestKit.expandBags(in: app), "the bag section did not open again")
        XCTAssertTrue(rows.firstMatch.waitForExistence(timeout: 30))
        XCTAssertEqual(rows.count, before, "Cancel removed a bag")
    }

    /// A bag with brews keeps the rule of M2-T104: the bean change and the removal are off, the reason is shown.
    @MainActor
    func testABagWithBrewsKeepsBothActionsOffAndSaysWhy() throws {
        let app = UITestKit.launch(screen: "shelf")
        XCTAssertTrue(openBag(withBrews: true, in: app), "a bag with brews did not open")
        XCTAssertFalse(element("shelf-entry-delete", in: app).isEnabled, "the removal is refused")
        XCTAssertFalse(element("shelf-entry-change-bean", in: app).isEnabled, "the bean change is refused")
        XCTAssertTrue(UITestKit.scrollToMiddle(element("shelf-entry-locked-reason", in: app), in: app, attempts: 6), "the reason is explained")
    }

    /// "Choose a different bean" on a bag without brews offers scanning or describing another bean, and leaves the
    /// bag in place until a new one is saved: going back from the scanner keeps it.
    @MainActor
    func testAWronglyScannedBagCanBeSwappedByScanningAgain() throws {
        let app = UITestKit.launch(screen: "shelf")
        XCTAssertTrue(UITestKit.expandBags(in: app), "the bag section did not open")
        let rows = app.buttons.matching(identifier: "shelf-entry-row")
        XCTAssertTrue(rows.firstMatch.waitForExistence(timeout: 30), "the shelf did not appear")
        let before = rows.count
        XCTAssertTrue(openBag(withBrews: false, in: app), "a bag without brews did not open")

        app.buttons["shelf-entry-change-bean"].tap()
        let replace = app.buttons["shelf-entry-replace-bean"]
        XCTAssertTrue(replace.waitForExistence(timeout: 10), "the choice offers scanning or describing another bean")
        XCTAssertGreaterThanOrEqual(replace.frame.height, 44 - 0.01)
        replace.tap()

        // The scanner (on the simulator its fallback) with the way to the pick lists.
        XCTAssertTrue(app.buttons["scanner-pick-list"].waitForExistence(timeout: 30), "the scan flow did not open")
        // Leaving without saving keeps the bag.
        app.navigationBars.buttons.firstMatch.tap()
        XCTAssertTrue(UITestKit.expandBags(in: app), "the bag section did not open again")
        XCTAssertTrue(rows.firstMatch.waitForExistence(timeout: 30), "the shelf did not return")
        XCTAssertEqual(rows.count, before, "the bag stays until a new one is saved")
    }
}
