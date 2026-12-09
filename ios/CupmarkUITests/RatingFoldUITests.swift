import XCTest

/// The rating in two layers (M14-T18, ADR 0080): a bag with an earlier rating folds the seven other scores behind
/// "Same as last time: change" and Save needs only Overall (the 4-tap path is in `BrewPathUITests`); the first rating
/// of a bag shows all eight rows open. The rules are unit tests (`RatingFoldTests`). Nothing is typed.
final class RatingFoldUITests: XCTestCase {
    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    @MainActor
    func testTheFoldShowsOverallFirstAndOpensTheSevenOthersWithTheirValues() throws {
        let app = UITestKit.launch(screen: "rating", extraArguments: [UITestKit.ratingFoldedArgument])
        let pill = app.buttons["rating-save-pill"]
        XCTAssertTrue(pill.waitForExistence(timeout: 30), "the rating did not appear")
        XCTAssertTrue(app.buttons["rating-fold"].waitForExistence(timeout: 10), "no fold row")
        XCTAssertEqual(app.buttons["rating-fold"].label, "Same as last time: change")
        XCTAssertFalse(app.buttons["rating-use-last"].exists, "the fold replaces the pill")
        XCTAssertTrue(UITestKit.element("rating-score-overall", in: app).exists, "Overall is shown")
        XCTAssertFalse(UITestKit.element("rating-score-aroma", in: app).exists, "the seven others are folded")
        XCTAssertFalse(pill.isEnabled, "Overall is not scored yet")
        XCTAssertEqual(pill.label, "Save, 1 still to score")

        UITestKit.scoreOverall(in: app)
        let enabled = XCTNSPredicateExpectation(predicate: NSPredicate(format: "isEnabled == true"), object: pill)
        XCTAssertEqual(XCTWaiter().wait(for: [enabled], timeout: 10), .completed, "Overall alone did not enable Save")

        let fold = app.buttons["rating-fold"]
        XCTAssertTrue(UITestKit.scrollUntilHittable(fold, in: app), "the fold is out of reach")
        fold.tap()
        let aroma = UITestKit.element("rating-score-aroma", in: app)
        XCTAssertTrue(aroma.waitForExistence(timeout: 10), "the fold did not open the usual rows")
        XCTAssertFalse(app.buttons["rating-fold"].exists, "the fold row is gone once open")
        XCTAssertFalse((aroma.value as? String ?? "").localizedCaseInsensitiveContains("not rated"), "the row has its last value: \(aroma.value as? String ?? "")")
    }

    /// The first rating of a bag (the fixture's second bag has no brew): all eight rows open, nothing prefilled.
    @MainActor
    func testTheFirstRatingOfABagShowsAllEightRowsOpen() throws {
        let app = UITestKit.launch(screen: "shelf")
        let tiles = app.buttons.matching(identifier: "home-bag-tile")
        XCTAssertTrue(tiles.firstMatch.waitForExistence(timeout: 30), "the shelf did not appear")
        let ordered = tiles.allElementsBoundByIndex.sorted { $0.frame.minX < $1.frame.minX }
        XCTAssertEqual(ordered.count, 2)
        XCTAssertTrue(UITestKit.openBag(fromTile: ordered[1], in: app))
        let brew = UITestKit.element("shelf-entry-brew", in: app)
        XCTAssertTrue(UITestKit.scrollUntilHittable(brew, in: app))
        brew.tap()
        let save = app.buttons["brew-save"]
        XCTAssertTrue(save.waitForExistence(timeout: 15), "the brew form did not open")
        let picker = UITestKit.element("brew-method", in: app)
        XCTAssertTrue(UITestKit.scrollUntilHittable(picker, in: app))
        picker.tap()
        let method = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Espresso")).firstMatch
        XCTAssertTrue(method.waitForExistence(timeout: 10))
        method.tap()
        save.tap()
        let pill = app.buttons["rating-save-pill"]
        XCTAssertTrue(pill.waitForExistence(timeout: 15), "the rating did not open")
        XCTAssertFalse(app.buttons["rating-fold"].exists, "nothing to fold on a first rating")
        XCTAssertTrue(UITestKit.element("rating-score-aroma", in: app).waitForExistence(timeout: 10), "the rows are open")
        // Overall is the eighth row, below the others on a first rating.
        XCTAssertTrue(UITestKit.scrollUntilHittable(UITestKit.element("rating-score-overall", in: app), in: app), "Overall is the last of the eight rows")
        XCTAssertFalse(pill.isEnabled)
        XCTAssertTrue(pill.label.hasPrefix("Save, 8"), pill.label)
    }
}
