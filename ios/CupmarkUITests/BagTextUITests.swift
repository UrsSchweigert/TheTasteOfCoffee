import XCTest

/// The person's own name and roaster for a bag (M2-T128, ADR 0058): edited from the bag screen
/// with the pencil next to the name, and required for a bag without a catalogue name while it is
/// added. This is the one place a UI test types (the third exception to invariant 1); elements are
/// found by identifier. Runs on the Debug-only fixture store and stub API.
final class BagTextUITests: XCTestCase {
    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    @MainActor
    private func element(_ identifier: String, in app: XCUIApplication) -> XCUIElement {
        app.descendants(matching: .any).matching(identifier: identifier).firstMatch
    }

    /// Taps `field` and types into it, once the keyboard has come.
    @MainActor
    private func type(_ text: String, into field: XCUIElement, in app: XCUIApplication) {
        XCTAssertTrue(field.waitForExistence(timeout: 15), "\(field) is not there")
        field.tap()
        XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 15), "no keyboard")
        field.typeText(text)
    }

    @MainActor
    private func attach(_ app: XCUIApplication, named name: String) {
        let screenshot = XCTAttachment(screenshot: app.screenshot())
        screenshot.name = name
        screenshot.lifetime = .keepAlways
        add(screenshot)
    }

    /// A catalogue bag: the pencil next to the name, both fields, Save; the screen shows them with
    /// the catalogue's name and roaster below, the shelf shows the name; emptied, they go.
    @MainActor
    func testAStoredBagGetsItsOwnNameAndRoasterAndLosesThemAgain() throws {
        let app = UITestKit.launch(screen: "shelf")
        XCTAssertTrue(UITestKit.expandBags(in: app))
        let row = app.buttons.matching(identifier: "shelf-entry-row").containing(.staticText, identifier: "Cupmark Test Blend").firstMatch
        XCTAssertTrue(UITestKit.scrollShelfRowIntoReach(row, in: app), "the catalogue bag is in the list")
        row.tap()

        let name = element("shelf-entry-bean", in: app)
        let pencil = app.buttons["shelf-entry-edit-name"]
        XCTAssertTrue(pencil.waitForExistence(timeout: 15), "no pencil next to the name")
        XCTAssertGreaterThanOrEqual(pencil.frame.width, 44 - 0.01)
        XCTAssertGreaterThanOrEqual(pencil.frame.height, 44 - 0.01)
        XCTAssertGreaterThanOrEqual(pencil.frame.minX, name.frame.maxX - 1, "the pencil is next to the name")
        XCTAssertFalse(element("bag-catalogue-name", in: app).exists)

        pencil.tap()
        let save = app.buttons["bag-name-save"]
        XCTAssertTrue(save.waitForExistence(timeout: 15))
        XCTAssertFalse(save.isEnabled, "nothing to save yet")
        type("Morning Cup", into: app.textFields["bag-name-field"], in: app)
        type("Corner Roaster", into: app.textFields["bag-maker-field"], in: app)
        XCTAssertTrue(save.isEnabled)
        attach(app, named: "bag-name-sheet")
        save.tap()

        XCTAssertTrue(element("bag-catalogue-name", in: app).waitForExistence(timeout: 15), "the catalogue's name stays")
        XCTAssertEqual(name.label, "Morning Cup")
        XCTAssertEqual(element("bag-maker", in: app).label, "Corner Roaster")
        XCTAssertEqual(element("bag-catalogue-name", in: app).label, "Catalogue name: Cupmark Test Blend")
        XCTAssertEqual(element("bag-catalogue-maker", in: app).label, "Catalogue roaster: Cupmark Test Roastery")
        attach(app, named: "bag-screen-own-texts")

        // The list shows the own name.
        app.navigationBars.buttons.firstMatch.tap()
        XCTAssertTrue(app.staticTexts["Morning Cup"].firstMatch.waitForExistence(timeout: 15), "the shelf shows the own name")

        let renamed = app.buttons.matching(identifier: "shelf-entry-row").containing(.staticText, identifier: "Morning Cup").firstMatch
        XCTAssertTrue(UITestKit.scrollShelfRowIntoReach(renamed, in: app))
        renamed.tap()
        XCTAssertTrue(pencil.waitForExistence(timeout: 15))
        pencil.tap()
        for clear in ["bag-name-field-clear", "bag-maker-field-clear"] {
            XCTAssertTrue(app.buttons[clear].waitForExistence(timeout: 15), "\(clear)")
            app.buttons[clear].tap()
        }
        XCTAssertTrue(save.isEnabled, "emptied fields can be saved")
        save.tap()
        // Positive sign: the title is the catalogue's name again; the catalogue line (shown only with an own name) is then gone.
        XCTAssertTrue(UITestKit.poll(timeout: 15) { name.label == "Cupmark Test Blend" }, "the title did not return to the catalogue's name")
        XCTAssertFalse(element("bag-catalogue-name", in: app).exists)
        XCTAssertEqual(name.label, "Cupmark Test Blend")
        XCTAssertEqual(element("bag-maker", in: app).label, "Cupmark Test Roastery")
    }

    /// A described bean has no catalogue name: the confirm screen asks for one and Save is off
    /// until it is typed.
    @MainActor
    func testADescribedBagCannotBeAddedWithoutAName() throws {
        let app = UITestKit.launch(screen: "scanner-fallback", extraArguments: ["-CupmarkUITestBeanCreated", "-CupmarkUITestNamelessBean"])
        let describe = app.buttons["scanner-pick-list"]
        XCTAssertTrue(describe.waitForExistence(timeout: 30), "the scanner did not appear")
        describe.tap()
        let next = app.buttons["bean-entry-save"]
        XCTAssertTrue(next.waitForExistence(timeout: 30), "the describe screen did not appear")
        next.tap()

        let save = app.buttons["shelf-entry-save"]
        XCTAssertTrue(save.waitForExistence(timeout: 30), "the confirm screen did not follow")
        XCTAssertFalse(save.isEnabled, "no name, no bag")
        XCTAssertEqual(element("shelf-entry-bean", in: app).label, "Name This Bag")
        XCTAssertTrue(element("bag-name-required", in: app).exists)
        XCTAssertFalse(app.textFields["bag-maker-field"].exists, "the roaster is not asked for")
        attach(app, named: "add-bag-name-required")

        type("Market Beans", into: app.textFields["bag-name-add"], in: app)
        XCTAssertEqual(element("shelf-entry-bean", in: app).label, "Market Beans")
        XCTAssertTrue(save.isEnabled)
        save.tap()
        XCTAssertTrue(element("ui-test-flow-saved", in: app).waitForExistence(timeout: 30), "the bag was not saved")
    }
}
