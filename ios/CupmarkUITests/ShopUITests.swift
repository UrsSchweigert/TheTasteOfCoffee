import XCTest

/// "Help me choose" (ADR 0078 addendum of 2026-12-19). A scripted scanner stands in for the camera
/// (`-CupmarkUITestShopScan on`); `-CupmarkUITestShopHistory` gives the fixture enough rated brews. Nothing is typed.
final class ShopUITests: XCTestCase {
    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    private func arguments(_ mode: String) -> [String] {
        ["-CupmarkUITestEntitlement", "trial", "-CupmarkUITestCoach", mode, UITestKit.trafficArgument,
         "-CupmarkUITestShopScan", "on", "-CupmarkUITestShopHistory"]
    }

    /// Home row, scan three bags (one repeated, one unknown), the ranked list, then the consent, the explanation with its
    /// label and the credits one lower. Taps: row, "Show the ranking", "Explain this order", "Agree and explain" = 4.
    @MainActor
    func testScanThreeBagsRankThemAndAskTheCoach() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: arguments("available"))
        let row = app.buttons["shelf-help-choose"]
        XCTAssertTrue(UITestKit.scrollUntilHittable(row, in: app), "no Help me choose row for a person in the trial")
        row.tap()
        let count = UITestKit.element("shop-count", in: app)
        XCTAssertTrue(count.waitForExistence(timeout: 15), "the scanner did not start")
        let done = app.buttons["shop-done"]
        XCTAssertGreaterThanOrEqual(done.frame.height, 44)
        let enough = XCTNSPredicateExpectation(predicate: NSPredicate(format: "isEnabled == true"), object: done)
        XCTAssertEqual(XCTWaiter().wait(for: [enough], timeout: 10), .completed, "Done stays off")
        XCTAssertTrue(count.label.hasPrefix("3 of 5"), "a repeated barcode counts once: \(count.label)")
        done.tap()
        XCTAssertTrue(UITestKit.element("shop-list", in: app).waitForExistence(timeout: 20), "no ranked list")
        let rows = app.descendants(matching: .any).matching(identifier: "shop-row")
        XCTAssertEqual(rows.count, 3)
        XCTAssertTrue(rows.element(boundBy: 0).label.contains("percent"), rows.element(boundBy: 0).label)
        XCTAssertTrue(rows.element(boundBy: 2).label.contains("Not known well enough"), rows.element(boundBy: 2).label)
        let explain = app.buttons["coach-explain"]
        XCTAssertTrue(explain.waitForExistence(timeout: 15), "no Explain this order button")
        XCTAssertTrue(explain.label.contains("Explain this order"), explain.label)
        XCTAssertEqual(UITestKit.element("coach-credits", in: app).label, "42 coaching credits left this month")
        explain.tap()
        let agree = app.buttons["coach-consent-agree"]
        XCTAssertTrue(agree.waitForExistence(timeout: 10), "no consent sheet at the first tap")
        XCTAssertFalse(UITestKit.element("ui-test-stub-traffic", in: app).label.contains("/coach/shop_explanations"), "a request went out before a yes")
        agree.tap()
        let answer = UITestKit.element("coach-answer", in: app)
        XCTAssertTrue(answer.waitForExistence(timeout: 30), "no answer after the yes")
        XCTAssertTrue(answer.label.hasPrefix("Written by AI. It can be wrong."), answer.label)
        XCTAssertEqual(UITestKit.element("coach-credits", in: app).label, "41 coaching credits left this month")
        XCTAssertEqual(rows.count, 3, "the list stays")

        // The row under the text rates it: no pop-up, one request at once (ADR 0117).
        let helpful = app.buttons["rating-helpful"]
        XCTAssertTrue(UITestKit.scrollUntilHittable(helpful, in: app), "no rating row under the coach's text")
        XCTAssertGreaterThanOrEqual(helpful.frame.height, 44)
        helpful.tap()
        XCTAssertTrue(UITestKit.waitForStubAnswers(paths: ["shop-helpful-none": 1], in: app), "the rating was not sent")
        let status = UITestKit.element("rating-status", in: app)
        XCTAssertTrue(status.waitForExistence(timeout: 10))
        XCTAssertEqual(status.label, "Thank you. Your rating was sent.")
        XCTAssertFalse(app.buttons["rating-helpful"].exists, "asked once")
    }

    /// While the coach is not available the row does not show at all.
    @MainActor
    func testNoRowWhileTheCoachIsNotAvailable() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: arguments("unavailable"))
        XCTAssertTrue(app.buttons["home-add-brew"].waitForExistence(timeout: 20), "the title screen did not load")
        XCTAssertFalse(app.buttons["shelf-help-choose"].waitForExistence(timeout: 3))
    }
}
