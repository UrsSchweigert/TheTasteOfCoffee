import XCTest

/// On the rating screen a touch in a criterion's cell that is not on its beans sets nothing (M2-T140 review). The Form
/// cell passes a tap anywhere in it to the row's gesture: a tap right of the beans set 5, so opening an older rating,
/// tapping beside the beans and saving rewrote it. Taps beside the beans, on the question and on the title, and a drag
/// that starts right of the beans, leave an unset criterion unset and a set one as it was.
final class RatingOffRowTouchUITests: XCTestCase {
    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    /// The touches off the beans of `beans` (the 44-point row): right of them, on the question line and on the title
    /// line above them (the title, then the question, then the beans, in that order in the cell), and a sideways drag
    /// that starts right of them and ends on the second bean.
    @MainActor
    private func touchOffTheRow(_ beans: XCUIElement) {
        let leading = beans.coordinate(withNormalizedOffset: CGVector(dx: 0, dy: 0.5))
        let width = beans.frame.width
        let height = beans.frame.height
        let right = leading.withOffset(CGVector(dx: width + 40, dy: 0))
        right.tap()
        // The question line ends just above the beans, the title line above it.
        leading.withOffset(CGVector(dx: 20, dy: -(height / 2) - 10)).tap()
        leading.withOffset(CGVector(dx: 20, dy: -(height / 2) - 34)).tap()
        right.press(forDuration: 0.05, thenDragTo: leading.withOffset(CGVector(dx: width * 0.3, dy: 0)))
    }

    @MainActor
    func testATouchBesideTheBeansOrOnTheQuestionSetsNothing() throws {
        let app = UITestKit.launch(screen: "rating")
        XCTAssertTrue(app.buttons["rating-save"].waitForExistence(timeout: 30), "rating did not appear")
        let row = app.descendants(matching: .any).matching(NSPredicate(format: "identifier BEGINSWITH %@", "rating-score-")).firstMatch
        XCTAssertTrue(row.waitForExistence(timeout: 10), "the rating has no row of beans")
        XCTAssertTrue(UITestKit.scrollToMiddle(row, in: app, band: 0.2...0.7), "the first row of beans did not scroll into view")
        XCTAssertEqual(row.value as? String, "Not rated")
        let beans = AccessibilityVoiceOverTests.beans(of: row)
        XCTAssertEqual(beans.frame.height, 44, accuracy: 1, "the beans: \(beans.frame), the row: \(row.frame)")

        touchOffTheRow(beans)
        XCTAssertEqual(row.value as? String, "Not rated", "a touch off the beans set an unset criterion")

        AccessibilityVoiceOverTests.tap(bean: 3, of: row)
        XCTAssertEqual(row.value as? String, "3.0 of 5", "a tap on the third bean")
        touchOffTheRow(AccessibilityVoiceOverTests.beans(of: row))
        XCTAssertEqual(row.value as? String, "3.0 of 5", "a touch off the beans changed a set criterion")
    }
}
