import XCTest

/// The bean rating control (M2-T139) on its UI-test screen (`bean-rating`): taps, a drag across the row, a vertical
/// drag that scrolls the screen and leaves the value, the 44-point targets and the row at an accessibility text size.
/// VoiceOver's swipe up and down cannot be driven by XCUITest on iOS: the steps are unit tests
/// (`BeanRatingControlTests`). Nothing is typed.
final class BeanRatingUITests: XCTestCase {
    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    @MainActor
    private func row(_ identifier: String, in app: XCUIApplication) -> XCUIElement {
        app.descendants(matching: .any)[identifier]
    }

    /// Taps the middle of bean `bean` (1 is the first) of `row`, five beans wide.
    @MainActor
    private func tap(bean: Int, of row: XCUIElement) {
        let x = (Double(bean) - 0.5) / 5
        row.coordinate(withNormalizedOffset: CGVector(dx: x, dy: 0.5)).tap()
    }

    @MainActor
    func testATapSetsAWholeBeanASecondTheHalfAndAThirdTheWholeAgain() throws {
        let app = UITestKit.launch(screen: "bean-rating")
        let beans = row("bean-rating", in: app)
        XCTAssertTrue(beans.waitForExistence(timeout: 30), "no bean row")
        XCTAssertEqual(beans.value as? String, "Not rated")
        XCTAssertEqual(beans.label, "Overall")

        tap(bean: 4, of: beans)
        XCTAssertEqual(beans.value as? String, "4.0 of 5")
        tap(bean: 4, of: beans)
        XCTAssertEqual(beans.value as? String, "3.5 of 5")
        tap(bean: 4, of: beans)
        XCTAssertEqual(beans.value as? String, "4.0 of 5")
        tap(bean: 1, of: beans)
        tap(bean: 1, of: beans)
        XCTAssertEqual(beans.value as? String, "1.0 of 5", "never below one")
    }

    @MainActor
    func testADragAcrossTheRowSetsTheValueAndAVerticalDragScrolls() throws {
        let app = UITestKit.launch(screen: "bean-rating")
        let beans = row("bean-rating", in: app)
        XCTAssertTrue(beans.waitForExistence(timeout: 30), "no bean row")

        let start = beans.coordinate(withNormalizedOffset: CGVector(dx: 0.05, dy: 0.5))
        let end = beans.coordinate(withNormalizedOffset: CGVector(dx: 0.98, dy: 0.5))
        start.press(forDuration: 0.05, thenDragTo: end)
        XCTAssertEqual(beans.value as? String, "5.0 of 5")
        let back = beans.coordinate(withNormalizedOffset: CGVector(dx: 0.45, dy: 0.5))
        end.press(forDuration: 0.05, thenDragTo: back)
        XCTAssertEqual(beans.value as? String, "2.5 of 5", "the leading half of the third bean")

        // Mostly vertical, starting on the row: the screen scrolls and the value stays.
        let marked = row("bean-rating-marked", in: app)
        let before = marked.frame.minY
        let top = marked.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
        top.press(forDuration: 0.05, thenDragTo: top.withOffset(CGVector(dx: 4, dy: -300)))
        XCTAssertLessThan(marked.frame.minY, before - 50, "the screen did not scroll")
        XCTAssertEqual(marked.value as? String, "3.0 of 5", "a vertical drag sets nothing, and the markers never change the value")
    }

    /// Every bean is at least 44 by 44 points, and at an accessibility text size the row stays whole on the screen
    /// (run on the small phone too).
    @MainActor
    func testEveryBeanIsATargetOf44PointsAndTheRowFitsAtALargeTextSize() throws {
        let app = XCUIApplication()
        app.launchArguments = [
            UITestKit.screenArgument, "bean-rating", UITestKit.noAnimationsArgument, "-AppleLanguages", "(de)",
            "-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL",
        ]
        app.launch()
        let beans = row("bean-rating", in: app)
        XCTAssertTrue(beans.waitForExistence(timeout: 30), "no bean row")
        XCTAssertGreaterThanOrEqual(beans.frame.height, 44)
        XCTAssertGreaterThanOrEqual(beans.frame.width, 5 * 44)
        XCTAssertTrue(app.windows.firstMatch.frame.contains(beans.frame), "the row is cut off: \(beans.frame)")
        XCTAssertEqual(beans.value as? String, "Nicht bewertet")
        let marked = row("bean-rating-marked", in: app)
        XCTAssertTrue(app.windows.firstMatch.frame.contains(marked.frame), "the marked row is cut off: \(marked.frame)")
        let attachment = XCTAttachment(screenshot: app.screenshot())
        attachment.name = "bean-rating-de-xxxl"
        attachment.lifetime = .keepAlways
        add(attachment)
    }
}
