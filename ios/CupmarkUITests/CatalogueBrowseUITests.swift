import XCTest

/// "Browse roasters" (M7-T86, ADR 0070 point 2.3): from the title screen's Explore section to a country, a roaster and
/// its offered coffees, read-only. The stub API answers made-up countries, roasters and coffees
/// (`-CupmarkUITestCataloguePick ok`); nothing reaches CoffeeDB, and nothing is typed (invariant 1).
///
/// Taps from the title screen: Browse roasters (1), a country (2), a roaster (3); then "Add to shelf" (4), the confirm
/// screen's button (5), which closes the browse stack to the title screen with the bag on the shelf.
final class CatalogueBrowseUITests: XCTestCase {
    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    @MainActor
    private func element(_ identifier: String, in app: XCUIApplication) -> XCUIElement {
        UITestKit.element(identifier, in: app)
    }

    private let pickCountry = "01JD00000000000000000000K5"
    private let pickRoaster = "01JD00000000000000000000R5"
    private let secondRoaster = "01JD00000000000000000000R6"
    private let pickCoffee = "01JD00000000000000000000P1"
    private let oldCoffee = "01JD00000000000000000000P2"

    @MainActor
    private func openBrowse(_ app: XCUIApplication) {
        let row = app.buttons["home-explore-browse"]
        XCTAssertTrue(row.waitForExistence(timeout: 30), "Browse roasters is offered once the server answered ok")
        XCTAssertTrue(UITestKit.scrollUntilHittable(row, in: app), "the row is out of reach")
        row.tap()
    }

