import XCTest

/// The bag's own bean characteristics on the bag screen (M2-T104, ADR 0052). The app starts on the
/// shelf with the Debug-only fixture store (`UITestFixtures`): the first bag has brews and its bean is
/// arabica with the first roast level of the vocabulary (picked), so its averages section shows the
/// reference card with the roast scale. The test opens that bag (found by its removal being off, not by the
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

    /// Opens the shelf's bags one after the other until one has its removal off (it has brews).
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
            if UITestKit.isOff(element("shelf-entry-delete", in: app)) {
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

        // The characteristics are open (M2-T118); the roast swatches show the bean's level.
        XCTAssertTrue(UITestKit.expandFormSection("form-characteristics", in: app), "the characteristics are open")
        let row = element("roast-swatch-row", in: app)
        let picker = element("shelf-entry-info-status", in: app)
        if row.exists, picker.exists {
            XCTAssertGreaterThan(row.frame.minY, picker.frame.maxY, "the characteristics come below Information")
        }
        XCTAssertTrue(UITestKit.scrollToMiddle(row, in: app), "the roast swatch row is on the bag screen")
        XCTAssertEqual(row.label, "Roast Level")
        let beanLevel = row.value as? String ?? ""
        XCTAssertFalse(beanLevel.isEmpty || beanLevel == "Not set", "the bean's level is in use: \(beanLevel)")
        XCTAssertFalse(element("shelf-entry-attribute-own-roast-level", in: app).exists, "no own value yet")
        XCTAssertFalse(app.buttons["shelf-entry-save"].exists, "a stored bag has no Save (M2-T168)")

        // The darkest swatch (the last of the five; touch lands by position on the one adjustable element).
        row.coordinate(withNormalizedOffset: CGVector(dx: 0.92, dy: 0.5)).tap()
        let changed = XCTNSPredicateExpectation(predicate: NSPredicate(format: "value != %@", beanLevel), object: row)
        XCTAssertEqual(XCTWaiter().wait(for: [changed], timeout: 5), .completed, "the swatch row takes the tapped level")
        let ownLevel = row.value as? String ?? ""
        XCTAssertFalse(ownLevel.isEmpty || ownLevel == "Not set" || ownLevel == beanLevel, "another level is chosen: \(ownLevel)")
        let mark = element("shelf-entry-attribute-own-roast-level", in: app)
        XCTAssertTrue(mark.waitForExistence(timeout: 5), "the row is marked as the bag's own value")
        // A short mark (M2-T183): the word "Own" with the bean's level; the sentence is in the group's info.
        XCTAssertEqual(mark.label, "Own (coffee: \(beanLevel))", "the mark is short and names the bean's level")
        XCTAssertFalse(mark.label.contains("Your value for this bag"), "the sentence is no longer under the row")
        let ownInfo = element("info-shelf-entry-attributes-footer", in: app)
        // Into the middle of the window: at its top edge the icon counts as hittable but the tap lands on the bar.
        XCTAssertTrue(UITestKit.scrollToMiddle(ownInfo, in: app, attempts: 12) || scrollUp(to: ownInfo, in: app), "the group's info icon is in reach")
        ownInfo.tap()
        let ownInfoText = element("info-shelf-entry-attributes-footer-text", in: app)
        XCTAssertTrue(ownInfoText.waitForExistence(timeout: 10), "the group's info opens")
        XCTAssertTrue(ownInfoText.label.contains("your value for this bag"), "the info says what Own means: \(ownInfoText.label)")
        XCTAssertTrue(ownInfoText.label.contains("A change applies to this bag only"), "the info keeps its first paragraph: \(ownInfoText.label)")
        app.buttons["info-shelf-entry-attributes-footer-close"].tap()
        let infoClosed = XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == false"), object: ownInfoText)
        XCTAssertEqual(XCTWaiter().wait(for: [infoClosed], timeout: 10), .completed, "Close did not close the info")

        // The reference card in the averages section no longer draws the roast swatches (M2-T110): one place sets
        // and shows the level, the swatches above.
        XCTAssertTrue(UITestKit.expandFormSection("form-averages", in: app), "the averages open")
        XCTAssertFalse(element("reference-roast-scale", in: app).exists, "the card has no read-only copy of the swatches")

        // "Use the bean's value": the bean's level is back, on the swatches and on the card.
        let useBean = app.buttons["shelf-entry-attribute-use-bean-roast-level"]
        XCTAssertTrue(UITestKit.scrollUntilHittable(useBean, in: app) || scrollUp(to: useBean, in: app), "Use the bean's value is on the screen")
        XCTAssertEqual(useBean.label, "Use the coffee's roast level")
        useBean.tap()
        XCTAssertTrue(waitForValue(row, beanLevel), "the swatches show the bean's level again")
        XCTAssertFalse(element("shelf-entry-attribute-own-roast-level", in: app).exists, "no own value any more")
    }
}
