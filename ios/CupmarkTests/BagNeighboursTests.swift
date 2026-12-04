import XCTest
@testable import Cupmark

/// Which bag a swipe on the bag screen's title turns to (M2-T144): the shelf's order, no wrap-around.
final class BagNeighboursTests: XCTestCase {
    private let first = UUID()
    private let second = UUID()
    private let third = UUID()

    private var order: [UUID] {
        [first, second, third]
    }

    func testABagInTheMiddleHasBothNeighbours() {
        let neighbours = BagNeighbours(of: second, in: order)
        XCTAssertEqual(neighbours, BagNeighbours(previous: first, next: third))
        XCTAssertEqual(neighbours.bag(for: .previous), first)
        XCTAssertEqual(neighbours.bag(for: .next), third)
    }

    func testTheShelfDoesNotWrapAround() {
        XCTAssertEqual(BagNeighbours(of: first, in: order), BagNeighbours(previous: nil, next: second))
        XCTAssertEqual(BagNeighbours(of: third, in: order), BagNeighbours(previous: second, next: nil))
        XCTAssertEqual(BagNeighbours(of: first, in: [first]), BagNeighbours())
    }

    /// A finished or removed bag is not on the shelf.
    func testABagThatIsNotOnTheShelfHasNoNeighbours() {
        XCTAssertEqual(BagNeighbours(of: UUID(), in: order), BagNeighbours())
        XCTAssertEqual(BagNeighbours(of: first, in: []), BagNeighbours())
    }

    func testTheEndOfASwipeIsNoTap() {
        let clock = ShelfDragClock()
        XCTAssertTrue(clock.allowsTap)
        clock.isHorizontal = true
        XCTAssertFalse(clock.allowsTap, "while the swipe is under way")
        clock.isHorizontal = nil
        clock.lastDragAt = Date()
        XCTAssertFalse(clock.allowsTap, "right after it")
    }
}
