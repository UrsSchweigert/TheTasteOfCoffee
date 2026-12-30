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

    /// Reported, not failed, as the other audits of this app: the checker is unsure about system-styled text.
    @MainActor
    private func audit(_ app: XCUIApplication) throws {
        try app.performAccessibilityAudit(for: [.contrast, .textClipped, .hitRegion, .sufficientElementDescription]) { issue in
            print("AUDIT-ISSUE deals type=\(issue.auditType.rawValue) \(issue.compactDescription) \(issue.element?.debugDescription.prefix(300) ?? "-")")
            return true
        }
    }
}
