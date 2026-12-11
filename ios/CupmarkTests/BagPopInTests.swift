import XCTest
@testable import Cupmark

/// The bag pop-in state machine, its ledger, the pulse budget and the pacing (M14-T60). The machine is driven by the
/// same events the view sends: the input, the grace, the ghost's minimum time, the end of the pop, leaving the screen.
@MainActor
final class BagPopInTests: XCTestCase {
    private var ledger: BagPopInLedger!

    override func setUp() {
        super.setUp()
        ledger = BagPopInLedger()
    }

    override func tearDown() {
        ledger = nil
        super.tearDown()
    }

    // MARK: - The first frame

    func testAFinishedLookAtFirstFrameIsShownWithNoGhostAndNoPop() {
        let machine = BagPopInMachine(input: .finished(.label), key: "picture:a", ledger: ledger)
        XCTAssertEqual(machine.phase, .shown)
        XCTAssertTrue(ledger.contains("picture:a"), "a shown look is remembered for the session")
    }

    func testAKeyAlreadyPoppedShowsAtOnceWhileMakingAndNoGhostIsDrawn() {
        ledger.insert("picture:a")
        let machine = BagPopInMachine(input: .making, key: "picture:a", ledger: ledger)
        XCTAssertEqual(machine.phase, .shown)
    }

    func testAMakingBagStartsWaitingAndAStockBagWithNoPictureIsPlain() {
        XCTAssertEqual(BagPopInMachine(input: .making, key: "own:1", ledger: ledger).phase, .waiting)
        XCTAssertEqual(BagPopInMachine(input: .none, key: nil, ledger: ledger).phase, .plain)
    }

    // MARK: - Ghost, then pop

    func testTheGhostShowsAfterTheGraceAndThePopFollowsTheMinimumTime() {
        var machine = BagPopInMachine(input: .making, key: "picture:a", ledger: ledger)
        machine.graceElapsed()
        XCTAssertEqual(machine.phase, .ghost)

        // The look arrives while the ghost has not been on screen for its minimum time: it waits for it.
        machine.receive(.finished(.label), key: "picture:a", ledger: ledger)
        XCTAssertEqual(machine.phase, .ghost, "no flicker: the ghost stays its minimum time")
        XCTAssertFalse(ledger.contains("picture:a"), "nothing is popped before it pops")

        machine.ghostShownLongEnough(ledger: ledger)
        XCTAssertEqual(machine.phase, .popping(.label))
        XCTAssertTrue(ledger.contains("picture:a"), "the key is in the ledger from the start of the pop")

        machine.popEnded()
        XCTAssertEqual(machine.phase, .shown)
    }

    func testALookThatArrivesAfterTheMinimumTimePopsAtOnce() {
        var machine = BagPopInMachine(input: .making, key: "picture:a", ledger: ledger)
        machine.graceElapsed()
        machine.ghostShownLongEnough(ledger: ledger)
        machine.receive(.finished(.label), key: "picture:a", ledger: ledger)
        XCTAssertEqual(machine.phase, .popping(.label))
    }

    func testALookThatArrivesWithinTheGraceIsShownWithNoGhost() {
        var machine = BagPopInMachine(input: .making, key: "picture:a", ledger: ledger)
        machine.receive(.finished(.label), key: "picture:a", ledger: ledger)
        XCTAssertEqual(machine.phase, .shown)
        machine.graceElapsed()
        XCTAssertEqual(machine.phase, .shown, "a shown bag never goes back to a ghost")
    }

    func testAWholePictureArrivesAsAPictureWithoutThePulse() {
        var machine = BagPopInMachine(input: .making, key: "picture:b", ledger: ledger)
        machine.graceElapsed()
        machine.ghostShownLongEnough(ledger: ledger)
        machine.receive(.finished(.picture), key: "picture:b", ledger: ledger)
        XCTAssertEqual(machine.phase, .popping(.picture))
        XCTAssertFalse(BagPopInKind.picture.pulses)
        XCTAssertTrue(BagPopInKind.label.pulses)
    }

