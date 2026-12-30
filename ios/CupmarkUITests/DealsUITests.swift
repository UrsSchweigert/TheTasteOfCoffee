import XCTest

/// The "Deals" row and list (ADR 0121 point 6), with a made-up status and made-up deals. Nothing is typed (invariant 1).
final class DealsUITests: XCTestCase {
    private let arguments = [
        "-CupmarkUITestLawyerPreview", "on", "-CupmarkUITestSharingAnswers", "all", "-CupmarkUITestDeals", "ok",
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
        XCTAssertTrue(row.label.hasPrefix("Werbung"), "VoiceOver reads the label first: \(row.label)")
        XCTAssertGreaterThanOrEqual(row.frame.height, 43.9)
        attachScreenshot("deals-row", of: app)
        row.tap()
    }

    @MainActor
    func testTheRowOpensTheListAndOpenShopAsksForTheRedirect() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: arguments)
        openList(app)
        XCTAssertTrue(UITestKit.element("deals-note", in: app).waitForExistence(timeout: 15), "no commission note")
        XCTAssertTrue(app.staticTexts["Ten percent on made-up beans"].waitForExistence(timeout: 15), "no deal")
        XCTAssertTrue(app.staticTexts["offer-label-werbung"].firstMatch.exists, "no label on the card")
        XCTAssertTrue(app.staticTexts["TESTCODE10"].exists, "no code")
        attachScreenshot("deals-list", of: app)
        let copy = app.buttons["deal-copy"]
        XCTAssertTrue(UITestKit.scrollUntilHittable(copy, in: app))
        copy.tap()
        let open = app.buttons["deal-open"].firstMatch
        XCTAssertTrue(UITestKit.scrollUntilHittable(open, in: app))
        XCTAssertGreaterThanOrEqual(open.frame.height, 43.9)
        open.tap()
        let opened = UITestKit.element("ui-test-opened-url", in: app)
        XCTAssertTrue(opened.waitForExistence(timeout: 10), "nothing was opened")
        XCTAssertEqual(opened.label, "https://api.cupmark.test/go/awin_1000001")
        XCTAssertFalse(app.textFields.firstMatch.exists)
    }

    @MainActor
    func testAnEmptyListSaysSo() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: Array(arguments.dropLast()) + ["empty"])
        openList(app)
        let empty = UITestKit.element("deals-empty", in: app)
        XCTAssertTrue(empty.waitForExistence(timeout: 15))
        XCTAssertEqual(empty.label, "No deals right now")
    }

    @MainActor
    func testWithTheBuildSwitchOffThereIsNoRow() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: ["-CupmarkUITestDeals", "ok"])
        XCTAssertTrue(app.buttons["home-add-brew"].waitForExistence(timeout: 30), "the home screen did not appear")
        XCTAssertFalse(UITestKit.scrollUntilHittable(app.buttons["home-deals"], in: app, attempts: 8), "a Deals row")
    }
}
