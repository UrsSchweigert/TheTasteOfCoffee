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

    func testTheBagsAndTheFinishedGroupDoNotShareAState() {
        var bags = SectionCollapse()
        let finished = SectionCollapse()
        bags.toggle()
        XCTAssertTrue(bags.isExpanded)
        XCTAssertFalse(finished.isExpanded)
        XCTAssertNotEqual(bags, finished)
    }
}
