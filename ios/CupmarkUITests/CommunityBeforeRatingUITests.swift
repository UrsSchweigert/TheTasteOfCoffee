import XCTest

/// The community numbers before the user has rated (M4-T24, ADR 0046 point 3), with the fixed fake client:
/// `-CupmarkUITestCommunity <mode>` fixes the answer of `GET /beans/{bean_id}/community` (the fixture's second bag,
/// which has no brews, is on a bean that is not verified) and `-CupmarkUITestEntitlement <state>` the entitlement.
/// `CommunityBeforeRatingTests` checks every state; this checks the bag screen and both confirm screens show them.
/// Nothing is typed (invariant 1).
final class CommunityBeforeRatingUITests: XCTestCase {
    private let entitlementArgument = "-CupmarkUITestEntitlement"
    private let communityArgument = "-CupmarkUITestCommunity"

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

    /// Opens the bag of the shelf that has no rated brew (its screen has no summary row).
    @MainActor
    private func openBagWithoutBrews(_ app: XCUIApplication) -> Bool {
        guard UITestKit.expandBags(in: app) else {
            return false
        }
        let rows = app.buttons.matching(identifier: "shelf-entry-row")
        guard rows.firstMatch.waitForExistence(timeout: 30) else {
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
            // Give the screen a moment: the summary row is there at once for a bag with rated brews.
            if !element("coffee-summary", in: app).waitForExistence(timeout: 2) {
                return true
            }
            app.navigationBars.buttons.firstMatch.tap()
            guard rows.firstMatch.waitForExistence(timeout: 10) else {
                return false
            }
        }
        return false
    }

    // MARK: - The bag screen

