import XCTest

/// The criteria diagram of the bag screen stands first under the action button bar, in no group (M2-T198, owner
/// 2026-12-08). Runs on the `shelf` launch with the Debug-only fixture store: the first bag has three rated brews
/// that score every criterion; with `-CupmarkUITestOverallOnlyBrew` the second bag has one brew that scores `overall`
/// only. Nothing is typed (invariant 1). The rule itself is a unit test (`CoffeeAveragesDiagramTests`).
final class BagDiagramUITests: XCTestCase {
    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    @MainActor
    private func element(_ identifier: String, in app: XCUIApplication) -> XCUIElement {
        UITestKit.element(identifier, in: app)
    }

    /// Opens the bag card `index` of the shelf.
    @MainActor
    private func openBag(_ index: Int, in app: XCUIApplication) -> Bool {
        guard UITestKit.expandBags(in: app) else {
            return false
        }
        let rows = app.buttons.matching(identifier: "shelf-entry-row")
        guard rows.firstMatch.waitForExistence(timeout: 30), rows.count > index else {
            return false
        }
        let row = rows.element(boundBy: index)
        guard UITestKit.scrollShelfRowIntoReach(row, in: app) else {
            return false
        }
        row.tap()
        return element("shelf-entry-brew", in: app).waitForExistence(timeout: 15)
    }

    /// One launch: the bag with three or more scored criteria shows the diagram under the action bar while every
    /// group below is as it starts ("My brews" closed); the bag with only an overall score shows none.
    @MainActor
    func testTheDiagramStandsUnderTheActionBarWithoutOpeningAGroupAndABagWithOnlyAnOverallScoreHasNone() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: ["-CupmarkUITestOverallOnlyBrew"])
        XCTAssertTrue(openBag(0, in: app), "the bag with rated brews did not open")

        // No group is opened: the diagram is there.
        let radar = element("criteria-radar", in: app)
        XCTAssertTrue(UITestKit.scrollToMiddle(radar, in: app, band: 0.1...0.9, attempts: 8), "the diagram is on the screen without opening a group")
        XCTAssertEqual(radar.label, "Your ratings of this coffee, as a diagram")
        let value = radar.value as? String ?? ""
        XCTAssertNotNil(value.range(of: #"Aroma \d+(\.\d)? of 5"#, options: .regularExpression), "the diagram reads its numbers: \(value)")

        // Directly under the action bar, above the first group.
        let brew = app.buttons["shelf-entry-brew"]
        let information = app.buttons["form-information-header"]
        XCTAssertTrue(brew.exists, "the action bar is still on the screen with the diagram")
        XCTAssertGreaterThanOrEqual(radar.frame.minY, brew.frame.maxY - 1, "the diagram is below the action bar")
        if information.exists {
            XCTAssertLessThanOrEqual(radar.frame.maxY, information.frame.minY + 1, "the diagram is above Information")
        }

        // Its info: the sentence of "My brews", behind the icon and not on the screen.
        let info = element("info-criteria-diagram", in: app)
        XCTAssertTrue(info.exists, "the diagram has its info icon")
        XCTAssertGreaterThanOrEqual(info.frame.width, 44, "the info icon is a 44 point target")
        XCTAssertGreaterThanOrEqual(info.frame.height, 44, "the info icon is a 44 point target")
        XCTAssertEqual(info.label, "More about Diagram")
        info.tap()
        let infoText = element("info-criteria-diagram-text", in: app)
        XCTAssertTrue(infoText.waitForExistence(timeout: 10), "the info opens")
        XCTAssertTrue(infoText.label.hasPrefix("Averages of your rated brews of this bag"), "the info says these are averages: \(infoText.label)")
        element("info-criteria-diagram-close", in: app).tap()
        let closed = XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == false"), object: infoText)
        XCTAssertEqual(XCTWaiter().wait(for: [closed], timeout: 10), .completed, "Close did not close the info")

        // "My brews" was never opened, and it holds no second diagram once it is: the count and the "Details" bars.
        let averages = app.buttons["form-averages-header"]
        XCTAssertTrue(UITestKit.scrollToMiddle(averages, in: app, band: 0.12...0.8, attempts: 25), "the My brews header")
        XCTAssertEqual(averages.value as? String, "Collapsed", "My brews starts closed")
        XCTAssertTrue(UITestKit.expandFormSection("form-averages", in: app), "My brews did not open")
        XCTAssertTrue(UITestKit.scrollToMiddle(element("coffee-averages-count", in: app), in: app, band: 0.12...0.85, attempts: 12), "My brews keeps the count")
        XCTAssertTrue(UITestKit.scrollToMiddle(app.buttons["form-averages-details-header"], in: app, band: 0.12...0.85, attempts: 12), "My brews keeps the Details group")
        XCTAssertLessThanOrEqual(app.descendants(matching: .any).matching(identifier: "criteria-radar").count, 1, "one diagram on the screen, not a second one in the group")

        // The bag with one brew that scores `overall` only: a score, and no diagram.
        app.navigationBars.buttons.firstMatch.tap()
        XCTAssertTrue(app.buttons.matching(identifier: "shelf-entry-row").firstMatch.waitForExistence(timeout: 10), "back did not show the shelf")
        XCTAssertTrue(openBag(1, in: app), "the second bag did not open")
        XCTAssertTrue(element("coffee-summary", in: app).waitForExistence(timeout: 10), "the bag has its overall score")
        XCTAssertTrue(app.buttons["form-information-header"].waitForExistence(timeout: 10), "the groups of the second bag")
        XCTAssertFalse(element("criteria-radar", in: app).exists, "no diagram with only an overall score")
        XCTAssertFalse(element("info-criteria-diagram", in: app).exists, "no empty diagram card")
        XCTAssertLessThanOrEqual(app.buttons["shelf-entry-brew"].frame.maxY, app.buttons["form-information-header"].frame.minY + 1, "Information follows the action bar directly")
        // The one value is a bar of "My brews", not nested: nothing is lost.
        XCTAssertTrue(UITestKit.expandFormSection("form-averages", in: app), "My brews did not open")
        XCTAssertTrue(UITestKit.scrollToMiddle(element("coffee-average-row", in: app), in: app, band: 0.12...0.85, attempts: 12), "the overall bar shows directly")
        XCTAssertFalse(app.buttons["form-averages-details-header"].exists, "no nested Details without a diagram")
        XCTAssertFalse(element("criteria-radar", in: app).exists, "no diagram in the group either")
    }
}
