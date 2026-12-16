import XCTest

/// The "Highlight of the day" section (was "New today", M7-T137) of the title screen (M7-T102, ADR 0073): up to three bag cards between Nearby and Community,
/// a tap opens the coffee page, "Add to shelf" there puts a bag on the shelf, and the section is gone when the lookup is
/// off. The stub API answers `GET /catalogue_daily` with three made-up coffees (`-CupmarkUITestCataloguePick ok`);
/// nothing is typed (invariant 1).
///
/// Taps of the add path from the title screen: the card (1), "Add to shelf" on the coffee page (2), Save on the
/// confirm screen (3).
final class NewTodayUITests: XCTestCase {
    private let firstCoffee = "Cupmark Pick Lot"
    private let firstRoaster = "Cupmark Pick Roasters"

    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    @MainActor
    private func element(_ identifier: String, in app: XCUIApplication) -> XCUIElement {
        UITestKit.element(identifier, in: app)
    }

    /// Three cards under the "Highlight of the day" header, above Community, each a button of at least 44 points that
    /// VoiceOver reads as "<coffee>, <roaster>, highlight of the day".
    @MainActor
    func testThreeCardsShowAboveCommunityWithTheirSpokenLabels() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: ["-CupmarkUITestCataloguePick", "ok"])
        let header = element("home-new-today-header", in: app)
        XCTAssertTrue(UITestKit.scrollUntilHittable(header, in: app), "no Highlight of the day header on the title screen")

        let cards = app.buttons.matching(identifier: "home-new-today-card")
        XCTAssertEqual(cards.count, 3, "three cards")
        XCTAssertEqual(cards.element(boundBy: 0).label, "\(firstCoffee), \(firstRoaster), highlight of the day")
        XCTAssertEqual(cards.element(boundBy: 1).label, "Cupmark Daily Lot Two, Cupmark Second Roastery, highlight of the day")
        XCTAssertEqual(cards.element(boundBy: 2).label, "Cupmark Daily Lot Three, Cupmark Third Roasters, highlight of the day")
        for index in 0..<3 {
            XCTAssertGreaterThanOrEqual(cards.element(boundBy: index).frame.height, 44 - 0.01, "a 44 point target")
        }
        XCTAssertLessThan(header.frame.minY, cards.element(boundBy: 0).frame.minY, "the header is above its cards")

        // The bag look (M7-T108): the first coffee has a picture, so its card is drawn as a bag that looks like the
        // package once the look is made; the other two have none and keep the stock bag. No card shows a picture tile.
        let lookMarkers = app.descendants(matching: .any).matching(identifier: "home-new-today-look")
        XCTAssertTrue(lookMarkers.firstMatch.waitForExistence(timeout: 30), "the first card did not get its bag look")
        XCTAssertEqual(lookMarkers.count, 1, "only the coffee with a picture has a look")
        let firstCard = cards.element(boundBy: 0).frame
        XCTAssertTrue(firstCard.insetBy(dx: -2, dy: -2).contains(lookMarkers.firstMatch.frame.origin), "the look is on the first card")
        XCTAssertEqual(app.descendants(matching: .any).matching(identifier: "catalogue-picture").count, 0, "no picture tile on a card")
        XCTAssertEqual(app.descendants(matching: .any).matching(identifier: "catalogue-picture-placeholder").count, 0, "no placeholder tile on a card")
        XCTAssertEqual(cards.element(boundBy: 0).label, "\(firstCoffee), \(firstRoaster), highlight of the day", "the look changes nothing VoiceOver reads")

        // Community is the section right under it (and above "Your bags": ExploreSectionUITests).
        let community = element("home-community-header", in: app)
        XCTAssertTrue(UITestKit.scrollUntilHittable(community, in: app), "Community")
        XCTAssertLessThan(cards.element(boundBy: 2).frame.maxY, community.frame.minY, "Highlight of the day sits above Community")
    }

    /// A tap opens the coffee page (picture, name, credit); its "Add to shelf" and one more tap on Save put the bag on
    /// the shelf, and only then is there a bag: three taps from the title screen.
    @MainActor
    func testATapOpensTheCoffeePageAndAddToShelfPutsABagOnTheShelf() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: ["-CupmarkUITestCataloguePick", "ok"])
        let card = app.buttons.matching(identifier: "home-new-today-card").element(boundBy: 0)
        XCTAssertTrue(card.waitForExistence(timeout: 30), "the cards did not appear")
        XCTAssertTrue(UITestKit.scrollUntilHittable(card, in: app), "the first card is out of reach")
        XCTAssertFalse(app.buttons.matching(NSPredicate(format: "identifier == 'home-bag-tile' AND label CONTAINS %@", firstCoffee)).firstMatch.exists, "no bag before Add to shelf")
        card.tap()

        let name = element("catalogue-coffee-page-name", in: app)
        XCTAssertTrue(name.waitForExistence(timeout: 15), "the coffee page did not open")
        XCTAssertTrue(name.label.hasPrefix(firstCoffee), "the page shows the coffee: \(name.label)")
        // The roaster's own words (M7-T119), read when the page opens, named and credited.
        let words = element("catalogue-coffee-page-description", in: app)
        XCTAssertTrue(UITestKit.scrollUntilHittable(words, in: app), "no text from the roaster")
        XCTAssertTrue(words.label.hasPrefix("A made-up lot"), "VoiceOver reads the text: \(words.label)")
        // M7-T141: no header of its own ("From the roaster" is gone), and the text sits inside the first card, under the
        // name. M7-T135: the credit follows it in brackets, a link in the same paragraph (no separate credit row).
        XCTAssertFalse(element("catalogue-coffee-page-description-header", in: app).exists, "no header over the roaster's text")
        XCTAssertFalse(app.staticTexts["From the roaster: \(firstRoaster)"].exists, "no header over the roaster's text")
        XCTAssertLessThan(name.frame.maxY, words.frame.minY, "the text is under the name")
        let firstCard = app.cells.containing(NSPredicate(format: "identifier == 'catalogue-coffee-page-name'")).firstMatch
        if firstCard.exists {
            XCTAssertTrue(firstCard.frame.contains(words.frame), "the text is inside the first card, the one with the name")
        }
        let firstFact = element("catalogue-coffee-page-origin", in: app)
        if firstFact.exists {
            XCTAssertLessThan(words.frame.maxY, firstFact.frame.minY, "the text is above the facts")
        }
        XCTAssertTrue(words.label.hasSuffix("(Data by coffeeDB)"), "the credit follows the text in brackets: \(words.label)")
        XCTAssertTrue(words.links["Data by coffeeDB"].exists || app.links["Data by coffeeDB"].exists, "the credit is a link")
        XCTAssertFalse(element("catalogue-coffee-page-credit", in: app).exists, "the credit is not a second row")
        XCTAssertFalse(app.textFields.firstMatch.exists, "nothing is typed")
        let add = app.buttons["catalogue-coffee-page-add"]
        XCTAssertTrue(UITestKit.scrollUntilHittable(add, in: app), "Add to shelf at the end of the page")
        add.tap()

        let save = app.buttons["catalogue-confirm-save"]
        XCTAssertTrue(save.waitForExistence(timeout: 15), "the pick flow's confirm screen did not open")
        XCTAssertTrue(save.isHittable || UITestKit.scrollUntilHittable(save, in: app), "the save button is reachable")
        save.tap()

        XCTAssertTrue(element("home-new-today-header", in: app).waitForExistence(timeout: 30), "back on the title screen")
        let bag = app.buttons.matching(NSPredicate(format: "identifier == 'home-bag-tile' AND label CONTAINS %@", firstCoffee)).firstMatch
        XCTAssertTrue(bag.waitForExistence(timeout: 15), "the bag is on the shelf")
        XCTAssertEqual(app.buttons.matching(identifier: "home-new-today-card").count, 3, "the cards stay: the day's answer is held")
    }

    /// With the lookup off the server answers 503: after the tries the place shows the calm line (M14-T78), never nothing,
    /// no card, and the rest of the screen is as it was.
    @MainActor
    func testACalmLineStandsInPlaceWhileTheLookupIsOff() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: ["-CupmarkUITestCataloguePick", "off", "-CupmarkUITestFastHighlightRetries"])
        let community = app.buttons["home-explore-community"]
        XCTAssertTrue(UITestKit.scrollUntilHittable(community, in: app), "Community is shown")
        XCTAssertTrue(element("home-new-today-header", in: app).waitForExistence(timeout: 10), "the head stays")
        let waiting = element("home-new-today-waiting", in: app)
        XCTAssertTrue(waiting.waitForExistence(timeout: 15), "the calm line after the tries")
        XCTAssertEqual(waiting.label, "Highlights will appear shortly")
        XCTAssertEqual(app.buttons.matching(identifier: "home-new-today-card").count, 0)
    }

    /// The first load fails and the second succeeds (M14-T78): the calm place is replaced by the three bags, and Community
    /// below does not move.
    @MainActor
    func testARetryReplacesThePlaceholderWithTheBagsWithoutAJump() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: [
            "-CupmarkUITestCataloguePick", "ok", "-CupmarkUITestDailyFailFirst", "1", "-CupmarkUITestFastHighlightRetries",
        ])
        let header = element("home-new-today-header", in: app)
        XCTAssertTrue(header.waitForExistence(timeout: 30), "the head is there from the start")
        let community = element("home-community-header", in: app)
        XCTAssertTrue(UITestKit.scrollToMiddle(community, in: app), "Community")
        let before = community.frame
        let cards = app.buttons.matching(identifier: "home-new-today-card")
        XCTAssertTrue(cards.firstMatch.waitForExistence(timeout: 20), "the second try's bags did not replace the placeholder")
        XCTAssertEqual(cards.count, 3)
        XCTAssertFalse(element("home-new-today-skeleton", in: app).exists)
        XCTAssertFalse(element("home-new-today-waiting", in: app).exists)
        // Positive sign: the frame of Community stands still (the bags' reveal is over), then it is compared.
        XCTAssertEqual(UITestKit.settledFrame(of: community).minY, before.minY, accuracy: 0.5, "Community moved when the bags came")
    }

    /// A warm start (M14-T78): the list of the last start is shown although every request now fails.
    @MainActor
    func testTheKeptListShowsAtOnceOnTheNextStartEvenWhenTheServerFails() throws {
        let first = UITestKit.launch(screen: "shelf", extraArguments: ["-CupmarkUITestCataloguePick", "ok", "-CupmarkUITestHighlightKeeper", "fresh"])
        XCTAssertTrue(first.buttons.matching(identifier: "home-new-today-card").firstMatch.waitForExistence(timeout: 30), "the first start shows the bags")
        first.terminate()

        let second = UITestKit.launch(screen: "shelf", extraArguments: [
            "-CupmarkUITestCataloguePick", "ok", "-CupmarkUITestDailyFailFirst", "99", "-CupmarkUITestHighlightKeeper", "keep",
            "-CupmarkUITestFastHighlightRetries", UITestKit.trafficArgument,
        ])
        let cards = second.buttons.matching(identifier: "home-new-today-card")
        XCTAssertTrue(cards.firstMatch.waitForExistence(timeout: 30), "the kept list did not show")
        // Past every try: the first and its three retries (`NewTodayModel.retryDelays`) are all answered (with a failure), by
        // the stub's own count. Then the list is still there, and no calm line.
        XCTAssertTrue(UITestKit.waitForStubAnswers(paths: ["/catalogue_daily": 4], in: second, timeout: 15), "the tries were not all answered")
        XCTAssertEqual(cards.count, 3)
        XCTAssertFalse(element("home-new-today-waiting", in: second).exists)
    }
}
