import XCTest
@testable import Cupmark

/// The collapse state of the title screen's groups (M2-T82): collapsed by default, one toggle opens and
/// closes, and two states are independent values.
final class SectionCollapseTests: XCTestCase {
    func testAGroupIsCollapsedWhenTheScreenIsMade() {
        XCTAssertFalse(SectionCollapse().isExpanded)
    }

    func testToggleOpensAndClosesAgain() {
        var group = SectionCollapse()
        group.toggle()
        XCTAssertTrue(group.isExpanded)
        group.toggle()
        XCTAssertFalse(group.isExpanded)
    }

    /// M2-T110: the groups of the bag screens start closed, and a screen can open one (the summary row opens "My brews").
    func testAGroupOfABagScreenCanBeOpenedByTheScreenAndStaysOpen() {
        var group = SectionCollapse()
        XCTAssertFalse(group.isExpanded)
        group.expand()
        XCTAssertTrue(group.isExpanded)
        group.expand()
        XCTAssertTrue(group.isExpanded, "opening an open group changes nothing")
    }

    func testTheBagsAndTheFinishedGroupDoNotShareAState() {
        var bags = SectionCollapse()
        let finished = SectionCollapse()
        bags.toggle()
        XCTAssertTrue(bags.isExpanded)
        XCTAssertFalse(finished.isExpanded)
        XCTAssertNotEqual(bags, finished)
    }
}
