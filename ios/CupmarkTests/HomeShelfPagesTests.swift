import XCTest
@testable import Cupmark

/// The paged community shelf (M14-T54, owner 2026-12-10: "a paginated swipe shelf", `docs/design/home-shelf-boards.md`):
/// four bags to a page in the server's order, the last page with the rest, no page for no bag; fewer bags to a page at
/// the accessibility sizes so a page never scrolls; the shelf's height with and without the page dots.
@MainActor
final class HomeShelfPagesTests: XCTestCase {
    private let accuracy: CGFloat = 0.01

    private func community(_ count: Int, column: CGFloat = 361, screen: CGFloat = 852, large: Bool = false) -> HomeShelfBoardLayout {
        HomeShelfBoardLayout(bagsPerBoard: HomeShelfBoardLayout.communityBagsPerBoard, content: .bags(count), columnWidth: column, screenHeight: screen, isAccessibilitySize: large)
    }

    func testOnePageHoldsUpToFourBagsAndHasNoDots() {
        for count in 1...4 {
            let pages = HomeShelfPages(count: count, perPage: 4)
            XCTAssertEqual(pages.pages, [0..<count], "\(count) bags")
            XCTAssertEqual(pages.pageCount, 1)
            XCTAssertFalse(pages.showsDots, "one page: no dots")
            XCTAssertEqual(pages.height(board: 111), 111, accuracy: accuracy, "the board alone")
        }
    }

    func testSeveralPagesAreFourBagsEachInTheServersOrder() {
        let pages = HomeShelfPages(count: 8, perPage: 4)
        XCTAssertEqual(pages.pages, [0..<4, 4..<8])
        XCTAssertTrue(pages.showsDots)
        XCTAssertEqual(pages.page(of: 0), 0)
        XCTAssertEqual(pages.page(of: 5), 1)
        XCTAssertNil(pages.page(of: 8))
        XCTAssertEqual(pages.height(board: 111), 111 + HomeShelfPages.dotsHeight, accuracy: accuracy, "the board and the dots")
        XCTAssertGreaterThanOrEqual(HomeShelfPages.dotsHeight, 44, "the dots are a 44 point target")
    }

    func testTheLastPageHoldsTheRest() {
        let five = HomeShelfPages(count: CommunityShelfModel.maximumBags, perPage: HomeShelfBoardLayout.communityBagsPerBoard)
        XCTAssertEqual(five.pages, [0..<4, 4..<5], "the fifth community bag alone on the second page")
        XCTAssertEqual(HomeShelfPages(count: 9, perPage: 4).pages, [0..<4, 4..<8, 8..<9])
    }

    func testNoBagsAreNoPagesAndNoHeight() {
        let none = HomeShelfPages(count: 0, perPage: 4)
        XCTAssertEqual(none.pages, [])
        XCTAssertEqual(none.pageCount, 0)
        XCTAssertFalse(none.showsDots)
        XCTAssertEqual(none.height(board: 111), 0)
        XCTAssertEqual(none.clamped(3), 0)
        XCTAssertEqual(HomeShelfPages(count: -1, perPage: 4).pages, [], "no negative count")
        XCTAssertEqual(HomeShelfPages(count: 3, perPage: 0).pages, [0..<1, 1..<2, 2..<3], "at least one bag to a page")
    }

    func testAPageThatIsGoneIsNeverShown() {
        let two = HomeShelfPages(count: 5, perPage: 4)
        XCTAssertEqual(two.clamped(1), 1)
        XCTAssertEqual(two.clamped(4), 1, "a shorter list: the last page")
        XCTAssertEqual(two.clamped(-1), 0)
    }

    /// At the standard sizes a page holds the board's four bags and is the column's width; at the accessibility sizes
    /// the bags are 1.3 times larger, so a page holds fewer and still does not scroll.
    func testAPageIsOneBoardOfTheColumnAndNeverScrolls() {
        let phones: [(width: CGFloat, height: CGFloat)] = [(320, 568), (375, 667), (393, 852), (440, 956)]
        for phone in phones {
            let column = phone.width - 2 * HomeColumn.inset
            for large in [false, true] {
                let layout = community(5, column: column, screen: phone.height, large: large)
                let perPage = layout.bagsPerPage
                XCTAssertGreaterThanOrEqual(perPage, 1)
                XCTAssertLessThanOrEqual(perPage, HomeShelfBoardLayout.communityBagsPerBoard)
                if !large {
                    XCTAssertEqual(perPage, 4, "\(phone): four to a page")
                } else if phone.width == 393 {
                    XCTAssertLessThan(perPage, 4, "\(phone): fewer of the larger bags")
                }
                let full = layout.page(holding: perPage)
                XCTAssertFalse(full.scrolls, "\(phone) large \(large): a full page fits the column")
                XCTAssertEqual(full.boardWidth, column, accuracy: accuracy, "\(phone): a page is the column's width")
                XCTAssertEqual(full.boardHeight, layout.boardHeight, accuracy: accuracy, "every page is as high as the board")
                XCTAssertEqual(full.bagWidth, layout.bagWidth, accuracy: accuracy, "the bags keep their size")
                let last = layout.page(holding: 1)
                XCTAssertEqual(last.boardWidth, column, accuracy: accuracy, "a page with one bag is still the whole board")
                XCTAssertEqual(last.bagFrame(index: 0).minX, full.bagFrame(index: 0).minX, accuracy: accuracy, "it stands where the first bag of a full page stands")
            }
        }
    }

    /// The placeholder held while the ranking loads (M14-T48) is the shelf's height for the most bags: the board and
    /// the dots of its two pages.
    func testThePlaceholderIsAsHighAsTheShelfOfTheMostBags() {
        let layout = community(CommunityShelfModel.maximumBags)
        XCTAssertEqual(CommunitySection.height(layout, bags: CommunityShelfModel.maximumBags), layout.boardHeight + HomeShelfPages.dotsHeight, accuracy: accuracy)
        XCTAssertEqual(CommunitySection.height(layout, bags: 2), layout.boardHeight, accuracy: accuracy)
    }
}
