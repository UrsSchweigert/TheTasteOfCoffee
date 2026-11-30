import CoreGraphics
import XCTest
@testable import Cupmark

/// The arithmetic of the in-carousel bag drag (M2-T78, ADR 0041): places moved, direction, clamp
/// and the room the other tiles make. Left to right and right to left.
final class BagReorderTests: XCTestCase {
    private let step: CGFloat = 100

    func testPlacesRoundToTheNearestStep() {
        XCTAssertEqual(BagReorder.placesMoved(translation: 0, step: step, isRightToLeft: false), 0)
        XCTAssertEqual(BagReorder.placesMoved(translation: 49, step: step, isRightToLeft: false), 0)
        XCTAssertEqual(BagReorder.placesMoved(translation: 51, step: step, isRightToLeft: false), 1)
        XCTAssertEqual(BagReorder.placesMoved(translation: 260, step: step, isRightToLeft: false), 3)
        XCTAssertEqual(BagReorder.placesMoved(translation: -51, step: step, isRightToLeft: false), -1)
        XCTAssertEqual(BagReorder.placesMoved(translation: -240, step: step, isRightToLeft: false), -2)
    }

    func testRightToLeftReversesTheDirection() {
        XCTAssertEqual(BagReorder.placesMoved(translation: 120, step: step, isRightToLeft: true), -1)
        XCTAssertEqual(BagReorder.placesMoved(translation: -120, step: step, isRightToLeft: true), 1)
        XCTAssertEqual(BagReorder.direction(isRightToLeft: true), -1)
        XCTAssertEqual(BagReorder.direction(isRightToLeft: false), 1)
    }

    func testNoStepOrNoNumberMovesNothing() {
        XCTAssertEqual(BagReorder.placesMoved(translation: 300, step: 0, isRightToLeft: false), 0)
        XCTAssertEqual(BagReorder.placesMoved(translation: .infinity, step: step, isRightToLeft: false), 0)
        XCTAssertEqual(BagReorder.placesMoved(translation: .nan, step: step, isRightToLeft: false), 0)
    }

    func testTargetIsHeldToTheShelf() {
        XCTAssertEqual(BagReorder.targetIndex(from: 1, count: 4, translation: 1000, step: step, isRightToLeft: false), 3)
        XCTAssertEqual(BagReorder.targetIndex(from: 1, count: 4, translation: -1000, step: step, isRightToLeft: false), 0)
        XCTAssertEqual(BagReorder.targetIndex(from: 1, count: 4, translation: 100, step: step, isRightToLeft: false), 2)
        XCTAssertEqual(BagReorder.targetIndex(from: 1, count: 4, translation: 100, step: step, isRightToLeft: true), 0)
        XCTAssertEqual(BagReorder.targetIndex(from: 0, count: 1, translation: 500, step: step, isRightToLeft: false), 0)
    }

    func testTranslationIsClampedToTheFirstAndLastPlace() {
        XCTAssertEqual(BagReorder.clampedTranslation(500, from: 1, count: 4, step: step, isRightToLeft: false), 200)
        XCTAssertEqual(BagReorder.clampedTranslation(-500, from: 1, count: 4, step: step, isRightToLeft: false), -100)
        XCTAssertEqual(BagReorder.clampedTranslation(30, from: 1, count: 4, step: step, isRightToLeft: false), 30)
        // Right to left: later bags lie to the left, so the room to the right is the earlier bags'.
        XCTAssertEqual(BagReorder.clampedTranslation(500, from: 1, count: 4, step: step, isRightToLeft: true), 100)
        XCTAssertEqual(BagReorder.clampedTranslation(-500, from: 1, count: 4, step: step, isRightToLeft: true), -200)
        XCTAssertEqual(BagReorder.clampedTranslation(50, from: 0, count: 1, step: step, isRightToLeft: false), 0)
        XCTAssertEqual(BagReorder.clampedTranslation(50, from: 0, count: 0, step: step, isRightToLeft: false), 0)
    }

    func testTilesBetweenMakeRoomByOneStep() {
        // Bag 1 dragged over place 3 of 5: bags 2 and 3 move one step toward the start.
        let later = (0..<5).map { BagReorder.shift(forIndex: $0, dragged: 1, target: 3, step: step, isRightToLeft: false) }
        XCTAssertEqual(later, [0, 0, -100, -100, 0])
        // Bag 3 dragged over place 1: bags 1 and 2 move one step toward the end.
        let earlier = (0..<5).map { BagReorder.shift(forIndex: $0, dragged: 3, target: 1, step: step, isRightToLeft: false) }
        XCTAssertEqual(earlier, [0, 100, 100, 0, 0])
        // Over its own place nothing moves.
        let none = (0..<5).map { BagReorder.shift(forIndex: $0, dragged: 2, target: 2, step: step, isRightToLeft: false) }
        XCTAssertEqual(none, [0, 0, 0, 0, 0])
    }

    func testRoomIsMirroredRightToLeft() {
        let later = (0..<5).map { BagReorder.shift(forIndex: $0, dragged: 1, target: 3, step: step, isRightToLeft: true) }
        XCTAssertEqual(later, [0, 0, 100, 100, 0])
        let earlier = (0..<5).map { BagReorder.shift(forIndex: $0, dragged: 3, target: 1, step: step, isRightToLeft: true) }
        XCTAssertEqual(earlier, [0, -100, -100, 0, 0])
    }
}
