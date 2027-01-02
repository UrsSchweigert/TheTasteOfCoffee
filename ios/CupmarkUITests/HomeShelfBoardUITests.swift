import XCTest

/// The lower shelves of the title screen (M14-T49, `docs/design/home-shelf-boards.md`): the Highlight's bags and the
/// community bags stand on a board like the title shelf's. Each bag is a button with its own label and the section's
/// identifier, at least 44 points, standing on the board's line inside the board; the board is one container that
/// VoiceOver names once; three Highlight bags fill the column, four community bags would; at the largest text size the
/// Highlight's board scrolls and every bag stays reachable. Nothing is typed (invariant 1).
final class HomeShelfBoardUITests: XCTestCase {
    private static let tolerance: CGFloat = 0.5

    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    @MainActor
    private func launch(size: String = "UICTContentSizeCategoryL") -> XCUIApplication {
        UITestKit.launch(screen: "shelf", extraArguments: [
            "-CupmarkUITestCataloguePick", "ok",
            "-CupmarkUITestEntitlement", "subscribed", "-CupmarkUITestRankings", "ok",
            "-UIPreferredContentSizeCategoryName", size,
        ])
    }

    @MainActor
    private func board(_ prefix: String, in app: XCUIApplication) -> XCUIElement {
        app.descendants(matching: .any).matching(NSPredicate(format: "identifier == %@ AND label != ''", "\(prefix)-shelf")).firstMatch
    }

    /// The bags of one shelf, left to right.
    @MainActor
    private func bags(_ identifier: String, in app: XCUIApplication) -> [XCUIElement] {
        app.buttons.matching(identifier: identifier).allElementsBoundByIndex.sorted { $0.frame.minX < $1.frame.minX }
    }

    @MainActor
    private func assertStandOnTheBoard(_ bags: [XCUIElement], board: XCUIElement, _ name: String) {
        let shelf = board.frame
        for (index, bag) in bags.enumerated() {
            let frame = bag.frame
            XCTAssertGreaterThanOrEqual(frame.width, 44 - 0.01, "\(name) \(index): a 44 point target")
            XCTAssertGreaterThanOrEqual(frame.height, 44 - 0.01, "\(name) \(index): a 44 point target")
            XCTAssertEqual(frame.minY, bags[0].frame.minY, accuracy: Self.tolerance, "\(name) \(index): every bag stands on the same line")
            XCTAssertEqual(frame.height, bags[0].frame.height, accuracy: Self.tolerance, "\(name) \(index): the bags are equally big")
            XCTAssertGreaterThanOrEqual(frame.minY, shelf.minY - Self.tolerance, "\(name) \(index): on the board")
            XCTAssertLessThan(frame.maxY, shelf.maxY, "\(name) \(index): the board's front lip is under the bag's foot")
        }
    }

    @MainActor
    func testTheHighlightsThreeBagsStandOnItsShelfAndAreButtonsWithTheirNames() throws {
        let app = launch()
        let header = UITestKit.element("home-new-today-header", in: app)
        XCTAssertTrue(UITestKit.scrollUntilHittable(header, in: app), "Highlight of the day")
        let shelf = board("home-new-today", in: app)
        XCTAssertTrue(UITestKit.scrollToMiddle(shelf, in: app), "the Highlight's shelf")
        XCTAssertEqual(shelf.label, "On a shelf", "VoiceOver names the shelf once")
        let found = bags("home-new-today-card", in: app)
        XCTAssertEqual(found.count, 3, "three bags")
        XCTAssertEqual(found.map(\.label), [
            "Cupmark Pick Lot, Cupmark Pick Roasters, highlight of the day",
            "Cupmark Daily Lot Two, Cupmark Second Roastery, highlight of the day",
            "Cupmark Daily Lot Three, Cupmark Third Roasters, highlight of the day",
        ], "each bag reads its coffee")
        assertStandOnTheBoard(found, board: shelf, "Highlight")
        XCTAssertLessThan(header.frame.maxY, shelf.frame.minY, "the head is above its shelf")
        // Three bags fill the board as on the title shelf: the same space at both ends.
        let start = found[0].frame.minX - shelf.frame.minX
        let end = shelf.frame.maxX - found[2].frame.maxX
        XCTAssertEqual(start, end, accuracy: 1, "three bags fill the board")
        // The shelf is no taller than the title shelf's scene (a fifth of the screen at most).
        XCTAssertLessThanOrEqual(shelf.frame.height, app.windows.firstMatch.frame.height * 0.2 + 1)
        // A tap opens the coffee's page.
        found[1].tap()
        XCTAssertTrue(UITestKit.element("catalogue-coffee-page-name", in: app).waitForExistence(timeout: 15), "the coffee page")
    }

