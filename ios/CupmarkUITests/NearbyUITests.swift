import XCTest

/// The nearby roasters and coffee shops on the title screen (M2-T73b), with the fixed position and search of the
/// `-CupmarkUITestNearby` launch (no real location, no MapKit). The tiles are found by identifier (`nearby-tile`) and
/// the start of their label (the name), and their order by their position on screen, not by the order of a query. The
/// tile shows the name and the city only (M2-T89); the distance is in the label for VoiceOver. Nothing is typed (invariant 1).
final class NearbyUITests: XCTestCase {
    private static let minimumTarget: CGFloat = 44 - 0.01

    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    @MainActor
    private func launch(_ mode: String?) -> XCUIApplication {
        UITestKit.launch(screen: "shelf", extraArguments: mode.map { ["-CupmarkUITestNearby", $0] } ?? [])
    }

    @MainActor
    private func tile(_ name: String, in app: XCUIApplication) -> XCUIElement {
        app.buttons.matching(identifier: "nearby-tile").matching(NSPredicate(format: "label BEGINSWITH %@", name)).firstMatch
    }

    @MainActor
    func testWithoutTheArgumentTheSectionIsOff() throws {
        let app = launch(nil)
        XCTAssertTrue(app.buttons["shelf-scan"].waitForExistence(timeout: 30))
        XCTAssertTrue(UITestKit.scrollUntilHittable(app.buttons["shelf-all-bags"], in: app, attempts: 25), "the end of the list is reachable")
        XCTAssertFalse(UITestKit.element("nearby-roasters-header", in: app).exists)
        XCTAssertFalse(app.buttons["nearby-permission-button"].exists)
    }

    @MainActor
    func testTheStripsListPlacesNearestFirstAndSitAboveTheBags() throws {
        let app = launch("places")
        let roasterHeader = UITestKit.element("nearby-roasters-header", in: app)
        XCTAssertTrue(roasterHeader.waitForExistence(timeout: 30), "the roaster strip did not appear")
        let first = tile("Fixture Roastery A", in: app)
        XCTAssertTrue(UITestKit.scrollUntilHittable(first, in: app), "the nearest roaster is not in reach")
        let second = tile("Fixture Roastery C", in: app)
        let third = tile("Fixture Roastery B", in: app)
        XCTAssertTrue(second.exists && third.exists)
        XCTAssertLessThan(first.frame.minX, second.frame.minX, "sorted by distance")
        XCTAssertLessThan(second.frame.minX, third.frame.minX, "sorted by distance")
        XCTAssertGreaterThanOrEqual(first.frame.height, Self.minimumTarget)
        XCTAssertGreaterThanOrEqual(first.frame.width, Self.minimumTarget)
        // The launch is en_US, so 1,200 m is "0.7 mi" (the metric text is unit-tested).
        XCTAssertTrue(first.label.contains("0.7"), "the distance is in the label: \(first.label)")
        // The tile shows name and city only (unit-tested view code); VoiceOver reads all of it.
        XCTAssertTrue(first.label.contains("Fixture City"), "the city is in the label: \(first.label)")
        XCTAssertTrue(first.label.contains("Fixture Street 1"), "the address is in the label: \(first.label)")

        // The coffee shops are the strip under the roasters.
        let shop = tile("Fixture Cafe A", in: app)
        // The list builds only the rows near the window, so on a short phone the shop strip is built by scrolling to it.
        XCTAssertTrue(UITestKit.scrollUntilHittable(shop, in: app), "the coffee shop strip is not in reach")
        XCTAssertLessThan(tile("Fixture Cafe A", in: app).frame.minX, tile("Fixture Cafe C", in: app).frame.minX)
        XCTAssertLessThan(tile("Fixture Cafe C", in: app).frame.minX, tile("Fixture Cafe B", in: app).frame.minX)

        // Above the bag sections: with the bags header in reach, the coffee shop strip's heading is above it and
        // the roaster strip's heading above that (the list builds only the rows near the window).
        let bags = app.buttons["shelf-all-bags"]
        XCTAssertTrue(UITestKit.scrollUntilHittable(bags, in: app), "the All bags row is not in reach")
        let shopHeader = UITestKit.element("nearby-coffee-shops-header", in: app)
        XCTAssertTrue(shopHeader.exists, "the coffee shop heading is not near the bags header")
        XCTAssertLessThan(shopHeader.frame.minY, bags.frame.minY)
        if roasterHeader.exists {
            XCTAssertLessThan(roasterHeader.frame.minY, shopHeader.frame.minY)
        }
    }