    // MARK: - Once per bag per session

    func testOncePerSessionASecondBagOfTheSameKeyIsShownAtOnce() {
        var first = BagPopInMachine(input: .making, key: "picture:a", ledger: ledger)
        first.graceElapsed()
        first.ghostShownLongEnough(ledger: ledger)
        first.receive(.finished(.label), key: "picture:a", ledger: ledger)
        first.popEnded()

        // Another view of the same picture (a Highlight card, the coffee page) comes later: no ghost, no pop.
        let second = BagPopInMachine(input: .making, key: "picture:a", ledger: ledger)
        XCTAssertEqual(second.phase, .shown)
    }

    func testAPopCutShortIsNotReplayedWhenTheBagComesBack() {
        var machine = BagPopInMachine(input: .making, key: "picture:a", ledger: ledger)
        machine.graceElapsed()
        machine.ghostShownLongEnough(ledger: ledger)
        machine.receive(.finished(.label), key: "picture:a", ledger: ledger)
        XCTAssertEqual(machine.phase, .popping(.label))

        machine.leftScreen()
        XCTAssertEqual(machine.phase, .shown, "a pop cut short ends at once, shown finished")
        machine.arrivedOnScreen()
        machine.receive(.finished(.label), key: "picture:a", ledger: ledger)
        XCTAssertEqual(machine.phase, .shown, "coming back never replays the pop")
    }

    func testBackgroundAndForegroundDoNotRestartAFinishedBagOrReloadIt() {
        var machine = BagPopInMachine(input: .making, key: "picture:a", ledger: ledger)
        machine.graceElapsed()
        machine.ghostShownLongEnough(ledger: ledger)
        machine.receive(.finished(.label), key: "picture:a", ledger: ledger)
        machine.popEnded()

        // The app goes to the background: the bag leaves the screen and comes back.
        machine.leftScreen()
        machine.arrivedOnScreen()
        machine.graceElapsed()
        machine.ghostShownLongEnough(ledger: ledger)
        XCTAssertEqual(machine.phase, .shown)
    }

    // MARK: - Off screen

    func testALookThatArrivesOffScreenIsShownFinishedAndNeverPopped() {
        var machine = BagPopInMachine(input: .making, key: "picture:a", ledger: ledger)
        machine.graceElapsed()
        machine.leftScreen()
        machine.receive(.finished(.label), key: "picture:a", ledger: ledger)
        XCTAssertEqual(machine.phase, .shown)
        XCTAssertTrue(ledger.contains("picture:a"))

        machine.arrivedOnScreen()
        XCTAssertEqual(machine.phase, .shown, "the pop is never saved up for later")
    }

    // MARK: - Failure

    func testAFailedBagGoesPlainAndTheGhostNeverComesBack() {
        var machine = BagPopInMachine(input: .making, key: "own:1", ledger: ledger)
        machine.graceElapsed()
        XCTAssertEqual(machine.phase, .ghost)
        machine.receive(.none, key: "own:1", ledger: ledger)
        XCTAssertEqual(machine.phase, .plain)

        machine.receive(.making, key: "own:1", ledger: ledger)
        machine.graceElapsed()
        XCTAssertEqual(machine.phase, .plain, "a retry that is still being made does not bring the ghost back")
    }

    func testAFailureInTheGraceIsPlainWithNoGhost() {
        var machine = BagPopInMachine(input: .making, key: "own:1", ledger: ledger)
        machine.receive(.none, key: "own:1", ledger: ledger)
        XCTAssertEqual(machine.phase, .plain)
    }

    func testAPlainBagPopsWhenARetryFinishesWhileOnScreen() {
        var machine = BagPopInMachine(input: .none, key: "own:1", ledger: ledger)
        machine.receive(.finished(.label), key: "own:1", ledger: ledger)
        XCTAssertEqual(machine.phase, .popping(.label))
    }

