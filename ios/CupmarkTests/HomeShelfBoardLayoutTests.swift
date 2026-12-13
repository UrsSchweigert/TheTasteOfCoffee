import XCTest
@testable import Cupmark

/// The lower shelves of the title screen (M14-T49, `docs/design/home-shelf-boards.md`): the title shelf's art and
/// standing line, three bags on the Highlight's board and four on the community's; one, two, three and many bags;
/// empty; locked; the height limit; the 44 point targets; larger bags at the accessibility sizes.
final class HomeShelfBoardLayoutTests: XCTestCase {
    private let accuracy: CGFloat = 0.01

    private func highlight(_ content: HomeShelfBoardContent, column: CGFloat = 361, screen: CGFloat = 852, large: Bool = false) -> HomeShelfBoardLayout {
        HomeShelfBoardLayout(bagsPerBoard: HomeShelfBoardLayout.highlightBagsPerBoard, content: content, columnWidth: column, screenHeight: screen, isAccessibilitySize: large)
    }

    private func community(_ content: HomeShelfBoardContent, column: CGFloat = 361, screen: CGFloat = 852, large: Bool = false) -> HomeShelfBoardLayout {
        HomeShelfBoardLayout(bagsPerBoard: HomeShelfBoardLayout.communityBagsPerBoard, content: content, columnWidth: column, screenHeight: screen, isAccessibilitySize: large)
    }

    func testTheHighlightsBagsAreTheTitleShelfsBagsAndItsBoardIsAsHighAsTheTitleScene() {
        let board = highlight(.bags(3))
        let title = HomeSceneLayout(width: 361, screenHeight: 852)
        XCTAssertEqual(board.bagPixelWidth, Theme.Art.Scene.tileWidth, accuracy: 0.001, "three bags fill the board as on the title shelf")
        XCTAssertEqual(board.bagWidth, title.bagWidth, accuracy: accuracy)
        XCTAssertEqual(board.bagHeight, title.bagHeight, accuracy: accuracy)
        XCTAssertEqual(board.boardHeight, title.height, accuracy: accuracy)
        XCTAssertEqual(board.backTop, title.shelfBackTop, accuracy: accuracy, "the same standing line")
        XCTAssertEqual(board.frontTop, title.shelfFrontTop, accuracy: accuracy)
        XCTAssertEqual(board.backHeight, title.shelfBackHeight, accuracy: accuracy)
        XCTAssertEqual(board.frontHeight, title.shelfFrontHeight, accuracy: accuracy)
    }

    func testFourCommunityBagsFillTheBoardAndAreABitSmallerThanTheTitleShelfs() {
        let board = community(.bags(4))
        let title = HomeSceneLayout(width: 361, screenHeight: 852)
        XCTAssertEqual(board.bagPixelWidth, 240, accuracy: 0.001, "(1200 - 2 x 60 - 3 x 40) / 4")
        XCTAssertLessThan(board.bagWidth, title.bagWidth)
        XCTAssertGreaterThan(board.bagWidth, title.bagWidth * 0.7, "a bit smaller, not tiny")
        XCTAssertEqual(board.bagHeight / board.bagWidth, CGFloat(340.0 / 250.0), accuracy: 0.001, "the bag art's shape")
        XCTAssertEqual(board.bagsWidth, 361, accuracy: accuracy, "four bags fill the column, ends and gaps as on the title shelf")
        XCTAssertFalse(board.scrolls)
        XCTAssertLessThan(board.boardHeight, title.height, "a lower board")
        // The wood is as thick as the title shelf's.
        XCTAssertEqual(board.frontHeight, title.shelfFrontHeight, accuracy: accuracy)
        XCTAssertEqual(board.boardHeight - board.backTop, title.height - title.shelfBackTop, accuracy: accuracy)
    }

    func testOneTwoAndThreeBagsKeepTheirSizeAndTheBoardIsNotStretched() {
        let three = highlight(.bags(3))
        for count in 1...3 {
            let board = highlight(.bags(count))
            XCTAssertEqual(board.bagWidth, three.bagWidth, accuracy: accuracy, "\(count) bags: the same size")
            XCTAssertEqual(board.boardWidth, 361, accuracy: accuracy, "\(count) bags: the column's board")
            XCTAssertFalse(board.scrolls, "\(count) bags")
            XCTAssertEqual(board.boardHeight, three.boardHeight, accuracy: accuracy, "the height does not depend on the count")
            XCTAssertEqual(board.bagFrame(index: 0).minX, board.endInset, accuracy: accuracy, "the first bag stands at the leading end")
            XCTAssertLessThanOrEqual(board.bagFrame(index: count - 1).maxX, board.boardWidth - board.endInset + accuracy, "\(count) bags fit")
        }
        let one = community(.bags(1))
        XCTAssertLessThan(one.bagsWidth, one.boardWidth, "the rest of the board is empty wood")
    }

