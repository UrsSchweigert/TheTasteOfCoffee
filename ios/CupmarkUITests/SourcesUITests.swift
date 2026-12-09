import XCTest

/// "Sources" in Settings (M2-T146): the one page that credits Open Food Facts, with both licences and their links, and
/// CoffeeDB's "Powered by coffeeDB" (M7-T17).
/// Nothing is typed (invariant 1); the links are not followed.
final class SourcesUITests: XCTestCase {
    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    @MainActor
    func testSettingsHasASourcesPageThatNamesBothLicences() throws {
        let app = UITestKit.launch(screen: "settings")
        let row = UITestKit.element("settings-sources", in: app)
        XCTAssertTrue(UITestKit.element("settings-heading-your-data", in: app).waitForExistence(timeout: 30), "Settings did not appear")
        XCTAssertTrue(UITestKit.scrollToMiddle(row, in: app, attempts: 25), "the Sources row is not in reach")
        XCTAssertEqual(row.label, "Sources")
        row.tap()

        let data = app.staticTexts["sources-data"]
        XCTAssertTrue(data.waitForExistence(timeout: 10), "the Sources page did not open")
        XCTAssertTrue(data.label.contains("Open Food Facts") && data.label.contains("ODbL"), data.label)
        let pictures = app.staticTexts["sources-pictures"]
        XCTAssertTrue(UITestKit.scrollToMiddle(pictures, in: app), "the pictures' licence is not in reach")
        XCTAssertTrue(pictures.label.contains("CC BY-SA"), pictures.label)
        for identifier in ["sources-link-odbl", "sources-link-cc-by-sa"] {
            let link = UITestKit.element(identifier, in: app)
            XCTAssertTrue(UITestKit.scrollUntilHittable(link, in: app), "\(identifier) is not in reach")
            XCTAssertGreaterThanOrEqual(link.frame.height, 44 - 0.01, "\(identifier) is lower than 44 points")
        }
        // CoffeeDB (M7-T17): what is asked of it, and "Powered by coffeeDB" as a link that is not followed here.
        let coffeeDB = app.staticTexts["sources-coffeedb-data"]
        XCTAssertTrue(UITestKit.scrollToMiddle(coffeeDB, in: app), "the CoffeeDB part is not in reach")
        XCTAssertTrue(coffeeDB.label.contains("CoffeeDB") && coffeeDB.label.contains("nothing about you"), coffeeDB.label)
        let powered = UITestKit.element("sources-link-coffeedb", in: app)
        XCTAssertTrue(UITestKit.scrollUntilHittable(powered, in: app), "Powered by coffeeDB is not in reach")
        XCTAssertEqual(powered.label, "Powered by coffeeDB")
        XCTAssertGreaterThanOrEqual(powered.frame.height, 44 - 0.01, "the CoffeeDB link is lower than 44 points")
        let screenshot = XCTAttachment(screenshot: app.screenshot())
        screenshot.name = "sources-page"
        screenshot.lifetime = .keepAlways
        add(screenshot)
    }
}