    func testAStockBagWithoutAKeyNeverPops() {
        var machine = BagPopInMachine(input: .making, key: nil, ledger: ledger)
        machine.graceElapsed()
        machine.ghostShownLongEnough(ledger: ledger)
        machine.receive(.finished(.label), key: nil, ledger: ledger)
        XCTAssertEqual(machine.phase, .shown)
    }

    func testTheKeyFollowsTheLatestLookSoTheLaterPopUsesIt() {
        var machine = BagPopInMachine(input: .making, key: nil, ledger: ledger)
        machine.graceElapsed()
        machine.ghostShownLongEnough(ledger: ledger)
        machine.receive(.finished(.label), key: "picture:c", ledger: ledger)
        XCTAssertEqual(machine.phase, .popping(.label))
        XCTAssertTrue(ledger.contains("picture:c"))
    }

    // MARK: - A stock bag that starts to be made, and two views of one picture

    func testAStockBagWhoseLookIsMadeLaterGoesGhostThenPops() {
        var machine = BagPopInMachine(input: .none, key: "picture:s", ledger: ledger)
        XCTAssertEqual(machine.phase, .plain)
        machine.receive(.making, key: "picture:s", ledger: ledger)
        XCTAssertEqual(machine.phase, .waiting, "the look is made now: the ghost is due")
        machine.graceElapsed()
        XCTAssertEqual(machine.phase, .ghost)
        machine.ghostShownLongEnough(ledger: ledger)
        machine.receive(.finished(.label), key: "picture:s", ledger: ledger)
        XCTAssertEqual(machine.phase, .popping(.label), "ghost, then the pop")
    }

    func testAStockBagOfAnAlreadyPoppedPictureGetsNoGhostWhenItsLookIsMadeAgain() {
        ledger.insert("picture:old")
        var machine = BagPopInMachine(input: .none, key: "picture:old", ledger: ledger)
        machine.receive(.making, key: "picture:old", ledger: ledger)
        XCTAssertEqual(machine.phase, .shown, "a popped key goes straight to shown: no ghost")
        machine.graceElapsed()
        XCTAssertEqual(machine.phase, .shown)
        machine.receive(.finished(.label), key: "picture:old", ledger: ledger)
        XCTAssertEqual(machine.phase, .shown, "and no pop either")
    }

    func testAFailureThenMakingAgainShowsNoGhost() {
        var machine = BagPopInMachine(input: .making, key: "picture:f", ledger: ledger)
        machine.graceElapsed()
        XCTAssertEqual(machine.phase, .ghost)
        machine.receive(.none, key: "picture:f", ledger: ledger)
        XCTAssertEqual(machine.phase, .plain)
        XCTAssertTrue(machine.failed)
        machine.receive(.making, key: "picture:f", ledger: ledger)
        XCTAssertEqual(machine.phase, .plain, "a failed bag never gets a ghost back")
        machine.graceElapsed()
        XCTAssertEqual(machine.phase, .plain)
    }

    func testAFailureInTheGraceThenMakingAgainShowsNoGhost() {
        var machine = BagPopInMachine(input: .making, key: "picture:g", ledger: ledger)
        machine.receive(.none, key: "picture:g", ledger: ledger)
        machine.receive(.making, key: "picture:g", ledger: ledger)
        XCTAssertEqual(machine.phase, .plain)
    }

    func testTwoGhostsOfOnePictureThatBothArriveTogetherPopOnlyOnce() {
        var first = BagPopInMachine(input: .making, key: "picture:p", ledger: ledger)
        var second = BagPopInMachine(input: .making, key: "picture:p", ledger: ledger)
        first.graceElapsed()
        second.graceElapsed()
        first.ghostShownLongEnough(ledger: ledger)
        second.ghostShownLongEnough(ledger: ledger)
        first.receive(.finished(.label), key: "picture:p", ledger: ledger)
        second.receive(.finished(.label), key: "picture:p", ledger: ledger)
        XCTAssertEqual(first.phase, .popping(.label))
        XCTAssertEqual(second.phase, .shown, "the second view of the picture is shown at once, no second pop")
    }

