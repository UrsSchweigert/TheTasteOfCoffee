import XCTest

/// The bag's own bean characteristics on the bag screen (M2-T104, ADR 0052). The app starts on the
/// shelf with the Debug-only fixture store (`UITestFixtures`): the first bag has brews and its bean is
/// arabica with the first roast level of the vocabulary (picked), so its averages section shows the
/// reference card with the roast scale. The test opens that bag (found by its lock reason, not by the
/// order of the shelf), sees the bean change locked and the characteristics editable, picks the darkest
/// swatch and sees the card's roast scale follow and the row marked as the bag's own value; "Use the
/// bean's value" brings the bean's level back. Nothing is typed (invariant 1); elements are found by
/// identifier.
final class BagCharacteristicsUITests: XCTestCase {
    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    @MainActor
    private func element(_ identifier: String, in app: XCUIApplication) -> XCUIElement {
        app.descendants(matching: .any).matching(identifier: identifier).firstMatch
    }

    @MainActor
    private func attachDiagnostics(_ app: XCUIApplication, _ name: String) {
        let attachment = XCTAttachment(string: app.debugDescription)
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }

    /// Waits until `element`'s accessibility value is `expected`; the change follows a tap.
    @MainActor
    private func waitForValue(_ element: XCUIElement, _ expected: String, timeout: TimeInterval = 5) -> Bool {
        let wait = XCTNSPredicateExpectation(predicate: NSPredicate(format: "value == %@", expected), object: element)
        return XCTWaiter().wait(for: [wait], timeout: timeout) == .completed
    }

    /// Scrolls back up (the list builds only the rows near the window, so an element above may not
    /// exist yet) until `element` can be tapped.
    @MainActor
    private func scrollUp(to element: XCUIElement, in app: XCUIApplication, swipes: Int = 10) -> Bool {
        for _ in 0..<swipes where !(element.exists && element.isHittable) {
            app.swipeDown()
        }
        return element.exists && element.isHittable
    }

    /// Opens the shelf's bags one after the other until one shows the lock reason (it has brews).
    @MainActor
    private func openBagWithBrews(in app: XCUIApplication) -> Bool {
        XCTAssertTrue(UITestKit.expandBags(in: app), "the bag section did not open")
        let rows = app.buttons.matching(identifier: "shelf-entry-row")
        guard rows.firstMatch.waitForExistence(timeout: 30) else {
            attachDiagnostics(app, "missing: the shelf")
            return false
        }
        for index in 0..<rows.count {
            XCTAssertTrue(UITestKit.scrollShelfRowIntoReach(rows.element(boundBy: index), in: app), "a bag card did not come into view")
            rows.element(boundBy: index).tap()
            guard element("shelf-entry-brews", in: app).waitForExistence(timeout: 10) else {
                attachDiagnostics(app, "missing: the shelf entry screen")
                return false
            }
            if UITestKit.scrollToMiddle(element("shelf-entry-locked-reason", in: app), in: app, attempts: 6) {
                return true
            }
            app.navigationBars.buttons.firstMatch.tap()
            guard rows.firstMatch.waitForExistence(timeout: 10) else {
                attachDiagnostics(app, "missing: the shelf after back")
                return false
            }
        }
        attachDiagnostics(app, "no bag with brews")
        return false
    }

    /// The icon of a collapsible header (M2-T116) is drawn over a gap of the header's own button:
    /// a tap on it opens the explanation and leaves the group alone, a tap on the title still toggles.
    @MainActor
    func testTheIconOfACollapsibleHeaderOpensItsTextWithoutTogglingTheGroup() throws {
        let app = UITestKit.launch(screen: "shelf")
        XCTAssertTrue(openBagWithBrews(in: app), "the bag with brews did not open")
        XCTAssertTrue(UITestKit.expandFormSection("form-characteristics", in: app), "the group did not open")
        let header = app.buttons["form-characteristics-header"]
        let icon = element("info-shelf-entry-attributes-footer", in: app)
        XCTAssertTrue(UITestKit.scrollToMiddle(icon, in: app, attempts: 12), "the header's icon is not on screen")
        icon.tap()
        let text = element("info-shelf-entry-attributes-footer-text", in: app)
        XCTAssertTrue(text.waitForExistence(timeout: 10), "the explanation did not open")
        app.buttons["info-shelf-entry-attributes-footer-close"].tap()
        let closed = XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == false"), object: text)
        XCTAssertEqual(XCTWaiter().wait(for: [closed], timeout: 10), .completed, "Close did not close it")
        XCTAssertEqual(header.value as? String, "Expanded", "the icon's tap must not toggle the group")
        header.coordinate(withNormalizedOffset: CGVector(dx: 0.15, dy: 0.5)).tap()
        let collapsed = XCTNSPredicateExpectation(predicate: NSPredicate(format: "value == %@", "Collapsed"), object: header)
        XCTAssertEqual(XCTWaiter().wait(for: [collapsed], timeout: 10), .completed, "a tap on the title no longer toggles")
    }

