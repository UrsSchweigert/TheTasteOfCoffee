import XCTest

/// "More Artisans" (M7-T88, ADR 0070 point 3; M7-T123): from the title screen's row, with a fake position in Berlin
/// (`-CupmarkUITestNearby places`) and made-up roasters (`-CupmarkUITestCataloguePick ok`; the near-me read, the only one
/// that asks for 200 a page, gets its own list). No real location and no CoffeeDB are used; nothing is typed (invariant 1).
///
/// Taps from the title screen: More Artisans (1), a roaster (2).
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
        // On a long shelf the row is not built until it is scrolled to.
        XCTAssertTrue(UITestKit.scrollUntilHittable(row, in: app, attempts: 25), "More Artisans is in reach")
        row.tap()
    }

    /// The filter (M14-T72, ADR 0097): typing keeps the rows whose name or town matches, the sort by name follows it, and the
    /// filter is gone when the screen is left and opened again. The fixture's Berlin rows are "in or near Berlin";
    /// "Potsdam" keeps the Potsdam roaster only.
    @MainActor
    func testTheFilterFiltersTheListAndIsNotKept() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: ["-CupmarkUITestNearby", "places", "-CupmarkUITestCataloguePick", "ok"])
        openNearMe(app)
        let berlin = app.buttons["near-me-roaster-\(berlinRoaster)"]
        XCTAssertTrue(berlin.waitForExistence(timeout: 20), "the list did not appear")
        let potsdam = app.buttons["near-me-roaster-\(potsdamRoaster)"]
        XCTAssertTrue(potsdam.exists)

        let field = app.textFields["near-me-search"]
        XCTAssertTrue(UITestKit.scrollUntilHittable(field, in: app), "the filter is in reach")
        field.tap()
        field.typeText("potsdam")
        XCTAssertTrue(potsdam.waitForExistence(timeout: 5), "the Potsdam roaster stays")
        XCTAssertFalse(berlin.exists, "the Berlin roaster is filtered out")

        // By name: the sort control is kept with the filter.
        let sort = app.segmentedControls["near-me-sort"]
        XCTAssertTrue(sort.exists, "the sort control is on the list")
        XCTAssertTrue(app.buttons["near-me-search-clear"].exists, "a clear button while there is a filter")

        // A filter that keeps nothing says so.
        field.typeText("zzz")
        XCTAssertTrue(UITestKit.element("near-me-no-match", in: app).waitForExistence(timeout: 5))

        // Leave the screen and open it again: the filter is empty and every roaster is back.
        app.navigationBars.buttons.element(boundBy: 0).tap()
        openNearMe(app)
        let again = app.buttons["near-me-roaster-\(berlinRoaster)"]
        XCTAssertTrue(again.waitForExistence(timeout: 20), "the list came back")
        let emptyField = app.textFields["near-me-search"]
        XCTAssertTrue(UITestKit.scrollUntilHittable(emptyField, in: app))
        // An empty field reports either no value or its placeholder, depending on the system.
        let value = emptyField.value as? String ?? ""
        XCTAssertTrue(value.isEmpty || value == "Filter roasters", "the filter is empty again, '\(value)'")
        XCTAssertFalse(app.buttons["near-me-search-clear"].exists, "no clear button without a filter")
    }

    /// The website of an Apple place (M14-T71): a "Website" link row with the host, opening in Safari when tapped (the
    /// fixture's Fixture Roastery B has `https://roastery.example/fixture`).
    @MainActor
    func testAnApplePlaceShowsItsWebsiteLink() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: ["-CupmarkUITestNearby", "places", "-CupmarkUITestCataloguePick", "ok"])
        openNearMe(app)
        let link = app.links.matching(NSPredicate(format: "identifier BEGINSWITH %@", "near-me-apple-website-")).firstMatch
        XCTAssertTrue(UITestKit.scrollUntilHittable(link, in: app), "the website link is in reach")
        XCTAssertEqual(link.label, "Website")
        XCTAssertEqual(link.value as? String, "roastery.example")
    }

    /// The website of a CoffeeDB roaster (M14-T77): the Berlin roaster's summary has an https website, so its row has the
    /// same "Website" link with the host; a roaster without one has no link.
    @MainActor
    func testACoffeeDBRoasterShowsItsWebsiteLink() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: ["-CupmarkUITestNearby", "places", "-CupmarkUITestCataloguePick", "ok"])
        openNearMe(app)
        XCTAssertTrue(app.buttons["near-me-roaster-\(berlinRoaster)"].waitForExistence(timeout: 20), "the list did not appear")
        let link = app.links["near-me-roaster-website-\(berlinRoaster)"]
        XCTAssertTrue(UITestKit.scrollUntilHittable(link, in: app), "the website link is in reach")
        XCTAssertEqual(link.label, "Website")
        XCTAssertEqual(link.value as? String, "pick-roasters.example")
        // The globe starts where the name's text column starts, not at the icon's edge.
        let row = app.buttons["near-me-roaster-\(berlinRoaster)"]
        XCTAssertGreaterThan(link.frame.minX, row.frame.minX + 20, "the website line is indented past the icon")
        XCTAssertGreaterThanOrEqual(link.frame.height, 44)
        XCTAssertFalse(app.links["near-me-roaster-website-01JD00000000000000000000R7"].exists, "a roaster without a website has no link")
    }

    /// The names of the Apple Maps rows on screen (roasters and coffee houses), in the order they are listed.
    @MainActor
    private func appleRowNames(_ app: XCUIApplication) -> [String] {
        let rows = app.buttons.matching(NSPredicate(format: "identifier == %@ OR identifier == %@", "near-me-apple", "near-me-cafe"))
        return rows.allElementsBoundByIndex.map(\.label)
    }

    /// Coffee houses (M14-T72, owner 2026-12-13): off by default because the list would be too long; the switch adds them,
    /// each with the café's own icon and spoken kind, and takes them out again. The fixture has three coffee shops.
    @MainActor
    func testCoffeeHousesAreFilteredOutUntilTheSwitchIsOn() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: ["-CupmarkUITestNearby", "places", "-CupmarkUITestCataloguePick", "ok"])
        openNearMe(app)
        XCTAssertTrue(app.buttons["near-me-roaster-\(berlinRoaster)"].waitForExistence(timeout: 20), "the list did not appear")
        let cafes = app.buttons.matching(identifier: "near-me-cafe")
        let toggle = app.switches["near-me-cafes"]
        XCTAssertTrue(UITestKit.scrollUntilHittable(toggle, in: app), "the cafés switch is in reach")
        XCTAssertEqual(toggle.value as? String, "0", "cafés are off by default")
        XCTAssertEqual(cafes.count, 0, "no café is listed by default")
        XCTAssertFalse(appleRowNames(app).contains { $0.contains("Fixture Cafe") })

        flip(toggle)
        XCTAssertTrue(waitUntil { toggle.value as? String == "1" }, "the switch is on")
        let first = cafes.firstMatch
        // The cafés are the nearest rows, above the switch: scroll to them (the list builds its rows as they come in view).
        XCTAssertTrue(UITestKit.scrollUntilHittable(first, in: app), "the cafés appear when the switch is on")
        XCTAssertEqual(first.value as? String, "Café", "a café row says what it is")
        XCTAssertGreaterThan(markPixels(in: first, white: false), 15, "a café row has no cup icon")
        XCTAssertEqual(markPixels(in: first, white: true), 0)

        XCTAssertTrue(UITestKit.scrollUntilHittable(toggle, in: app))
        flip(toggle)
        XCTAssertTrue(waitUntil { cafes.count == 0 }, "the cafés go away when the switch is off")
    }

    /// A café search that fails (M14-T80, the bug of build 127): the switch shows one calm line instead of doing nothing, and
    /// switching it off and on again searches once more and lists the cafés (`-CupmarkUITestNearby cafes-flaky`: the first
    /// café search of this screen fails, the next answers).
    @MainActor
    func testAFailedCafeSearchSaysSoAndTheNextSwitchListsTheCafes() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: ["-CupmarkUITestNearby", "cafes-flaky", "-CupmarkUITestCataloguePick", "ok"])
        openNearMe(app)
        XCTAssertTrue(app.buttons["near-me-roaster-\(berlinRoaster)"].waitForExistence(timeout: 20), "the list did not appear")
        let toggle = app.switches["near-me-cafes"]
        let cafes = app.buttons.matching(identifier: "near-me-cafe")
        let failed = UITestKit.element("near-me-cafes-failed", in: app)
        XCTAssertTrue(UITestKit.scrollUntilHittable(toggle, in: app), "the cafés switch is in reach")

        flip(toggle)
        XCTAssertTrue(failed.waitForExistence(timeout: 5), "the failure is said under the switch")
        XCTAssertEqual(failed.label, "Cafés could not be loaded. Turn Cafés off and on again.")
        XCTAssertEqual(cafes.count, 0, "no café is listed after the failed search")

        flip(toggle)
        XCTAssertTrue(waitUntil { toggle.value as? String == "0" }, "the switch is off")
        XCTAssertTrue(waitUntil { !failed.exists }, "switching off clears the line")
        flip(toggle)
        XCTAssertTrue(waitUntil { toggle.value as? String == "1" }, "the switch is on again")
        XCTAssertTrue(UITestKit.scrollUntilHittable(cafes.firstMatch, in: app), "the cafés appear on the second try")
        XCTAssertFalse(failed.exists, "no failure line once the cafés are listed")
    }

    /// No café nearby (`roasters-only`): the switch says so in one line.
    @MainActor
    func testNoCafeNearbySaysSo() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: ["-CupmarkUITestNearby", "roasters-only", "-CupmarkUITestCataloguePick", "ok"])
        openNearMe(app)
        XCTAssertTrue(app.buttons["near-me-roaster-\(berlinRoaster)"].waitForExistence(timeout: 20), "the list did not appear")
        let toggle = app.switches["near-me-cafes"]
        XCTAssertTrue(UITestKit.scrollUntilHittable(toggle, in: app), "the cafés switch is in reach")
        flip(toggle)
        let none = UITestKit.element("near-me-cafes-none", in: app)
        XCTAssertTrue(none.waitForExistence(timeout: 5), "the line says no café was found")
        XCTAssertEqual(none.label, "No cafés found near you.")
    }

    /// Sort (M14-T72): by distance is the default (the fixture's roasters at 1.2, 8 and 20 km are A, C, B); by name puts
    /// them A, B, C; the sort rules for cafés are in `NearMeCafesTests`.
    @MainActor
    func testTheListSortsByDistanceOrByName() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: ["-CupmarkUITestNearby", "places", "-CupmarkUITestCataloguePick", "ok"])
        openNearMe(app)
        XCTAssertTrue(app.buttons["near-me-roaster-\(berlinRoaster)"].waitForExistence(timeout: 20), "the list did not appear")
        func order(_ prefix: String) -> [String] {
            listedNames(app).compactMap { label in
                ["A", "B", "C"].first { label.hasPrefix("\(prefix) \($0)") }
            }
        }
        XCTAssertEqual(order("Fixture Roastery"), ["A", "C", "B"], "by distance by default")

        let sort = app.segmentedControls["near-me-sort"]
        scrollToTheTop(app)
        XCTAssertTrue(UITestKit.scrollUntilHittable(sort, in: app))
        sort.buttons.element(boundBy: 1).tap()
        XCTAssertEqual(order("Fixture Roastery"), ["A", "B", "C"], "by name after the switch")
        scrollToTheTop(app)
        XCTAssertTrue(UITestKit.scrollUntilHittable(sort, in: app))
        sort.buttons.element(boundBy: 0).tap()
        XCTAssertEqual(order("Fixture Roastery"), ["A", "C", "B"], "back to distance")
    }

    /// Taps the switch itself (the right edge of its frame), not its label.
    @MainActor
    private func flip(_ toggle: XCUIElement) {
        toggle.coordinate(withNormalizedOffset: CGVector(dx: 0.9, dy: 0.5)).tap()
    }

    @MainActor
    private func scrollToTheTop(_ app: XCUIApplication) {
        for _ in 0..<6 {
            app.swipeDown()
        }
    }

    /// The Apple Maps rows (roasters and cafés) in list order: from the top, a screen at a time, each row once. The list
    /// builds only the rows near the screen, so one look would miss the rest.
    @MainActor
    private func listedNames(_ app: XCUIApplication) -> [String] {
        scrollToTheTop(app)
        var seen: [String] = []
        for _ in 0..<4 {
            for label in appleRowNames(app) where !seen.contains(label) {
                seen.append(label)
            }
            app.swipeUp(velocity: .slow)
        }
        return seen
    }

    @MainActor
    private func waitUntil(timeout: TimeInterval = 5, _ condition: () -> Bool) -> Bool {
        UITestKit.poll(timeout: timeout, interval: 0.2, until: condition)
    }

    /// The typed search also finds a café once cafés are on, and none while they are off (M14-T72, M14-T72).
    @MainActor
    func testTheSearchFieldFindsACafeOnlyWhenCafesAreOn() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: ["-CupmarkUITestNearby", "places", "-CupmarkUITestCataloguePick", "ok"])
        openNearMe(app)
        XCTAssertTrue(app.buttons["near-me-roaster-\(berlinRoaster)"].waitForExistence(timeout: 20), "the list did not appear")
        let field = app.textFields["near-me-search"]
        XCTAssertTrue(UITestKit.scrollUntilHittable(field, in: app))
        field.tap()
        field.typeText("Cafe B")
        XCTAssertTrue(UITestKit.element("near-me-no-match", in: app).waitForExistence(timeout: 5), "cafés are off: nothing matches")
        let toggle = app.switches["near-me-cafes"]
        XCTAssertTrue(UITestKit.scrollUntilHittable(toggle, in: app))
        flip(toggle)
        XCTAssertTrue(waitUntil { toggle.value as? String == "1" }, "the switch is on")
        let cafe = app.buttons.matching(identifier: "near-me-cafe")
        XCTAssertTrue(UITestKit.scrollUntilHittable(cafe.firstMatch, in: app), "the matching café is listed")
        XCTAssertEqual(cafe.count, 1, "only Fixture Cafe B matches")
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
        XCTAssertTrue(potsdam.label.hasPrefix("Mokiva Potsdam Roastery, Potsdam, about 16 mile"), "VoiceOver reads '\(potsdam.label)'")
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
        XCTAssertEqual(honest.label, "Apple Maps shows only some places, and not all of them need be roasters.")
        XCTAssertEqual(app.textFields.count, 1, "the only typed control is the filter of the list (ADR 0097)")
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

    /// Every row of the list has a source mark at its start (M7-T140): a CoffeeDB row coffeeDB's white logo mark (matched
    /// and unrecognised rows alike), an Apple Maps row the cream roaster icon. The mark is decoration and hidden from
    /// VoiceOver, so the test looks at the pixels: the 42 pt tile at the start of the row holds nothing but the mark
    /// (the text starts after it).
    @MainActor
    func testEveryRowShowsItsSourceMark() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: ["-CupmarkUITestNearby", "mixed", "-CupmarkUITestCataloguePick", "ok"])
        openNearMe(app)
        let potsdam = app.buttons["near-me-roaster-\(potsdamRoaster)"]
        XCTAssertTrue(potsdam.waitForExistence(timeout: 20))
        XCTAssertGreaterThan(markPixels(in: potsdam, white: true), 15, "the CoffeeDB row has no coffeeDB mark")
        XCTAssertEqual(markPixels(in: potsdam, white: false), 0, "the CoffeeDB row shows the roaster icon")
        let apple = app.buttons["near-me-apple"]
        XCTAssertTrue(apple.exists)
        XCTAssertGreaterThan(markPixels(in: apple, white: false), 15, "the Apple Maps row has no roaster icon")
        XCTAssertEqual(markPixels(in: apple, white: true), 0, "the Apple Maps row shows the coffeeDB mark")
        XCTAssertFalse(apple.label.contains("Apple Maps"), "the credit is not read as part of the name: '\(apple.label)'")
        XCTAssertTrue(app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH %@", "near-me-apple-credit-")).firstMatch.exists, "the Apple Maps credit is in the row (M14-T72)")
        let unrecognisedHeader = UITestKit.element("near-me-unrecognised-header", in: app)
        XCTAssertTrue(UITestKit.scrollUntilHittable(unrecognisedHeader, in: app))
        let cityless = app.buttons["near-me-roaster-\(citylessRoaster)"]
        XCTAssertTrue(cityless.exists)
        XCTAssertGreaterThan(markPixels(in: cityless, white: true), 15, "the unrecognised row has no coffeeDB mark")
    }

    /// M14-T53 (owner, 2026-12-10: "please use three different icons. Apple and CoffeeDB roasters: you have the icon. A cup
    /// shall be a coffee house"): on the nearby strips a coffeeDB roaster wears coffeeDB's white mark as on the rows, an
    /// Apple Maps roaster the cream drum and a coffee house the cream cup, each in the same 42 pt tile at the tile's
    /// leading edge (the box sizes are measured by `PlaceSourceMarkTests`; here the pixels say which mark is drawn).
    @MainActor
    func testTheStripsMarkEachKindOfPlace() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: ["-CupmarkUITestNearby", "places", "-CupmarkUITestCataloguePick", "ok"])
        let berlin = app.buttons["nearby-roaster-\(berlinRoaster)"]
        XCTAssertTrue(UITestKit.scrollUntilHittable(berlin, in: app, attempts: 25), "the CoffeeDB tile")
        XCTAssertGreaterThan(markPixels(in: berlin, white: true), 15, "the coffeeDB roaster's tile has coffeeDB's mark")
        // No pixel count for "not the drum" on the coffeeDB tile: since M14-T65 the photo is in full colour behind the
        // tile, and its pale pixels reach the drum's cream range (348 on this tile, against 694 for the drum itself).
        let roaster = app.buttons.matching(identifier: "nearby-tile").matching(NSPredicate(format: "label BEGINSWITH %@", "Fixture Roastery")).firstMatch
        XCTAssertTrue(roaster.exists, "an Apple Maps roaster")
        XCTAssertGreaterThan(markPixels(in: roaster, white: false, leading: 10), 15, "the Apple Maps roaster has the drum")
        XCTAssertEqual(markPixels(in: roaster, white: true, leading: 10), 0, "not coffeeDB's mark")
        let cafe = app.buttons.matching(identifier: "nearby-tile").matching(NSPredicate(format: "label BEGINSWITH %@", "Fixture Cafe")).firstMatch
        XCTAssertTrue(UITestKit.scrollUntilHittable(cafe, in: app, attempts: 10), "a coffee house")
        XCTAssertGreaterThan(markPixels(in: cafe, white: false, leading: 10), 15, "the coffee house has the cup")
        XCTAssertEqual(markPixels(in: cafe, white: true, leading: 10), 0)
        let strips = XCTAttachment(screenshot: app.screenshot())
        strips.name = "nearby strips, one mark per kind"
        strips.lifetime = .keepAlways
        add(strips)
    }

    /// The same at the largest text size: the tile grows with the text, never beyond 1.6 times, and the row still wraps.
    @MainActor
    func testTheSourceMarkSurvivesTheLargestTextSize() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: ["-CupmarkUITestNearby", "mixed", "-CupmarkUITestCataloguePick", "ok", "-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"])
        openNearMe(app)
        let potsdam = app.buttons["near-me-roaster-\(potsdamRoaster)"]
        // The rows are taller at this size: the list builds the row only when it is scrolled to.
        XCTAssertTrue(potsdam.waitForExistence(timeout: 20) || UITestKit.scrollUntilHittable(potsdam, in: app, attempts: 25), "the row is in reach")
        XCTAssertTrue(UITestKit.scrollUntilHittable(potsdam, in: app, attempts: 25), "the row is in reach")
        XCTAssertGreaterThan(markPixels(in: potsdam, white: true, tile: 68), 15, "no coffeeDB mark at the largest text size")
    }

    /// Pixels of the mark colour inside the 42 pt tile at the leading edge of a row, centred on its height: white
    /// (255/255/255, coffeeDB's mark) or cream (Theme.cream, 243/227/200, the roaster icon). The tile is 42 pt at the default
    /// text size and grows with it (at most 1.6 times), so the box is `tile` points square; the colour windows are tight enough
    /// that light text or a light background elsewhere does not match.
    @MainActor
    private func markPixels(in element: XCUIElement, white: Bool, tile: Double = 42, leading: Double = 0) -> Int {
        guard let cgImage = element.screenshot().image.cgImage else { return 0 }
        let scale = Double(cgImage.width) / Double(max(element.frame.width, 1))
        let side = Int(tile * scale)
        let left = Int(leading * scale)
        let top = max((cgImage.height - side) / 2, 0)
        let box = CGRect(x: left, y: top, width: min(side, cgImage.width - left), height: min(side, cgImage.height - top))
        guard box.width > 0, box.height > 0, let cropped = cgImage.cropping(to: box) else { return 0 }
        var pixels = [UInt8](repeating: 0, count: cropped.width * cropped.height * 4)
        guard let context = CGContext(
            data: &pixels, width: cropped.width, height: cropped.height, bitsPerComponent: 8, bytesPerRow: cropped.width * 4,
            space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
        ) else { return 0 }
        context.draw(cropped, in: CGRect(x: 0, y: 0, width: cropped.width, height: cropped.height))
        var count = 0
        for index in stride(from: 0, to: pixels.count, by: 4) {
            let red = Int(pixels[index]), green = Int(pixels[index + 1]), blue = Int(pixels[index + 2])
            if white {
                if red >= 245, green >= 245, blue >= 245 { count += 1 }
            } else if abs(red - 243) <= 12, abs(green - 227) <= 14, abs(blue - 200) <= 15 {
                count += 1
            }
        }
        return count
    }

    /// The distance switch (M7-T105): 50 km is on first; one tap on "100 km" shows the roaster 80 km away without a new
    /// read, one tap back hides it; Settings shows and keeps the same choice. Taps: More Artisans (1), "100 km" (2).
    @MainActor
    func testTheDistanceSwitchChangesTheListAndIsKeptInSettings() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: ["-CupmarkUITestNearby", "places", "-CupmarkUITestCataloguePick", "ok"])
        openNearMe(app)
        let control = app.segmentedControls["near-me-distance"]
        XCTAssertTrue(control.waitForExistence(timeout: 20), "the distance control is at the top")
        XCTAssertEqual(control.label, "Distance for More Artisans")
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

    /// M7-T122, M7-T123, M7-T124: the strip "Roasters near you" holds both sources and shows the Potsdam roaster once, as
    /// the CoffeeDB tile with its credit; "More Artisans" under it lists both too.
    @MainActor
    func testTheStripAndTheListMixBothSourcesAndShowADuplicateOnce() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: ["-CupmarkUITestNearby", "mixed", "-CupmarkUITestCataloguePick", "ok"])
        let berlin = app.buttons["nearby-roaster-\(berlinRoaster)"]
        XCTAssertTrue(UITestKit.scrollUntilHittable(berlin, in: app, attempts: 25), "the CoffeeDB tile")
        let apple = app.buttons.matching(identifier: "nearby-tile")
        XCTAssertEqual(apple.count, 1, "the Apple place that is the Potsdam roaster is not shown on its own")
        XCTAssertTrue(apple.firstMatch.label.hasPrefix("Fixture Roastery A"))
        let potsdam = app.buttons["nearby-roaster-\(potsdamRoaster)"]
        XCTAssertTrue(potsdam.exists)
        XCTAssertTrue(potsdam.label.contains("data from coffeeDB"), "VoiceOver reads '\(potsdam.label)'")
        XCTAssertFalse(potsdam.label.contains("to the town"), "matched: the distance is the pin's")
        XCTAssertTrue(berlin.label.contains("to the town"), "VoiceOver reads '\(berlin.label)'")
        let credit = UITestKit.element("nearby-roaster-\(berlinRoaster)-credit", in: app)
        XCTAssertTrue(credit.exists, "Data by coffeeDB on the tile")
        XCTAssertGreaterThanOrEqual(credit.frame.height, 44 - 0.01)
        let screenshot = XCTAttachment(screenshot: app.screenshot())
        screenshot.name = "roasters-near-you-mixed"
        screenshot.lifetime = .keepAlways
        add(screenshot)

        berlin.tap()
        XCTAssertTrue(UITestKit.element("catalogue-browse-roaster", in: app).waitForExistence(timeout: 15), "the tile opens the roaster page")
        app.navigationBars.buttons.firstMatch.tap()

        openNearMe(app)
        XCTAssertTrue(app.buttons["near-me-roaster-\(potsdamRoaster)"].waitForExistence(timeout: 20))
        XCTAssertEqual(app.buttons.matching(identifier: "near-me-apple").count, 1)
        XCTAssertTrue(app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH %@", "near-me-apple-credit-")).firstMatch.exists, "the source is the Apple Maps credit of the row (M14-T72)")
        let list = XCTAttachment(screenshot: app.screenshot())
        list.name = "more-artisans-mixed"
        list.lifetime = .keepAlways
        add(list)
    }

    /// With the lookup off the strip is Apple's alone, and "More Artisans" works from Apple with one note.
    @MainActor
    func testWithTheLookupOffTheStripAndTheListUseAppleAlone() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: ["-CupmarkUITestNearby", "mixed", "-CupmarkUITestCataloguePick", "off"])
        openNearMe(app)
        XCTAssertTrue(UITestKit.element("near-me-note", in: app).waitForExistence(timeout: 20), "one short note")
        XCTAssertEqual(app.buttons.matching(identifier: "near-me-apple").count, 2)
        XCTAssertFalse(app.buttons["near-me-roaster-\(potsdamRoaster)"].exists)
        app.navigationBars.buttons.firstMatch.tap()
        let tiles = app.buttons.matching(identifier: "nearby-tile")
        XCTAssertTrue(tiles.firstMatch.waitForExistence(timeout: 10))
        XCTAssertFalse(app.buttons["nearby-roaster-\(potsdamRoaster)"].exists)
    }
}
