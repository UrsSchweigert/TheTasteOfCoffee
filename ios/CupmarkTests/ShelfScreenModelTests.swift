import SwiftUI
import XCTest
@testable import Cupmark

/// The transitions of the title screen's state: the gate opens once, saves are coalesced, a hold is kept until it is
/// released, and the held group and the late sections are revealed in order. A manual clock stands in for time.
@MainActor
final class ShelfScreenModelTests: XCTestCase {
    private let clock = HomeReloadCoalescerTests.ManualClock()
    private var reloads = 0

    private func makeModel() -> ShelfScreenModel {
        ShelfScreenModel(scheduler: clock.scheduler)
    }

    private func settleEverything(_ model: ShelfScreenModel) {
        for section in HomeHeldSection.allCases {
            model.gate.report(section, .ready)
        }
    }

    // MARK: Appearing

    func testAppearingShowsTheShelfReadsOnceAndOpensTheTop() {
        let model = makeModel()
        XCTAssertFalse(model.isOnScreen)
        XCTAssertFalse(model.gate.isTopReady)
        model.appeared { [self] in reloads += 1 }
        XCTAssertTrue(model.isOnScreen)
        XCTAssertEqual(reloads, 1, "the first read is made at once")
        XCTAssertEqual(model.gate.load(of: .store), .ready)
        XCTAssertFalse(model.gate.isTopReady, "the entitlement is still out")
        model.gate.report(.entitlement, .ready)
        XCTAssertTrue(model.gate.isTopReady)
    }

    func testSavesInOneBurstGiveOneReload() {
        let model = makeModel()
        model.appeared { [self] in reloads += 1 }
        for _ in 0..<5 {
            model.saved { [self] in reloads += 1 }
            clock.advance(by: .milliseconds(20))
        }
        XCTAssertEqual(reloads, 1, "nothing more is read before the interval is over")
        clock.advance(by: .milliseconds(300))
        XCTAssertEqual(reloads, 2)
        clock.advance(by: .seconds(5))
        XCTAssertEqual(reloads, 2)
    }

    func testASaveWhileAScreenIsOverTheShelfIsReadWhenItReturns() {
        let model = makeModel()
        model.appeared { [self] in reloads += 1 }
        model.disappeared()
        XCTAssertFalse(model.isOnScreen)
        model.saved { [self] in reloads += 1 }
        clock.advance(by: .seconds(1))
        XCTAssertEqual(reloads, 1, "nothing is read while hidden")
        model.appeared { [self] in reloads += 1 }
        XCTAssertEqual(reloads, 2)
    }

    func testAWaitingReloadIsDroppedWhenTheShelfLeavesAndMadeUpOnReturn() {
        let model = makeModel()
        model.appeared { [self] in reloads += 1 }
        model.saved { [self] in reloads += 1 }
        model.disappeared()
        clock.advance(by: .seconds(1))
        XCTAssertEqual(reloads, 1, "the timer was stopped")
        model.appeared { [self] in reloads += 1 }
        XCTAssertEqual(reloads, 2)
    }

    // MARK: Gate

    func testTheGroupOpensOnceWhenEverythingHasSettled() {
        let model = makeModel()
        XCTAssertFalse(model.gate.isOpen)
        let sections = HomeHeldSection.allCases
        for section in sections.dropLast() {
            XCTAssertEqual(model.gate.report(section, .ready), .none)
        }
        XCTAssertFalse(model.gate.isOpen)
        XCTAssertEqual(model.gate.report(sections[sections.count - 1], .ready), .reveal)
        XCTAssertTrue(model.gate.isOpen)
        XCTAssertEqual(model.gate.timeOut(), .none, "an open gate has nothing more to open")
        XCTAssertTrue(model.gate.lateSections.isEmpty)
    }

    // MARK: Questions

