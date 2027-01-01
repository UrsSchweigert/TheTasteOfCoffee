import XCTest

/// "Buy again" on a bag (ADR 0127), with a made-up list and deal. Nothing is typed (invariant 1).
final class BagOfferUITests: XCTestCase {
    private let arguments = [
        "-CupmarkUITestLawyerPreview", "on", "-CupmarkUITestSharingAnswers", "all", "-CupmarkUITestOffers", "on",
        "-CupmarkUITestDeals", "bagoffer",
    ]

    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    @MainActor
    private func openFirstBag(_ app: XCUIApplication) {
        XCTAssertTrue(UITestKit.expandBags(in: app))
        let row = app.buttons.matching(identifier: "shelf-entry-row").firstMatch
        XCTAssertTrue(row.waitForExistence(timeout: 30), "no bag")
        XCTAssertTrue(UITestKit.scrollShelfRowIntoReach(row, in: app))
        row.tap()
    }

    @MainActor
    private func attachScreenshot(_ name: String, of app: XCUIApplication) {
        let attachment = XCTAttachment(screenshot: app.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }

    @MainActor
    func testABagTheShopSellsShowsTheCardAndOpensTheRedirect() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: arguments)
        openFirstBag(app)
        let open = app.buttons["bag-offer-open"]
        XCTAssertTrue(UITestKit.scrollUntilHittable(open, in: app, attempts: 15), "no card")
        XCTAssertEqual(open.label, "Buy again at Roastmarket")
        XCTAssertTrue(app.staticTexts["offer-label-werbung"].exists)
        XCTAssertEqual(app.staticTexts["bag-offer-deal"].label, "Ten percent on made-up beans")
        XCTAssertTrue(app.buttons["deal-copy"].exists)
        XCTAssertFalse(app.textFields.firstMatch.exists)
        // A short drag, so the whole card is in the picture.
        let from = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.75))
        from.press(forDuration: 0.1, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.55)),
                   withVelocity: .slow, thenHoldForDuration: 0.3)
        attachScreenshot("offer-card", of: app)
        open.tap()
        let opened = UITestKit.element("ui-test-opened-url", in: app)
        XCTAssertTrue(opened.waitForExistence(timeout: 10), "nothing was opened")
        XCTAssertEqual(opened.label, "https://api.cupmark.test/go/awino_3000001")
    }
}
