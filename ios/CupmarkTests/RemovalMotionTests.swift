import XCTest
@testable import Cupmark

/// The rule that a removed row animates and the rows below move up (M2-T112): the motion and its Reduce Motion
/// rule, and what counts as a removal.
final class RemovalMotionTests: XCTestCase {
    func testTheMotionIsShortAndCalm() {
        XCTAssertEqual(RemovalMotion.duration, 0.25, accuracy: 0.001)
        XCTAssertNotNil(RemovalMotion.animation(reduceMotion: false))
    }

    func testReduceMotionGivesNoMovementAtAll() {
        XCTAssertNil(RemovalMotion.animation(reduceMotion: true))
    }

    func testTheTrackerSeesARemovalAndOnlyARemoval() {
        var tracker = RemovalTracker<Int>()
        tracker.update([1, 2, 3])
        XCTAssertFalse(tracker.removedLast, "the first fill is not a removal")
        tracker.update([1, 2, 3, 4])
        XCTAssertFalse(tracker.removedLast, "an added row is not a removal")
        tracker.update([4, 3, 2, 1])
        XCTAssertFalse(tracker.removedLast, "a reorder (or a bag put back or finished: same ids) is not a removal")
        tracker.update([4, 2, 1])
        XCTAssertTrue(tracker.removedLast, "a row is gone")
        tracker.update([4, 2, 1])
        XCTAssertFalse(tracker.removedLast, "a reload that changes nothing (a failed removal rolls back) does not animate")
    }

    func testTheTrackerCountsARemovalTogetherWithAnAddition() {
        var tracker = RemovalTracker<Int>()
        tracker.update([1, 2])
        tracker.update([2, 3])
        XCTAssertTrue(tracker.removedLast)
    }
}
