import XCTest

/// "Help build the coffee database" (ADR 0060, ADR 0069 point 4), with the stub API's made-up contributor
/// (`-CupmarkUITestContributor`). The row stands in Settings while the lawyer preview is on. Nothing reaches a network.
///
/// Taps from Settings: the row (1) shows the code.
final class ContributorUITests: XCTestCase {
    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    @MainActor
    private func openContributor(mode: String) -> XCUIApplication {
        let app = UITestKit.launch(screen: "settings", extraArguments: ["-CupmarkUITestLawyerPreview", "on", "-CupmarkUITestContributor", mode])
        let row = app.buttons["settings-contributor"]
        XCTAssertTrue(UITestKit.element("settings", in: app).waitForExistence(timeout: 30), "Settings did not appear")
        XCTAssertTrue(UITestKit.scrollUntilHittable(row, in: app, attempts: 25), "no row Help build the coffee database")
        XCTAssertEqual(row.label, "Help build the coffee database")
        row.tap()
        return app
    }

    @MainActor
    func testSettingsShowsTheCode() throws {
        let app = openContributor(mode: "code")
        let code = UITestKit.element("contributor-code", in: app)
        XCTAssertTrue(code.waitForExistence(timeout: 15), "the code did not appear")
        XCTAssertEqual(code.label.filter { $0.isUppercase || $0.isNumber }, "7KQ2M9XC4D", "read letter by letter")
        XCTAssertFalse(app.textFields.firstMatch.exists, "the code is read-only")
    }

    /// With the role and no consent the text comes first; nothing to send in shows until it is agreed to.
    @MainActor
    func testConsentComesBeforeTheEntryScreen() throws {
        let app = openContributor(mode: "role")
        let agree = app.buttons["contributor-consent-agree"]
        XCTAssertTrue(UITestKit.element("contributor-code", in: app).waitForExistence(timeout: 15))
        XCTAssertTrue(UITestKit.scrollUntilHittable(agree, in: app, attempts: 25), "no consent to agree to")
        XCTAssertFalse(UITestKit.element("contributor-ready", in: app).exists, "nothing to send in before the consent")
        agree.tap()
        let ready = UITestKit.element("contributor-ready", in: app)
        XCTAssertTrue(ready.waitForExistence(timeout: 15), "after the consent coffees can be sent")
        XCTAssertFalse(agree.exists, "the consent is asked once")
        XCTAssertTrue(UITestKit.scrollUntilHittable(app.buttons["contributor-withdraw"], in: app, attempts: 25), "no way to withdraw")
    }

    /// From a bag on the shelf: a typed name, then "Send". Taps after Settings: the row (1), "Pick a bag" (2), the bag
    /// (3), the name field (4), "Send" (5).
    @MainActor
    func testAContributorSendsAnEntry() throws {
        let app = openContributor(mode: "ready")
        let fromBag = app.buttons["contributor-start-bag"]
        XCTAssertTrue(UITestKit.element("contributor-code", in: app).waitForExistence(timeout: 15))
        XCTAssertTrue(UITestKit.scrollUntilHittable(fromBag, in: app, attempts: 25), "no way from a bag")
        fromBag.tap()
        let bag = app.buttons.matching(identifier: "contributor-bag").firstMatch
        XCTAssertTrue(bag.waitForExistence(timeout: 15), "no bag to pick")
        bag.tap()

        let send = app.buttons["contributor-send"]
        XCTAssertTrue(send.waitForExistence(timeout: 15), "the entry screen did not open")
        XCTAssertFalse(send.isEnabled, "nothing to send yet")
        let name = app.textFields["contributor-name"]
        XCTAssertTrue(name.exists)
        XCTAssertTrue(app.textFields["contributor-maker"].exists)
        name.tap()
        name.typeText("Cupmark Entry Lot")
        XCTAssertTrue(send.isEnabled)
        send.tap()

        XCTAssertTrue(UITestKit.element("contributor-sent", in: app).waitForExistence(timeout: 15), "no confirmation")
        app.buttons["contributor-done"].tap()
        XCTAssertTrue(fromBag.waitForExistence(timeout: 15) || app.buttons.matching(identifier: "contributor-bag").firstMatch.exists)
    }
}
