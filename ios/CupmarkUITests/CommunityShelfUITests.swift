import XCTest

/// The small shelf of the best community coffees in "Community" (M7-T127). The stub API answers the fixed ranking
/// (`-CupmarkUITestRankings`): two coffees that can be read and one that cannot. Nothing is typed (invariant 1).
final class CommunityShelfUITests: XCTestCase {
    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    @MainActor
    private func launch(entitlement: String, rankings: String) -> XCUIApplication {
        UITestKit.launch(screen: "shelf", extraArguments: ["-CupmarkUITestEntitlement", entitlement, "-CupmarkUITestRankings", rankings, UITestKit.trafficArgument])
    }

    @MainActor
    func testAnEntitledUserSeesTheShelfAboveTheRowAndATapOpensTheCoffee() throws {
        let app = launch(entitlement: "subscribed", rankings: "ok")
        let row = app.buttons["home-explore-community"]
        XCTAssertTrue(UITestKit.scrollUntilHittable(row, in: app), "the community row")
        let bags = app.buttons.matching(identifier: "home-community-bag")
        XCTAssertTrue(bags.firstMatch.waitForExistence(timeout: 20), "no shelf")
        XCTAssertTrue(UITestKit.scrollToMiddle(bags.firstMatch, in: app))
        XCTAssertEqual(bags.count, 2, "the coffee that cannot be read is left out")
        XCTAssertTrue(bags.firstMatch.label.contains("Cupmark Test Blend"), bags.firstMatch.label)
        XCTAssertTrue(bags.firstMatch.label.contains("4.2"), bags.firstMatch.label)
        XCTAssertGreaterThanOrEqual(bags.firstMatch.frame.height, 44)
        XCTAssertGreaterThanOrEqual(bags.firstMatch.frame.width, 44)
        XCTAssertLessThan(bags.firstMatch.frame.minY, row.frame.minY, "the shelf stands above the row")
        bags.firstMatch.tap()
        XCTAssertTrue(app.navigationBars.element.waitForExistence(timeout: 10))
        XCTAssertFalse(app.buttons["shelf-scan"].isHittable, "the coffee's community page opened")
    }

    @MainActor
    func testAFreeUserAndAnEmptyRankingShowOnlyTheRow() throws {
        for (entitlement, rankings) in [("free", "ok"), ("subscribed", "empty")] {
            let app = launch(entitlement: entitlement, rankings: rankings)
            let row = app.buttons["home-explore-community"]
            XCTAssertTrue(UITestKit.scrollUntilHittable(row, in: app), "the community row")
            // A subscribed account's ranking read is answered (an empty ranking); a free account asks for none. Either way
            // the number of bags then stands still for three looks before the check (the free case has no request to
            // wait for, so this is its short bounded dwell).
            if entitlement == "subscribed" {
                XCTAssertTrue(UITestKit.waitForStubAnswers(paths: ["/rankings": 1], in: app), "\(entitlement) \(rankings): the ranking was not answered")
            }
            XCTAssertTrue(UITestKit.waitForCalm { String(app.buttons.matching(identifier: "home-community-bag").count) }, "\(entitlement) \(rankings): the shelf did not come to rest")
            XCTAssertTrue(UITestKit.isAbsentOnceSettled(app.buttons["home-community-bag"], anchor: row), "\(entitlement) \(rankings)")
            app.terminate()
        }
    }
}
