import XCTest

/// The averages on the shelf list (M2-T49). The fixture store has two bags of two different
/// beans: the first holds three rated brews, the second none. So exactly one row shows the bag
/// line "Overall 7.4, rated brews 3", and no row shows the product line (that needs two bags of
/// one bean; the unit tests in `ShelfAveragesTests` cover it). Nothing is typed (invariant 1).
final class ShelfAveragesUITests: XCTestCase {
    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    @MainActor
    func testOnlyTheBagWithRatedBrewsShowsItsAverageAndNoRowShowsAProductLine() throws {
        let app = XCUIApplication()
        app.launchArguments = [
            "-CupmarkUITestScreen", "shelf",
            "-AppleLanguages", "(en)",
            "-AppleLocale", "en_US",
        ]
        app.launch()
        // "Your bags" starts collapsed (M2-T82).
        XCTAssertTrue(UITestKit.expandBags(in: app), "the bag section did not open")
        let rows = app.buttons.matching(identifier: "shelf-entry-row")
        XCTAssertTrue(rows.firstMatch.waitForExistence(timeout: 30), "the shelf did not appear")
        // The carousel and the pills now sit above the cards, and a list builds only the rows near
        // the window: bring the second card into view before counting.
        XCTAssertTrue(UITestKit.scrollShelfRowIntoReach(rows.element(boundBy: 1), in: app), "the second bag did not come into view")
        XCTAssertEqual(rows.count, 2, "the fixture has two bags")

        let withAverage = rows.matching(NSPredicate(format: "label CONTAINS %@", "Overall"))
        XCTAssertEqual(withAverage.count, 1, "only the bag with rated brews shows an average")
        let withProduct = rows.matching(NSPredicate(format: "label CONTAINS %@", "All bags"))
        XCTAssertEqual(withProduct.count, 0, "two different beans: no product line")
        XCTAssertTrue(withAverage.firstMatch.label.contains("rated brews 3"), "the label was: \(withAverage.firstMatch.label)")
    }

    /// M2-T65: the bag tiles of the shelf scene show the same score as the cards: the bag with rated
    /// brews says "Overall x.y" in its VoiceOver label (one decimal) and the unrated bag says nothing.
    @MainActor
    func testTheBagTilesShowTheScoreOfTheRatedBagOnly() throws {
        let app = UITestKit.launch(screen: "shelf")
        let tiles = app.buttons.matching(identifier: "home-bag-tile")
        XCTAssertTrue(tiles.firstMatch.waitForExistence(timeout: 30), "the shelf did not appear")
        XCTAssertEqual(tiles.count, 2, "the fixture has two bags")
        let scored = tiles.matching(NSPredicate(format: "label MATCHES %@", ".*, Overall [0-9]\\.[0-9]$"))
        XCTAssertEqual(scored.count, 1, "only the bag with rated brews shows a score; labels: \(tiles.allElementsBoundByIndex.map(\.label))")
        let unscored = tiles.matching(NSPredicate(format: "NOT (label CONTAINS %@)", "Overall"))
        XCTAssertEqual(unscored.count, 1, "the unrated bag shows no score and no placeholder")
    }
}
