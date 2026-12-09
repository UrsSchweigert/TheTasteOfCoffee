import XCTest

/// No jump on the rating screen at the first bean tap (M14-T35) on the `rating` screen of the fixture. Until then a
/// row grew when its score was set (the cupping reference and the average lines appeared under its beans), which
/// pushed every row below it down; the header grew with the first overall score. Now the row keeps that room from
/// the start: the frames of the criteria rows, the header and the Save pill are the same before and after the tap,
/// at the default and at a large text size. Nothing is typed (invariant 1).
final class RatingStableLayoutUITests: XCTestCase {
    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    /// The frames of the header, of every criteria row on the screen, and of the Save pill, by identifier.
    @MainActor
    private func frames(_ app: XCUIApplication) -> [String: CGRect] {
        var result: [String: CGRect] = [:]
        let rows = app.descendants(matching: .any).matching(NSPredicate(format: "identifier BEGINSWITH %@", "rating-score-"))
        for row in rows.allElementsBoundByIndex where row.exists {
            result[row.identifier] = row.frame
        }
        for identifier in ["rating-save-pill", "rating-header-score", "rating-scores-missing"] {
            let element = UITestKit.element(identifier, in: app)
            if element.exists {
                result[identifier] = element.frame
            }
        }
        return result
    }

    @MainActor
    private func attach(_ app: XCUIApplication, _ name: String) {
        let screenshot = XCTAttachment(screenshot: app.screenshot())
        screenshot.name = name
        screenshot.lifetime = .keepAlways
        add(screenshot)
    }

    /// Sets `criterion` with one tap on its fourth bean and checks that nothing that was on the screen has moved or
    /// changed its size.
    @MainActor
    private func checkTheFirstTapMovesNothing(_ app: XCUIApplication, criterion: String, band: ClosedRange<CGFloat>, context: String) throws {
        let row = UITestKit.element("rating-score-\(criterion)", in: app)
        // At a large text size the row is further down than the list has built: scroll until it is there.
        var found = row.waitForExistence(timeout: 10)
        for _ in 0..<12 where !found {
            guard UITestKit.swipeUpIfPossible(app) else { break }
            found = row.waitForExistence(timeout: 2)
        }
        XCTAssertTrue(found, "\(context): the \(criterion) row is missing")
        XCTAssertTrue(UITestKit.scrollToMiddle(row, in: app, band: band), "\(context): the \(criterion) row did not scroll into view")
        XCTAssertTrue((row.value as? String ?? "").contains("Not rated"), "\(context): \(criterion) has a score already")
        // The list has come to rest: two readings a moment apart are the same.
        var before = frames(app)
        for _ in 0..<5 {
            Thread.sleep(forTimeInterval: 0.5)
            let again = frames(app)
            if again == before {
                break
            }
            before = again
        }
        XCTAssertNotNil(before["rating-save-pill"], "\(context): the Save pill is missing")
        // A row below the tapped one is on the screen: it is the one that jumped before M14-T35.
        let top = row.frame.minY
        // (Under the last criterion it is the "still to score" row of the same card.)
        let below = before.filter { $0.key != "rating-save-pill" && $0.key.hasPrefix("rating-score") && $0.value.minY > top + 1 }
        XCTAssertFalse(below.isEmpty, "\(context): no row below \(criterion) is on the screen: \(before.keys.sorted())")
        attach(app, "\(context): before the first tap on \(criterion)")

        AccessibilityVoiceOverTests.tap(bean: 4, of: row)
        let scored = XCTNSPredicateExpectation(predicate: NSPredicate(format: "NOT (value CONTAINS %@)", "Not rated"), object: row)
        XCTAssertEqual(XCTWaiter().wait(for: [scored], timeout: 10), .completed, "\(context): the tap did not set \(criterion)")
        // Past any animation of the list.
        Thread.sleep(forTimeInterval: 1)
        let after = frames(app)
        attach(app, "\(context): after the first tap on \(criterion)")

        // The tapped row is the exception the task names: its beans fill, its value is written, and its lines
        // appear in the room it had kept. (While a row has one accessible element the list reports the whole cell
        // under its identifier, afterwards the control alone, so its own two frames are not comparable.) What must
        // not move is everything else: the rows above and below it, the header and the pill.
        let tapped = "rating-score-\(criterion)"
        XCTAssertGreaterThanOrEqual(before.keys.filter { $0 != tapped }.count, 2, "\(context): nothing but the tapped row to compare: \(before.keys.sorted())")
        for (identifier, frame) in before.sorted(by: { $0.key < $1.key }) where identifier != tapped {
            let now = try XCTUnwrap(after[identifier], "\(context): \(identifier) left the screen with the tap")
            XCTAssertEqual(now.minX, frame.minX, accuracy: 0.5, "\(context): \(identifier) moved sideways")
            XCTAssertEqual(now.minY, frame.minY, accuracy: 0.5, "\(context): \(identifier) moved: \(frame) to \(now)")
            XCTAssertEqual(now.width, frame.width, accuracy: 0.5, "\(context): \(identifier) changed its width")
            XCTAssertEqual(now.height, frame.height, accuracy: 0.5, "\(context): \(identifier) changed its height: \(frame) to \(now)")
        }
    }