    func testAGhostWaitingForItsMinimumTimeDoesNotPopAfterAnotherViewPopped() {
        var first = BagPopInMachine(input: .making, key: "picture:q", ledger: ledger)
        var second = BagPopInMachine(input: .making, key: "picture:q", ledger: ledger)
        first.graceElapsed()
        second.graceElapsed()
        first.ghostShownLongEnough(ledger: ledger)
        first.receive(.finished(.label), key: "picture:q", ledger: ledger)
        second.receive(.finished(.label), key: "picture:q", ledger: ledger)
        second.ghostShownLongEnough(ledger: ledger)
        XCTAssertEqual(second.phase, .shown, "the pending pop is checked against the ledger at its start")
    }

    // MARK: - Reduce Motion

    func testReduceMotionIsAPlainFadeWithNoShimmerAndNoPulse() {
        let arrival = BagPopInStyle.arrival(kind: .label, reduceMotion: true, pulseSwitchedOn: true)
        XCTAssertFalse(arrival.spring)
        XCTAssertFalse(arrival.shimmers)
        XCTAssertFalse(arrival.pulses)
        XCTAssertEqual(BagPopInTiming.reduceMotionFade, 0.25)
    }

    func testWithoutReduceMotionALabelSpringsShimmersAndPulses() {
        let arrival = BagPopInStyle.arrival(kind: .label, reduceMotion: false, pulseSwitchedOn: true)
        XCTAssertTrue(arrival.spring)
        XCTAssertTrue(arrival.shimmers)
        XCTAssertTrue(arrival.pulses)
        XCTAssertFalse(BagPopInStyle.arrival(kind: .label, reduceMotion: false, pulseSwitchedOn: false).pulses, "the launch switch")
        XCTAssertFalse(BagPopInStyle.arrival(kind: .picture, reduceMotion: false, pulseSwitchedOn: true).pulses)
    }

    // MARK: - The pulse budget and the pacing

    func testAtMostTwoPulsesAreOnScreenAtATime() {
        let budget = BagPopInBudget()
        XCTAssertTrue(budget.acquirePulse())
        XCTAssertTrue(budget.acquirePulse())
        XCTAssertFalse(budget.acquirePulse(), "a third pop pops without its pulse")
        XCTAssertEqual(budget.pulsesOnScreen, 2)
        budget.releasePulse()
        XCTAssertTrue(budget.acquirePulse())
        XCTAssertEqual(BagPopInTiming.maxPulses, 2)
    }

    func testPopsOfOneBatchComeStaggeredInReadingOrder() {
        let budget = BagPopInBudget()
        XCTAssertEqual(budget.reserveStart(now: 0), 0, accuracy: 0.0001)
        XCTAssertEqual(budget.reserveStart(now: 0), BagPopInTiming.stagger, accuracy: 0.0001)
        XCTAssertEqual(budget.reserveStart(now: 0.05), 2 * BagPopInTiming.stagger - 0.05, accuracy: 0.0001)
        XCTAssertEqual(budget.reserveStart(now: 10), 0, accuracy: 0.0001, "a pop long after the last starts at once")
    }

    // MARK: - The ledger and the input

    func testTheLedgerKeepsKeysUntilItIsCleared() {
        XCTAssertFalse(ledger.contains("picture:x"))
        ledger.insert("picture:x")
        XCTAssertTrue(ledger.contains("picture:x"))
        ledger.clear()
        XCTAssertFalse(ledger.contains("picture:x"))
    }

