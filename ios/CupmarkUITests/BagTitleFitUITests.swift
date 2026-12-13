import UIKit
import XCTest

/// A long bag name fits in two lines on the bag screen (M14-T75): the name wraps to two lines and shrinks to fit them
/// before it would be cut, the full name stays in its accessibility label, and the screen is the same as with a short
/// name otherwise. The fixture is the `shelf` launch with the first bag's own long name (`-CupmarkUITestLongBagName`).
/// Nothing is typed (invariant 1).
final class BagTitleFitUITests: XCTestCase {
    /// The fixture's long name (`UITestFixtures.longBagName`, kept in step by hand: a UI test cannot read the app's code).
    private static let longName = "Ethiopia Yirgacheffe Washed Natural Lot"

    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    /// The bag's name on the bag screen is at most two lines high at the default text size, and it is the full name.
    @MainActor
    func testALongBagNameStaysInTwoLinesOnTheBagScreen() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: ["-CupmarkUITestLongBagName"])
        let tiles = app.buttons.matching(identifier: "home-bag-tile")
        XCTAssertTrue(tiles.firstMatch.waitForExistence(timeout: 30), "the shelf did not appear")
        let ordered = tiles.allElementsBoundByIndex.sorted { $0.frame.minX < $1.frame.minX }
        guard let first = ordered.first else {
            XCTFail("the fixture has no bag tile")
            return
        }
        XCTAssertTrue(UITestKit.scrollUntilHittable(first, in: app), "the first bag is not in reach")
        XCTAssertTrue(UITestKit.openBag(fromTile: first, in: app), "one tap on the tile did not open the bag")

        let name = UITestKit.element("shelf-entry-bean", in: app)
        XCTAssertTrue(name.waitForExistence(timeout: 15), "the bag screen did not show the name")
        XCTAssertEqual(name.label, Self.longName, "VoiceOver reads the whole name")
        // Two lines at the title size, with room for the leading and the spacing; three or more lines would be taller.
        let lineHeight = UIFont.preferredFont(forTextStyle: .title1).lineHeight
        XCTAssertLessThanOrEqual(name.frame.height, 2.5 * lineHeight, "the name is taller than two lines: \(name.frame.height)")
        XCTAssertGreaterThan(name.frame.height, 0)
    }
}
