import XCTest

/// Explore (M4-T25, docs/04 F4) with the fixed fake client: `-CupmarkUITestRankings <mode>` fixes `GET /rankings` (the
/// two fixture beans and one the catalogue cannot read, in that order) and the fixture beans' `GET /beans/{id}`;
/// `-CupmarkUITestCommunity <mode>` fixes `GET /beans/{id}/community`; `-CupmarkUITestEntitlement <state>` the
/// entitlement. `ExploreModelTests` checks every state; this checks the screens show them. Nothing is typed
/// (invariant 1).
final class ExploreUITests: XCTestCase {
    private let entitlementArgument = "-CupmarkUITestEntitlement"
    private let communityArgument = "-CupmarkUITestCommunity"
    private let rankingsArgument = "-CupmarkUITestRankings"

    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    @MainActor
    private func element(_ identifier: String, in app: XCUIApplication) -> XCUIElement {
        UITestKit.element(identifier, in: app)
    }

    @MainActor
    private func attachTree(_ app: XCUIApplication, _ name: String) {
        let attachment = XCTAttachment(string: app.debugDescription)
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }

    @MainActor
    private func rankRows(_ app: XCUIApplication) -> XCUIElementQuery {
        app.descendants(matching: .any).matching(identifier: "explore-rank-row")
    }