    func testTheQuestionsAreAskedOncePerOpeningOfTheApp() {
        let model = makeModel()
        XCTAssertFalse(model.askedForConfirmation)
        model.markAsked()
        XCTAssertTrue(model.askedForConfirmation)
        model.appWentToBackground()
        XCTAssertFalse(model.askedForConfirmation, "the next opening asks again")
    }

    // MARK: Primary hold

    func testAHoldStartsKeepsTheFirstBagAndEnds() {
        let model = makeModel()
        let first = UUID()
        let second = UUID()
        XCTAssertNil(model.primaryHold)
        model.holdOrder(bagID: first, rows: [])
        XCTAssertEqual(model.primaryHold?.bagID, first)
        model.holdOrder(bagID: second, rows: [])
        XCTAssertEqual(model.primaryHold?.bagID, first, "a hold that exists is not replaced")
        model.releaseHold()
        XCTAssertNil(model.primaryHold)
        model.holdOrder(bagID: second, rows: [])
        XCTAssertEqual(model.primaryHold?.bagID, second, "after the release a new hold starts")
    }

    // MARK: Reveal

    func testNothingIsRevealedUntilTheGroupFadesIn() async {
        let model = makeModel()
        settleEverything(model)
        XCTAssertTrue(model.gate.isOpen)
        for section in HomeHeldSection.allCases {
            XCTAssertFalse(model.isRevealed(section))
        }
        await model.revealGroup(animation: .linear(duration: 0))
        XCTAssertTrue(model.groupRevealed)
        for section in HomeHeldSection.allCases {
            XCTAssertTrue(model.isRevealed(section))
        }
    }

    func testALateSectionIsRevealedOnlyAfterItsOwnFade() async {
        let model = makeModel()
        model.gate.report(.store, .ready)
        model.gate.report(.entitlement, .ready)
        model.gate.timeOut()
        XCTAssertEqual(model.gate.lateSections, [.nearby, .lookup, .highlight, .community])
        await model.revealGroup(animation: .linear(duration: 0))
        XCTAssertTrue(model.isRevealed(.store))
        XCTAssertFalse(model.isRevealed(.highlight), "late: still in its placeholder")

        XCTAssertEqual(model.gate.report(.highlight, .ready), .reveal)
        await model.revealLate(model.gate.shownSections, animation: .linear(duration: 0))
        XCTAssertTrue(model.isRevealed(.highlight))
        XCTAssertFalse(model.isRevealed(.community), "a section that has not answered stays held")
        XCTAssertEqual(model.lateRevealed, [.highlight])
    }

    func testRevealingLateSectionsWithNothingDueChangesNothing() async {
        let model = makeModel()
        model.gate.timeOut()
        await model.revealLate(model.gate.shownSections, animation: .linear(duration: 0))
        XCTAssertTrue(model.lateRevealed.isEmpty)
    }

    // MARK: Highlight

    func testTheHighlightIsReportedOncePerChange() {
        let model = makeModel()
        let first = ShelfScreenLogic.highlightSignature(state: "ready", cardIDs: ["a", "b"], candidateCount: 3)
        let changed = ShelfScreenLogic.highlightSignature(state: "ready", cardIDs: ["a", "c"], candidateCount: 3)
        XCTAssertTrue(model.noteHighlight(signature: first))
        XCTAssertFalse(model.noteHighlight(signature: first), "the same report again is not made")
        XCTAssertTrue(model.noteHighlight(signature: changed))
        XCTAssertEqual(model.highlightSignature, changed)
    }

    func testStartingNewIdleTestsStopsTheOnesRunning() async {
        let model = makeModel()
        let first = Task<Void, Never> {
            while !Task.isCancelled {
                await Task.yield()
            }
        }
        model.replaceHighlightTests(with: first)
        XCTAssertFalse(first.isCancelled)
        let second = Task<Void, Never> {}
        model.replaceHighlightTests(with: second)
        XCTAssertTrue(first.isCancelled)
        XCTAssertFalse(second.isCancelled)
        await first.value
    }
}
