import XCTest

/// The method switcher of a bag's averages (M2-T52). The app starts on the shelf of the fixture
/// store with `-CupmarkUITestSecondRatedBrew`: the first bag then has four rated brews, two of
/// them of the first method, so the switcher offers "All Methods" and that method. Since M2-T56b
/// the switcher is a row of chips (a group "coffee-averages-method-picker" with a button per
/// choice). The test opens the bag, taps the method's chip and sees the count change (4 to 2) and
/// the chip become the chosen one, then sees that no per-method section is left (one switcher and
/// one count only). Nothing is typed (invariant 1).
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
        // "Your bags" starts collapsed (M2-T82).
        XCTAssertTrue(UITestKit.expandBags(in: app), "the bag section did not open")
        let rows = app.buttons.matching(identifier: "shelf-entry-row")
        guard rows.firstMatch.waitForExistence(timeout: 30) else {
            attachDiagnostics(app, "missing: the shelf")
            XCTFail("the shelf did not appear")
            return
        }
        // Open the bag that shows the switcher (the other bag has no brews).
        var chip: XCUIElement?
        XCTAssertTrue(UITestKit.scrollShelfRowIntoReach(rows.element(boundBy: 1), in: app), "a bag card did not come into view")
        for index in 0..<rows.count {
            XCTAssertTrue(UITestKit.scrollShelfRowIntoReach(rows.element(boundBy: index), in: app), "a bag card did not come into view")
            rows.element(boundBy: index).tap()
            XCTAssertTrue(element("shelf-entry-brew", in: app).waitForExistence(timeout: 10), "the shelf entry did not open")
            // The averages group starts closed (M2-T110).
            UITestKit.expandFormSection("form-averages", in: app)
            if let found = scrollTo("coffee-averages-method-option", in: app) {
                chip = found
                break
            }
            app.navigationBars.buttons.firstMatch.tap()
            XCTAssertTrue(rows.firstMatch.waitForExistence(timeout: 10), "back did not show the shelf")
        }
        guard let chip else {
            attachDiagnostics(app, "missing: the switcher")
            XCTFail("no bag of the fixture shows the method switcher")
            return
        }
        let group = element("coffee-averages-method-picker", in: app)
        XCTAssertTrue(group.exists, "the chips are one group")
        XCTAssertTrue(group.label.contains("Method"), "the group has a label: \(group.label)")
        let allChip = app.buttons.matching(identifier: "coffee-averages-method-all").firstMatch
        XCTAssertTrue(allChip.exists, "the All Methods chip")
        XCTAssertTrue(allChip.isSelected, "All Methods is the chosen chip at first")

        // A list builds only the rows near the window: scroll to the count (right under the
        // picker) before reading it, then make sure the picker can be tapped.
        guard let count = scrollTo("coffee-averages-count", in: app) else {
            attachDiagnostics(app, "missing: the count of all methods")
            XCTFail("the count is not shown")
            return
        }
        XCTAssertTrue(count.label.contains("4"), "all methods count every rated brew: \(count.label)")
        // The diagram of all methods, read before the pick (M2-T182).
        let radar = element("criteria-radar", in: app)
        XCTAssertTrue(UITestKit.scrollBackUp(to: radar, in: app), "the diagram is on the screen, under the action bar (M2-T198)")
        let allValue = radar.value as? String ?? ""
        XCTAssertFalse(allValue.isEmpty, "the diagram reads the numbers of all methods")
        // Back down to the chips of "My brews": the diagram is above the groups now.
        XCTAssertNotNil(scrollTo("coffee-averages-method-option", in: app, attempts: 25), "the chips are still in My brews")

        // The chip is a button of its own: no menu to open first.
        let option = chip
        guard option.waitForExistence(timeout: 10) else {
            attachDiagnostics(app, "missing: the method chips")
            XCTFail("the switcher did not offer a method")
            return
        }
        option.tap()
        // The list settles before the count can be reached: wait for it to be there and tappable
        // (the scroll that follows only swipes up and lost a race once).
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
        // The chips switch the diagram too (M2-T182): its value is now the method's numbers.
        let chosenRadar = element("criteria-radar", in: app)
        XCTAssertTrue(UITestKit.scrollBackUp(to: chosenRadar, in: app), "the diagram is still there after the pick")
        let changed = XCTNSPredicateExpectation(predicate: NSPredicate(format: "value != %@", allValue), object: chosenRadar)
        XCTAssertEqual(XCTWaiter().wait(for: [changed], timeout: 10), .completed, "the diagram did not follow the chip: \(String(describing: chosenRadar.value))")
        // Back down to the chips: the choice is the screen's, so it is kept while the rows are out of sight.
        XCTAssertNotNil(scrollTo("coffee-averages-method-option", in: app, attempts: 25), "the chips are still in My brews after the pick")
        XCTAssertNotNil(scrollTo("coffee-averages-count", in: app), "the count is still there")

        // The chips settle after the tap: wait (at most 5 s) for the chosen state.
        let chosenChip = app.buttons.matching(identifier: "coffee-averages-method-option").firstMatch
        let chosenDeadline = Date().addingTimeInterval(5)
        while Date() < chosenDeadline && !(chosenChip.exists && chosenChip.isSelected) {
            RunLoop.current.run(until: Date().addingTimeInterval(0.25))
        }
        XCTAssertTrue(chosenChip.isSelected, "the method's chip is the chosen one")
        XCTAssertFalse(app.buttons.matching(identifier: "coffee-averages-method-all").firstMatch.isSelected, "All Methods is no longer chosen")
        // One section only: one switcher, one count, no per-method sections.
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