    /// An entitled user sees the ranking in the server's order, read as "Rank 1, <coffee>, overall 4.2 of 5", the one
    /// line about 3 raters, and a place opens the bean page with every part the server sent: the raters, the criteria,
    /// the notes, the buy-again share, the one intensity it returned and the method breakdown in its order.
    @MainActor
    func testAnEntitledUserSeesTheRankingAndTheBeanPage() throws {
        let app = UITestKit.launch(screen: "explore", extraArguments: [entitlementArgument, "subscribed", rankingsArgument, "ok", communityArgument, "full"])
        let rows = rankRows(app)
        if !rows.firstMatch.waitForExistence(timeout: 30) {
            attachTree(app, "missing: the ranking")
        }
        XCTAssertTrue(rows.firstMatch.exists, "no ranking")
        XCTAssertTrue(UITestKit.scrollUntilHittable(rows.element(boundBy: 0), in: app))
        let first = rows.element(boundBy: 0)
        // The names arrive after the ranking; wait for the first one.
        let named = NSPredicate(format: "label == %@", "Rank 1, Cupmark Test Blend, overall 4.2 of 5")
        expectation(for: named, evaluatedWith: first)
        waitForExpectations(timeout: 15)
        XCTAssertEqual(rows.count, 3)
        XCTAssertTrue(rows.element(boundBy: 1).label.hasPrefix("Rank 2, "), "the second place reads '\(rows.element(boundBy: 1).label)'")
        XCTAssertEqual(rows.element(boundBy: 2).label, "Rank 3, Coffee, overall 3.6 of 5", "a bean that could not be read has a plain name")
        XCTAssertFalse(element("explore-upgrade", in: app).exists, "an entitled user sees no locked state")
        XCTAssertTrue(UITestKit.scrollToMiddle(element("explore-min-raters", in: app), in: app), "no line about 3 raters")
        XCTAssertTrue(element("explore-min-raters", in: app).label.contains("Shown when at least 3 people rated."))

        XCTAssertTrue(UITestKit.scrollUntilHittable(first, in: app))
        first.tap()
        let overall = element("explore-bean-overall", in: app)
        XCTAssertTrue(overall.waitForExistence(timeout: 15), "the bean page did not open")
        XCTAssertEqual(overall.label, "Community average 3.7 of 5, from 12 raters")
        XCTAssertEqual(app.navigationBars.firstMatch.identifier, "Cupmark Test Blend")
        let criteria = app.descendants(matching: .any).matching(identifier: "explore-bean-criterion")
        XCTAssertTrue(criteria.firstMatch.waitForExistence(timeout: 10), "no criteria")
        XCTAssertNotNil(
            (criteria.firstMatch.value as? String)?.range(of: #"^\d\.\d of 5, spread 0\.6$"#, options: .regularExpression),
            "a criterion reads '\(criteria.firstMatch.value as? String ?? "")'"
        )
        for identifier in ["explore-bean-notes", "explore-bean-buy-again", "explore-bean-intensity"] {
            XCTAssertTrue(UITestKit.scrollToMiddle(element(identifier, in: app), in: app), "\(identifier) is missing")
        }
        XCTAssertTrue(element("explore-bean-buy-again", in: app).label.contains("62"), "buy-again reads '\(element("explore-bean-buy-again", in: app).label)'")
        XCTAssertEqual(app.descendants(matching: .any).matching(identifier: "explore-bean-intensity").count, 1, "only the intensity the server returned")
        let methods = app.descendants(matching: .any).matching(identifier: "explore-bean-method")
        XCTAssertTrue(UITestKit.scrollToMiddle(methods.firstMatch, in: app), "no method breakdown")
        XCTAssertEqual(methods.count, 2)
        XCTAssertEqual(methods.element(boundBy: 0).value as? String, "3.9 of 5", "the server's order, best first")
        XCTAssertTrue(UITestKit.scrollToMiddle(element("explore-min-raters", in: app), in: app), "no line about 3 raters on the bean page")
    }

    /// A free user sees the locked state with the paywall entry and no ranking, and can open a coffee they rated for
    /// its give-to-get overall, with the paywall entry under it.
    @MainActor
    func testAFreeUserSeesTheLockedStateAndTheGiveToGetOverall() throws {
        let app = UITestKit.launch(screen: "explore", extraArguments: [entitlementArgument, "free", rankingsArgument, "ok", communityArgument, "overall-only"])
        let upgrade = app.buttons["explore-upgrade"]
        if !upgrade.waitForExistence(timeout: 30) {
            attachTree(app, "missing: the locked state")
        }
        XCTAssertTrue(upgrade.exists, "no locked state with the paywall entry")
        XCTAssertEqual(rankRows(app).count, 0, "a free user sees a ranking")
        XCTAssertFalse(element("explore-facet", in: app).exists, "a free user sees the facet picker")

        let coffee = app.buttons.matching(identifier: "explore-coffee").firstMatch
        XCTAssertTrue(coffee.waitForExistence(timeout: 10), "no coffee of the shelf")
        XCTAssertTrue(UITestKit.scrollUntilHittable(coffee, in: app))
        coffee.tap()
        let overall = element("explore-bean-overall", in: app)
        XCTAssertTrue(overall.waitForExistence(timeout: 15), "no give-to-get overall")
        XCTAssertTrue(overall.label.hasPrefix("Community average 3.7 of 5, from 12 raters"), "the overall reads '\(overall.label)'")
        XCTAssertTrue(app.buttons["explore-bean-upgrade"].waitForExistence(timeout: 10), "no paywall entry under the overall")
        XCTAssertFalse(element("explore-bean-criterion", in: app).exists, "a free user sees a criterion")
        XCTAssertFalse(element("explore-recipes-method", in: app).exists, "a free user sees the recipe section")
        XCTAssertFalse(element("explore-recipe-reference-ratio", in: app).exists, "a free user sees a reference range")
    }

    /// A free user who has not rated the coffee (403) sees the locked bean page, no number.
    @MainActor
    func testAFreeUserWhoDidNotRateTheCoffeeSeesTheLockedBeanPage() throws {
        let app = UITestKit.launch(screen: "explore", extraArguments: [entitlementArgument, "free", communityArgument, "forbidden"])
        let coffee = app.buttons.matching(identifier: "explore-coffee").firstMatch
        XCTAssertTrue(coffee.waitForExistence(timeout: 30), "no coffee of the shelf")
        XCTAssertTrue(UITestKit.scrollUntilHittable(coffee, in: app))
        coffee.tap()
        XCTAssertTrue(app.buttons["explore-bean-locked"].waitForExistence(timeout: 15), "no locked bean page")
        XCTAssertFalse(element("explore-bean-overall", in: app).exists)
    }

    /// A facet waits for its value, then the ranking for that value shows; the values are the vocabulary's.
    @MainActor
    func testAFacetAsksForItsValueThenShowsTheRanking() throws {
        let app = UITestKit.launch(screen: "explore", extraArguments: [entitlementArgument, "trial", rankingsArgument, "ok"])
        XCTAssertTrue(rankRows(app).firstMatch.waitForExistence(timeout: 30), "no ranking of all coffees")
        let facet = app.buttons["explore-facet"]
        XCTAssertTrue(UITestKit.scrollUntilHittable(facet, in: app), "no facet picker")
        facet.tap()
        let process = app.buttons["Process"]
        XCTAssertTrue(process.waitForExistence(timeout: 10), "the facet menu did not open")
        process.tap()
        XCTAssertTrue(element("explore-pick-value", in: app).waitForExistence(timeout: 10), "no 'pick a value'")
        XCTAssertEqual(rankRows(app).count, 0)

        let value = app.buttons["explore-value-process"]
        XCTAssertTrue(UITestKit.scrollUntilHittable(value, in: app), "no value picker")
        value.tap()
        let washed = app.buttons["Washed"]
        XCTAssertTrue(washed.waitForExistence(timeout: 10), "the value menu did not open")
        washed.tap()
        XCTAssertTrue(rankRows(app).firstMatch.waitForExistence(timeout: 15), "no ranking for the value")
    }

    /// The server's empty and too-old rankings say so, with no place.
    @MainActor
    func testAnEmptyAndATooOldRankingSaySo() throws {
        var app = UITestKit.launch(screen: "explore", extraArguments: [entitlementArgument, "subscribed", rankingsArgument, "empty"])
        XCTAssertTrue(element("explore-rankings-empty", in: app).waitForExistence(timeout: 30), "no 'nothing ranks yet'")
        app.terminate()
        app = UITestKit.launch(screen: "explore", extraArguments: [entitlementArgument, "subscribed", rankingsArgument, "not-available"])
        XCTAssertTrue(element("explore-not-available", in: app).waitForExistence(timeout: 30), "no 'not available'")
        XCTAssertEqual(rankRows(app).count, 0)
    }

    /// The recipe section (M4-T26): for the best method of the breakdown (espresso in the fixture) the community's ratio
    /// and the reference's ratio are two rows with their own labels; picking V60, whose top recipes have no number,
    /// leaves the reference rows only. A free user's page has no recipe section.
    @MainActor
    func testTheRecipeSectionShowsCommunityAndReferenceApart() throws {
        let app = UITestKit.launch(screen: "explore", extraArguments: [entitlementArgument, "subscribed", communityArgument, "full"])
        let coffee = app.buttons.matching(identifier: "explore-coffee").firstMatch
        XCTAssertTrue(coffee.waitForExistence(timeout: 30), "no coffee of the shelf")
        XCTAssertTrue(UITestKit.scrollUntilHittable(coffee, in: app))
        coffee.tap()
        XCTAssertTrue(element("explore-bean-overall", in: app).waitForExistence(timeout: 15), "the bean page did not open")

        let community = element("explore-recipe-community-ratio", in: app)
        XCTAssertTrue(UITestKit.scrollToMiddle(element("explore-recipes-method", in: app), in: app), "no recipe section")
        if !community.waitForExistence(timeout: 15) {
            attachTree(app, "missing: the community ratio")
        }
        XCTAssertTrue(UITestKit.scrollToMiddle(community, in: app), "no community ratio")
        XCTAssertEqual(community.label, "Ratio, Community, top quarter")
        XCTAssertEqual(community.value as? String, "2.0 to 2.5")
        let reference = element("explore-recipe-reference-ratio", in: app)
        XCTAssertTrue(UITestKit.scrollToMiddle(reference, in: app), "no reference ratio")
        XCTAssertEqual(reference.label, "Ratio, Reference")
        XCTAssertTrue(element("explore-recipe-community-temperature", in: app).exists, "no community temperature")
        XCTAssertFalse(element("explore-recipe-community-grind", in: app).exists, "a part the server did not return")

        let picker = app.buttons["explore-recipes-method"]
        XCTAssertTrue(UITestKit.scrollUntilHittable(picker, in: app), "no method picker")
        picker.tap()
        let v60 = app.buttons["V60"]
        XCTAssertTrue(v60.waitForExistence(timeout: 10), "the method menu did not open")
        v60.tap()
        XCTAssertTrue(UITestKit.scrollToMiddle(element("explore-recipe-reference-ratio", in: app), in: app), "no reference ratio for V60")
        // Positive sign: the V60 reference ratio is shown (above); the community ratio of espresso is then not.
        XCTAssertFalse(element("explore-recipe-community-ratio", in: app).exists, "the community ratio of another method is still shown")
        XCTAssertTrue(UITestKit.scrollToMiddle(element("explore-recipes-footer", in: app), in: app), "no line on the two kinds of range")
    }

    /// The title screen's Explore row opens Explore (M7-T85: the row left Settings).
    @MainActor
    func testTheTitleScreenRowOpensExplore() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: [entitlementArgument, "subscribed", rankingsArgument, "ok"])
        let row = app.buttons["home-explore-community"]
        // The row is in the Community section, below the Highlight, which keeps its place (a placeholder or a calm line)
        // while it loads (M14-T78): on a 874 pt window the row starts below the window, where the list does not build it.
        // Wait for the section's header, then scroll the row into reach.
        XCTAssertTrue(UITestKit.element("home-community-header", in: app).waitForExistence(timeout: 30), "no Community section on the title screen")
        XCTAssertTrue(UITestKit.scrollUntilHittable(row, in: app), "no Explore row on the title screen")
        row.tap()
        XCTAssertTrue(rankRows(app).firstMatch.waitForExistence(timeout: 15), "Explore did not open")
    }
}
