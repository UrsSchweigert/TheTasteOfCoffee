import XCTest

/// Explore and the bean page in both modes (ADR 0112 point 3; `-CupmarkUITestLawyerPreview on`): with all three sharing
/// answers the screens are as before; in local-only mode they ask nothing of the server and say so in one short note.
/// `-CupmarkUITestSharingAnswers all|none` gives the screen's store the answers. Nothing is typed (invariant 1).
final class LocalOnlyCommunityUITests: XCTestCase {
    private let build = ["-CupmarkUITestLawyerPreview", "on"]
    private let paid = ["-CupmarkUITestEntitlement", "subscribed", "-CupmarkUITestRankings", "ok", "-CupmarkUITestCommunity", "full"]

    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    @MainActor
    private func rows(_ app: XCUIApplication) -> XCUIElementQuery {
        app.descendants(matching: .any).matching(identifier: "explore-rank-row")
    }

    @MainActor
    func testExploreInCommunityModeShowsTheRankings() throws {
        let app = UITestKit.launch(screen: "explore", extraArguments: paid + build + ["-CupmarkUITestSharingAnswers", "all", UITestKit.trafficArgument])
        XCTAssertTrue(rows(app).firstMatch.waitForExistence(timeout: 30), "the ranking")
        XCTAssertFalse(UITestKit.element("explore-local-only", in: app).exists, "no note in community mode")
        XCTAssertTrue(UITestKit.waitForStubAnswers(paths: ["/rankings": 1], in: app))
    }

    @MainActor
    func testExploreInLocalOnlyModeShowsTheNoteAndAsksNothing() throws {
        let app = UITestKit.launch(screen: "explore", extraArguments: paid + build + ["-CupmarkUITestSharingAnswers", "none", UITestKit.trafficArgument])
        let note = UITestKit.element("explore-local-only", in: app)
        XCTAssertTrue(note.waitForExistence(timeout: 30), "the local-only note")
        XCTAssertEqual(note.label, "Community numbers need all three choices in Settings. Your coffees and ratings stay on your phone.")
        XCTAssertFalse(rows(app).firstMatch.exists, "no ranking")
        XCTAssertFalse(UITestKit.element("explore-min-raters", in: app).exists)
        XCTAssertTrue(UITestKit.waitForCalm { UITestKit.element("ui-test-stub-traffic", in: app).label }, "the stub's traffic did not come to rest")
        XCTAssertFalse(UITestKit.element("ui-test-stub-traffic", in: app).label.contains("/rankings"), "no ranking was asked for")
        XCTAssertFalse(app.textFields.firstMatch.exists, "nothing is typed")
    }

    @MainActor
    func testTheBeanPageInCommunityModeShowsTheNumbers() throws {
        let app = UITestKit.launch(screen: "explore", extraArguments: paid + build + ["-CupmarkUITestSharingAnswers", "all", "-CupmarkUITestExploreBean", "on", UITestKit.trafficArgument])
        XCTAssertTrue(UITestKit.element("explore-bean", in: app).waitForExistence(timeout: 30), "the bean page")
        XCTAssertTrue(UITestKit.waitForStubAnswers(paths: ["community": 1], in: app), "the community read")
        XCTAssertFalse(UITestKit.element("explore-bean-local-only", in: app).exists)
    }

    @MainActor
    func testTheBeanPageInLocalOnlyModeShowsTheNoteAndAsksNothing() throws {
        let app = UITestKit.launch(screen: "explore", extraArguments: paid + build + ["-CupmarkUITestSharingAnswers", "none", "-CupmarkUITestExploreBean", "on", UITestKit.trafficArgument])
        let note = UITestKit.element("explore-bean-local-only", in: app)
        XCTAssertTrue(note.waitForExistence(timeout: 30), "the local-only note on the bean page")
        XCTAssertTrue(UITestKit.waitForCalm { UITestKit.element("ui-test-stub-traffic", in: app).label }, "the stub's traffic did not come to rest")
        let label = UITestKit.element("ui-test-stub-traffic", in: app).label
        XCTAssertFalse(label.contains("community"), "no community read: \(label)")
        XCTAssertFalse(label.contains("recipes/top"), "no top recipes read: \(label)")
    }
}
