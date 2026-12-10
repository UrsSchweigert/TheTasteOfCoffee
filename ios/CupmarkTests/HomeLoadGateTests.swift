import XCTest
@testable import Cupmark

/// The loading gate of the title screen (M14-T48): held, ready, timed out, empty, failed, the same value and another
/// value. The sections appear together, never one by one, and a section that does not answer holds the others no
/// longer than the time limit.
@MainActor
final class HomeLoadGateTests: XCTestCase {
    private let lower: [HomeHeldSection] = [.nearby, .lookup, .highlight, .community]

    func testEverySectionIsHeldBehindItsPlaceholderAtFirst() {
        let gate = HomeLoadGate()
        for section in HomeHeldSection.allCases {
            XCTAssertEqual(gate.load(of: section), .held, "\(section)")
            XCTAssertEqual(gate.phase(of: section), .placeholder, "\(section)")
        }
        XCTAssertFalse(gate.isOpen)
        XCTAssertFalse(gate.isTopReady)
        XCTAssertTrue(gate.shownSections.isEmpty)
    }

    func testTheTopIsDrawnOnceTheStoreAndTheCachedEntitlementAreIn() {
        let gate = HomeLoadGate()
        gate.report(.store, .ready)
        XCTAssertFalse(gate.isTopReady, "the trial banner could still push the scene down")
        gate.report(.entitlement, .ready)
        XCTAssertTrue(gate.isTopReady)
        XCTAssertEqual(gate.phase(of: .store), .shown)
        XCTAssertFalse(gate.isOpen, "the held group still waits")
        for section in lower {
            XCTAssertEqual(gate.phase(of: section), .placeholder, "\(section) does not appear with the top")
        }
    }

    func testTheSectionsAppearTogetherNeverOneByOne() {
        let gate = HomeLoadGate()
        gate.report(.store, .ready)
        gate.report(.entitlement, .ready)
        var changes: [HomeGateChange] = []
        for section in lower {
            XCTAssertEqual(gate.phase(of: section), .placeholder, "\(section) is held until the last one is in")
            changes.append(gate.report(section, .ready))
        }
        XCTAssertEqual(changes, [.none, .none, .none, .reveal], "one reveal, with the last section")
        XCTAssertTrue(gate.isOpen)
        XCTAssertFalse(gate.timedOut)
        XCTAssertEqual(gate.shownSections, Set(HomeHeldSection.allCases), "everything shows at once")
        XCTAssertTrue(gate.lateSections.isEmpty)
    }

    func testAnEmptyOrFailedSectionCollapsesInTheSameStepAndNeverPopsInLater() {
        let gate = HomeLoadGate()
        gate.report(.store, .ready)
        gate.report(.entitlement, .ready)
        gate.report(.nearby, .ready)
        gate.report(.lookup, .ready)
        gate.report(.highlight, .empty)
        XCTAssertEqual(gate.phase(of: .highlight), .placeholder, "empty collapses with the group, not before")
        XCTAssertEqual(gate.report(.community, .failed), .reveal)
        XCTAssertEqual(gate.phase(of: .highlight), .collapsed)
        XCTAssertEqual(gate.phase(of: .community), .collapsed)
        XCTAssertEqual(gate.phase(of: .nearby), .shown)
        // A held report afterwards (a new read that has not answered) brings no placeholder back.
        XCTAssertEqual(gate.report(.community, .held), .none)
        XCTAssertEqual(gate.phase(of: .community), .collapsed)
    }

    func testASectionThatDoesNotAnswerHoldsTheOthersOnlyUntilTheTimeLimit() {
        let gate = HomeLoadGate()
        gate.report(.store, .ready)
        gate.report(.entitlement, .ready)
        gate.report(.nearby, .ready)
        gate.report(.lookup, .ready)
        gate.report(.community, .ready)
        XCTAssertFalse(gate.isOpen, "the highlight is still out")
        XCTAssertEqual(gate.timeOut(), .reveal)
        XCTAssertTrue(gate.isOpen)
        XCTAssertTrue(gate.timedOut)
        XCTAssertEqual(gate.lateSections, [.highlight])
        XCTAssertTrue(gate.isLate(.highlight))
        XCTAssertFalse(gate.isLate(.community))
        XCTAssertEqual(gate.phase(of: .community), .shown, "the others appear at the limit")
        XCTAssertEqual(gate.phase(of: .highlight), .placeholder, "the late one keeps its placeholder")
        // It fills its own placeholder when it comes.
        XCTAssertEqual(gate.report(.highlight, .ready), .reveal)
        XCTAssertEqual(gate.phase(of: .highlight), .shown)
        // A second time limit changes nothing.
        XCTAssertEqual(gate.timeOut(), .none)
    }

    func testALateSectionThatTurnsOutEmptyCollapses() {
        let gate = HomeLoadGate()
        gate.timeOut()
        XCTAssertTrue(gate.isTopReady, "the top never waits longer than the limit either")
        XCTAssertEqual(gate.report(.community, .empty), .update)
        XCTAssertEqual(gate.phase(of: .community), .collapsed)
    }

    func testTheSameValueAgainChangesNothingAndAnotherValueIsAnUpdate() {
        let gate = HomeLoadGate()
        gate.report(.store, .ready)
        gate.report(.entitlement, .ready)
        gate.report(.nearby, .ready)
        gate.report(.lookup, .ready)
        gate.report(.community, .empty)
        XCTAssertEqual(gate.report(.highlight, .ready, value: 1), .reveal)
        // The app comes back the same day: the held answer, the same coffees.
        XCTAssertEqual(gate.report(.highlight, .ready, value: 1), .none, "the same value changes nothing on screen")
        XCTAssertEqual(gate.report(.highlight, .ready, value: 2), .update, "other coffees are applied in place")
        XCTAssertEqual(gate.phase(of: .highlight), .shown)
        XCTAssertEqual(gate.report(.community, .ready, value: 7), .update, "bags that come later are applied in place")
        XCTAssertEqual(gate.phase(of: .community), .shown)
    }

    func testAGateOfSomeSectionsOpensWhenThoseAreIn() {
        let gate = HomeLoadGate(sections: [.store, .entitlement, .highlight])
        XCTAssertEqual(gate.load(of: .community), .ready, "a section the gate does not wait for counts as in")
        gate.report(.store, .ready)
        gate.report(.entitlement, .ready)
        XCTAssertEqual(gate.report(.highlight, .ready), .reveal)
    }

    func testTheRevealSlidesAndFadesAndOnlyFadesWithReduceMotion() {
        XCTAssertEqual(HomeReveal.offset(isVisible: false, reduceMotion: false), HomeReveal.slide)
        XCTAssertEqual(HomeReveal.offset(isVisible: true, reduceMotion: false), 0)
        XCTAssertEqual(HomeReveal.offset(isVisible: false, reduceMotion: true), 0, "Reduce Motion: no slide")
        XCTAssertEqual(HomeReveal.offset(isVisible: true, reduceMotion: true), 0)
        XCTAssertGreaterThan(HomeReveal.slide, 0)
        XCTAssertLessThanOrEqual(HomeReveal.duration, 0.5, "short")
        XCTAssertLessThanOrEqual(HomeReveal.reducedDuration, HomeReveal.duration)
        XCTAssertEqual(HomeLoadGate.timeLimit, .milliseconds(1500))
    }
}
