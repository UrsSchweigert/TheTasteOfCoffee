import XCTest
@testable import Cupmark

/// Where the bag screen's two screens are during a turn (M2-T159): the neighbour a page beside the shown one, and
/// nothing moves when the turn is finished.
@MainActor
final class BagTurnMotionTests: XCTestCase {
    private let shown = UUID()
    private let next = UUID()
    private let previous = UUID()

    private func motion() -> BagTurnMotion {
        let motion = BagTurnMotion()
        motion.width = 400
        return motion
    }

    func testAtRestOnlyTheShownScreenIsBuilt() {
        let motion = motion()
        XCTAssertEqual(motion.pages(shown: shown), [shown])
        XCTAssertEqual(motion.place(isShown: true), 0)
    }

    func testTheNeighbourStandsOnePageBesideTheShownScreenOnTheSideTheDragUncovers() {
        let motion = motion()
        motion.drag(to: -100, neighbour: next)
        XCTAssertEqual(motion.pages(shown: shown), [shown, next])
        XCTAssertEqual(motion.place(isShown: true), -100)
        XCTAssertEqual(motion.place(isShown: false), 300)

        motion.drag(to: 50, neighbour: previous)
        XCTAssertEqual(motion.pages(shown: shown), [shown, previous])
        XCTAssertEqual(motion.place(isShown: false), -350)
    }

    /// At the end of the shelf, and with unsaved changes, the screen gives and nothing comes in.
    func testADragWithoutANeighbourBuildsNone() {
        let motion = motion()
        motion.drag(to: 40, neighbour: nil)
        XCTAssertEqual(motion.pages(shown: shown), [shown])
        XCTAssertEqual(motion.place(isShown: true), 40)
    }

    /// The screen that came in keeps its identity and its place when it becomes the shown one.
    func testAFinishedTurnKeepsTheArrivedScreenWhereItIs() {
        let motion = motion()
        motion.drag(to: -100, neighbour: next)
        motion.isTurning = true
        motion.offset = -motion.width
        XCTAssertEqual(motion.place(isShown: false), 0)

        motion.rest()
        XCTAssertEqual(motion.pages(shown: next), [next])
        XCTAssertEqual(motion.place(isShown: true), 0)
        XCTAssertFalse(motion.isTurning)
    }

    func testTheEndOfASpringBackTakesTheNeighbourAwayUnlessANewDragStarted() {
        let motion = motion()
        motion.drag(to: -100, neighbour: next)
        let first = motion.generation
        motion.offset = 0
        motion.drag(to: -20, neighbour: next)
        motion.settle(generation: first)
        XCTAssertEqual(motion.neighbour, next, "a later drag keeps its neighbour")

        motion.offset = 0
        motion.settle(generation: motion.generation)
        XCTAssertNil(motion.neighbour)
    }
}
