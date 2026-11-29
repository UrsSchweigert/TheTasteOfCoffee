import XCTest

/// The method switcher of a bag's averages (M2-T52). The app starts on the shelf of the fixture
/// store with `-CupmarkUITestSecondRatedBrew`: the first bag then has four rated brews, two of
/// them of the first method, so the switcher offers "All Methods" and that method. The test
/// opens the bag, picks the method and sees the count change (4 to 2), then sees that no
/// per-method section is left (one picker and one count only). Nothing is typed (invariant 1).
/// The unit tests (`CoffeeAveragesTests`) check the numbers.
final class CoffeeAveragesSwitcherUITests: XCTestCase {
    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    @MainActor
    private func launchShelf() -> XCUIApplication {
        UITestKit.launch(screen: "shelf", extraArguments: ["-CupmarkUITestSecondRatedBrew"])
    }

    @MainActor
    private func element(_ identifier: String, in app: XCUIApplication) -> XCUIElement {
        app.descendants(matching: .any).matching(identifier: identifier).firstMatch
    }

    @MainActor
    private func attachDiagnostics(_ app: XCUIApplication, _ name: String) {
        let attachment = XCTAttachment(string: app.debugDescription)
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }

    /// Scrolls (up or down) until `identifier` exists and can be tapped (a list builds only the rows
    /// near the window); gives up at the end of the list instead of swiping on (M2-T54).
    @MainActor
    private func scrollTo(_ identifier: String, in app: XCUIApplication, attempts: Int = 15) -> XCUIElement? {
        let target = element(identifier, in: app)
        // Both ways (a menu that just closed can leave the list scrolled past the element), and
        // stops at the end of the list.
        if UITestKit.scrollUntilHittable(target, in: app, attempts: attempts) {
            return target
        }
        return target.exists ? target : nil
    }

    @MainActor
    func testPickingAMethodChangesTheCountAndThereAreNoPerMethodSections() throws {
        let app = launchShelf()
        let rows = app.buttons.matching(identifier: "shelf-entry-row")
        guard rows.firstMatch.waitForExistence(timeout: 30) else {
            attachDiagnostics(app, "missing: the shelf")
            XCTFail("the shelf did not appear")
            return
        }
        // Open the bag that shows the switcher (the other bag has no brews).
        var picker: XCUIElement?
        XCTAssertTrue(UITestKit.scrollShelfRowIntoReach(rows.element(boundBy: 1), in: app), "a bag card did not come into view")
        for index in 0..<rows.count {
            XCTAssertTrue(UITestKit.scrollShelfRowIntoReach(rows.element(boundBy: index), in: app), "a bag card did not come into view")
            rows.element(boundBy: index).tap()
            XCTAssertTrue(element("shelf-entry-brews", in: app).waitForExistence(timeout: 10), "the shelf entry did not open")
            if let found = scrollTo("coffee-averages-method-picker", in: app) {
                picker = found
                break
            }
            app.navigationBars.buttons.firstMatch.tap()
            XCTAssertTrue(rows.firstMatch.waitForExistence(timeout: 10), "back did not show the shelf")
        }
        guard let picker else {
            attachDiagnostics(app, "missing: the switcher")
            XCTFail("no bag of the fixture shows the method switcher")
            return
        }
        XCTAssertTrue(picker.label.contains("Method"), "the picker has a label: \(picker.label)")

        // A list builds only the rows near the window: scroll to the count (right under the
        // picker) before reading it, then make sure the picker can be tapped.
        guard let count = scrollTo("coffee-averages-count", in: app) else {
            attachDiagnostics(app, "missing: the count of all methods")
            XCTFail("the count is not shown")
            return
        }
        XCTAssertTrue(count.label.contains("4"), "all methods count every rated brew: \(count.label)")
        for _ in 0..<3 where !picker.isHittable {
            app.swipeDown()
        }

        picker.tap()
        // The identifier may not survive on a menu item: fall back to the first menu button
        // that is not "All Methods" or "Method".
        var option = app.buttons.matching(identifier: "coffee-averages-method-option").firstMatch
        if !option.waitForExistence(timeout: 5) {
            option = app.buttons.matching(NSPredicate(format: "label != %@ AND label != %@ AND label != %@", "All Methods", "Method", "")).firstMatch
        }
        guard option.waitForExistence(timeout: 10) else {
            attachDiagnostics(app, "missing: the method options")
            XCTFail("the menu did not offer a method")
            return
        }
        option.tap()
        // The menu closes and the list settles before the count can be reached: wait for it to be
        // there and tappable (the scroll that follows only swipes up and lost a race once).
        let settleDeadline = Date().addingTimeInterval(10)
        while Date() < settleDeadline {
            let settling = element("coffee-averages-count", in: app)
            if settling.exists && settling.isHittable {
                break
            }
            RunLoop.current.run(until: Date().addingTimeInterval(0.25))
        }

        guard let chosenCount = scrollTo("coffee-averages-count", in: app) else {
            attachDiagnostics(app, "missing: the count after the pick")
            XCTFail("the count disappeared after picking a method")
            return
        }
        XCTAssertTrue(chosenCount.label.contains("2"), "the count is that of the method: \(chosenCount.label)")
        XCTAssertFalse(chosenCount.label.contains("4"), "not the count of all methods: \(chosenCount.label)")

        // One section only: one picker, one count, no per-method sections.
        let pickers = app.descendants(matching: .any).matching(identifier: "coffee-averages-method-picker")
        XCTAssertEqual(pickers.count, 1, "one switcher")
        let counts = app.descendants(matching: .any).matching(identifier: "coffee-averages-count")
        XCTAssertEqual(counts.count, 1, "one count, no per-method sections")
        // Scroll the whole screen once, looking at every step (the end is a swipe that moves nothing).
        for _ in 0..<15 {
            let headers = app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "rated brews:"))
            XCTAssertEqual(headers.count, 0, "no per-method section header")
            if !UITestKit.swipeUpIfPossible(app) {
                break
            }
        }
        let lastHeaders = app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "rated brews:"))
        XCTAssertEqual(lastHeaders.count, 0, "no per-method section header at the end")
    }
}
