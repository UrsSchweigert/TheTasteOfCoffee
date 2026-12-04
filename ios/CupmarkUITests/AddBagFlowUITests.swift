import XCTest

/// The one flow to add a bag (M2-T101, owner request of 2026-12-01): a found bag goes to ONE screen that confirms
/// the bean and lets the user adjust it, with one Save; a bag that is described first shows the describe screen
/// and then the same one confirm screen. The stub API and the host (`UITestAddFlowHost`) stand in for the shelf:
/// the host shows `ui-test-flow-saved` once a bag was saved, which closes the flow on the real shelf.
/// Each test fails if a screen of the old flow (the bean detail with "Add to Shelf" and the add-bag sheet) shows
/// up after the confirm screen. Nothing is typed (invariant 1).
final class AddBagFlowUITests: XCTestCase {
    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    @MainActor
    private func element(_ identifier: String, in app: XCUIApplication) -> XCUIElement {
        app.descendants(matching: .any).matching(identifier: identifier).firstMatch
    }

    /// A barcode Open Food Facts knows: the one confirm screen has the bean's picks, the reference and the bag's
    /// dates, size and price band; one tap saves both, and nothing follows.
    @MainActor
    func testAFoundBagIsAddedOnOneConfirmScreen() throws {
        let app = UITestKit.launch(screen: "lookup-result", extraArguments: ["-CupmarkUITestOpenFoodFactsHit"])
        let save = app.buttons["lookup-confirm"]
        XCTAssertTrue(save.waitForExistence(timeout: 30), "the lookup did not show the confirm screen")
        XCTAssertFalse(app.buttons["add-to-shelf"].exists, "no separate bean screen")

        // "Details" is open with no header button (M2-T121).
        XCTAssertFalse(app.buttons["form-picks-header"].exists, "Details does not collapse")
        XCTAssertTrue(UITestKit.scrollToMiddle(element("roast-swatch-row", in: app), in: app), "the roast swatches are there without a tap")

        // The other groups start closed (M2-T110): the headers are there with one line each, the rows are not.
        for group in ["form-dates", "form-bag"] {
            XCTAssertTrue(UITestKit.scrollToMiddle(app.buttons["\(group)-header"], in: app), "\(group): the header is on the confirm screen")
            XCTAssertEqual(app.buttons["\(group)-header"].value as? String, "Collapsed", "\(group) starts collapsed")
        }
        XCTAssertFalse(element("shelf-entry-purchase-date", in: app).exists, "the dates are inside the closed group")

        // The bag's fields are on this one screen, behind their headers.
        XCTAssertTrue(UITestKit.expandFormSection("form-dates", in: app), "the dates open")
        XCTAssertTrue(UITestKit.scrollToMiddle(element("shelf-entry-purchase-date", in: app), in: app), "the purchase date is on the confirm screen")
        XCTAssertTrue(UITestKit.expandFormSection("form-bag", in: app), "the bag opens")
        XCTAssertTrue(UITestKit.scrollToMiddle(element("shelf-entry-price-band", in: app), in: app), "the price band is on the confirm screen")

        XCTAssertTrue(UITestKit.scrollUntilHittable(save, in: app) || save.isHittable, "Save is reachable")
        save.tap()
        XCTAssertTrue(element("ui-test-flow-saved", in: app).waitForExistence(timeout: 30), "the bag was not saved by the one tap")
        // The bean was created and the bag written; no third screen follows.
        XCTAssertFalse(app.buttons["add-to-shelf"].exists, "the old bean screen with Add to Shelf appeared")
        XCTAssertFalse(app.buttons["shelf-entry-save"].exists, "the separate add-bag screen appeared")
    }

    /// The confirm screen's order and type (M2-T121): the coffee's name first and the largest, then the section
    /// "Coffee", then "Details", open.
    @MainActor
    func testTheConfirmScreenIsNameThenCoffeeThenDetails() throws {
        let app = UITestKit.launch(screen: "lookup-result", extraArguments: ["-CupmarkUITestOpenFoodFactsHit"])
        XCTAssertTrue(app.buttons["lookup-confirm"].waitForExistence(timeout: 30), "the lookup did not show the confirm screen")

        let name = element("lookup-product-name", in: app)
        let question = element("lookup-confirm-question", in: app)
        XCTAssertEqual(name.label, "Cupmark Test Blend")
        XCTAssertTrue(question.label.contains("Is This Your Coffee?"))
        // The headers of the two sections, by their words inside a header plate (the bar also says "Coffee").
        let plates = app.descendants(matching: .any).matching(identifier: "header-frame")
        XCTAssertTrue(plates.firstMatch.exists, "no header plate")
        let bean = plates.containing(.staticText, identifier: "Coffee").firstMatch
        XCTAssertTrue(bean.exists, "the section Coffee")
        XCTAssertLessThanOrEqual(name.frame.maxY, bean.frame.minY + 1, "the name comes first")
        XCTAssertLessThanOrEqual(bean.frame.maxY, question.frame.minY + 1, "the section Coffee holds the question")
        let screenshot = XCTAttachment(screenshot: app.screenshot())
        screenshot.name = "confirm-screen-top"
        screenshot.lifetime = .keepAlways
        add(screenshot)

        let details = plates.containing(.staticText, identifier: "Details").firstMatch
        XCTAssertTrue(UITestKit.scrollToMiddle(app.buttons["lookup-origin"], in: app, band: 0.15...0.7), "Details is open: its origin row is there")
        XCTAssertTrue(details.exists, "the section Details")
        XCTAssertGreaterThan(details.frame.minY, element("lookup-confirm-question", in: app).exists ? element("lookup-confirm-question", in: app).frame.maxY : -.greatestFiniteMagnitude, "Details follows Coffee")
        XCTAssertFalse(app.buttons["form-picks-header"].exists, "Details is not collapsible")
    }

