import XCTest

/// The world map and the flags on the country list (the list of countries with roasters, reached from the title screen's
/// Explore section). The stub API answers two made-up countries (`-CupmarkUITestCataloguePick ok`). The map is decorative for
/// VoiceOver; a Debug UI-test launch adds a marker element for it and for each flag. Nothing is typed (invariant 1).
///
/// Taps from the title screen: Browse roasters (1), a country (2).
final class CountryMapUITests: XCTestCase {
    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    private let germany = "01JD00000000000000000000K5"
    private let kenya = "01JD00000000000000000000K6"

    @MainActor
    func testTheListShowsTheMapAndFlagsAndARowStillOpensItsCountry() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: ["-CupmarkUITestCataloguePick", "ok"])
        let browse = app.buttons["home-explore-browse"]
        XCTAssertTrue(browse.waitForExistence(timeout: 30), "Browse roasters is offered once the server answered ok")
        XCTAssertTrue(UITestKit.scrollUntilHittable(browse, in: app))
        browse.tap()

        let row = app.buttons["catalogue-country-\(germany)"]
        XCTAssertTrue(row.waitForExistence(timeout: 15), "the country list did not appear")
        XCTAssertTrue(UITestKit.element("catalogue-country-map", in: app).waitForExistence(timeout: 15), "the world map above the list")
        XCTAssertTrue(UITestKit.element("catalogue-country-flag-\(germany)", in: app).exists, "Germany's flag")
        XCTAssertTrue(UITestKit.element("catalogue-country-flag-\(kenya)", in: app).exists, "Kenya's flag")
        XCTAssertTrue(row.label.contains("Germany"), "VoiceOver reads the name: '\(row.label)'")
        XCTAssertFalse(row.label.unicodeScalars.contains { scalar in (0x1F1E6...0x1F1FF).contains(scalar.value) }, "and not the flag: '\(row.label)'")
        XCTAssertFalse(app.textFields.firstMatch.exists, "nothing is typed")
        XCTAssertFalse(app.searchFields.firstMatch.exists)
        let screenshot = XCTAttachment(screenshot: app.screenshot())
        screenshot.name = "country-map"
        screenshot.lifetime = .keepAlways
        add(screenshot)

        row.tap()
        XCTAssertTrue(app.buttons["catalogue-roaster-01JD00000000000000000000R5"].waitForExistence(timeout: 15), "the roasters of the country")
    }
}
