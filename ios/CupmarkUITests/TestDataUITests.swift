import XCTest

/// "Test data" in Settings (M7-T144): the row exists in this (Debug) build, "Add test bags and brews" fills the store once,
/// and "Remove test data" takes it away again after a confirmation. Nothing is typed (invariant 1).
final class TestDataUITests: XCTestCase {
    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    @MainActor
    func testTestDataIsAddedOnceAndRemovedAfterAConfirmation() throws {
        let app = UITestKit.launch(screen: "settings")
        let row = UITestKit.element("settings-test-data", in: app)
        XCTAssertTrue(UITestKit.element("settings-heading-your-data", in: app).waitForExistence(timeout: 30), "Settings did not appear")
        XCTAssertTrue(UITestKit.scrollToMiddle(row, in: app, attempts: 25), "the Test data row is not in reach")
        XCTAssertEqual(row.label, "Test data")
        row.tap()

        let add = UITestKit.element("test-data-add", in: app)
        let remove = UITestKit.element("test-data-remove", in: app)
        let summary = UITestKit.element("test-data-summary", in: app)
        XCTAssertTrue(add.waitForExistence(timeout: 10), "the Test data screen did not open")
        XCTAssertEqual(add.label, "Add test bags and brews")
        XCTAssertGreaterThanOrEqual(add.frame.height, 44 - 0.01)
        XCTAssertFalse(remove.isEnabled, "nothing to remove yet")
        XCTAssertTrue(summary.label.hasPrefix("0 test bags"), summary.label)

        add.tap()
        let result = UITestKit.element("test-data-result", in: app)
        XCTAssertTrue(result.waitForExistence(timeout: 10))
        XCTAssertEqual(result.label, "Test data added.")
        XCTAssertTrue(summary.label.hasPrefix("3 test bags"), summary.label)
        XCTAssertTrue(remove.isEnabled)

        // Adding again adds nothing.
        add.tap()
        XCTAssertEqual(result.label, "The test data is already there.")
        XCTAssertTrue(summary.label.hasPrefix("3 test bags"), summary.label)

        remove.tap()
        let confirm = UITestKit.confirmationButton("Remove test data", in: app)
        XCTAssertNotNil(confirm, "the confirmation did not appear")
        confirm?.tap()
        XCTAssertTrue(summary.label.hasPrefix("0 test bags"), summary.label)
        XCTAssertEqual(result.label, "Test data removed.")
        XCTAssertFalse(remove.isEnabled)
    }

    /// "Test 100 coffees" (M7-T147): disabled with a note for a free account, one tap for a paid one, which ends with a line.
    @MainActor
    func testTheCoffeeTestRowIsPaidOnlyAndEndsWithALine() throws {
        let free = UITestKit.launch(screen: "settings", extraArguments: ["-CupmarkUITestEntitlement", "free"])
        try openTestData(free)
        let start = UITestKit.element("test-data-look-start", in: free)
        XCTAssertTrue(start.waitForExistence(timeout: 10))
        XCTAssertEqual(start.label, "Test 100 coffees")
        XCTAssertFalse(start.isEnabled)
        XCTAssertTrue(UITestKit.element("test-data-look-paid", in: free).exists)
        free.terminate()

        let paid = UITestKit.launch(screen: "settings", extraArguments: ["-CupmarkUITestEntitlement", "subscribed"])
        try openTestData(paid)
        let paidStart = UITestKit.element("test-data-look-start", in: paid)
        XCTAssertTrue(paidStart.waitForExistence(timeout: 10))
        let enabled = NSPredicate(format: "isEnabled == true")
        expectation(for: enabled, evaluatedWith: paidStart)
        waitForExpectations(timeout: 10)
        paidStart.tap()
        XCTAssertTrue(UITestKit.element("test-data-look-result", in: paid).waitForExistence(timeout: 30), "no finish line")
    }

    @MainActor
    private func openTestData(_ app: XCUIApplication) throws {
        let row = UITestKit.element("settings-test-data", in: app)
        XCTAssertTrue(UITestKit.element("settings-heading-your-data", in: app).waitForExistence(timeout: 30), "Settings did not appear")
        XCTAssertTrue(UITestKit.scrollToMiddle(row, in: app, attempts: 25), "the Test data row is not in reach")
        row.tap()
    }
}