    func testTheInputOfABagFollowsItsLookAndPicture() {
        let source = BagPopInSource(key: "picture:a", making: true)
        XCTAssertEqual(source.input(hasLook: true, lookHasLabel: true, hasPhoto: false), .finished(.label))
        XCTAssertEqual(source.input(hasLook: true, lookHasLabel: true, hasPhoto: true), .finished(.label), "a front beats the whole picture")
        XCTAssertEqual(source.input(hasLook: true, lookHasLabel: false, hasPhoto: true), .finished(.picture))
        XCTAssertEqual(source.input(hasLook: false, lookHasLabel: false, hasPhoto: true), .finished(.picture))
        XCTAssertEqual(source.input(hasLook: false, lookHasLabel: false, hasPhoto: false), .making)
        XCTAssertEqual(BagPopInSource.still.input(hasLook: false, lookHasLabel: false, hasPhoto: false), .none)
    }

    func testTheTimingNumbersAreTheDesignsOnes() {
        XCTAssertEqual(BagPopInTiming.grace, 0.15)
        XCTAssertEqual(BagPopInTiming.ghostMinimum, 0.8)
        XCTAssertEqual(BagPopInTiming.pulseDuration, 0.7)
        XCTAssertEqual(BagPopInTiming.stagger, 0.12)
    }

    // MARK: - While the look is made (M14-T62)

    func testTheBagIsMadeWhileWaitingOrGhostAndNotAfterTheArrivalStarts() {
        var machine = BagPopInMachine(input: .making, key: "picture:a", ledger: ledger)
        XCTAssertTrue(machine.isMaking, "waiting: no label, no name yet")
        XCTAssertFalse(machine.isPopping)

        machine.graceElapsed()
        XCTAssertTrue(machine.isMaking, "ghost: the bag without its label")

        // A look pending behind the minimum time keeps the body and the label off the bag.
        machine.receive(.finished(.label), key: "picture:a", ledger: ledger)
        XCTAssertTrue(machine.isMaking, "a pending look does not change the bag yet")

        machine.ghostShownLongEnough(ledger: ledger)
        XCTAssertFalse(machine.isMaking, "the pop starts and the label and body come in with it")
        XCTAssertTrue(machine.isPopping)

        machine.popEnded()
        XCTAssertFalse(machine.isMaking)
        XCTAssertFalse(machine.isPopping)
    }

    func testAStockBagAndAFinishedBagAreNotMaking() {
        XCTAssertFalse(BagPopInMachine(input: .none, key: nil, ledger: ledger).isMaking)
        XCTAssertFalse(BagPopInMachine(input: .finished(.label), key: "picture:b", ledger: ledger).isMaking)
    }

    func testTheGhostMinimumAppliesOnlyToAGhostThatShowed() {
        // A look within the grace is shown at once: the minimum time never delays it.
        var quick = BagPopInMachine(input: .making, key: "picture:q", ledger: ledger)
        quick.receive(.finished(.label), key: "picture:q", ledger: ledger)
        XCTAssertEqual(quick.phase, .shown)

        // A ghost that showed holds for the minimum time before a look that arrived meanwhile pops.
        var ghost = BagPopInMachine(input: .making, key: "picture:g", ledger: ledger)
        ghost.graceElapsed()
        ghost.receive(.finished(.label), key: "picture:g", ledger: ledger)
        XCTAssertEqual(ghost.phase, .ghost, "the ghost showed, so it waits for its minimum time")
        ghost.ghostShownLongEnough(ledger: ledger)
        XCTAssertEqual(ghost.phase, .popping(.label))
    }

    func testThePulseIsBrighterAndRunsPastTheLabelKeepingItsTiming() {
        XCTAssertEqual(BagPopInTiming.pulsePeakOpacity, 0.85)
        XCTAssertEqual(BagPopInTiming.pulseOutset, 0.12)
        XCTAssertEqual(BagPopInTiming.pulseStart, 0.08)
    }
}
