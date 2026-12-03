import XCTest
@testable import Cupmark

/// The rules of the shelf's swipe and tap menu (M2-T123, ADR 0041).
final class HomeShelfGesturesTests: XCTestCase {
    private func step(_ x: CGFloat, _ y: CGFloat = 0, rightToLeft: Bool = false) -> HomeShelfSwipe.Step? {
        HomeShelfSwipe.step(translation: CGSize(width: x, height: y), rightToLeft: rightToLeft)
    }

    func testASwipeToTheLeadingSideTurnsToTheNextPage() {
        XCTAssertEqual(step(-HomeShelfSwipe.pageDistance), .next)
        XCTAssertEqual(step(-300, 40), .next)
        XCTAssertEqual(step(HomeShelfSwipe.pageDistance), .previous)
        XCTAssertEqual(step(300, -40), .previous)
    }

    func testRightToLeftMirrorsTheDirection() {
        XCTAssertEqual(step(-100, rightToLeft: true), .previous)
        XCTAssertEqual(step(100, rightToLeft: true), .next)
    }

    func testAShortDragTurnsNothing() {
        XCTAssertNil(step(0))
        XCTAssertNil(step(-(HomeShelfSwipe.pageDistance - 1)))
        XCTAssertNil(step(HomeShelfSwipe.pageDistance - 1))
    }

    func testOnlyAClearlyHorizontalDragTurnsThePage() {
        XCTAssertNil(step(0, -200), "the list's scroll")
        XCTAssertNil(step(-60, -200))
        XCTAssertNil(step(-100, 100), "a diagonal is not horizontal enough")
        XCTAssertNil(step(100, -80))
        XCTAssertEqual(step(-150, 100), .next, "at the limit of 1.5 to 1")
    }

    func testATapRightAfterADragIsIgnored() {
        let drag = Date(timeIntervalSinceReferenceDate: 1_000)
        XCTAssertFalse(HomeShelfSwipe.allowsTap(lastDragAt: drag, now: drag))
        XCTAssertFalse(HomeShelfSwipe.allowsTap(lastDragAt: drag, now: drag.addingTimeInterval(HomeShelfSwipe.tapPause - 0.05)))
        XCTAssertTrue(HomeShelfSwipe.allowsTap(lastDragAt: drag, now: drag.addingTimeInterval(HomeShelfSwipe.tapPause + 0.05)))
        XCTAssertTrue(HomeShelfSwipe.allowsTap(lastDragAt: .distantPast, now: drag))
    }

    func testThePrimaryBagsMenuHasOnlyMore() {
        XCTAssertEqual(HomeBagMenuItem.items(isPrimary: true), [.more])
        XCTAssertEqual(HomeBagMenuItem.items(isPrimary: false), [.makePrimary, .more])
        XCTAssertEqual(Set(HomeBagMenuItem.allCases.map(\.identifier)).count, HomeBagMenuItem.allCases.count)
    }
}
