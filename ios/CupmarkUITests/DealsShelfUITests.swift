import XCTest

/// The shelf of bags where the title screen's Deals row stands (ADR 0122 point 7), with made-up deals and pictures.
/// Nothing is typed (invariant 1).
final class DealsShelfUITests: XCTestCase {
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
    private func back(_ app: XCUIApplication) {
        app.navigationBars.buttons.element(boundBy: 0).tap()
    }

    @MainActor
    private func settingsAndBack(_ app: XCUIApplication, _ inSettings: () -> Void = {}) {
        let gear = app.buttons["shelf-settings"]
        XCTAssertTrue(gear.waitForExistence(timeout: 15))
        gear.tap()
        XCTAssertTrue(UITestKit.element("settings-heading-your-data", in: app).waitForExistence(timeout: 30))
        inSettings()
        back(app)
        XCTAssertTrue(gear.waitForExistence(timeout: 15))
    }

    /// Offers off: the row, no shelf. The tap on the row turns offers on; the next appearance after the read has the shelf.
    @MainActor
    private func openShelf(_ app: XCUIApplication) {
        XCTAssertTrue(app.buttons["home-add-brew"].waitForExistence(timeout: 30), "the home screen did not appear")
        let row = app.buttons["home-deals"]
        XCTAssertTrue(UITestKit.scrollUntilHittable(row, in: app, attempts: 25), "no Deals row")
        XCTAssertFalse(UITestKit.element("home-deals-shelf", in: app).exists, "a shelf with offers off")
        XCTAssertFalse(app.buttons["deal-bag"].exists, "a bag with offers off")
        row.tap()
        XCTAssertTrue(UITestKit.element("deals-note", in: app).waitForExistence(timeout: 15))
        back(app)
        XCTAssertTrue(UITestKit.scrollUntilHittable(row, in: app, attempts: 25), "the row stays while the screen is shown")
        settingsAndBack(app)
        let head = app.buttons["home-deals-head"]
        XCTAssertTrue(UITestKit.scrollUntilHittable(head, in: app, attempts: 25), "no shelf")
        XCTAssertTrue(UITestKit.scrollToMiddle(app.buttons["deal-bag"].firstMatch, in: app, band: 0.2...0.8, attempts: 25), "no bag")
    }

    @MainActor
    private func assertHeadIsWhole(_ app: XCUIApplication) {
        let head = app.buttons["home-deals-head"]
        XCTAssertTrue(head.label.hasPrefix("Werbung"), head.label)
        let window = app.windows.firstMatch.frame
        XCTAssertGreaterThanOrEqual(head.frame.minX, window.minX)
        XCTAssertLessThanOrEqual(head.frame.maxX, window.maxX + 0.5)
        XCTAssertGreaterThanOrEqual(head.frame.height, 43.9)
    }

    @MainActor
    func testTheShelfStandsWithOffersOnAndOpensTheListAndOffersOffBringsTheRowBack() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: arguments)
        openShelf(app)
        assertHeadIsWhole(app)
        XCTAssertFalse(app.buttons["home-deals"].exists, "the row beside the shelf")
        XCTAssertTrue(UITestKit.element("deal-picture-cutout", in: app).waitForExistence(timeout: 15))
        attachScreenshot("title-deals-shelf", of: app)
        app.buttons["deal-bag"].firstMatch.tap()
        XCTAssertTrue(UITestKit.element("deals-note", in: app).waitForExistence(timeout: 15), "not the Deals list")
        XCTAssertFalse(app.staticTexts["deal-product"].exists, "a bag of the title screen opens the list only")
        XCTAssertFalse(UITestKit.element("ui-test-opened-url", in: app).exists, "never the shop")
        back(app)
        settingsAndBack(app) {
            let offers = app.switches["settings-sharing-offers"]
            XCTAssertTrue(UITestKit.scrollUntilHittable(offers, in: app, attempts: 12), "the offers switch")
            _ = UITestKit.settledFrame(of: offers)
            offers.coordinate(withNormalizedOffset: CGVector(dx: 0.9, dy: 0.5)).tap()
            let off = XCTNSPredicateExpectation(predicate: NSPredicate(format: "value == %@", "0"), object: offers)
            XCTAssertEqual(XCTWaiter().wait(for: [off], timeout: 10), .completed)
        }
        XCTAssertTrue(UITestKit.scrollUntilHittable(app.buttons["home-deals"], in: app, attempts: 25), "no row again")
        XCTAssertFalse(app.buttons["deal-bag"].exists, "a bag with offers off")
    }

    @MainActor
    func testTheShelfAtTheLargestTextSize() throws {
        let app = UITestKit.launch(
            screen: "shelf",
            extraArguments: arguments + ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"]
        )
        openShelf(app)
        XCTAssertTrue(UITestKit.scrollToMiddle(app.buttons["home-deals-head"], in: app, band: 0.15...0.7, attempts: 30))
        assertHeadIsWhole(app)
        try app.performAccessibilityAudit(for: [.contrast, .textClipped, .hitRegion, .sufficientElementDescription]) { issue in
            print("AUDIT-ISSUE deals-title type=\(issue.auditType.rawValue) \(issue.compactDescription) \(issue.element?.debugDescription.prefix(300) ?? "-")")
            return true
        }
        attachScreenshot("title-deals-shelf-largest", of: app)
    }
}