    /// An entitled user sees the bean's overall at the top of a bag without any brew, at once, and in "My brews of
    /// this coffee" one community row per criterion with the number of raters and "Not verified".
    @MainActor
    func testAnEntitledUserSeesTheCommunityOnABagWithoutBrews() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: [entitlementArgument, "subscribed", communityArgument, "full"])
        XCTAssertTrue(openBagWithoutBrews(app), "the bag without brews did not open")
        let overall = element("bag-community-overall", in: app)
        if !overall.waitForExistence(timeout: 15) {
            attachTree(app, "missing: the community overall at the top")
        }
        XCTAssertTrue(overall.exists, "no community overall at the top of the bag")
        XCTAssertEqual(overall.label, "Community average 3.7 of 5, from 12 raters, not verified")

        XCTAssertTrue(UITestKit.expandFormSection("form-averages", in: app), "My brews of this coffee did not open")
        XCTAssertTrue(element("coffee-averages-empty", in: app).exists, "the bag's own empty state is still said")
        let rows = app.descendants(matching: .any).matching(identifier: "community-average-row")
        XCTAssertTrue(rows.firstMatch.waitForExistence(timeout: 10), "no community rows")
        XCTAssertNotNil(
            (rows.firstMatch.value as? String)?.range(of: #"^Community average \d(\.\d)? of 5, from 12 raters$"#, options: .regularExpression),
            "a community row reads '\(rows.firstMatch.value as? String ?? "")'"
        )
        XCTAssertTrue(element("community-not-verified", in: app).exists, "the unverified bean is not labelled")
        XCTAssertFalse(element("coffee-averages-community-upgrade", in: app).exists, "an entitled user sees no locked line")
    }

    /// A free user who has not rated the bean (the server answers 403) sees no number and the give-to-get teaser,
    /// which opens the paywall on this screen.
    @MainActor
    func testAFreeUserSeesTheTeaserOnABagWithoutBrews() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: [entitlementArgument, "free", communityArgument, "forbidden"])
        XCTAssertTrue(openBagWithoutBrews(app), "the bag without brews did not open")
        XCTAssertTrue(UITestKit.expandFormSection("form-averages", in: app), "My brews of this coffee did not open")
        let teaser = app.buttons["coffee-averages-community-upgrade"]
        if !teaser.waitForExistence(timeout: 15) {
            attachTree(app, "missing: the teaser")
        }
        XCTAssertTrue(teaser.exists, "no teaser for a free user")
        XCTAssertTrue(teaser.label.contains("Rate a brew of this coffee"), "the teaser reads '\(teaser.label)'")
        XCTAssertFalse(element("bag-community-overall", in: app).exists, "a number for a refused read")
        XCTAssertEqual(app.descendants(matching: .any).matching(identifier: "community-average-row").count, 0)
    }

    /// A bean under the minimum of raters says so on a bag without brews, and shows no number.
    @MainActor
    func testABeanUnderTheMinimumOfRatersSaysNotEnoughOnABagWithoutBrews() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: [entitlementArgument, "trial", communityArgument, "not-enough"])
        XCTAssertTrue(openBagWithoutBrews(app), "the bag without brews did not open")
        XCTAssertTrue(UITestKit.expandFormSection("form-averages", in: app), "My brews of this coffee did not open")
        let sentence = element("coffee-averages-community-not-enough", in: app)
        XCTAssertTrue(sentence.waitForExistence(timeout: 15), "no 'not enough ratings' line")
        XCTAssertEqual(sentence.label, "Not enough raters yet")
        XCTAssertFalse(element("bag-community-overall", in: app).exists)
    }

    // MARK: - The confirm screens

    /// A coffee the catalogue has: an entitled user sees its overall and raters before the bag is on the shelf.
    @MainActor
    func testTheConfirmScreenOfAKnownCoffeeShowsTheOverallToAnEntitledUser() throws {
        let app = UITestKit.launch(screen: "lookup-result", extraArguments: [entitlementArgument, "subscribed", communityArgument, "full"])
        XCTAssertTrue(app.buttons["shelf-entry-save"].waitForExistence(timeout: 30), "the confirm screen did not appear")
        let overall = element("confirm-community-overall", in: app)
        XCTAssertTrue(UITestKit.scrollToMiddle(overall, in: app), "no community overall on the confirm screen")
        XCTAssertEqual(overall.label, "Community average 3.7 of 5, from 12 raters")
        XCTAssertFalse(element("community-not-verified", in: app).exists, "a verified coffee is labelled")
    }

    /// A free user who has not rated the coffee sees the teaser as plain text: adding a bag is logging, no paywall.
    @MainActor
    func testTheConfirmScreenShowsAFreeUserThePlainTeaser() throws {
        let app = UITestKit.launch(screen: "lookup-result", extraArguments: [entitlementArgument, "free", communityArgument, "forbidden"])
        XCTAssertTrue(app.buttons["shelf-entry-save"].waitForExistence(timeout: 30), "the confirm screen did not appear")
        let teaser = element("confirm-community-teaser", in: app)
        XCTAssertTrue(UITestKit.scrollToMiddle(teaser, in: app), "no teaser on the confirm screen")
        XCTAssertFalse(app.buttons["confirm-community-teaser"].exists, "the teaser is a button to the paywall")
        XCTAssertFalse(element("confirm-community-overall", in: app).exists)
    }

    /// Fewer raters than the minimum: "not enough ratings yet".
    @MainActor
    func testTheConfirmScreenSaysNotEnoughRatingsUnderTheMinimumOfRaters() throws {
        let app = UITestKit.launch(screen: "lookup-result", extraArguments: [entitlementArgument, "subscribed", communityArgument, "not-enough"])
        XCTAssertTrue(app.buttons["shelf-entry-save"].waitForExistence(timeout: 30), "the confirm screen did not appear")
        XCTAssertTrue(UITestKit.scrollToMiddle(element("confirm-community-not-enough", in: app), in: app), "no 'not enough ratings' line")
    }

    /// A body one rater under the minimum (an old cached or stubbed answer) shows the sentence and no number; at the
    /// minimum the numbers show.
    @MainActor
    func testTheConfirmScreenIsEmptyOneRaterUnderTheMinimumAndShowsNumbersAtIt() throws {
        let below = UITestKit.launch(screen: "lookup-result", extraArguments: [entitlementArgument, "subscribed", communityArgument, "below-minimum"])
        XCTAssertTrue(below.buttons["shelf-entry-save"].waitForExistence(timeout: 30), "the confirm screen did not appear")
        XCTAssertTrue(UITestKit.scrollToMiddle(element("confirm-community-not-enough", in: below), in: below), "no 'not enough ratings' line")
        XCTAssertFalse(element("confirm-community-overall", in: below).exists, "a number under the minimum")
        below.terminate()

        let enough = UITestKit.launch(screen: "lookup-result", extraArguments: [entitlementArgument, "subscribed", communityArgument, "at-minimum"])
        XCTAssertTrue(enough.buttons["shelf-entry-save"].waitForExistence(timeout: 30), "the confirm screen did not appear")
        XCTAssertTrue(UITestKit.scrollToMiddle(element("confirm-community-overall", in: enough), in: enough), "no number at the minimum")
        XCTAssertFalse(element("confirm-community-not-enough", in: enough).exists)
    }

    /// An Open Food Facts hit is not in the catalogue yet: "not enough ratings yet" for an entitled user, without a
    /// request (the stub answers no community for it).
    @MainActor
    func testTheOpenFoodFactsConfirmScreenSaysNotEnoughRatings() throws {
        let app = UITestKit.launch(screen: "lookup-result", extraArguments: ["-CupmarkUITestOpenFoodFactsHit", entitlementArgument, "trial"])
        XCTAssertTrue(app.buttons["lookup-confirm"].waitForExistence(timeout: 30), "the confirm screen did not appear")
        XCTAssertTrue(UITestKit.scrollToMiddle(element("confirm-community-not-enough", in: app), in: app, band: 0.12...0.7), "no 'not enough ratings' line")
    }

    /// Offline (the stub's 503): no community section at all, the confirm screen works as before.
    @MainActor
    func testTheConfirmScreenShowsNothingOffline() throws {
        let app = UITestKit.launch(screen: "lookup-result", extraArguments: [entitlementArgument, "subscribed", UITestKit.trafficArgument])
        XCTAssertTrue(app.buttons["shelf-entry-save"].waitForExistence(timeout: 30), "the confirm screen did not appear")
        // Positive sign: the community read (503 here) is answered.
        XCTAssertTrue(UITestKit.waitForStubAnswers(paths: ["community": 1], in: app), "the community read was not answered")
        UITestKit.scrollToEnd(app)
        for identifier in ["confirm-community-overall", "confirm-community-not-enough", "confirm-community-teaser"] {
            XCTAssertFalse(element(identifier, in: app).exists, "\(identifier) shows offline")
        }
    }
}
