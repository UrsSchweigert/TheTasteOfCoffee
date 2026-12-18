import XCTest

/// The community tags under the title screen's bags (ADR 0098) with the fixed fake client:
/// `-CupmarkUITestShelfCommunity <mode>` fixes `GET /shelf_community` (the two fixture beans), `-CupmarkUITestCommunity`
/// the full read behind the panel's "Details", `-CupmarkUITestEntitlement` the entitlement. Nothing is typed (invariant 1).
final class CommunityTagUITests: XCTestCase {
    private let entitlementArgument = "-CupmarkUITestEntitlement"
    private let shelfCommunityArgument = "-CupmarkUITestShelfCommunity"
    private let communityArgument = "-CupmarkUITestCommunity"

    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    @MainActor
    private func element(_ identifier: String, in app: XCUIApplication) -> XCUIElement {
        UITestKit.element(identifier, in: app)
    }

    @MainActor
    private func tags(_ app: XCUIApplication) -> XCUIElementQuery {
        app.descendants(matching: .any).matching(identifier: "home-community-tag")
    }

    /// A paid person: the first bag's tag reads "4.2 (23)", a tap unfolds the panel in place (no screen is pushed), a
    /// second tap folds it, and the bag with too few raters says so in words with no number.
    @MainActor
    func testAPaidTagUnfoldsAndFoldsThePanelInPlace() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: [entitlementArgument, "subscribed", shelfCommunityArgument, "paid", communityArgument, "full"])
        let tag = tags(app).firstMatch
        XCTAssertTrue(tag.waitForExistence(timeout: 30), "no community tag under the first bag")
        XCTAssertTrue(tag.label.hasPrefix("Community for "), tag.label)
        XCTAssertTrue(tag.label.hasSuffix("4.2 of 5, from 23 raters"), tag.label)
        XCTAssertEqual(tag.value as? String, "Collapsed")
        XCTAssertGreaterThanOrEqual(tag.frame.height, 44, "a tappable tag is at least 44 points high")
        XCTAssertGreaterThanOrEqual(tag.frame.width, 44)

        // The second bag has too few raters: its slot stays empty, nothing visible and nothing spoken (owner, 2026-12-18).
        let anyTag = app.descendants(matching: .any).matching(NSPredicate(format: "identifier BEGINSWITH %@", "home-community-tag"))
        XCTAssertEqual(anyTag.count, 1, "only the bag with numbers has a tag")
        XCTAssertFalse(element("home-community-tag-not-enough", in: app).exists)
        let spoken = app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS[c] %@", "not enough raters"))
        XCTAssertEqual(spoken.count, 0, "nothing says 'not enough raters' on the title screen")

        XCTAssertFalse(element("home-community-panel", in: app).exists)
        tag.tap()
        let panel = element("home-community-panel", in: app)
        XCTAssertTrue(panel.waitForExistence(timeout: 10), "the panel did not unfold")
        XCTAssertEqual(tag.value as? String, "Expanded")
        XCTAssertTrue(element("shelf-scan", in: app).exists, "no screen was pushed: the title screen is still there")
        XCTAssertTrue(element("home-community-buy-again", in: app).exists, "no 'Would buy again'")
        XCTAssertTrue(element("home-community-details", in: app).exists, "no closed Details group")
        XCTAssertFalse(element("explore-bean-criterion", in: app).exists, "Details starts closed")

        tag.tap()
        XCTAssertTrue(UITestKit.waitUntilClosed(panel, behind: tag, timeout: 10), "a second tap did not fold the panel")
    }

    /// The open panel has its own Close button, at least 44 points, which folds it like a second tap on the tag.
    @MainActor
    func testTheCloseButtonFoldsThePanel() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: [entitlementArgument, "subscribed", shelfCommunityArgument, "paid", communityArgument, "full"])
        let tag = tags(app).firstMatch
        XCTAssertTrue(tag.waitForExistence(timeout: 30), "no community tag")
        tag.tap()
        let panel = element("home-community-panel", in: app)
        XCTAssertTrue(panel.waitForExistence(timeout: 10), "the panel did not unfold")
        let close = app.buttons["home-community-close"]
        XCTAssertTrue(close.waitForExistence(timeout: 10), "no Close button in the panel")
        XCTAssertEqual(close.label, "Close")
        XCTAssertGreaterThanOrEqual(close.frame.height, 44)
        XCTAssertGreaterThanOrEqual(close.frame.width, 44)
        close.tap()
        XCTAssertTrue(UITestKit.waitUntilClosed(panel, behind: tag, timeout: 10), "Close did not fold the panel")
        XCTAssertEqual(tag.value as? String, "Collapsed")
        XCTAssertTrue(element("shelf-scan", in: app).exists, "the title screen is still there")
    }

    /// "Details" is a closed group inside the panel; opened, it shows the criteria of the bean page.
    @MainActor
    func testTheDetailsGroupOpensInsideThePanel() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: [entitlementArgument, "subscribed", shelfCommunityArgument, "paid", communityArgument, "full"])
        let tag = tags(app).firstMatch
        XCTAssertTrue(tag.waitForExistence(timeout: 30), "no community tag")
        tag.tap()
        let details = app.buttons["home-community-details"]
        XCTAssertTrue(UITestKit.scrollUntilHittable(details, in: app), "no Details group")
        details.tap()
        XCTAssertTrue(element("explore-bean-criterion", in: app).waitForExistence(timeout: 15), "Details shows no criteria")
    }

    /// A free person who rated the first bag sees its give-to-get overall on the tag, the short panel with the locked
    /// outline and "View plans", and "Rate it to see" under the bag they did not rate.
    @MainActor
    func testAFreeTagShowsTheOverallAndTheUpgradeEntry() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: [entitlementArgument, "free", shelfCommunityArgument, "free"])
        let tag = tags(app).firstMatch
        XCTAssertTrue(tag.waitForExistence(timeout: 30), "no tag under the rated bag")
        XCTAssertTrue(element("home-community-tag-locked", in: app).waitForExistence(timeout: 10), "no 'Rate it to see' under the unrated bag")
        tag.tap()
        XCTAssertTrue(element("home-community-panel", in: app).waitForExistence(timeout: 10), "the panel did not unfold")
        XCTAssertTrue(app.buttons["home-community-upgrade"].waitForExistence(timeout: 10), "no entry to the plans in the free panel")
        XCTAssertFalse(element("home-community-details", in: app).exists, "a free panel has no Details")
        XCTAssertFalse(element("home-community-buy-again", in: app).exists)
    }

    /// The bag's own tap still opens the bag screen while the tags are there, also with a panel open.
    @MainActor
    func testTheBagStillOpensWithTheTagsThere() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: [entitlementArgument, "subscribed", shelfCommunityArgument, "paid"])
        let tag = tags(app).firstMatch
        XCTAssertTrue(tag.waitForExistence(timeout: 30), "no community tag")
        tag.tap()
        XCTAssertTrue(element("home-community-panel", in: app).waitForExistence(timeout: 10))
        let tile = app.buttons.matching(identifier: "home-bag-tile").firstMatch
        XCTAssertTrue(tile.waitForExistence(timeout: 10))
        tile.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
        XCTAssertTrue(element("shelf-entry-brew", in: app).waitForExistence(timeout: 15), "the bag did not open")
    }

    /// Without an answer (offline, a failed read) the slots stay empty and the screen works as before.
    @MainActor
    func testAFailedReadLeavesEmptySlots() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: [entitlementArgument, "subscribed"])
        XCTAssertTrue(app.buttons.matching(identifier: "home-bag-tile").firstMatch.waitForExistence(timeout: 30), "no bag")
        XCTAssertEqual(tags(app).count, 0)
        XCTAssertFalse(element("home-community-tag-not-enough", in: app).exists)
        XCTAssertFalse(element("home-community-tag-locked", in: app).exists)
    }
}
