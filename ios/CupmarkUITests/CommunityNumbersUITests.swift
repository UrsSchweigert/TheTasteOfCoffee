import XCTest

/// The community numbers next to the user's own (M4-T23, ADR 0046). The app is started with a fixed fake client:
/// `-CupmarkUITestCommunity <mode>` makes the stub answer `GET /beans/{bean_id}/community` with a fixed body, and
/// `-CupmarkUITestEntitlement <state>` fixes the entitlement. No server, no network. The unit tests
/// (`CommunityNumbersTests`) check every state of the answer; this checks the screens show them and that the paywall
/// never opens from the rating straight after a brew.
final class CommunityNumbersUITests: XCTestCase {
    private let entitlementArgument = "-CupmarkUITestEntitlement"
    private let communityArgument = "-CupmarkUITestCommunity"

    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    @MainActor
    private func element(_ identifier: String, in app: XCUIApplication) -> XCUIElement {
        UITestKit.element(identifier, in: app)
    }

    /// Opens the first bag of the shelf that has rated brews, scrolls to the averages (a tap on the summary row) and
    /// opens their "Details" group, where the bars are (M2-T182).
    @MainActor
    private func openBagWithAverages(_ app: XCUIApplication) -> Bool {
        guard UITestKit.expandBags(in: app) else {
            return false
        }
        let rows = app.buttons.matching(identifier: "shelf-entry-row")
        guard rows.firstMatch.waitForExistence(timeout: 30), UITestKit.scrollShelfRowIntoReach(rows.element(boundBy: 1), in: app) else {
            return false
        }
        for index in 0..<rows.count {
            guard UITestKit.scrollShelfRowIntoReach(rows.element(boundBy: index), in: app) else {
                return false
            }
            rows.element(boundBy: index).tap()
            guard element("shelf-entry-brew", in: app).waitForExistence(timeout: 10) else {
                return false
            }
            let summary = element("coffee-summary", in: app)
            if summary.exists {
                summary.tap()
                guard element("coffee-averages-count", in: app).waitForExistence(timeout: 10) else {
                    return false
                }
                // The bars are inside the nested "Details" group, closed at first (M2-T182).
                return UITestKit.expandFormSection("form-averages-details", in: app)
            }
            app.navigationBars.buttons.firstMatch.tap()
            guard rows.firstMatch.waitForExistence(timeout: 10) else {
                return false
            }
        }
        return false
    }

    @MainActor
    private func attachTree(_ app: XCUIApplication, _ name: String) {
        let attachment = XCTAttachment(string: app.debugDescription)
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }

    // MARK: - The bag's averages