    @MainActor
    func testTheStripScrollsHorizontallyWithoutTakingTheVerticalScroll() throws {
        let app = launch("places")
        let last = tile("Fixture Roastery B", in: app)
        XCTAssertTrue(last.waitForExistence(timeout: 30))
        let first = tile("Fixture Roastery A", in: app)
        XCTAssertTrue(UITestKit.scrollUntilHittable(first, in: app))
        // A vertical swipe that starts on a tile moves the list, not the strip: the tile stays at the same
        // place across (x) and, if it is still built, never moved sideways.
        let before = first.frame.minX
        first.swipeUp()
        if first.exists {
            XCTAssertEqual(first.frame.minX, before, accuracy: 1, "a vertical swipe on a tile does not move the strip sideways")
        }
    }

    @MainActor
    func testWhenBothSearchesFindNothingTheSectionIsGone() throws {
        let app = launch("empty")
        XCTAssertTrue(app.buttons["shelf-scan"].waitForExistence(timeout: 30))
        XCTAssertTrue(UITestKit.scrollUntilHittable(app.buttons["shelf-all-bags"], in: app, attempts: 25), "the end of the list is reachable")
        UITestKit.scrollToTop(app, until: app.buttons["shelf-scan"])
        // The searching card goes away when the searches are done; then nothing of the section is left.
        let searching = UITestKit.element("nearby-searching", in: app)
        let gone = XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == false"), object: searching)
        XCTAssertEqual(XCTWaiter().wait(for: [gone], timeout: 15), .completed, "the search did not finish")
        XCTAssertFalse(UITestKit.element("nearby-roasters-header", in: app).exists, "no roaster strip")
        XCTAssertFalse(UITestKit.element("nearby-coffee-shops-header", in: app).exists, "no coffee shop strip")
        XCTAssertFalse(UITestKit.element("nearby-empty", in: app).exists, "no empty note")
        XCTAssertFalse(app.buttons["nearby-tile"].exists)
        XCTAssertFalse(app.buttons["nearby-permission-button"].exists)
    }

    @MainActor
    func testAStripWithoutPlacesIsNotShownAtAll() throws {
        let app = launch("roasters-only")
        XCTAssertTrue(UITestKit.element("nearby-roasters-header", in: app).waitForExistence(timeout: 30), "the roaster strip did not appear")
        XCTAssertTrue(tile("Fixture Roastery A", in: app).waitForExistence(timeout: 10))
        let searching = UITestKit.element("nearby-searching", in: app)
        let gone = XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == false"), object: searching)
        XCTAssertEqual(XCTWaiter().wait(for: [gone], timeout: 15), .completed, "the search did not finish")
        XCTAssertFalse(UITestKit.element("nearby-coffee-shops-header", in: app).exists, "no header for the empty strip")
        XCTAssertFalse(UITestKit.element("nearby-empty", in: app).exists, "no empty note")
    }

    @MainActor
    func testAPlaceInBothStripsIsListedOnceWhereItIsCloser() throws {
        let app = launch("duplicates")
        XCTAssertTrue(UITestKit.element("nearby-roasters-header", in: app).waitForExistence(timeout: 30))
        func count(_ name: String) -> Int {
            app.buttons.matching(identifier: "nearby-tile").matching(NSPredicate(format: "label BEGINSWITH %@", name)).count
        }
        // The roaster strip: the tie stays here (roaster wins), the twin is gone (the coffee shop is closer).
        XCTAssertTrue(tile("Solo Roastery", in: app).waitForExistence(timeout: 10))
        XCTAssertEqual(count("Tie Place"), 1, "the roaster wins a tie")
        XCTAssertEqual(count("Twin Place"), 0, "the closer coffee shop keeps the name")
        // The coffee shop strip: the closer twin is here, the tie is gone.
        let soloShop = tile("Solo Cafe", in: app)
        XCTAssertTrue(UITestKit.scrollUntilHittable(soloShop, in: app), "the coffee shop strip is not in reach")
        XCTAssertEqual(count("twin place"), 1, "the name is listed once, where it is closer")
        XCTAssertEqual(count("TIE PLACE"), 0, "the tie is not listed twice")
    }