    /// The default text size: the first tap on a criterion with a cupping reference (aroma) and then the first tap
    /// on the overall score, which the header card follows. The reference is shown after the tap, so the row did
    /// get its line, in the room it had kept.
    @MainActor
    func testTheFirstBeanTapMovesNothingAtTheDefaultTextSize() throws {
        let app = UITestKit.launch(screen: "rating", extraArguments: ["-CupmarkUITestEntitlement", "free"])
        XCTAssertTrue(app.buttons["rating-save"].waitForExistence(timeout: 30), "rating did not appear")
        XCTAssertFalse(UITestKit.element("rating-reference-aroma", in: app).exists, "nothing of the reference before the score is set")
        try checkTheFirstTapMovesNothing(app, criterion: "aroma", band: 0.25...0.6, context: "default size")
        XCTAssertTrue(UITestKit.element("rating-reference-aroma", in: app).waitForExistence(timeout: 5), "the reference did not appear under aroma")
        // A second tap on the same row: still nothing moves (it was always so; kept as the comparison).
        let before = frames(app)
        AccessibilityVoiceOverTests.tap(bean: 2, of: UITestKit.element("rating-score-aroma", in: app))
        Thread.sleep(forTimeInterval: 1)
        XCTAssertEqual(frames(app), before, "a later tap moved something")
        // Overall is the one exception (M7-T138): while it has no score it leads the first section with no header above
        // it. Its row keeps its place and identity; the first value brings the score header in above it, so the rows
        // below it move down by the header's height by design (the row itself is not replaced).
        XCTAssertTrue(UITestKit.element("rating-score-overall", in: app).waitForExistence(timeout: 5))
        XCTAssertFalse(UITestKit.element("rating-header-score", in: app).exists, "Overall leads: no score header above it")
        UITestKit.scoreOverall(in: app)
        XCTAssertTrue(UITestKit.element("rating-header-score", in: app).waitForExistence(timeout: 10), "the score header came in above Overall with its first score")
    }

    /// A large text size (the largest of the accessibility sizes): the same, with the pill's two lines stacked.
    @MainActor
    func testTheFirstBeanTapMovesNothingAtALargeTextSize() throws {
        let app = UITestKit.launch(
            screen: "rating",
            extraArguments: ["-CupmarkUITestEntitlement", "free", "-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"]
        )
        XCTAssertTrue(app.buttons["rating-save"].waitForExistence(timeout: 30), "rating did not appear")
        try checkTheFirstTapMovesNothing(app, criterion: "aroma", band: 0.2...0.5, context: "largest size")
    }

    /// The pill has one height from the first score to the last, also at an accessibility text size, where its count
    /// is a line of its own: "start from the last rating" scores every criterion at once, the count goes, and the
    /// pill is where it was.
    @MainActor
    func testTheSavePillKeepsItsHeightWhenTheCountGoes() throws {
        // An accessibility size, where the count is a line of its own; not the largest one, at which the rows above
        // the offer take more swipes on a small phone than a test should make.
        for size in ["UICTContentSizeCategoryL", "UICTContentSizeCategoryAccessibilityL"] {
            let app = UITestKit.launch(screen: "rating", extraArguments: ["-UIPreferredContentSizeCategoryName", size])
            let pill = app.buttons["rating-save-pill"]
            XCTAssertTrue(pill.waitForExistence(timeout: 30), "\(size): the rating has no Save pill")
            XCTAssertTrue(pill.label.hasPrefix("Save, "), "\(size): \(pill.label)")
            let before = pill.frame
            let useLast = app.buttons["rating-use-last"]
            XCTAssertTrue(UITestKit.scrollUntilHittable(useLast, in: app, attempts: 25), "\(size): the last rating is not offered")
            XCTAssertEqual(pill.frame, before, "\(size): the pill moved with the scrolling")
            useLast.tap()
            let ready = XCTNSPredicateExpectation(predicate: NSPredicate(format: "label == %@", "Save"), object: pill)
            XCTAssertEqual(XCTWaiter().wait(for: [ready], timeout: 10), .completed, "\(size): the count did not go")
            Thread.sleep(forTimeInterval: 0.5)
            XCTAssertEqual(pill.frame.minY, before.minY, accuracy: 0.5, "\(size): the pill moved")
            XCTAssertEqual(pill.frame.height, before.height, accuracy: 0.5, "\(size): the pill changed its height")
            XCTAssertGreaterThanOrEqual(pill.frame.height, 44 - 0.01)
            app.terminate()
        }
    }
}