    /// The community's board holds four bags (owner, 2026-12-10): a bag a bit smaller than the Highlight's, and the
    /// ends and gaps of this launch's two bags fill the board exactly with four.
    @MainActor
    func testTheCommunityBagsStandFourToABoardAndABitSmaller() throws {
        let app = launch()
        let header = UITestKit.element("home-new-today-header", in: app)
        XCTAssertTrue(UITestKit.scrollUntilHittable(header, in: app), "Highlight of the day")
        let highlightBag = bags("home-new-today-card", in: app).first?.frame ?? .zero
        let shelf = board("home-community", in: app)
        XCTAssertTrue(UITestKit.scrollToMiddle(shelf, in: app), "the community shelf")
        XCTAssertEqual(shelf.label, "On a shelf")
        let found = bags("home-community-bag", in: app)
        XCTAssertEqual(found.count, 2, "the two coffees of the ranking that can be read")
        assertStandOnTheBoard(found, board: shelf, "Community")
        XCTAssertTrue(found[0].label.contains("Cupmark Test Blend"), found[0].label)
        XCTAssertLessThan(found[0].frame.width, highlightBag.width, "a bit smaller than the Highlight's")
        XCTAssertGreaterThan(found[0].frame.width, highlightBag.width * 0.6, "not tiny")
        let end = found[0].frame.minX - shelf.frame.minX
        let gap = found[1].frame.minX - found[0].frame.maxX
        let four = 2 * end + 4 * found[0].frame.width + 3 * gap
        XCTAssertEqual(four, shelf.frame.width, accuracy: 1.5, "four bags fill the board")
        // The two frames may touch; half a point absorbs the rounding of the scroll position.
        XCTAssertLessThanOrEqual(shelf.frame.maxY, app.buttons["home-explore-community"].frame.minY + 0.5, "the shelf stands above the row")
    }