    /// M2-T99: a tile with a one-line name and one with a name that wraps to two lines are equally tall, in each strip.
    @MainActor
    func testTilesWithShortAndLongNamesAreEquallyTall() throws {
        let app = launch("uneven")
        XCTAssertTrue(UITestKit.element("nearby-roasters-header", in: app).waitForExistence(timeout: 30), "the roaster strip did not appear")
        let short = tile("Short Roastery", in: app)
        let long = tile("A Roastery With A Remarkably Long Name", in: app)
        XCTAssertTrue(UITestKit.scrollUntilHittable(short, in: app), "the short tile is not in reach")
        XCTAssertTrue(long.exists, "the long tile is in the strip")
        XCTAssertEqual(short.frame.height, long.frame.height, accuracy: 1, "short \(short.frame), long \(long.frame)")
        XCTAssertGreaterThanOrEqual(short.frame.height, Self.minimumTarget)

        let shortShop = tile("Brief Cafe", in: app)
        XCTAssertTrue(UITestKit.scrollUntilHittable(shortShop, in: app), "the coffee shop strip is not in reach")
        let longShop = tile("A Coffee Shop With A Remarkably Long Name", in: app)
        XCTAssertTrue(longShop.exists, "the long coffee shop tile is in the strip")
        XCTAssertEqual(shortShop.frame.height, longShop.frame.height, accuracy: 1, "short \(shortShop.frame), long \(longShop.frame)")
    }

    @MainActor
    func testAFailedSearchShowsAnErrorAndARetryButton() throws {
        let app = launch("error")
        let retry = app.buttons.matching(identifier: "nearby-retry").firstMatch
        XCTAssertTrue(retry.waitForExistence(timeout: 30), "no retry button on the error strip")
        XCTAssertTrue(UITestKit.scrollUntilHittable(retry, in: app))
        XCTAssertGreaterThanOrEqual(retry.frame.height, Self.minimumTarget)
        XCTAssertTrue(app.staticTexts["No connection. Places near you need the internet."].exists)
    }

    @MainActor
    func testRefusedLocationShowsOneTileWithAButton() throws {
        let app = launch("denied")
        let button = app.buttons["nearby-permission-button"]
        XCTAssertTrue(button.waitForExistence(timeout: 30), "the permission tile did not appear")
        XCTAssertTrue(UITestKit.scrollUntilHittable(button, in: app))
        XCTAssertEqual(button.label, "Show places near me")
        XCTAssertGreaterThanOrEqual(button.frame.height, Self.minimumTarget)
        XCTAssertFalse(UITestKit.element("nearby-roasters-header", in: app).exists, "no strips without permission")
    }