    /// An entitled user sees the bean's number next to the bag's own on each row: "This bag" is the user's, and
    /// VoiceOver reads the community value as its own sentence.
    @MainActor
    func testAnEntitledUserSeesTheBeansNumbersNextToTheBagsOwn() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: [entitlementArgument, "subscribed", communityArgument, "full"])
        XCTAssertTrue(openBagWithAverages(app), "the bag with averages did not open")
        let withCommunity = app.descendants(matching: .any).matching(
            NSPredicate(format: "identifier == %@ AND value CONTAINS %@", "coffee-average-row", "Community average")
        )
        if !withCommunity.firstMatch.waitForExistence(timeout: 15) {
            attachTree(app, "missing: a row with the community value")
        }
        XCTAssertTrue(withCommunity.firstMatch.exists, "no averages row shows the community value")
        let value = withCommunity.firstMatch.value as? String ?? ""
        XCTAssertNotNil(
            value.range(of: #"^This bag, \d+(\.\d)? of 5, Community average \d+(\.\d)? of 5, from 12 raters$"#, options: .regularExpression),
            "the row reads '\(value)'"
        )
        XCTAssertFalse(element("coffee-averages-community-upgrade", in: app).exists, "an entitled user sees no locked line")
    }

    /// A free user who has not rated the bean (the server answers 403) sees the locked line, a button to the paywall
    /// on this screen, and no community number.
    @MainActor
    func testAFreeUserSeesTheLockedLineThatOpensThePaywallAndNoNumber() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: [entitlementArgument, "free", communityArgument, "forbidden"])
        XCTAssertTrue(openBagWithAverages(app), "the bag with averages did not open")
        let upgrade = app.buttons["coffee-averages-community-upgrade"]
        if !upgrade.waitForExistence(timeout: 15) {
            attachTree(app, "missing: the locked line")
        }
        XCTAssertTrue(upgrade.exists, "no locked line for a free user whose read was refused")
        let withCommunity = app.descendants(matching: .any).matching(NSPredicate(format: "identifier == %@ AND value CONTAINS %@", "coffee-average-row", "Community"))
        XCTAssertEqual(withCommunity.count, 0, "a number is shown for a refused read")
        XCTAssertTrue(UITestKit.scrollUntilHittable(upgrade, in: app), "the locked line is in reach")
        upgrade.tap()
        XCTAssertTrue(app.buttons["paywall-plan-annual"].waitForExistence(timeout: 10), "the locked line did not open the paywall")
    }

    /// A free user who rated the bean gets the overall only (give-to-get): one row has the community value, the
    /// overall, and the others have none.
    @MainActor
    func testAFreeUserWhoRatedTheBeanSeesTheOverallOnly() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: [entitlementArgument, "free", communityArgument, "overall-only"])
        XCTAssertTrue(openBagWithAverages(app), "the bag with averages did not open")
        let withCommunity = app.descendants(matching: .any).matching(
            NSPredicate(format: "identifier == %@ AND value CONTAINS %@", "coffee-average-row", "Community average")
        )
        // The overall is the last bar, below the diagram and the other bars (M2-T182): the list builds it once it is near.
        var reached = withCommunity.firstMatch.waitForExistence(timeout: 5)
        var seenWithCommunity = Set<String>()
        for _ in 0..<12 where !reached {
            for row in withCommunity.allElementsBoundByIndex where row.exists {
                seenWithCommunity.insert(row.label)
            }
            guard UITestKit.swipeUpIfPossible(app) else { break }
            reached = withCommunity.firstMatch.waitForExistence(timeout: 2)
        }
        XCTAssertTrue(reached, "the overall row has no community value")
        for row in withCommunity.allElementsBoundByIndex where row.exists {
            seenWithCommunity.insert(row.label)
        }
        XCTAssertEqual(seenWithCommunity, ["Overall"], "more than the overall shows a community value")
        XCTAssertEqual(withCommunity.count, 1, "more than the overall shows a community value")
        XCTAssertTrue((withCommunity.firstMatch.value as? String ?? "").contains("Community average 3.7 of 5, from 12 raters"))
    }

    /// A bean under the minimum of raters says so and shows no number.
    @MainActor
    func testABeanUnderTheMinimumOfRatersSaysNotEnoughRatingsYet() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: [entitlementArgument, "subscribed", communityArgument, "below-minimum"])
        XCTAssertTrue(openBagWithAverages(app), "the bag with averages did not open")
        let sentence = element("coffee-averages-community-not-enough", in: app)
        XCTAssertTrue(sentence.waitForExistence(timeout: 15), "no 'not enough ratings' line")
        XCTAssertEqual(sentence.label, "Not enough raters yet")
        XCTAssertFalse(sentence.label.contains(where: \.isNumber), "a count in the sentence")
        let withCommunity = app.descendants(matching: .any).matching(NSPredicate(format: "identifier == %@ AND value CONTAINS %@", "coffee-average-row", "Community"))
        XCTAssertEqual(withCommunity.count, 0, "a number is shown for a bean under the minimum of raters")
    }

    /// No answer from the server (the stub's 503, as offline): nothing community shows and the averages still do.
    @MainActor
    func testAFailedReadHidesTheCommunityValuesAndTheScreenStillWorks() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: [entitlementArgument, "subscribed"])
        XCTAssertTrue(openBagWithAverages(app), "the bag with averages did not open")
        XCTAssertTrue(element("coffee-average-row", in: app).waitForExistence(timeout: 10), "the user's own averages are missing")
        XCTAssertFalse(element("coffee-averages-community-not-enough", in: app).exists)
        XCTAssertFalse(element("coffee-averages-community-upgrade", in: app).exists)
        let withCommunity = app.descendants(matching: .any).matching(NSPredicate(format: "identifier == %@ AND value CONTAINS %@", "coffee-average-row", "Community"))
        XCTAssertEqual(withCommunity.count, 0)
    }

    // MARK: - The diagram (M2-T182)

    /// Above the threshold (the server returned the numbers of every criterion) the diagram has the community's
    /// shape: its value names the community numbers. Below it (not enough raters) it has the user's own only.
    @MainActor
    func testTheDiagramNamesTheCommunityNumbersOnlyAboveTheThreshold() throws {
        let above = UITestKit.launch(screen: "shelf", extraArguments: [entitlementArgument, "subscribed", communityArgument, "full"])
        XCTAssertTrue(openBagWithAverages(above), "the bag with averages did not open")
        let radar = element("criteria-radar", in: above)
        // The diagram stands under the action bar (M2-T198), above the group the helper opened.
        XCTAssertTrue(UITestKit.scrollBackUp(to: radar, in: above), "the diagram is not on the screen")
        let named = NSPredicate(format: "value CONTAINS %@", "Community")
        let arrives = XCTNSPredicateExpectation(predicate: named, object: radar)
        XCTAssertEqual(XCTWaiter().wait(for: [arrives], timeout: 15), .completed, "the diagram does not name the community: \(String(describing: radar.value))")
        let value = radar.value as? String ?? ""
        XCTAssertNotNil(value.range(of: #"Community [^;]+ \d+(\.\d)? of 5"#, options: .regularExpression), "the diagram reads '\(value)'")
        above.terminate()

        let below = UITestKit.launch(screen: "shelf", extraArguments: [entitlementArgument, "subscribed", communityArgument, "below-minimum"])
        XCTAssertTrue(openBagWithAverages(below), "the bag with averages did not open")
        XCTAssertTrue(element("coffee-averages-community-not-enough", in: below).waitForExistence(timeout: 15), "no 'not enough ratings' line")
        let ownOnly = element("criteria-radar", in: below)
        XCTAssertTrue(UITestKit.scrollBackUp(to: ownOnly, in: below), "the diagram is not on the screen")
        let ownValue = ownOnly.value as? String ?? ""
        XCTAssertFalse(ownValue.isEmpty, "the diagram has the user's own numbers")
        XCTAssertFalse(ownValue.contains("Community"), "a community number is read below the threshold: \(ownValue)")
    }

    // MARK: - The rating

    /// The ring of the community's value appears on a row of beans only after the user set that row, and is read with
    /// its own text, on the bean scale (M2-T140).
    @MainActor
    func testTheCommunityMarkerAppearsOnlyAfterTheScoreIsSet() throws {
        let app = UITestKit.launch(screen: "rating", extraArguments: [entitlementArgument, "subscribed", communityArgument, "full", UITestKit.trafficArgument])
        XCTAssertTrue(app.buttons["rating-save"].waitForExistence(timeout: 30), "rating did not appear")
        let row = app.descendants(matching: .any).matching(NSPredicate(format: "identifier BEGINSWITH %@", "rating-score-")).firstMatch
        XCTAssertTrue(row.waitForExistence(timeout: 10), "the rating has no row of beans")
        XCTAssertTrue(UITestKit.scrollToMiddle(row, in: app, band: 0.15...0.8), "the first row of beans did not scroll into view")
        let community = app.descendants(matching: .any).matching(NSPredicate(format: "identifier ENDSWITH %@", "-community"))
        // The read has arrived (positive sign: the stub answered it): the ring must still be absent because no score is set.
        XCTAssertTrue(UITestKit.waitForStubAnswers(paths: ["community": 1], in: app), "the community read was not answered")
        XCTAssertEqual(community.count, 0, "a community marker is shown before the score was set")

        var marker = community.firstMatch
        for _ in 0..<3 where !marker.exists {
            AccessibilityVoiceOverTests.tap(bean: 3, of: row)
            _ = marker.waitForExistence(timeout: 5)
            marker = community.firstMatch
        }
        if !marker.exists {
            attachTree(app, "missing: the community marker after a tap on a bean")
        }
        XCTAssertTrue(marker.exists, "no community marker after the score was set")
        XCTAssertNotNil(
            marker.label.range(of: #"^Community average \d+(\.\d)? of 5, from 12 raters$"#, options: .regularExpression),
            "the marker is read as '\(marker.label)'"
        )
        XCTAssertEqual(community.count, 1, "only the row that was set has a community marker")
    }

    /// Straight after a brew (the logging flow) a locked community value shows nothing: no line about a subscription,
    /// no button, no paywall.
    @MainActor
    func testALockedCommunityValueAfterABrewShowsNothing() throws {
        let app = UITestKit.launch(screen: "rating", extraArguments: [entitlementArgument, "free", communityArgument, "forbidden", UITestKit.trafficArgument])
        XCTAssertTrue(app.buttons["rating-save"].waitForExistence(timeout: 30), "rating did not appear")
        // The read has arrived (positive sign: the stub answered it, 403); the screen must stay without any community line.
        XCTAssertTrue(UITestKit.waitForStubAnswers(paths: ["community": 1], in: app), "the community read was not answered")
        XCTAssertFalse(element("rating-community-upgrade", in: app).exists, "a locked line in the logging flow")
        XCTAssertFalse(app.staticTexts.matching(NSPredicate(format: "label CONTAINS[c] %@", "subscri")).firstMatch.exists, "a subscription prompt in the logging flow")
        XCTAssertFalse(element("paywall", in: app).exists, "the paywall opened in the logging flow")
    }

    /// The rating opened from the brew list keeps the locked line as a button.
    @MainActor
    func testALockedCommunityValueOnTheRatingFromTheBrewListIsAButton() throws {
        let app = UITestKit.launch(screen: "rating-later", extraArguments: [entitlementArgument, "free", communityArgument, "forbidden"])
        XCTAssertTrue(app.buttons["rating-save"].waitForExistence(timeout: 30), "rating did not appear")
        let upgrade = app.buttons["rating-community-upgrade"]
        if !upgrade.waitForExistence(timeout: 15) {
            attachTree(app, "missing: the locked button on the rating from the brew list")
        }
        XCTAssertTrue(upgrade.exists, "no locked button on the rating from the brew list")
    }
}
