import XCTest

/// A coffee without a barcode from the curated database (ADR 0069 point 3), with the stub's made-up maker and coffee
/// (`-CupmarkUITestCurated`); CoffeeDB offers nothing here. Nothing reaches a network and nothing is typed.
///
/// Taps from the scanner: the entry (1), the maker (2), the coffee (3), "Add to Shelf" (4).
final class CuratedPickUITests: XCTestCase {
    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    @MainActor
    func testACoffeeWithoutBarcodeIsPickedAndPutOnABag() throws {
        let app = UITestKit.launch(screen: "scanner-fallback", extraArguments: ["-CupmarkUITestCurated"])
        let entry = app.buttons["scanner-pick-roaster"]
        XCTAssertTrue(entry.waitForExistence(timeout: 30), "the pick entry is offered with curated makers alone")
        XCTAssertEqual(entry.label, "No barcode? Find the coffee")
        entry.tap()
        let maker = app.buttons["curated-maker-01JD00000000000000000000M7"]
        XCTAssertTrue(maker.waitForExistence(timeout: 15), "the maker list did not appear")
        maker.tap()
        let coffee = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH %@", "curated-coffee-")).firstMatch
        XCTAssertTrue(coffee.waitForExistence(timeout: 15), "the coffee list did not appear")
        coffee.tap()
        let save = app.buttons["shelf-entry-save"]
        XCTAssertTrue(save.waitForExistence(timeout: 15), "the confirm screen did not follow")
        XCTAssertFalse(app.textFields.firstMatch.exists, "nothing is typed")
        save.tap()
        XCTAssertTrue(UITestKit.element("ui-test-flow-saved", in: app).waitForExistence(timeout: 15), "the bag was not saved")
    }
}