    /// M14-T8: the first showing asks nothing. The tile has one short sentence, the long explanation behind its
    /// info icon, and the button, whose tap asks (the fake's prompt answers "allow" at once).
    @MainActor
    func testTheFirstShowingShowsTheTileAndOnlyItsButtonAsks() throws {
        let app = launch("undetermined")
        let button = app.buttons["nearby-permission-button"]
        XCTAssertTrue(button.waitForExistence(timeout: 30), "the permission tile did not appear")
        XCTAssertTrue(UITestKit.scrollUntilHittable(button, in: app))
        XCTAssertFalse(UITestKit.element("nearby-roasters-header", in: app).exists, "no strips, so nothing was asked")
        XCTAssertTrue(app.staticTexts["Roasters and coffee shops near you."].exists, "the short sentence is on the tile")
        XCTAssertFalse(app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "Apple Maps")).firstMatch.exists, "the long text is behind the icon")

        let info = app.buttons["info-nearby-permission"]
        XCTAssertTrue(info.isHittable, "no info icon on the tile")
        XCTAssertEqual(info.label, "More about places near you")
        XCTAssertGreaterThanOrEqual(info.frame.height, Self.minimumTarget)
        XCTAssertGreaterThanOrEqual(info.frame.width, Self.minimumTarget)
        info.tap()
        let text = UITestKit.element("info-nearby-permission-text", in: app)
        XCTAssertTrue(text.waitForExistence(timeout: 10), "the explanation did not open")
        XCTAssertTrue(text.label.contains("your position is not saved and not sent to Mokiva"), "not the long explanation: \(text.label)")
        app.buttons["info-nearby-permission-close"].tap()
        XCTAssertFalse(UITestKit.element("nearby-roasters-header", in: app).exists, "the icon asks nothing")

        XCTAssertTrue(UITestKit.scrollUntilHittable(button, in: app))
        button.tap()
        XCTAssertTrue(UITestKit.element("nearby-roasters-header", in: app).waitForExistence(timeout: 15), "the strips did not appear after the button")
        XCTAssertTrue(tile("Fixture Roastery A", in: app).waitForExistence(timeout: 10))
        XCTAssertFalse(app.buttons["nearby-permission-button"].exists)
    }

    /// M14-T8 with the device's own permission: no system prompt on the first showing of the home screen, one
    /// after the tap on the tile's button. The prompt is answered "Don't Allow", so no position is read and no
    /// map is asked; the tile then follows the refusal.
    @MainActor
    func testTheSystemPromptAppearsOnlyAfterTheTapOnTheTile() throws {
        XCUIApplication().resetAuthorizationStatus(for: .location)
        addTeardownBlock { @MainActor in
            XCUIApplication().resetAuthorizationStatus(for: .location)
        }
        let prompts = PromptCount()
        let monitor = addUIInterruptionMonitor(withDescription: "location prompt") { alert in
            prompts.value += 1
            let refuse = alert.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Don")).firstMatch
            guard refuse.exists else { return false }
            refuse.tap()
            return true
        }
        defer { removeUIInterruptionMonitor(monitor) }
        let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")
        let prompt = springboard.alerts.firstMatch

        let app = launch("system")
        let button = app.buttons["nearby-permission-button"]
        XCTAssertTrue(button.waitForExistence(timeout: 30), "the permission tile did not appear")
        // Touching the app would run the monitor if a prompt were up.
        XCTAssertTrue(UITestKit.scrollUntilHittable(button, in: app))
        XCTAssertTrue(UITestKit.isAbsentOnceSettled(prompt, anchor: button), "a system prompt on the first showing")
        XCTAssertEqual(prompts.value, 0, "a system prompt on the first showing")

        button.tap()
        XCTAssertTrue(prompt.waitForExistence(timeout: 15), "no system prompt after the tap")
        // The next touch of the app runs the monitor, which refuses.
        app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.02)).tap()
        if prompt.exists {
            let refuse = prompt.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Don")).firstMatch
            XCTAssertTrue(refuse.waitForExistence(timeout: 5), "the prompt has no refusal")
            refuse.tap()
            prompts.value += 1
        }
        XCTAssertEqual(prompts.value, 1, "exactly one prompt after the tap")
        XCTAssertTrue(button.waitForExistence(timeout: 10), "the tile follows the refusal")
        // The prompt going away is the event itself (no positive sign exists for "nothing left"): polled, not read once.
        XCTAssertTrue(UITestKit.poll(timeout: 10) { !prompt.exists }, "the prompt stayed")
        XCTAssertFalse(UITestKit.element("nearby-roasters-header", in: app).exists, "no strips after a refusal")
    }

    @MainActor
    func testAnUndeterminedStatusAfterTheAskShowsTheTileAndItsButtonAsksAgain() throws {
        let app = launch("undetermined-asked")
        let button = app.buttons["nearby-permission-button"]
        XCTAssertTrue(button.waitForExistence(timeout: 30), "the permission tile did not appear")
        XCTAssertTrue(UITestKit.scrollUntilHittable(button, in: app))
        XCTAssertFalse(UITestKit.element("nearby-roasters-header", in: app).exists, "no strips yet, and no prompt on its own")
        button.tap()
        XCTAssertTrue(UITestKit.element("nearby-roasters-header", in: app).waitForExistence(timeout: 15), "the strips did not appear after the button")
        XCTAssertFalse(app.buttons["nearby-permission-button"].exists)
    }

    @MainActor
    func testTheSettingsSwitchHidesTheSectionAndThePickersAreThere() throws {
        let app = launch("places")
        XCTAssertTrue(UITestKit.element("nearby-roasters-header", in: app).waitForExistence(timeout: 30))
        let gear = app.buttons["shelf-settings"]
        XCTAssertTrue(UITestKit.scrollUntilHittable(gear, in: app))
        gear.tap()

        let toggle = app.switches["settings-nearby-toggle"]
        XCTAssertTrue(toggle.waitForExistence(timeout: 15), "the switch is not in Settings")
        XCTAssertTrue(UITestKit.scrollToMiddle(toggle, in: app), "the switch is not in reach")
        XCTAssertEqual(toggle.value as? String, "1", "on by default")
        let roasterPicker = UITestKit.element("settings-nearby-roaster-radius", in: app)
        let shopPicker = UITestKit.element("settings-nearby-coffee-shop-radius", in: app)
        XCTAssertTrue(roasterPicker.waitForExistence(timeout: 5), "the roaster radius picker is missing")
        XCTAssertTrue(UITestKit.scrollUntilHittable(shopPicker, in: app), "the coffee shop radius picker is not in reach")
        XCTAssertGreaterThanOrEqual(roasterPicker.frame.height, Self.minimumTarget)
        XCTAssertGreaterThanOrEqual(shopPicker.frame.height, Self.minimumTarget)
        // The distance of "Artisan Roasters" (M7-T105): 50 km until another is chosen.
        let nearMePicker = UITestKit.element("settings-nearby-near-me-distance", in: app)
        XCTAssertTrue(UITestKit.scrollUntilHittable(nearMePicker, in: app), "the near-me distance picker is not in reach")
        XCTAssertGreaterThanOrEqual(nearMePicker.frame.height, Self.minimumTarget)
        XCTAssertEqual(nearMePicker.value as? String, "50 km")

        XCTAssertTrue(UITestKit.scrollUntilHittable(toggle, in: app), "the switch is not in reach again")
        toggle.coordinate(withNormalizedOffset: CGVector(dx: 0.9, dy: 0.5)).tap()
        let off = XCTNSPredicateExpectation(predicate: NSPredicate(format: "value == %@", "0"), object: toggle)
        XCTAssertEqual(XCTWaiter().wait(for: [off], timeout: 5), .completed, "the switch did not turn off")
        app.navigationBars.buttons.firstMatch.tap()

        XCTAssertTrue(app.buttons["shelf-scan"].waitForExistence(timeout: 15))
        XCTAssertTrue(UITestKit.scrollUntilHittable(app.buttons["shelf-all-bags"], in: app, attempts: 25), "the end of the list is reachable")
        XCTAssertFalse(UITestKit.element("nearby-roasters-header", in: app).exists, "the switch hides the section")
    }

    /// The whole row of a radius picker opens its menu (M2-T113): a tap on the row's label, far from the value at the
    /// trailing end, and a tap 20 points above the centre, both pick a different radius. The row is a `Menu`.
    @MainActor
    func testAWholeRowOfARadiusPickerOpensItsMenu() throws {
        let app = launch("places")
        XCTAssertTrue(UITestKit.element("nearby-roasters-header", in: app).waitForExistence(timeout: 30))
        let gear = app.buttons["shelf-settings"]
        XCTAssertTrue(UITestKit.scrollUntilHittable(gear, in: app))
        gear.tap()
        XCTAssertTrue(app.switches["settings-nearby-toggle"].waitForExistence(timeout: 15), "Settings did not open")

        for identifier in ["settings-nearby-roaster-radius", "settings-nearby-coffee-shop-radius"] {
            let picker = UITestKit.element(identifier, in: app)
            XCTAssertTrue(UITestKit.scrollToMiddle(picker, in: app, band: 0.2...0.7), "\(identifier) is not in reach")
            XCTAssertGreaterThanOrEqual(picker.frame.height, Self.minimumTarget, "\(identifier) is at least 44 points high")
            XCTAssertGreaterThan(picker.frame.width, 300, "\(identifier) is the whole row, not the value alone")

            let kilometres = NSPredicate(format: "label CONTAINS %@", " km")
            for (name, point) in [
                ("the row label", picker.coordinate(withNormalizedOffset: CGVector(dx: 0.08, dy: 0.5))),
                ("20 points above the centre", picker.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).withOffset(CGVector(dx: 0, dy: -20))),
            ] {
                let before = picker.value as? String
                point.tap()
                let options = app.buttons.matching(kilometres)
                XCTAssertTrue(options.firstMatch.waitForExistence(timeout: 5), "\(identifier): a tap on \(name) did not open the menu")
                // Pick an option that is not the current one, so the change shows that the menu worked.
                guard let other = options.allElementsBoundByIndex.first(where: { $0.exists && $0.isHittable && $0.label != before }) else {
                    XCTFail("\(identifier): the menu has no other radius")
                    return
                }
                other.tap()
                let changed = XCTNSPredicateExpectation(predicate: NSPredicate(format: "value != %@", before ?? ""), object: picker)
                XCTAssertEqual(XCTWaiter().wait(for: [changed], timeout: 5), .completed, "\(identifier): picking after a tap on \(name) did not change the radius")
            }
        }
    }
}

/// How many system prompts the interruption monitor of a test saw (a box, as the monitor's closure outlives the line).
private final class PromptCount: @unchecked Sendable {
    var value = 0
}