    @MainActor
    func testBrowseACountryARoasterAndItsOfferedCoffees() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: ["-CupmarkUITestCataloguePick", "ok"])
        openBrowse(app)

        let germany = app.buttons["catalogue-country-\(pickCountry)"]
        XCTAssertTrue(germany.waitForExistence(timeout: 15), "the country list did not appear")
        XCTAssertFalse(app.buttons["catalogue-pick-describe"].exists, "browsing has no describe entry")
        germany.tap()

        let roaster = app.buttons["catalogue-roaster-\(pickRoaster)"]
        XCTAssertTrue(roaster.waitForExistence(timeout: 15), "the roaster list did not appear")
        XCTAssertTrue(roaster.label.hasPrefix("Roaster, Cupmark Pick Roasters"), "VoiceOver reads '\(roaster.label)'")
        XCTAssertFalse(app.buttons["catalogue-pick-describe"].exists)
        roaster.tap()

        // The roaster page: name, place and credit, then the offered coffee with its attributes and credit.
        let page = element("catalogue-browse-roaster", in: app)
        XCTAssertTrue(page.waitForExistence(timeout: 15), "the roaster page did not open")
        XCTAssertTrue(page.label.hasPrefix("Roaster, Cupmark Pick Roasters"), "VoiceOver reads '\(page.label)'")
        XCTAssertTrue(element("catalogue-browse-roaster-credit", in: app).exists, "the roaster's credit")
        let coffee = element("catalogue-browse-coffee-\(pickCoffee)", in: app)
        XCTAssertTrue(coffee.waitForExistence(timeout: 15), "the offered coffee")
        XCTAssertTrue(coffee.label.hasPrefix("Cupmark Pick Lot, "), "the name and its mapped attributes: '\(coffee.label)'")
        XCTAssertTrue(element("catalogue-browse-coffee-\(pickCoffee)-credit", in: app).exists, "Data by coffeeDB per coffee")
        XCTAssertFalse(element("catalogue-browse-coffee-\(oldCoffee)", in: app).exists, "a coffee no longer offered is not listed")
        XCTAssertFalse(app.buttons["catalogue-coffee-\(pickCoffee)"].exists, "a coffee cannot be picked while browsing")
        XCTAssertTrue(app.buttons["catalogue-browse-coffee-\(pickCoffee)-learn"].exists, "Learn more on the row")
        XCTAssertEqual(app.buttons["catalogue-browse-coffee-\(pickCoffee)-add"].label, "Add to shelf, Cupmark Pick Lot")
        // Compact buttons side by side in the text column, each with a hit area of at least 44 pt that does not reach the
        // other button (owner, 2026-12-07).
        let learnFrame = app.buttons["catalogue-browse-coffee-\(pickCoffee)-learn"].frame
        let addFrame = app.buttons["catalogue-browse-coffee-\(pickCoffee)-add"].frame
        XCTAssertGreaterThanOrEqual(learnFrame.height, 44)
        XCTAssertGreaterThanOrEqual(addFrame.height, 44)
        XCTAssertEqual(learnFrame.midY, addFrame.midY, accuracy: 1, "side by side: \(learnFrame) \(addFrame)")
        XCTAssertLessThanOrEqual(learnFrame.maxX, addFrame.minX, "the hit areas do not overlap")
        XCTAssertLessThan(addFrame.width, 220, "the button hugs its label")
        XCTAssertFalse(app.buttons["catalogue-pick-describe"].exists, "nothing to describe")
        XCTAssertFalse(app.textFields.firstMatch.exists, "nothing is typed")
        let screenshot = XCTAttachment(screenshot: app.screenshot())
        screenshot.name = "catalogue-browse-roaster"
        screenshot.lifetime = .keepAlways
        add(screenshot)
    }

    /// A roaster with no offered coffee says so in one sentence; browsing offers nothing more.
    @MainActor
    func testARoasterWithNoOfferedCoffeeSaysSoAndOffersNothingMore() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: ["-CupmarkUITestCataloguePick", "ok"])
        openBrowse(app)
        let germany = app.buttons["catalogue-country-\(pickCountry)"]
        XCTAssertTrue(germany.waitForExistence(timeout: 15))
        germany.tap()
        let second = app.buttons["catalogue-roaster-\(secondRoaster)"]
        XCTAssertTrue(UITestKit.scrollToMiddle(second, in: app), "the second page was read on scrolling")
        second.tap()
        let empty = element("catalogue-pick-empty", in: app)
        XCTAssertTrue(empty.waitForExistence(timeout: 15), "the empty list says so")
        XCTAssertEqual(empty.label, "This roaster offers no coffees at CoffeeDB right now.")
        XCTAssertFalse(app.buttons["catalogue-pick-describe"].exists, "browsing offers no describe entry")
    }

    @MainActor
    private func openRoasterPage(_ app: XCUIApplication) {
        openBrowse(app)
        let germany = app.buttons["catalogue-country-\(pickCountry)"]
        XCTAssertTrue(germany.waitForExistence(timeout: 15), "the country list did not appear")
        germany.tap()
        let roaster = app.buttons["catalogue-roaster-\(pickRoaster)"]
        XCTAssertTrue(roaster.waitForExistence(timeout: 15), "the roaster list did not appear")
        // The roaster mark left of each name (M7-T113), for the eye.
        let screenshot = XCTAttachment(screenshot: app.screenshot())
        screenshot.name = "roaster list, the roaster mark"
        screenshot.lifetime = .keepAlways
        add(screenshot)
        roaster.tap()
    }

    /// "Add to shelf" on the row: the pick flow's confirm screen, one tap saves, the browse stack closes to the title
    /// screen and the bag is on the shelf.
    @MainActor
    func testAddToShelfFromARowSavesTheBagAndClosesBrowse() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: ["-CupmarkUITestCataloguePick", "ok"])
        openRoasterPage(app)
        let add = app.buttons["catalogue-browse-coffee-\(pickCoffee)-add"]
        XCTAssertTrue(add.waitForExistence(timeout: 15), "Add to shelf on the coffee row")
        add.tap()

        let save = app.buttons["catalogue-confirm-save"]
        XCTAssertTrue(save.waitForExistence(timeout: 15), "the pick flow's confirm screen did not open")
        XCTAssertEqual(element("catalogue-confirm-name", in: app).label, "Cupmark Pick Lot")
        XCTAssertTrue(save.isHittable || UITestKit.scrollUntilHittable(save, in: app), "the save button is reachable")
        save.tap()

        XCTAssertTrue(element("shelf-title", in: app).waitForExistence(timeout: 30), "the browse stack did not close to the title screen")
        XCTAssertFalse(element("catalogue-browse-roaster", in: app).exists, "no browse screen is left")
        let bag = app.buttons.matching(NSPredicate(format: "identifier == 'home-bag-tile' AND label CONTAINS 'Cupmark Pick Lot'")).firstMatch
        XCTAssertTrue(bag.waitForExistence(timeout: 15), "the bag is on the shelf")
    }

    /// M14-T52 (owner, 2026-12-10: "When adding a specialty roaster to the shelf, the label graphic is not added"): the
    /// bag added from a roaster's list wears its coffee's package, as its row and page did, and not the plain stock bag.
    @MainActor
    func testABagAddedFromARoastersListWearsItsCoffeesPackage() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: [
            "-CupmarkUITestCataloguePick", "ok", "-CupmarkUITestPackageLook", "-CupmarkUITestBagMarkers",
        ])
        openRoasterPage(app)
        let add = app.buttons["catalogue-browse-coffee-\(pickCoffee)-add"]
        XCTAssertTrue(add.waitForExistence(timeout: 15), "Add to shelf on the coffee row")
        add.tap()
        let save = app.buttons["catalogue-confirm-save"]
        XCTAssertTrue(save.waitForExistence(timeout: 15), "the confirm screen")
        XCTAssertTrue(save.isHittable || UITestKit.scrollUntilHittable(save, in: app))
        save.tap()
        let bag = app.buttons.matching(NSPredicate(format: "identifier == 'home-bag-tile' AND label CONTAINS 'Cupmark Pick Lot'")).firstMatch
        XCTAssertTrue(bag.waitForExistence(timeout: 30), "the bag is on the shelf")
        XCTAssertTrue(UITestKit.openBag(fromTile: bag, in: app), "the bag did not open")
        let worn = NSPredicate(format: "identifier IN %@", ["shelf-entry-bag-label-photo", "shelf-entry-bag-label-front", "shelf-entry-bag-label-colour"])
        let drawn = app.descendants(matching: .any).matching(NSPredicate(format: "identifier BEGINSWITH 'shelf-entry-bag-label-'"))
        XCTAssertTrue(
            app.descendants(matching: .any).matching(worn).firstMatch.waitForExistence(timeout: 30),
            "the bag wears its coffee's package, not the stock bag: \(drawn.allElementsBoundByIndex.map(\.identifier))"
        )
        XCTAssertFalse(UITestKit.element("shelf-entry-bag-label-plain", in: app).exists, "not the plain stock bag")
    }

    /// "Learn more" opens the read-only coffee page; its own "Add to shelf" leads to the same confirm screen.
    @MainActor
    func testLearnMoreOpensTheCoffeePageWhichCanAddToShelf() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: ["-CupmarkUITestCataloguePick", "ok"])
        openRoasterPage(app)
        let learn = app.buttons["catalogue-browse-coffee-\(pickCoffee)-learn"]
        XCTAssertTrue(learn.waitForExistence(timeout: 15))
        XCTAssertEqual(learn.label, "Learn more, Cupmark Pick Lot")
        learn.tap()

        XCTAssertTrue(element("catalogue-coffee-page-name", in: app).waitForExistence(timeout: 15), "the coffee page did not open")
        XCTAssertTrue(UITestKit.coffeePageCreditShown(in: app), "Data by coffeeDB")
        // "Buy now" (M14-T73): a link to the coffee's CoffeeDB page, shown for the fixture's https coffeedb.pro URL.
        let buy = app.links["catalogue-coffee-page-buy"]
        XCTAssertTrue(UITestKit.scrollUntilHittable(buy, in: app), "Buy now is on the coffee page")
        XCTAssertEqual(buy.label, "Buy now, Cupmark Pick Lot")
        let add = app.buttons["catalogue-coffee-page-add"]
        XCTAssertTrue(UITestKit.scrollUntilHittable(add, in: app), "Add to shelf at the end of the page")
        add.tap()
        XCTAssertTrue(app.buttons["catalogue-confirm-save"].waitForExistence(timeout: 15), "the confirm screen")
    }

    /// The explanation of a value (M7-T114, M7-T128): it stands directly under the origin's row, with nothing to tap;
    /// a value without a text (the fixture's process is "unknown") has the row alone.
    @MainActor
    func testTheCoffeePageShowsTheOriginsExplanationDirectly() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: ["-CupmarkUITestCataloguePick", "ok"])
        openRoasterPage(app)
        let learn = app.buttons["catalogue-browse-coffee-\(pickCoffee)-learn"]
        XCTAssertTrue(learn.waitForExistence(timeout: 15))
        learn.tap()
        XCTAssertTrue(element("catalogue-coffee-page-name", in: app).waitForExistence(timeout: 15), "the coffee page did not open")

        let text = element("catalogue-coffee-page-origin-explanation", in: app)
        XCTAssertTrue(UITestKit.scrollUntilHittable(text, in: app), "the origin's explanation")
        XCTAssertTrue(text.label.lowercased().contains("arabica"), "the explanation of the fixture's origin: \(text.label)")
        XCTAssertLessThanOrEqual(text.label.count, 280)
        XCTAssertFalse(app.buttons["catalogue-coffee-page-origin-info"].exists, "no info icon any more")
        XCTAssertTrue(element("catalogue-coffee-page-process", in: app).exists, "the process keeps its row")
        XCTAssertFalse(element("catalogue-coffee-page-process-explanation", in: app).exists, "a value without a text has none")
    }

    /// The picture budget (M7-T148, owner 2026-12-11; ADR 0072, 200 picture reads a day per account): the roaster's list
    /// of 300 made-up coffees asks the stub for no picture, though its rows carry picture ids; the coffee's own page asks
    /// for its picture once it opens and shows it on the bag. The stub counts the requests for the list's coffees
    /// (`ui-test-list-picture-requests`, `-CupmarkUITestPictureRequests`).
    @MainActor
    func testTheRoasterListAsksForNoPictureAndTheCoffeePageAsksForItsOwn() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: ["-CupmarkUITestNearby", "mixed", "-CupmarkUITestCataloguePick", "many", "-CupmarkUITestLongRoaster", "-CupmarkUITestEntitlement", "subscribed", "-CupmarkUITestRankings", "many", "-CupmarkUITestBagMarkers", "-CupmarkUITestPictureRequests", UITestKit.trafficArgument])
        let marker = element("ui-test-list-picture-requests", in: app)
        XCTAssertTrue(marker.waitForExistence(timeout: 20), "the picture request counter is shown")

        // The nearby strip's CoffeeDB roaster opens its page with the long list.
        let roaster = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH %@ AND NOT (identifier ENDSWITH %@)", "nearby-roaster-", "-credit")).firstMatch
        XCTAssertTrue(UITestKit.scrollUntilHittable(roaster, in: app, attempts: 25), "the roaster tile of the strip is on screen")
        roaster.tap()
        XCTAssertTrue(element("catalogue-browse-roaster", in: app).waitForExistence(timeout: 20), "the roaster's page opened")
        let firstRow = app.buttons["catalogue-browse-coffee-01JD0000000000000000000C01-learn"]
        XCTAssertTrue(firstRow.waitForExistence(timeout: 20), "the roaster's coffees are listed")
        // Scroll through part of the list: rows far down ask for nothing either.
        let answeredBefore = UITestKit.stubAnswered(in: app)
        for _ in 0..<6 {
            UITestKit.scrollDown(app)
        }
        // Tied to the scroll: the stub has no request in flight and its traffic reading has stood still for three looks
        // (a picture request of the rows would have shown as a change), then the count is read. The traffic before the
        // scroll is `answeredBefore`; only what came after it counts.
        XCTAssertTrue(UITestKit.waitForStubAnswers(atLeast: answeredBefore, in: app), "the stub still has requests in flight")
        XCTAssertTrue(UITestKit.waitForCalm { UITestKit.element("ui-test-stub-traffic", in: app).label }, "the stub's traffic did not come to rest")
        XCTAssertEqual(marker.label, "0", "the list asks for no picture")

        // The coffee's own page asks for its picture when it opens.
        firstRow.tap()
        XCTAssertTrue(element("catalogue-coffee-page-name", in: app).waitForExistence(timeout: 15), "the coffee page did not open")
        let onTheBag = NSPredicate(format: "identifier IN %@", ["catalogue-coffee-page-bag-label-front", "catalogue-coffee-page-bag-label-picture"])
        XCTAssertTrue(app.descendants(matching: .any).matching(onTheBag).firstMatch.waitForExistence(timeout: 30), "the picture on the bag at the top of the coffee page")
        let loaded = expectation(for: NSPredicate(format: "label == '1'"), evaluatedWith: marker, handler: nil)
        wait(for: [loaded], timeout: 15)
        XCTAssertFalse(element("catalogue-page-picture", in: app).exists, "no plain picture beside the bag")
        XCTAssertTrue(UITestKit.coffeePageCreditShown(in: app), "Data by coffeeDB stays")
    }
}
