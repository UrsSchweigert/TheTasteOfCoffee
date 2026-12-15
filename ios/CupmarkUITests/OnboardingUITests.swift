import XCTest

/// Onboarding in two screens (M14-T21).
final class OnboardingUITests: XCTestCase {
    override func setUp() {
        super.setUp()
        continueAfterFailure = false
    }

    @MainActor
    func testTwoTapsLeadThroughAndTheAgreeControlStartsOff() throws {
        let app = UITestKit.launch(screen: "onboarding")
        let first = app.buttons["onboarding-next"]
        // Onboarding shows once the root has waited for the server's profile (5 s, no pull here).
        XCTAssertTrue(first.waitForExistence(timeout: 30), "onboarding did not appear")
        XCTAssertTrue(app.buttons["onboarding-skip"].exists)

        first.tap()
        let last = app.buttons["onboarding-finish"]
        XCTAssertTrue(last.waitForExistence(timeout: 10))
        XCTAssertEqual(app.switches.firstMatch.value as? String, "0")
        XCTAssertTrue(app.buttons["info-onboarding-consent"].exists, "the full text is one tap away")

        last.tap()
        // Positive sign: the title screen shows after onboarding.
        XCTAssertTrue(app.buttons["shelf-scan"].waitForExistence(timeout: 10), "the title screen did not follow onboarding")
        XCTAssertFalse(last.exists)
    }
}