    /// A barcode the catalogue already has: the bag screen is the one confirm screen, with one Save.
    @MainActor
    func testAKnownBagIsAddedOnOneConfirmScreen() throws {
        let app = UITestKit.launch(screen: "lookup-result")
        let save = app.buttons["shelf-entry-save"]
        XCTAssertTrue(save.waitForExistence(timeout: 30), "the lookup did not lead to the one confirm screen")
        XCTAssertFalse(app.buttons["add-to-shelf"].exists, "no separate bean screen before the bag screen")
        XCTAssertFalse(app.buttons["shelf-entry-cancel"].exists, "the confirm screen is pushed, not a sheet")
        save.tap()
        XCTAssertTrue(element("ui-test-flow-saved", in: app).waitForExistence(timeout: 30), "the bag was not saved by the one tap")
        XCTAssertFalse(app.buttons["add-to-shelf"].exists, "the old bean screen with Add to Shelf appeared")
        XCTAssertLessThanOrEqual(app.buttons.matching(identifier: "shelf-entry-save").count, 1, "no second add-bag screen")
    }

    /// The describe screen leads with the characteristics (M2-T114, M2-T117): no header, nothing to open, the origin and
    /// the swatches are there at once.
    @MainActor
    func testTheDescribeScreenOpensItsCharacteristics() throws {
        let app = UITestKit.launch(screen: "scanner-fallback", extraArguments: ["-CupmarkUITestBeanCreated"])
        let describe = app.buttons["scanner-pick-list"]
        XCTAssertTrue(describe.waitForExistence(timeout: 30), "the scanner did not appear")
        describe.tap()
        XCTAssertTrue(app.buttons["bean-entry-save"].waitForExistence(timeout: 30), "the describe screen did not appear")
        XCTAssertTrue(app.buttons["bean-entry-origin"].waitForExistence(timeout: 10), "the origin leads the screen")
        XCTAssertFalse(app.buttons["form-picks-header"].exists, "the characteristics have no header")
        XCTAssertTrue(UITestKit.scrollToMiddle(element("roast-swatch-row", in: app), in: app), "the swatches are there without a tap")
    }

    /// A bag that is described: the describe screen with the swatches, then the one confirm screen.
    @MainActor
    func testADescribedBagIsAddedOnOneConfirmScreen() throws {
        let app = UITestKit.launch(screen: "scanner-fallback", extraArguments: ["-CupmarkUITestBeanCreated"])
        let describe = app.buttons["scanner-pick-list"]
        XCTAssertTrue(describe.waitForExistence(timeout: 30), "the scanner did not appear")
        describe.tap()

        let next = app.buttons["bean-entry-save"]
        XCTAssertTrue(next.waitForExistence(timeout: 30), "the describe screen did not appear")
        XCTAssertTrue(UITestKit.scrollToMiddle(element("roast-swatch-row", in: app), in: app), "the describe screen has the swatches")
        XCTAssertTrue(UITestKit.scrollUntilHittable(next, in: app) || next.isHittable, "Next is reachable")
        next.tap()

        // One more screen: the confirm screen, with the bag's fields and its Save. Not the old bean screen.
        let save = app.buttons["shelf-entry-save"]
        XCTAssertTrue(save.waitForExistence(timeout: 30), "the confirm screen did not follow the describe screen")
        XCTAssertFalse(app.buttons["add-to-shelf"].exists, "the old bean screen with Add to Shelf appeared")
        XCTAssertTrue(UITestKit.expandFormSection("form-dates", in: app), "the dates open")
        XCTAssertTrue(UITestKit.scrollToMiddle(element("shelf-entry-purchase-date", in: app), in: app), "the purchase date is on the confirm screen")
        XCTAssertTrue(save.isHittable || UITestKit.scrollUntilHittable(save, in: app), "Save is reachable")
        save.tap()
        XCTAssertTrue(element("ui-test-flow-saved", in: app).waitForExistence(timeout: 30), "the bag was not saved by the one tap")
        XCTAssertFalse(app.buttons["add-to-shelf"].exists, "no screen after the confirm screen")
        XCTAssertLessThanOrEqual(app.buttons.matching(identifier: "shelf-entry-save").count, 1, "no second add-bag screen")
    }
}
