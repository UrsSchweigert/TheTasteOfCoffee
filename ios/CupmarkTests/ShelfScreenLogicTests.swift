import XCTest
@testable import Cupmark

/// The rules the title screen asks (M19-T70): moved out of `ShelfScreen` unchanged, pinned here.
final class ShelfScreenLogicTests: XCTestCase {
    private let bare = HomeOfferGate(
        isOnScreen: true, isWelcoming: false, isConfirmingBeans: false, isShowingWhatsNew: false,
        isBrewing: false, isScanning: false, isCapturing: false, isSelecting: false
    )

    func testOffersOpenOnTheBareTitleScreen() {
        XCTAssertTrue(bare.mayOfferWelcome(hasAccount: true))
        XCTAssertTrue(bare.mayOfferWhatsNew(hasAccount: true))
        XCTAssertTrue(bare.mayAskForConfirmation(alreadyAsked: false))
    }

    func testNothingOpensWithoutAnAccountWhereOneIsNeeded() {
        XCTAssertFalse(bare.mayOfferWelcome(hasAccount: false))
        XCTAssertFalse(bare.mayOfferWhatsNew(hasAccount: false))
        XCTAssertTrue(bare.mayAskForConfirmation(alreadyAsked: false))
    }

    func testNothingOpensWhileAScreenOrSheetCoversTheTitleScreen() {
        var gate = bare
        gate.isOnScreen = false
        XCTAssertFalse(gate.mayOfferWelcome(hasAccount: true))
        XCTAssertFalse(gate.mayOfferWhatsNew(hasAccount: true))
        XCTAssertFalse(gate.mayAskForConfirmation(alreadyAsked: false))
        for cover in [\HomeOfferGate.isBrewing, \.isScanning, \.isCapturing, \.isSelecting, \.isConfirmingBeans, \.isWelcoming] {
            var covered = bare
            covered[keyPath: cover] = true
            XCTAssertFalse(covered.mayOfferWelcome(hasAccount: true))
            XCTAssertFalse(covered.mayOfferWhatsNew(hasAccount: true))
            XCTAssertFalse(covered.mayAskForConfirmation(alreadyAsked: false))
        }
    }

    func testWhatsNewWaitsForItselfButTheConfirmationDoesNot() {
        var gate = bare
        gate.isShowingWhatsNew = true
        XCTAssertFalse(gate.mayOfferWhatsNew(hasAccount: true))
        XCTAssertTrue(gate.mayOfferWelcome(hasAccount: true))
        XCTAssertTrue(gate.mayAskForConfirmation(alreadyAsked: false))
    }

    func testTheConfirmationIsAskedOncePerOpening() {
        XCTAssertFalse(bare.mayAskForConfirmation(alreadyAsked: true))
    }

    func testARowAboveTheScene() {
        XCTAssertFalse(ShelfScreenLogic.hasRowAboveScene(issueCount: 0, questionCount: 0, bannerShown: false))
        XCTAssertTrue(ShelfScreenLogic.hasRowAboveScene(issueCount: 1, questionCount: 0, bannerShown: false))
        XCTAssertTrue(ShelfScreenLogic.hasRowAboveScene(issueCount: 0, questionCount: 2, bannerShown: false))
        XCTAssertTrue(ShelfScreenLogic.hasRowAboveScene(issueCount: 0, questionCount: 0, bannerShown: true))
    }

    func testAHeldSectionIsRevealedWithTheGroupOrAfterItsOwnFade() {
        XCTAssertFalse(ShelfScreenLogic.isRevealed(groupRevealed: false, isLate: false, lateRevealed: true))
        XCTAssertTrue(ShelfScreenLogic.isRevealed(groupRevealed: true, isLate: false, lateRevealed: false))
        XCTAssertFalse(ShelfScreenLogic.isRevealed(groupRevealed: true, isLate: true, lateRevealed: false))
        XCTAssertTrue(ShelfScreenLogic.isRevealed(groupRevealed: true, isLate: true, lateRevealed: true))
    }

    func testTheHighlightSignatureChangesWithStateCardsAndCandidates() {
        let base = ShelfScreenLogic.highlightSignature(state: "loaded", cardIDs: ["a", "b"], candidateCount: 3)
        XCTAssertEqual(base, "loaded|a,b|3")
        XCTAssertNotEqual(base, ShelfScreenLogic.highlightSignature(state: "unavailable", cardIDs: ["a", "b"], candidateCount: 3))
        XCTAssertNotEqual(base, ShelfScreenLogic.highlightSignature(state: "loaded", cardIDs: ["b", "a"], candidateCount: 3))
        XCTAssertNotEqual(base, ShelfScreenLogic.highlightSignature(state: "loaded", cardIDs: ["a", "b"], candidateCount: 2))
        XCTAssertEqual(ShelfScreenLogic.highlightSignature(state: "empty", cardIDs: [], candidateCount: 0), "empty||0")
    }
}