    @MainActor
    func testTheRoastLevelOfABagWithBrewsChangesAndTheReferenceCardFollows() throws {
        let app = UITestKit.launch(screen: "shelf")
        XCTAssertTrue(openBagWithBrews(in: app), "the bag with brews did not open")

        // Brews lock the bean change and the removal only; the reason says the characteristics stay editable.
        // The reason sits behind the info icon (M2-T109): a 44-point icon with a label, a hint and an overlay.
        let icon = element("shelf-entry-locked-reason", in: app)
        XCTAssertEqual(icon.label, "More about Bean", "the label names its section (M2-T115)")
        XCTAssertGreaterThanOrEqual(icon.frame.height, 44 - 0.01)
        XCTAssertGreaterThanOrEqual(icon.frame.width, 44 - 0.01)
        icon.tap()
        let reason = element("shelf-entry-locked-reason-text", in: app)
        XCTAssertTrue(reason.waitForExistence(timeout: 10), "the overlay did not open")
        XCTAssertTrue(reason.label.contains("characteristics can still be changed"), "the lock reason says so: \(reason.label)")
        // The Close button closes it; the tap outside it does as well.
        app.buttons["shelf-entry-locked-reason-close"].tap()
        let closed = XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == false"), object: reason)
        XCTAssertEqual(XCTWaiter().wait(for: [closed], timeout: 10), .completed, "Close did not close the overlay")
        icon.tap()
        XCTAssertTrue(reason.waitForExistence(timeout: 10), "the overlay did not open again")
        app.coordinate(withNormalizedOffset: CGVector(dx: 0.03, dy: 0.97)).tap()
        let closedOutside = XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == false"), object: reason)
        XCTAssertEqual(XCTWaiter().wait(for: [closedOutside], timeout: 10), .completed, "a tap outside did not close the overlay")
        XCTAssertFalse(element("shelf-entry-change-bean", in: app).isEnabled, "the bean change is locked")

        // The characteristics below the bean picker start closed (M2-T110); the roast swatches show the bean's level.
        XCTAssertFalse(element("roast-swatch-row", in: app).exists, "the characteristics start closed")
        XCTAssertTrue(UITestKit.expandFormSection("form-characteristics", in: app), "the characteristics open")
        let row = element("roast-swatch-row", in: app)
        let picker = element("shelf-entry-change-bean", in: app)
        if row.exists, picker.exists {
            XCTAssertGreaterThan(row.frame.minY, picker.frame.maxY, "the characteristics come below the bean picker")
        }
        XCTAssertTrue(UITestKit.scrollToMiddle(row, in: app), "the roast swatch row is on the bag screen")
        XCTAssertEqual(row.label, "Roast Level")
        let beanLevel = row.value as? String ?? ""
        XCTAssertFalse(beanLevel.isEmpty || beanLevel == "Not set", "the bean's level is in use: \(beanLevel)")
        XCTAssertFalse(element("shelf-entry-attribute-own-roast-level", in: app).exists, "no own value yet")
        XCTAssertFalse(app.buttons["shelf-entry-save"].isEnabled, "nothing to save yet")

        // The darkest swatch (the last of the five; touch lands by position on the one adjustable element).
        row.coordinate(withNormalizedOffset: CGVector(dx: 0.92, dy: 0.5)).tap()
        let changed = XCTNSPredicateExpectation(predicate: NSPredicate(format: "value != %@", beanLevel), object: row)
        XCTAssertEqual(XCTWaiter().wait(for: [changed], timeout: 5), .completed, "the swatch row takes the tapped level")
        let ownLevel = row.value as? String ?? ""
        XCTAssertFalse(ownLevel.isEmpty || ownLevel == "Not set" || ownLevel == beanLevel, "another level is chosen: \(ownLevel)")
        let mark = element("shelf-entry-attribute-own-roast-level", in: app)
        XCTAssertTrue(mark.waitForExistence(timeout: 5), "the row is marked as the bag's own value")
        XCTAssertTrue(mark.label.contains("Your value for this bag"), "the mark says so in words: \(mark.label)")
        XCTAssertTrue(mark.label.contains(beanLevel), "the mark names the bean's level: \(mark.label)")
        XCTAssertTrue(app.buttons["shelf-entry-save"].isEnabled, "the change can be saved with brews")

        // The reference card in the averages section no longer draws the roast swatches (M2-T110): one place sets
        // and shows the level, the swatches above.
        XCTAssertTrue(UITestKit.expandFormSection("form-averages", in: app), "the averages open")
        XCTAssertFalse(element("reference-roast-scale", in: app).exists, "the card has no read-only copy of the swatches")

        // "Use the bean's value": the bean's level is back, on the swatches and on the card.
        let useBean = app.buttons["shelf-entry-attribute-use-bean-roast-level"]
        XCTAssertTrue(UITestKit.scrollUntilHittable(useBean, in: app) || scrollUp(to: useBean, in: app), "Use the bean's value is on the screen")
        XCTAssertEqual(useBean.label, "Use the bean's roast level")
        useBean.tap()
        XCTAssertTrue(waitForValue(row, beanLevel), "the swatches show the bean's level again")
        XCTAssertFalse(element("shelf-entry-attribute-own-roast-level", in: app).exists, "no own value any more")
        XCTAssertFalse(app.buttons["shelf-entry-save"].isEnabled, "back where it was: nothing to save")
    }
}
