import XCTest

/// "Roasters near me" (M7-T88, ADR 0070 point 3): from the title screen's Explore section, with a fake position in Berlin
/// (`-CupmarkUITestNearby places`) and made-up roasters (`-CupmarkUITestCataloguePick ok`; the near-me read, the only one
/// that asks for 200 a page, gets its own list). No real location and no CoffeeDB are used; nothing is typed (invariant 1).
///
/// Taps from the title screen: Roasters near me (1), a roaster (2).
final class RoastersNearMeUITests: XCTestCase {
    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    private let berlinRoaster = "01JD00000000000000000000R5"
    private let potsdamRoaster = "01JD00000000000000000000R7"
    private let leipzigRoaster = "01JD00000000000000000000R8"
    private let unplacedRoaster = "01JD00000000000000000000R9"
    private let citylessRoaster = "01JD00000000000000000000RA"
    private let frankfurtRoaster = "01JD00000000000000000000RB"

    @MainActor
    private func openNearMe(_ app: XCUIApplication) {
        let row = app.buttons["home-explore-near"]
        // The "New today" cards sit above Explore (M7-T102), so on a long shelf the row is not built until it is scrolled to.
        XCTAssertTrue(UITestKit.scrollUntilHittable(row, in: app, attempts: 25), "Roasters near me is offered once the server answered ok, and the row is in reach")
        row.tap()
    }