    func testManyBagsScrollSideways() {
        let five = community(.bags(5))
        XCTAssertTrue(five.scrolls, "the fifth community bag is reached by scrolling")
        XCTAssertEqual(five.boardWidth, five.bagsWidth, accuracy: accuracy, "the board is as wide as its bags")
        XCTAssertEqual(five.bagFrame(index: 4).maxX, five.boardWidth - five.endInset, accuracy: accuracy)
        XCTAssertEqual(five.bagFrame(index: 1).minX - five.bagFrame(index: 0).maxX, five.tileGap, accuracy: accuracy)
        XCTAssertFalse(community(.bags(4)).scrolls)
    }

    func testAnEmptyBoardIsNoBoard() {
        let board = highlight(.empty)
        XCTAssertFalse(board.isShown)
        XCTAssertEqual(board.boardHeight, 0)
        XCTAssertEqual(board.boardWidth, 0)
        XCTAssertEqual(board.bagsWidth, 0)
        XCTAssertFalse(board.scrolls)
        XCTAssertEqual(HomeShelfBoardContent.empty.bagCount, 0)
    }

    func testTheLockedBoardHoldsThreeStockBagsAndTheHeightOfAFullOne() {
        let locked = highlight(.locked)
        XCTAssertTrue(locked.isShown)
        XCTAssertEqual(HomeShelfBoardContent.locked.bagCount, 3)
        XCTAssertEqual(locked.boardHeight, highlight(.bags(3)).boardHeight, accuracy: accuracy)
        XCTAssertEqual(locked.bagsWidth, highlight(.bags(3)).bagsWidth, accuracy: accuracy)
        XCTAssertEqual(HomeShelfBoardContent.bags(-2).bagCount, 0, "no negative count")
    }

    func testNoBoardIsHigherThanAFifthOfTheScreenAndEveryBagIsA44PointTarget() {
        // A 320 pt wide phone (Display Zoom), the 375 by 667 phone, a 393 by 852 and a 440 by 956 phone.
        let phones: [(width: CGFloat, height: CGFloat)] = [(320, 568), (375, 667), (393, 852), (440, 956)]
        for phone in phones {
            let column = phone.width - 2 * HomeColumn.inset
            for board in [highlight(.bags(3), column: column, screen: phone.height), community(.bags(4), column: column, screen: phone.height)] {
                XCTAssertLessThanOrEqual(board.heightShare(screenHeight: phone.height), 0.2 + 0.0001, "\(phone): at most a fifth of the screen")
                XCTAssertGreaterThanOrEqual(board.bagWidth, HomeShelfBoardLayout.minimumTarget, "\(phone): a 44 pt target")
                XCTAssertGreaterThanOrEqual(board.bagHeight, HomeShelfBoardLayout.minimumTarget)
                XCTAssertLessThanOrEqual(board.boardWidth, column + accuracy, "\(phone): fits the column at the standard size")
            }
        }
    }

    func testAtTheAccessibilitySizesTheBagsGrowAndTheBoardScrollsInsteadOfShrinkingThem() {
        for make in [highlight, community] as [(HomeShelfBoardContent, CGFloat, CGFloat, Bool) -> HomeShelfBoardLayout] {
            let normal = make(.bags(3), 361, 852, false)
            let large = make(.bags(4), 361, 852, true)
            XCTAssertEqual(large.bagWidth, normal.bagWidth * HomeShelfBoardLayout.accessibilityGrowth, accuracy: accuracy)
            XCTAssertGreaterThan(large.boardHeight, normal.boardHeight, "the board grows, nothing is clipped")
            XCTAssertEqual(large.boardHeight - large.bagHeight, normal.boardHeight - normal.bagHeight, accuracy: accuracy, "with the same wood")
            XCTAssertTrue(large.scrolls)
        }
    }

    func testTheShadowIsCentredUnderTheBagOnTheBoard() {
        let board = community(.bags(4))
        XCTAssertEqual(board.shadowOffsetX * 2 + board.shadowSize.width, board.bagWidth, accuracy: accuracy)
        XCTAssertGreaterThan(board.shadowTop, board.backTop)
        XCTAssertLessThan(board.shadowTop, board.boardHeight)
    }

    /// A bag of the board: the Highlight writes the coffee's name and no score; the community writes the score.
    @MainActor
    func testTheBagsCarryTheirNameOnTheLabel() {
        let card = NewTodayCard(id: "c1", coffeeName: "Lot One", roasterName: "Roastery", imageID: nil, artIndex: 1)
        let item = NewTodaySection.item(card)
        XCTAssertEqual(item.title, "Lot One")
        XCTAssertNil(item.score, "the day's coffees have no score")
        XCTAssertEqual(item.spokenLabel, card.spokenLabel, "VoiceOver reads what it read before")
        XCTAssertEqual(item.artName, card.artName)
        let bag = CommunityShelfBag(rank: 2, beanID: "b1", overall: 7.25, title: "Blend", maker: "Maker", imageID: "p1")
        let communityItem = bag.item(locale: Locale(identifier: "en_US"))
        XCTAssertEqual(communityItem.id, "b1")
        XCTAssertEqual(communityItem.title, "Blend")
        XCTAssertNotNil(communityItem.score)
        XCTAssertEqual(communityItem.imageID, "p1")
        XCTAssertFalse(communityItem.title.isEmpty, "never an empty label")
    }
}
