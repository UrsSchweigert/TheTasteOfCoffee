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
}
