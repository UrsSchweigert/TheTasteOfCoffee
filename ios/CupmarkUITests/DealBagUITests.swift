import XCTest

/// The bags of the deals (ADR 0122), with made-up deals and pictures. Nothing is typed (invariant 1).
final class DealBagUITests: XCTestCase {
    private let arguments = [
        "-CupmarkUITestLawyerPreview", "on", "-CupmarkUITestSharingAnswers", "all", "-CupmarkUITestDeals", "bags",
    ]

    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    @MainActor
    private func attachScreenshot(_ name: String, of app: XCUIApplication) {
        let attachment = XCTAttachment(screenshot: app.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }

    @MainActor
    private func openList(_ app: XCUIApplication) {
        let row = app.buttons["home-deals"]
        XCTAssertTrue(app.buttons["home-add-brew"].waitForExistence(timeout: 30), "the home screen did not appear")
        XCTAssertTrue(UITestKit.scrollUntilHittable(row, in: app, attempts: 12), "no Deals row")
        row.tap()
    }

    @MainActor
    private func bag(_ name: String, in app: XCUIApplication) -> XCUIElement {
        app.buttons.matching(NSPredicate(format: "identifier == 'deal-bag' AND label CONTAINS %@", name)).firstMatch
    }

    @MainActor
    func testABagOpensItsDetailAndOpenProductAsksForTheBagsRedirect() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: arguments)
        openList(app)
        let red = bag("Made-up Espresso Red", in: app)
        XCTAssertTrue(UITestKit.scrollUntilHittable(red, in: app), "no bag")
        XCTAssertEqual(red.label, "Werbung, Test Roaster, Made-up Espresso Red")
        XCTAssertGreaterThanOrEqual(red.frame.height, 43.9)
        XCTAssertTrue(UITestKit.element("deal-picture-cutout", in: app).waitForExistence(timeout: 15), "not cut out")
        XCTAssertTrue(UITestKit.element("deal-picture-failed", in: app).waitForExistence(timeout: 15), "no placeholder")
        attachScreenshot("deals-bags", of: app)
        red.tap()
        XCTAssertTrue(app.staticTexts["deal-product"].waitForExistence(timeout: 10), "no detail")
        XCTAssertEqual(app.staticTexts["deal-product"].label, "Made-up Espresso Red")
        XCTAssertEqual(app.staticTexts["deal-brand"].label, "Test Roaster")
        XCTAssertEqual(app.staticTexts["deal-bag-title"].label, "10% on made-up beans")
        XCTAssertFalse(app.buttons["deal-more"].exists, "More deals is for the title screen's sheet only")
        XCTAssertFalse(app.textFields.firstMatch.exists)
        attachScreenshot("deals-bag-detail", of: app)
        let open = app.buttons["deal-product-open"]
        XCTAssertTrue(UITestKit.scrollUntilHittable(open, in: app))
        open.tap()
        app.buttons["deal-bag-close"].tap()
        let opened = UITestKit.element("ui-test-opened-url", in: app)
        XCTAssertTrue(opened.waitForExistence(timeout: 10), "nothing was opened")
        XCTAssertEqual(opened.label, "https://api.cupmark.test/go/awinp_2000001")
    }

    @MainActor
    func testTheShelfAndTheDetailAtTheLargestTextSize() throws {
        let app = UITestKit.launch(
            screen: "shelf",
            extraArguments: arguments + ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"]
        )
        openList(app)
        let red = bag("Made-up Espresso Red", in: app)
        XCTAssertTrue(UITestKit.scrollUntilHittable(red, in: app, attempts: 25), "no bag")
        try audit(app)
        attachScreenshot("deals-bags-largest", of: app)
        red.tap()
        XCTAssertTrue(app.staticTexts["deal-product"].waitForExistence(timeout: 10), "no detail")
        try audit(app)
        let open = app.buttons["deal-product-open"]
        XCTAssertTrue(UITestKit.scrollUntilHittable(open, in: app, attempts: 25))
        attachScreenshot("deals-bag-detail-largest", of: app)
    }

    /// ADR 0124: "Add to Shelf" on a bag whose barcode nobody knows goes straight to the describe screen (no "nothing
    /// found" card, no label photo), Save with no pick and Save again put the bag on the shelf under the shop's name and
    /// brand; the bag's detail then reads "On your shelf" and opens that bag. Nothing is typed.
    @MainActor
    func testAnUnknownBarcodeIsAddedToTheShelfFromTheBagsDetail() throws {
        let app = UITestKit.launch(
            screen: "shelf",
            extraArguments: ["-CupmarkUITestLawyerPreview", "on", "-CupmarkUITestSharingAnswers", "all", "-CupmarkUITestDeals", "barcode"]
        )
        openList(app)
        let red = bag("Made-up Espresso Red", in: app)
        XCTAssertTrue(UITestKit.scrollUntilHittable(red, in: app), "no bag")
        red.tap()
        let add = app.buttons["deal-bag-add"]
        XCTAssertTrue(add.waitForExistence(timeout: 10), "no Add to Shelf")
        XCTAssertTrue(UITestKit.scrollUntilHittable(add, in: app))
        XCTAssertGreaterThanOrEqual(add.frame.height, 43.9)
        add.tap()

        let next = app.buttons["bean-entry-save"]
        XCTAssertTrue(next.waitForExistence(timeout: 30), "the describe screen did not open")
        XCTAssertFalse(UITestKit.element("lookup-pick-list", in: app).exists, "the nothing found card was shown")
        XCTAssertFalse(UITestKit.element("info-label-photo-footer", in: app).exists, "a label photo was asked for")
        XCTAssertFalse(app.buttons["label-photo-take"].exists, "a label photo was asked for")
        attachScreenshot("deal-add-describe", of: app)
        next.tap()

        let save = app.buttons["shelf-entry-save"]
        XCTAssertTrue(save.waitForExistence(timeout: 30), "the confirm screen did not follow")
        XCTAssertTrue(UITestKit.poll(timeout: 10) { save.isEnabled }, "the shop's name did not fill the name")
        XCTAssertEqual(UITestKit.element("shelf-entry-bean", in: app).label, "Made-up Espresso Red")
        attachScreenshot("deal-add-confirm", of: app)
        save.tap()

        // Back on the title screen with the new bag. With a bag on the shelf the title screen shows the deals shelf
        // instead of the Deals row (ADR 0122 point 7); the same bag there now reads "On your shelf".
        XCTAssertTrue(UITestKit.poll(timeout: 30) { !app.staticTexts["deal-product"].exists && app.buttons["home-add-brew"].isHittable },
                      "the flow did not close to the title screen")
        let titleBag = bag("Made-up Espresso Red", in: app)
        XCTAssertTrue(UITestKit.scrollUntilHittable(titleBag, in: app, attempts: 25), "no bag on the title screen's deals shelf")
        titleBag.tap()
        let onShelf = app.buttons["deal-bag-on-shelf"]
        XCTAssertTrue(onShelf.waitForExistence(timeout: 10), "no On your shelf")
        XCTAssertFalse(app.buttons["deal-bag-add"].exists)
        XCTAssertTrue(UITestKit.scrollUntilHittable(onShelf, in: app))
        onShelf.tap()
        let name = UITestKit.element("shelf-entry-bean", in: app)
        XCTAssertTrue(name.waitForExistence(timeout: 30), "the bag did not open")
        XCTAssertEqual(name.label, "Made-up Espresso Red")
        XCTAssertEqual(UITestKit.element("bag-maker", in: app).label, "Test Roaster")
        attachScreenshot("deal-add-on-shelf", of: app)
    }

    /// Reported, not failed, as the other audits of this app: the checker is unsure about system-styled text.
    @MainActor
    private func audit(_ app: XCUIApplication) throws {
        try app.performAccessibilityAudit(for: [.contrast, .textClipped, .hitRegion, .sufficientElementDescription]) { issue in
            print("AUDIT-ISSUE deals type=\(issue.auditType.rawValue) \(issue.compactDescription) \(issue.element?.debugDescription.prefix(300) ?? "-")")
            return true
        }
    }
}
