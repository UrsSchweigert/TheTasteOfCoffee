import XCTest

/// The rating in two layers (M14-T18, ADR 0080): a bag with an earlier rating folds the seven other scores behind
/// "Same as last time: change" and Save needs only Overall (the 4-tap path is in `BrewPathUITests`); the first rating
/// of a bag shows all eight rows open. The rules are unit tests (`RatingFoldTests`). Nothing is typed.
final class RatingFoldUITests: XCTestCase {
    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    /// M7-T138: with no Overall score, the Overall control is the first thing of the first section: above the bean and the
    /// brew details, with no "Not rated" score header above it. Once it is set the score header comes in above it; the
    /// Overall row keeps its place in the section and its identity (no drag cut short, VoiceOver focus kept).
    @MainActor
    private func assertOverallLeads(_ app: XCUIApplication) {
        let overall = UITestKit.element("rating-score-overall", in: app)
        let bean = UITestKit.element("rating-bean", in: app)
        XCTAssertTrue(overall.waitForExistence(timeout: 10), "no Overall control")
        XCTAssertTrue(bean.exists, "the brew details are there")
        XCTAssertLessThan(overall.frame.minY, bean.frame.minY, "Overall is above the brew details")
        XCTAssertFalse(UITestKit.element("rating-header-score", in: app).exists, "no score line stands alone above Overall")
    }

    @MainActor
    func testOverallLeadsTheFirstSectionAndKeepsItsRowWhenTheScoreHeaderComesBack() throws {
        let app = UITestKit.launch(screen: "rating", extraArguments: [UITestKit.ratingFoldedArgument])
        XCTAssertTrue(app.buttons["rating-save-pill"].waitForExistence(timeout: 30), "the rating did not appear")
        assertOverallLeads(app)
        let overall = UITestKit.element("rating-score-overall", in: app)
        XCTAssertGreaterThanOrEqual(overall.frame.height, 44, "a large control")
        UITestKit.scoreOverall(in: app)
        let header = UITestKit.element("rating-header-score", in: app)
        XCTAssertTrue(header.waitForExistence(timeout: 10), "the score header is back once Overall is set")
        XCTAssertFalse((header.value as? String ?? "").contains("Not rated"), "the header shows the score: \(header.value as? String ?? "")")
        let after = UITestKit.element("rating-score-overall", in: app)
        XCTAssertTrue(after.waitForExistence(timeout: 10), "the Overall row is still there")
        XCTAssertLessThan(after.frame.minY, UITestKit.element("rating-bean", in: app).frame.minY, "Overall stays above the brew details")
        XCTAssertGreaterThanOrEqual(after.frame.minY, header.frame.maxY - 1, "the score header is above the Overall row")
    }

    /// M7-T138: one drag across the Overall beans sets the value as the finger moves and is not cut short when the first
    /// value is set (the row is the same row before and after, the score header only comes in above it). VoiceOver's
    /// increment cannot be driven by XCUITest; the same stability is the unit test `RatingFoldTests`
    /// (`testTheOverallRowNeverChangesPlaceWhileValuesAreSet`).
    @MainActor
    func testADragAcrossTheOverallBeansIsNotCutShortByTheFirstValue() throws {
        let app = UITestKit.launch(screen: "rating", extraArguments: [UITestKit.ratingFoldedArgument])
        XCTAssertTrue(app.buttons["rating-save-pill"].waitForExistence(timeout: 30), "the rating did not appear")
        assertOverallLeads(app)
        let overall = UITestKit.element("rating-score-overall", in: app)
        let start = overall.coordinate(withNormalizedOffset: CGVector(dx: 0.05, dy: 0.5))
        let end = overall.coordinate(withNormalizedOffset: CGVector(dx: 0.98, dy: 0.5))
        start.press(forDuration: 0.05, thenDragTo: end)
        XCTAssertTrue(UITestKit.element("rating-header-score", in: app).waitForExistence(timeout: 10), "the score header came in")
        let row = UITestKit.element("rating-score-overall", in: app)
        let expectation = XCTNSPredicateExpectation(predicate: NSPredicate(format: "value CONTAINS %@", "5.0"), object: row)
        XCTAssertEqual(XCTWaiter().wait(for: [expectation], timeout: 10), .completed, "the drag ended early: \(row.value as? String ?? "no value")")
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
        assertOverallLeads(app)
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
        // Overall leads the first section while it has no score (M7-T138); it was the eighth row before.
        assertOverallLeads(app)
        XCTAssertFalse(pill.isEnabled)
        XCTAssertTrue(pill.label.hasPrefix("Save, 8"), pill.label)
    }
}