    /// M14-T54 (owner, 2026-12-10: "a paginated swipe shelf"): five community coffees are two pages, four bags on the
    /// first and one on the second, each page one board of the column's width. A swipe on the shelf turns to the second
    /// page; the page dots read the position; each page is named "On a shelf" once.
    @MainActor
    func testASwipeTurnsTheCommunityShelfToItsSecondPage() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: [
            "-CupmarkUITestEntitlement", "subscribed", "-CupmarkUITestRankings", "many",
            "-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryL",
        ])
        let row = app.buttons["home-explore-community"]
        XCTAssertTrue(UITestKit.scrollUntilHittable(row, in: app), "the community row")
        let dots = UITestKit.element("home-community-pages", in: app)
        XCTAssertTrue(dots.waitForExistence(timeout: 20), "the page dots")
        XCTAssertTrue(UITestKit.scrollToMiddle(dots, in: app))
        XCTAssertEqual(dots.value as? String, "1 of 2")
        XCTAssertEqual(dots.label, "Shelf pages")
        let window = app.windows.firstMatch.frame
        let all = app.buttons.matching(identifier: "home-community-bag")
        XCTAssertEqual(all.count, 5, "five coffees")
        let onScreen = { all.allElementsBoundByIndex.filter { $0.isHittable && window.contains(CGPoint(x: $0.frame.midX, y: $0.frame.midY)) } }
        let first = onScreen()
        XCTAssertEqual(first.count, 4, "four bags on the first page")
        let shelf = board("home-community", in: app)
        XCTAssertEqual(shelf.label, "On a shelf")
        XCTAssertLessThanOrEqual(shelf.frame.maxX, window.maxX + Self.tolerance, "a page is no wider than the screen")
        assertStandOnTheBoard(first, board: shelf, "Community page 1")
        XCTAssertLessThan(shelf.frame.maxY, dots.frame.minY + Self.tolerance, "the dots are under the shelf")

        let firstStart = first[0].frame.minX
        first[1].swipeLeft()
        let turned = NSPredicate(format: "value == %@", "2 of 2")
        XCTAssertEqual(XCTWaiter.wait(for: [XCTNSPredicateExpectation(predicate: turned, object: dots)], timeout: 5), .completed, "the second page")
        let second = onScreen()
        XCTAssertEqual(second.count, 1, "the fifth bag alone on the second page")
        XCTAssertFalse(first.contains { $0.isHittable }, "the first page's bags have gone")
        XCTAssertEqual(second.first?.frame.minX ?? 0, firstStart, accuracy: 1, "the page starts where the first did")
    }

    /// At the largest text size the bags are larger: a page holds fewer of them and every bag is reached by turning
    /// the pages; the shelf never scrolls inside a page.
    @MainActor
    func testAtTheLargestTextSizeEveryCommunityBagIsOnAPage() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: [
            "-CupmarkUITestEntitlement", "subscribed", "-CupmarkUITestRankings", "many",
            "-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL",
        ])
        XCTAssertTrue(app.buttons["shelf-scan"].waitForExistence(timeout: 30), "the shelf did not appear")
        let dots = UITestKit.element("home-community-pages", in: app)
        XCTAssertTrue(UITestKit.scrollUntilHittable(dots, in: app, attempts: 30), "the page dots")
        XCTAssertTrue(UITestKit.scrollToMiddle(dots, in: app))
        let window = app.windows.firstMatch.frame
        let all = app.buttons.matching(identifier: "home-community-bag")
        var seen = Set<String>()
        for _ in 0..<6 {
            for bag in all.allElementsBoundByIndex where bag.isHittable && window.contains(CGPoint(x: bag.frame.midX, y: bag.frame.midY)) {
                XCTAssertLessThanOrEqual(bag.frame.maxX, window.maxX + Self.tolerance, "a bag is never cut by the screen's edge")
                seen.insert(bag.label)
            }
            // "2 of 3": the last page is reached when both numbers are the same.
            let numbers = ((dots.value as? String) ?? "").split(separator: " ")
            guard numbers.count == 3, numbers[0] != numbers[2] else {
                break
            }
            all.allElementsBoundByIndex.first { $0.isHittable }?.swipeLeft()
        }
        XCTAssertEqual(seen.count, 5, "every bag was on a page: \(seen)")
    }

    /// At the largest text size the bags are larger and the Highlight's board scrolls sideways; every bag can be
    /// brought into reach and stays a button with its name.
    @MainActor
    func testAtTheLargestTextSizeTheShelfScrollsAndEveryBagIsReachable() throws {
        let app = launch(size: "UICTContentSizeCategoryAccessibilityXXXL")
        XCTAssertTrue(app.buttons["shelf-scan"].waitForExistence(timeout: 30), "the shelf did not appear")
        // The list builds its rows near the window only: down to the head first, then the board under it.
        let header = UITestKit.element("home-new-today-header", in: app)
        XCTAssertTrue(UITestKit.scrollUntilHittable(header, in: app, attempts: 25), "Highlight of the day")
        let shelf = board("home-new-today", in: app)
        XCTAssertTrue(UITestKit.scrollToMiddle(shelf, in: app), "the Highlight's shelf in reach")
        let cards = app.buttons.matching(identifier: "home-new-today-card")
        XCTAssertEqual(cards.count, 3)
        let window = app.windows.firstMatch.frame
        let last = cards.element(boundBy: 2)
        XCTAssertGreaterThan(last.frame.maxX, window.maxX, "the third bag is past the screen's edge: the board scrolls")
        // A swipe on a bag scrolls the board (the bags and the wood together).
        for _ in 0..<4 where last.frame.maxX > window.maxX + Self.tolerance {
            cards.element(boundBy: 0).swipeLeft()
        }
        XCTAssertLessThanOrEqual(last.frame.maxX, window.maxX + Self.tolerance, "the third bag is reached by scrolling the board")
        XCTAssertTrue(last.isHittable)
        XCTAssertTrue(last.label.hasPrefix("Cupmark Daily Lot Three"), last.label)
    }
}
