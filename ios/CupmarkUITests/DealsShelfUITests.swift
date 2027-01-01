import XCTest

/// The shelf of bags where the title screen's Deals row stands (ADR 0122 point 7), with made-up deals and pictures.
/// Nothing is typed (invariant 1).
final class DealsShelfUITests: XCTestCase {
    private let arguments = [
        "-CupmarkUITestLawyerPreview", "on", "-CupmarkUITestSharingAnswers", "all", "-CupmarkUITestDeals", "bags",
    ]

    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    @MainActor
    private func attachScreenshot(_ name: String, of app: XCUIApplication) {
        let attachment = XCTAttachment(screenshot: app.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }

    @MainActor
    private func back(_ app: XCUIApplication) {
        app.navigationBars.buttons.element(boundBy: 0).tap()
    }

    @MainActor
    private func settingsAndBack(_ app: XCUIApplication, _ inSettings: () -> Void = {}) {
        let gear = app.buttons["shelf-settings"]
        XCTAssertTrue(gear.waitForExistence(timeout: 15))
        gear.tap()
        XCTAssertTrue(UITestKit.element("settings-heading-your-data", in: app).waitForExistence(timeout: 30))
        inSettings()
        back(app)
        XCTAssertTrue(gear.waitForExistence(timeout: 15))
    }

    /// The first appearance has the row and reads the deals; the next one has the shelves. The offers switch is off.
    @MainActor
    private func openShelf(_ app: XCUIApplication) {
        XCTAssertTrue(app.buttons["home-add-brew"].waitForExistence(timeout: 30), "the home screen did not appear")
        let row = app.buttons["home-deals"]
        XCTAssertTrue(UITestKit.scrollUntilHittable(row, in: app, attempts: 25), "no Deals row")
        row.tap()
        XCTAssertTrue(UITestKit.element("deals-note", in: app).waitForExistence(timeout: 15))
        // Below the note on a small phone with large text, where the lazy list has not built it yet.
        XCTAssertTrue(UITestKit.scrollUntilHittable(app.buttons["deal-open"].firstMatch, in: app, attempts: 12), "no deal with offers off")
        back(app)
        XCTAssertTrue(UITestKit.scrollToMiddle(app.buttons["deal-bag"].firstMatch, in: app, band: 0.2...0.8, attempts: 25), "no shelf, no bag")
    }

    @MainActor
    private func turn(_ identifier: String, to value: String, in app: XCUIApplication) {
        let toggle = app.switches[identifier]
        XCTAssertTrue(UITestKit.scrollUntilHittable(toggle, in: app, attempts: 20), identifier)
        _ = UITestKit.settledFrame(of: toggle)
        toggle.coordinate(withNormalizedOffset: CGVector(dx: 0.9, dy: 0.5)).tap()
        let done = XCTNSPredicateExpectation(predicate: NSPredicate(format: "value == %@", value), object: toggle)
        XCTAssertEqual(XCTWaiter().wait(for: [done], timeout: 10), .completed)
    }

    @MainActor
    private func bag(_ name: String, in app: XCUIApplication) -> XCUIElement {
        app.buttons.matching(NSPredicate(format: "identifier == 'deal-bag' AND label CONTAINS %@", name)).firstMatch
    }

    /// The head "Deals" stands above the bag; the bag, with the label under it, lies inside the window sideways.
    @MainActor
    private func assertBagIsWhole(_ app: XCUIApplication) {
        let first = app.buttons["deal-bag"].firstMatch
        XCTAssertTrue(first.label.hasPrefix("Affiliate"), first.label)
        let window = app.windows.firstMatch.frame
        XCTAssertGreaterThanOrEqual(first.frame.minX, window.minX - 0.5)
        XCTAssertLessThanOrEqual(first.frame.maxX, window.maxX + 0.5)
        XCTAssertGreaterThanOrEqual(first.frame.height, 43.9)
        let head = app.staticTexts["home-deals-head"]
        XCTAssertTrue(head.exists, "no head above the shelf")
        XCTAssertEqual(head.label, "Deals")
        XCTAssertLessThanOrEqual(head.frame.maxY, first.frame.minY + 0.5)
    }

    /// A free person with offers off has the shelves, cannot turn them off and keeps the offers answer.
    @MainActor
    func testAFreePersonHasTheShelfWithOffersOffAndCannotTurnItOff() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: arguments)
        openShelf(app)
        assertBagIsWhole(app)
        XCTAssertFalse(app.buttons["home-deals"].exists, "the row beside the shelf")
        XCTAssertEqual(app.buttons.matching(identifier: "deal-bag").count, 3, "at most three bags")
        // The highest saving first.
        XCTAssertTrue(app.buttons["deal-bag"].firstMatch.label.contains("Made-up Decaf Blue"))
        XCTAssertTrue(app.buttons["deal-bag"].firstMatch.label.contains("15"))
        XCTAssertTrue(bag("Made-up Espresso Red", in: app).label.contains("10"))
        XCTAssertTrue(UITestKit.element("deal-picture-cutout", in: app).waitForExistence(timeout: 15))
        attachScreenshot("title-deals-shelf", of: app)
        settingsAndBack(app) {
            let deals = app.switches["settings-deals"]
            XCTAssertTrue(UITestKit.scrollUntilHittable(app.buttons["settings-deals-plans"], in: app, attempts: 20))
            XCTAssertFalse(deals.isEnabled, "a free person cannot turn the deals off")
            XCTAssertEqual(deals.value as? String, "1")
            XCTAssertTrue(deals.label.contains("Werbung"), deals.label)
            XCTAssertEqual(app.switches["settings-sharing-offers"].value as? String, "0", "opening Deals changed the offers answer")
            attachScreenshot("settings-deals-free", of: app)
            app.buttons["settings-deals-plans"].tap()
            let notNow = app.buttons["paywall-not-now"]
            XCTAssertTrue(notNow.waitForExistence(timeout: 15), "no plans")
            notNow.tap()
        }
    }

    @MainActor
    func testASubscriberTurnsTheDealsOffAndOnAgain() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: arguments + ["-CupmarkUITestEntitlement", "subscribed"])
        openShelf(app)
        settingsAndBack(app) {
            turn("settings-deals", to: "0", in: app)
            XCTAssertFalse(app.buttons["settings-deals-plans"].exists)
            attachScreenshot("settings-deals-subscriber", of: app)
        }
        XCTAssertFalse(app.buttons["deal-bag"].exists, "a bag while turned off")
        XCTAssertFalse(UITestKit.scrollUntilHittable(app.buttons["home-deals"], in: app, attempts: 8), "a row while turned off")
        settingsAndBack(app) {
            turn("settings-deals", to: "1", in: app)
        }
        XCTAssertTrue(UITestKit.scrollUntilHittable(app.buttons["deal-bag"].firstMatch, in: app, attempts: 25), "no shelf again")
    }

    @MainActor
    func testABagOpensItsSheetAndMoreDealsOpensTheList() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: arguments)
        openShelf(app)
        bag("Made-up Espresso Red", in: app).tap()
        XCTAssertTrue(app.staticTexts["deal-product"].waitForExistence(timeout: 10), "no detail")
        XCTAssertEqual(app.staticTexts["deal-product"].label, "Made-up Espresso Red")
        XCTAssertTrue(app.staticTexts["offer-label-werbung"].exists)
        XCTAssertFalse(UITestKit.element("deals-note", in: app).exists, "the list instead of the sheet")
        let more = app.buttons["deal-more"]
        XCTAssertTrue(UITestKit.scrollUntilHittable(more, in: app))
        attachScreenshot("title-bag-sheet", of: app)
        let open = app.buttons["deal-product-open"]
        XCTAssertTrue(open.exists)
        open.tap()
        app.buttons["deal-bag-close"].tap()
        let opened = UITestKit.element("ui-test-opened-url", in: app)
        XCTAssertTrue(opened.waitForExistence(timeout: 10), "nothing was opened")
        XCTAssertEqual(opened.label, "https://api.cupmark.test/go/awinp_2000001")
        XCTAssertTrue(UITestKit.scrollToMiddle(app.buttons["deal-bag"].firstMatch, in: app, band: 0.2...0.8, attempts: 25))
        bag("Made-up Espresso Red", in: app).tap()
        XCTAssertTrue(UITestKit.scrollUntilHittable(more, in: app))
        more.tap()
        XCTAssertTrue(UITestKit.element("deals-note", in: app).waitForExistence(timeout: 15), "not the Deals list")
        XCTAssertFalse(app.staticTexts["deal-product"].exists, "the sheet stayed")
    }

    /// The second shelf for a "Roaster of the month": below the deals shelf, with its head, and its bags only there.
    @MainActor
    func testTheRoasterOfTheMonthHasItsOwnShelfAtBothTextSizes() throws {
        for (suffix, size) in [("", "UICTContentSizeCategoryL"), ("-largest", "UICTContentSizeCategoryAccessibilityXXXL")] {
            let app = UITestKit.launch(
                screen: "shelf",
                extraArguments: arguments.dropLast() + ["roaster", "-UIPreferredContentSizeCategoryName", size]
            )
            openShelf(app)
            XCTAssertTrue(UITestKit.scrollToMiddle(app.buttons["deal-bag"].firstMatch, in: app, band: 0.1...0.75, attempts: 30))
            attachScreenshot("title-deals-and-roaster\(suffix)", of: app)
            XCTAssertTrue(app.staticTexts["home-deals-head"].exists, "no head above the deals shelf")
            let head = app.staticTexts["home-roaster-head"]
            XCTAssertTrue(UITestKit.scrollToMiddle(head, in: app, band: 0.1...0.5, attempts: 30), "no roaster shelf")
            XCTAssertTrue(["Roaster of the month", "Röster des Monats"].contains(head.label), head.label)
            let house = bag("Made-up Month House", in: app)
            XCTAssertTrue(house.waitForExistence(timeout: 10))
            XCTAssertGreaterThan(house.frame.minY, head.frame.minY)
            XCTAssertEqual(app.buttons.matching(NSPredicate(format: "identifier == 'deal-bag' AND label CONTAINS 'Month House'")).count, 1)
            attachScreenshot("title-roaster-shelf\(suffix)", of: app)
            XCTAssertTrue(UITestKit.scrollUntilHittable(house, in: app, attempts: 25))
            house.tap()
            XCTAssertTrue(app.staticTexts["deal-product"].waitForExistence(timeout: 10), "no detail")
            XCTAssertTrue(UITestKit.scrollUntilHittable(app.buttons["deal-more"], in: app, attempts: 25))
            app.terminate()
        }
    }

    @MainActor
    func testTheShelfAtTheLargestTextSize() throws {
        let app = UITestKit.launch(
            screen: "shelf",
            extraArguments: arguments + ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"]
        )
        openShelf(app)
        XCTAssertTrue(UITestKit.scrollToMiddle(app.buttons["deal-bag"].firstMatch, in: app, band: 0.1...0.75, attempts: 30))
        assertBagIsWhole(app)
        try app.performAccessibilityAudit(for: [.contrast, .textClipped, .hitRegion, .sufficientElementDescription]) { issue in
            print("AUDIT-ISSUE deals-title type=\(issue.auditType.rawValue) \(issue.compactDescription) \(issue.element?.debugDescription.prefix(300) ?? "-")")
            return true
        }
        attachScreenshot("title-deals-shelf-largest", of: app)
        bag("Made-up Decaf Blue", in: app).tap()
        XCTAssertTrue(app.staticTexts["deal-product"].waitForExistence(timeout: 10), "no detail")
        XCTAssertTrue(UITestKit.scrollUntilHittable(app.buttons["deal-more"], in: app, attempts: 25))
        attachScreenshot("title-bag-sheet-largest", of: app)
    }
}