    @MainActor
    func testNearMeListsMatchedRoastersByDistanceAndTheUnrecognisedApart() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: ["-CupmarkUITestNearby", "places", "-CupmarkUITestCataloguePick", "ok"])
        openNearMe(app)

        let header = UITestKit.element("near-me-within-header", in: app)
        XCTAssertTrue(header.waitForExistence(timeout: 20), "the list did not appear")
        let berlin = app.buttons["near-me-roaster-\(berlinRoaster)"]
        let potsdam = app.buttons["near-me-roaster-\(potsdamRoaster)"]
        XCTAssertTrue(berlin.waitForExistence(timeout: 10))
        XCTAssertTrue(potsdam.exists)
        XCTAssertLessThan(berlin.frame.minY, potsdam.frame.minY, "nearest first")
        // The launch is en_US, so the distance is in miles; the metric text is unit-tested.
        XCTAssertTrue(berlin.label.contains("in or near Berlin"), "VoiceOver reads '\(berlin.label)'")
        XCTAssertTrue(potsdam.label.hasPrefix("Cupmark Potsdam Roastery, Potsdam, about 16 mile"), "VoiceOver reads '\(potsdam.label)'")
        XCTAssertFalse(app.buttons["near-me-roaster-\(leipzigRoaster)"].exists, "Leipzig is more than 100 km away")
        XCTAssertFalse(app.buttons["near-me-roaster-\(frankfurtRoaster)"].exists, "Frankfurt (Oder) is about 80 km away: not within the standard 50 km")
        XCTAssertTrue(UITestKit.element("near-me-roaster-\(potsdamRoaster)-credit", in: app).exists, "Data by coffeeDB per row")
        XCTAssertTrue(UITestKit.element("near-me-centre", in: app).exists, "the line about the town centre")

        // The unrecognised ones apart, A to Z, without a distance.
        let unrecognisedHeader = UITestKit.element("near-me-unrecognised-header", in: app)
        XCTAssertTrue(UITestKit.scrollUntilHittable(unrecognisedHeader, in: app), "the unrecognised group is not in reach")
        let cityless = app.buttons["near-me-roaster-\(citylessRoaster)"]
        let unplaced = app.buttons["near-me-roaster-\(unplacedRoaster)"]
        XCTAssertTrue(cityless.exists && unplaced.exists)
        XCTAssertLessThan(cityless.frame.minY, unplaced.frame.minY, "A to Z")
        XCTAssertFalse(unplaced.label.contains("about"), "no distance: '\(unplaced.label)'")
        let honest = UITestKit.element("near-me-honest", in: app)
        XCTAssertTrue(UITestKit.scrollUntilHittable(honest, in: app))
        XCTAssertEqual(honest.label, "Only roasters that CoffeeDB lists. Apple Maps finds others in the Nearby section.")
        XCTAssertFalse(app.textFields.firstMatch.exists, "nothing is typed")
        let screenshot = XCTAttachment(screenshot: app.screenshot())
        screenshot.name = "near-me-list"
        screenshot.lifetime = .keepAlways
        add(screenshot)

        // A tap opens the roaster page of "Browse roasters".
        XCTAssertTrue(UITestKit.scrollUntilHittable(berlin, in: app), "the Berlin roaster is out of reach")
        berlin.tap()
        let page = UITestKit.element("catalogue-browse-roaster", in: app)
        XCTAssertTrue(page.waitForExistence(timeout: 15), "the roaster page did not open")

        // Back: the list is still there at once, not read again (no spinner, no new position).
        app.navigationBars.buttons.firstMatch.tap()
        XCTAssertTrue(UITestKit.element("near-me-within-header", in: app).waitForExistence(timeout: 5), "the list is shown again")
        XCTAssertFalse(UITestKit.element("near-me-loading", in: app).exists, "no new read")
        XCTAssertFalse(UITestKit.element("near-me-locating", in: app).exists, "no new position")
        XCTAssertTrue(app.buttons["near-me-roaster-\(potsdamRoaster)"].exists || UITestKit.scrollUntilHittable(app.buttons["near-me-roaster-\(potsdamRoaster)"], in: app))
    }

    /// The distance switch (M7-T105): 50 km is on first; one tap on "100 km" shows the roaster 80 km away without a new
    /// read, one tap back hides it; Settings shows and keeps the same choice. Taps: Roasters near me (1), "100 km" (2).
    @MainActor
    func testTheDistanceSwitchChangesTheListAndIsKeptInSettings() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: ["-CupmarkUITestNearby", "places", "-CupmarkUITestCataloguePick", "ok"])
        openNearMe(app)
        let control = app.segmentedControls["near-me-distance"]
        XCTAssertTrue(control.waitForExistence(timeout: 20), "the distance control is at the top")
        XCTAssertEqual(control.label, "Distance for roasters near me")
        let fifty = control.buttons["50 km"]
        let hundred = control.buttons["100 km"]
        XCTAssertTrue(fifty.exists && hundred.exists)
        XCTAssertTrue(fifty.isSelected, "50 km is the standard")
        XCTAssertGreaterThanOrEqual(hundred.frame.height, 28)
        XCTAssertTrue(app.buttons["near-me-roaster-\(potsdamRoaster)"].waitForExistence(timeout: 10))
        XCTAssertFalse(app.buttons["near-me-roaster-\(frankfurtRoaster)"].exists)
        XCTAssertTrue(UITestKit.element("near-me-none", in: app).exists == false)

        hundred.tap()
        let frankfurt = app.buttons["near-me-roaster-\(frankfurtRoaster)"]
        XCTAssertTrue(frankfurt.waitForExistence(timeout: 10), "100 km shows the roaster in Frankfurt (Oder)")
        XCTAssertFalse(UITestKit.element("near-me-loading", in: app).exists, "switching reads nothing")
        XCTAssertTrue(hundred.isSelected)
        XCTAssertTrue(frankfurt.label.hasPrefix("Cupmark Frankfurt Roastery, Frankfurt (Oder), about 5"), "VoiceOver reads '\(frankfurt.label)'")

        // Settings shows the same choice.
        app.navigationBars.buttons.firstMatch.tap()
        let gear = app.buttons["shelf-settings"]
        XCTAssertTrue(UITestKit.scrollUntilHittable(gear, in: app))
        gear.tap()
        let picker = UITestKit.element("settings-nearby-near-me-distance", in: app)
        XCTAssertTrue(UITestKit.scrollUntilHittable(picker, in: app), "the Settings row is out of reach")
        XCTAssertEqual(picker.value as? String, "100 km")
    }
}
