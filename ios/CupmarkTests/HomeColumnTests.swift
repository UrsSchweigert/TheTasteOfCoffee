import XCTest
@testable import Cupmark

/// The title screen's tokens (M14-T40, `docs/design/home-element-system.md`).
final class HomeColumnTests: XCTestCase {
    func testTheTokensHaveTheValuesOfTheSpec() {
        XCTAssertEqual(HomeColumn.inset, 16)
        XCTAssertEqual(HomeColumn.contentPadding, 16)
        XCTAssertEqual(HomeColumn.cornerRadius, 16)
        XCTAssertEqual(HomeColumn.itemGap, 8)
        XCTAssertEqual(HomeColumn.blockGap, 24)
        XCTAssertEqual(HomeColumn.tileGap, 8)
        XCTAssertEqual(HomeColumn.rowMinHeight, 52)
    }

    /// The gaps are the two tokens (M14-T45): a head and its content, and two rows of one block, are `itemGap`; a head, or a
    /// block that has none, is `blockGap` below the block before.
    func testTheGapsOfARowAreTheTwoTokens() {
        XCTAssertEqual(HomeGap.item.points, HomeColumn.itemGap)
        XCTAssertEqual(HomeGap.block.points, HomeColumn.blockGap)
        XCTAssertGreaterThan(HomeGap.block.points, HomeGap.item.points, "a block is set off more than the items inside it")
    }

    func testThreeTilesFillTheColumnExactly() {
        // 320, 375 and 430 pt wide phones: the column is 32 pt narrower.
        for column in [288, 343, 398] as [CGFloat] {
            let width = HomeColumn.tileWidth(columnWidth: column)
            XCTAssertEqual(3 * width + 2 * HomeColumn.tileGap, column, accuracy: 0.0001, "column \(column)")
        }
        XCTAssertEqual(HomeColumn.tileWidth(columnWidth: 343), 109, accuracy: 0.5)
        XCTAssertEqual(HomeColumn.tileWidth(columnWidth: 288), 90.67, accuracy: 0.01)
    }

    func testOneTileTakesTheWholeColumnAndNeverANegativeWidth() {
        XCTAssertEqual(HomeColumn.tileWidth(columnWidth: 343, count: 1), 343)
        XCTAssertEqual(HomeColumn.tileWidth(columnWidth: 4), 0)
        XCTAssertEqual(HomeColumn.tileWidth(columnWidth: 343, count: 0), 343)
    }
}
