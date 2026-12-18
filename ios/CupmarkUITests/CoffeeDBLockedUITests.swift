import XCTest

/// CoffeeDB only with paid access (ADR 0093 points 4 to 6): a free person after a 403 sees locked teasers made of the app's
/// own text, each one button that opens the paywall, and the app asks no CoffeeDB route but the two daily probes. The stub
/// answers 403 on every CoffeeDB route and the launch is a free person's (`-CupmarkUITestCataloguePick locked`). Nothing is
/// typed (invariant 1).
///
/// Taps from the title screen to the paywall: the teaser (1).
final class CoffeeDBLockedUITests: XCTestCase {
    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    private let locked = ["-CupmarkUITestCataloguePick", "locked"]

    /// How many requests of each path the stub has answered, read from the traffic marker.
    @MainActor
    private func counts(in app: XCUIApplication) -> [String: Int] {
        let words = UITestKit.element("ui-test-stub-traffic", in: app).label.split(separator: " ")
        var byPath: [String: Int] = [:]
        for word in words.dropFirst() {
            let pair = word.split(separator: "=", maxSplits: 1)
            if pair.count == 2, let number = Int(pair[1]) {
                byPath[String(pair[0])] = number
            }
        }
        return byPath
    }

    @MainActor
    private func closePaywall(_ app: XCUIApplication) {
        let notNow = app.buttons["paywall-not-now"]
        XCTAssertTrue(notNow.waitForExistence(timeout: 15), "the paywall opened")
        notNow.tap()
    }

    /// The card of "Highlight of the day" and the globe are teasers: one button each, at least 44 points, the paywall with
    /// the teaser's line on a tap; no coffee, no roaster list, no globe of countries, and only the two daily probes asked.
    @MainActor
    func testAFreePersonSeesTheTeasersAndTheyOpenThePaywall() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: locked + [UITestKit.trafficArgument])
        let globe = app.buttons["teaser-roasters"]
        XCTAssertTrue(UITestKit.scrollUntilHittable(globe, in: app, attempts: 25), "the globe is a teaser after a 403")
        XCTAssertGreaterThanOrEqual(globe.frame.height, 44 - 0.01, "a 44 point target")
        XCTAssertGreaterThanOrEqual(globe.frame.width, 44 - 0.01, "a 44 point target")
        XCTAssertFalse(app.buttons["home-explore-browse"].exists, "no list of countries for a free person")
        XCTAssertTrue(app.buttons["home-explore-near"].exists, "More Artisans stays for everyone")

        let card = app.buttons["teaser-highlight"]
        XCTAssertTrue(UITestKit.scrollUntilHittable(card, in: app, attempts: 25), "the card stands in place of the coffees")
        XCTAssertGreaterThanOrEqual(card.frame.height, 44 - 0.01, "a 44 point target")
        XCTAssertEqual(card.label, "Three new coffees from German roasters every day, with a subscription")
        XCTAssertFalse(app.buttons["home-new-today-card"].exists, "no coffee of the day")
        XCTAssertTrue(UITestKit.waitForStubAnswers(paths: ["/roaster_countries": 1, "/catalogue_daily": 1], in: app), "the two probes were not answered")

        card.tap()
        XCTAssertTrue(UITestKit.element("paywall", in: app).waitForExistence(timeout: 15), "the card opens the paywall")
        closePaywall(app)

        XCTAssertTrue(UITestKit.scrollUntilHittable(globe, in: app, attempts: 25))
        globe.tap()
        XCTAssertTrue(UITestKit.element("paywall-teaser", in: app).waitForExistence(timeout: 15), "the paywall opens with the teaser line")
        closePaywall(app)

        // Nothing but the probes reached a CoffeeDB route, each at most once.
        let traffic = counts(in: app)
        for path in ["/roasters", "/catalogue_coffees", "/catalogue_pictures"] {
            XCTAssertNil(traffic.first { $0.key.hasSuffix(path) }, "\(path) is not asked without paid access")
        }
        XCTAssertLessThanOrEqual(traffic.first { $0.key.hasSuffix("/roaster_countries") }?.value ?? 0, 1)
        XCTAssertLessThanOrEqual(traffic.first { $0.key.hasSuffix("/catalogue_daily") }?.value ?? 0, 1)
    }

    /// The scanner without the pick entry: "Describe the coffee instead" stays, and no teaser or paywall door is in the add
    /// flow.
    @MainActor
    func testTheAddFlowHidesThePickEntryWithoutATeaser() throws {
        let app = UITestKit.launch(screen: "scanner-fallback", extraArguments: locked + [UITestKit.trafficArgument])
        let describe = app.buttons["scanner-pick-list"]
        XCTAssertTrue(describe.waitForExistence(timeout: 30), "the scanner did not appear")
        XCTAssertTrue(UITestKit.isAbsentOnceSettled(app.buttons["scanner-pick-roaster"], anchor: describe), "no pick entry without paid access")
        XCTAssertFalse(app.buttons["teaser-highlight"].exists)
        XCTAssertFalse(app.buttons["teaser-roasters"].exists)
        XCTAssertFalse(app.buttons["teaser-artisans"].exists)
        let traffic = counts(in: app)
        XCTAssertNil(traffic.first { $0.key.hasSuffix("/roaster_countries") }, "the add flow does not ask CoffeeDB")
    }

    /// "More Artisans" lists the Apple Maps places only, with one line under them that opens the paywall.
    @MainActor
    func testMoreArtisansListsApplePlacesAndOneTeaserLine() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: ["-CupmarkUITestNearby", "places"] + locked)
        let row = app.buttons["home-explore-near"]
        XCTAssertTrue(UITestKit.scrollUntilHittable(row, in: app, attempts: 25), "More Artisans is in reach")
        row.tap()
        let teaser = app.buttons["teaser-artisans"]
        XCTAssertTrue(UITestKit.scrollUntilHittable(teaser, in: app, attempts: 25), "the line under the Apple results")
        XCTAssertEqual(teaser.label, "More specialty roasters with a subscription")
        XCTAssertGreaterThanOrEqual(teaser.frame.height, 44 - 0.01, "a 44 point target")
        XCTAssertFalse(app.buttons["near-me-roaster-01JD00000000000000000000R5"].exists, "no CoffeeDB roaster without paid access")
        teaser.tap()
        XCTAssertTrue(UITestKit.element("paywall", in: app).waitForExistence(timeout: 15), "the line opens the paywall")
    }
}
