import CoreGraphics
import XCTest
@testable import Cupmark

/// The bag pop-in state machine, its ledger, the flash budget and the pacing (M14-T60, reworked in M14-T63). The machine
/// is driven by the same events the view sends: the input, the grace, the end of the reveal, leaving the screen.
@MainActor
final class BagPopInTests: XCTestCase {
    private var ledger: BagPopInLedger!

    override func setUp() async throws {
        // No super call: XCTest\'s own async setUp only reports success (it does nothing else), and calling it
        // from the main actor would send `self` off it, which Swift 6.1 rejects.
        ledger = BagPopInLedger()
    }

    override func tearDown() async throws {
        ledger = nil
        // No super call: XCTest\'s own async tearDown only reports success (it does nothing else), and calling it
        // from the main actor would send `self` off it, which Swift 6.1 rejects.
    }

    // MARK: - The first frame

    func testAFinishedLookAtFirstFrameIsShownWithNoSilhouetteAndNoReveal() {
        let machine = BagPopInMachine(input: .finished(.label), key: "picture:a", ledger: ledger)
        XCTAssertEqual(machine.phase, .shown)
        XCTAssertFalse(machine.showsSilhouette)
        XCTAssertTrue(ledger.contains("picture:a"), "a shown look is remembered for the session")
    }

    func testAKeyAlreadyRevealedShowsAtOnceWhileMadeAndNoSilhouetteIsDrawn() {
        ledger.insert("picture:a")
        let machine = BagPopInMachine(input: .making, key: "picture:a", ledger: ledger)
        XCTAssertEqual(machine.phase, .shown)
    }

    func testAMakingBagStartsAsItsSilhouetteAndAStockBagWithNoPictureIsPlain() {
        let making = BagPopInMachine(input: .making, key: "own:1", ledger: ledger)
        XCTAssertEqual(making.phase, .waiting)
        XCTAssertTrue(making.isMaking)
        XCTAssertTrue(making.showsSilhouette, "from the first frame of making the bag is its silhouette")
        XCTAssertFalse(making.showsGlow, "the glow comes after the grace")

        let stock = BagPopInMachine(input: .none, key: nil, ledger: ledger)
        XCTAssertEqual(stock.phase, .plain)
        XCTAssertFalse(stock.showsSilhouette)
    }

    // MARK: - Glow, then the reveal

    func testTheGlowShowsAfterTheGraceAndAReadyLookRevealsAtOnce() {
        var machine = BagPopInMachine(input: .making, key: "picture:a", ledger: ledger)
        machine.graceElapsed()
        XCTAssertEqual(machine.phase, .ghost)
        XCTAssertTrue(machine.showsGlow)

        machine.receive(.finished(.label), key: "picture:a", ledger: ledger)
        XCTAssertEqual(machine.phase, .revealing, "no minimum wait: the reveal starts when the look is ready")
        XCTAssertTrue(ledger.contains("picture:a"), "the key is in the ledger from the start of the reveal")
        XCTAssertTrue(machine.isRevealing)
        XCTAssertFalse(machine.isMaking, "the bag and its label come in with the reveal")
        XCTAssertTrue(machine.showsSilhouette, "the silhouette fades during the reveal")
        XCTAssertTrue(machine.showsGlow, "the glow fades with the silhouette")

        machine.revealEnded()
        XCTAssertEqual(machine.phase, .shown)
        XCTAssertFalse(machine.showsSilhouette)
        XCTAssertFalse(machine.showsGlow)
    }

    func testALookReadyWithinTheGraceIsStillOneRevealNotAFlicker() {
        var machine = BagPopInMachine(input: .making, key: "picture:a", ledger: ledger)
        machine.receive(.finished(.label), key: "picture:a", ledger: ledger)
        XCTAssertEqual(machine.phase, .revealing, "the bag was made in silhouette, so it reveals once")
        machine.graceElapsed()
        XCTAssertEqual(machine.phase, .revealing, "the reveal is not interrupted by the grace")
    }

    func testAWholePictureRevealsLikeALabel() {
        var machine = BagPopInMachine(input: .making, key: "picture:b", ledger: ledger)
        machine.graceElapsed()
        machine.receive(.finished(.picture), key: "picture:b", ledger: ledger)
        XCTAssertEqual(machine.phase, .revealing)
        machine.revealEnded()
        XCTAssertEqual(machine.phase, .shown)
    }

    func testTheSilhouetteWithoutGlowIsDrawnWhileTheLookIsMadeInTheGrace() {
        let machine = BagPopInMachine(input: .making, key: "picture:a", ledger: ledger)
        XCTAssertTrue(machine.isMaking)
        XCTAssertFalse(machine.showsGlow)
        XCTAssertFalse(machine.isRevealing)
    }

    // MARK: - Once per bag per session

    func testOncePerSessionASecondBagOfTheSameKeyIsShownAtOnce() {
        var first = BagPopInMachine(input: .making, key: "picture:a", ledger: ledger)
        first.graceElapsed()
        first.receive(.finished(.label), key: "picture:a", ledger: ledger)
        first.revealEnded()

        // Another view of the same picture (a Highlight card, the coffee page) comes later: no silhouette, no reveal.
        let second = BagPopInMachine(input: .making, key: "picture:a", ledger: ledger)
        XCTAssertEqual(second.phase, .shown)
    }

    func testARevealCutShortIsNotReplayedWhenTheBagComesBack() {
        var machine = BagPopInMachine(input: .making, key: "picture:a", ledger: ledger)
        machine.graceElapsed()
        machine.receive(.finished(.label), key: "picture:a", ledger: ledger)
        XCTAssertEqual(machine.phase, .revealing)

        machine.leftScreen()
        XCTAssertEqual(machine.phase, .shown, "a reveal cut short ends at once, shown finished")
        machine.arrivedOnScreen()
        machine.receive(.finished(.label), key: "picture:a", ledger: ledger)
        XCTAssertEqual(machine.phase, .shown, "coming back never replays the reveal")
    }

    func testBackgroundAndForegroundDoNotRestartAFinishedBag() {
        var machine = BagPopInMachine(input: .making, key: "picture:a", ledger: ledger)
        machine.graceElapsed()
        machine.receive(.finished(.label), key: "picture:a", ledger: ledger)
        machine.revealEnded()

        machine.leftScreen()
        machine.arrivedOnScreen()
        machine.graceElapsed()
        XCTAssertEqual(machine.phase, .shown)
    }

    func testTheKeyOfAQueuedBagIsTheOneItRevealsWithOnceTheLookKeyIsKnown() {
        // The bag is queued under its own key; its look arrives with the picture's key. The reveal uses the new key.
        var machine = BagPopInMachine(input: .making, key: "queued:bag", ledger: ledger)
        machine.graceElapsed()
        machine.receive(.finished(.label), key: "picture:c", ledger: ledger)
        XCTAssertEqual(machine.phase, .revealing)
        XCTAssertTrue(ledger.contains("picture:c"))
        XCTAssertFalse(ledger.contains("queued:bag"), "the queued key is not what the ledger remembers")
    }

    // MARK: - Off screen

    func testALookThatIsReadyOffScreenIsShownFinishedAndNeverRevealed() {
        var machine = BagPopInMachine(input: .making, key: "picture:a", ledger: ledger)
        machine.graceElapsed()
        machine.leftScreen()
        machine.receive(.finished(.label), key: "picture:a", ledger: ledger)
        XCTAssertEqual(machine.phase, .shown)
        XCTAssertTrue(ledger.contains("picture:a"))

        machine.arrivedOnScreen()
        XCTAssertEqual(machine.phase, .shown, "the reveal is never saved up for later")
    }

    // MARK: - Failure

    func testAFailedBagGoesPlainAndTheSilhouetteNeverComesBack() {
        var machine = BagPopInMachine(input: .making, key: "own:1", ledger: ledger)
        machine.graceElapsed()
        XCTAssertEqual(machine.phase, .ghost)
        machine.receive(.none, key: "own:1", ledger: ledger)
        XCTAssertEqual(machine.phase, .plain)
        XCTAssertFalse(machine.showsSilhouette)

        machine.receive(.making, key: "own:1", ledger: ledger)
        machine.graceElapsed()
        XCTAssertEqual(machine.phase, .plain, "a retry that is still being made does not bring the silhouette back")
    }

    func testAFailureInTheGraceIsPlainWithNoSilhouette() {
        var machine = BagPopInMachine(input: .making, key: "own:1", ledger: ledger)
        machine.receive(.none, key: "own:1", ledger: ledger)
        XCTAssertEqual(machine.phase, .plain)
        XCTAssertFalse(machine.showsSilhouette)
    }

    func testAPlainBagRevealsWhenARetryFinishesWhileOnScreen() {
        var machine = BagPopInMachine(input: .none, key: "own:1", ledger: ledger)
        machine.receive(.finished(.label), key: "own:1", ledger: ledger)
        XCTAssertEqual(machine.phase, .revealing)
    }

    func testAStockBagWithoutAKeyNeverReveals() {
        var machine = BagPopInMachine(input: .making, key: nil, ledger: ledger)
        machine.graceElapsed()
        machine.receive(.finished(.label), key: nil, ledger: ledger)
        XCTAssertEqual(machine.phase, .shown)
        XCTAssertFalse(ledger.contains("picture:x"))
    }

    // MARK: - A stock bag that starts to be made, and two views of one picture

    func testAStockBagWhoseLookIsMadeLaterGetsItsSilhouetteThenReveals() {
        var machine = BagPopInMachine(input: .none, key: "picture:s", ledger: ledger)
        XCTAssertEqual(machine.phase, .plain)
        machine.receive(.making, key: "picture:s", ledger: ledger)
        XCTAssertEqual(machine.phase, .waiting, "the look is made now: the silhouette is due")
        machine.graceElapsed()
        XCTAssertEqual(machine.phase, .ghost)
        machine.receive(.finished(.label), key: "picture:s", ledger: ledger)
        XCTAssertEqual(machine.phase, .revealing)
    }

    func testAStockBagOfAnAlreadyRevealedPictureGetsNoSilhouetteWhenItsLookIsMadeAgain() {
        ledger.insert("picture:old")
        var machine = BagPopInMachine(input: .none, key: "picture:old", ledger: ledger)
        machine.receive(.making, key: "picture:old", ledger: ledger)
        XCTAssertEqual(machine.phase, .shown, "a revealed key goes straight to shown: no silhouette")
        machine.graceElapsed()
        XCTAssertEqual(machine.phase, .shown)
        machine.receive(.finished(.label), key: "picture:old", ledger: ledger)
        XCTAssertEqual(machine.phase, .shown, "and no reveal either")
    }

    func testAFailureThenMakingAgainShowsNoSilhouette() {
        var machine = BagPopInMachine(input: .making, key: "picture:f", ledger: ledger)
        machine.graceElapsed()
        machine.receive(.none, key: "picture:f", ledger: ledger)
        XCTAssertEqual(machine.phase, .plain)
        XCTAssertTrue(machine.failed)
        machine.receive(.making, key: "picture:f", ledger: ledger)
        XCTAssertEqual(machine.phase, .plain, "a failed bag never gets a silhouette back")
        machine.graceElapsed()
        XCTAssertEqual(machine.phase, .plain)
    }

    func testTwoViewsOfOnePictureThatAreReadyTogetherRevealOnlyOnce() {
        var first = BagPopInMachine(input: .making, key: "picture:p", ledger: ledger)
        var second = BagPopInMachine(input: .making, key: "picture:p", ledger: ledger)
        first.graceElapsed()
        second.graceElapsed()
        first.receive(.finished(.label), key: "picture:p", ledger: ledger)
        second.receive(.finished(.label), key: "picture:p", ledger: ledger)
        XCTAssertEqual(first.phase, .revealing)
        XCTAssertEqual(second.phase, .shown, "the second view of the picture is shown at once, no second reveal")
    }

    // MARK: - Reduce Motion and the flash switch

    func testReduceMotionIsAPlainFadeWithNoSpringNoShimmerAndNoFlash() {
        let style = BagPopInStyle.of(reduceMotion: true, flashSwitchedOn: true)
        XCTAssertFalse(style.spring)
        XCTAssertFalse(style.animated)
        XCTAssertFalse(style.flashes)
        XCTAssertEqual(BagPopInTiming.reduceMotionFade, 0.25)
    }

    func testWithoutReduceMotionTheRevealSpringsAndFlashes() {
        let style = BagPopInStyle.of(reduceMotion: false, flashSwitchedOn: true)
        XCTAssertTrue(style.spring)
        XCTAssertTrue(style.animated)
        XCTAssertTrue(style.flashes)
        XCTAssertFalse(BagPopInStyle.of(reduceMotion: false, flashSwitchedOn: false).flashes, "the launch switch")
    }

    // MARK: - The flash budget and the pacing

    func testAtMostTwoFlashesAreOnScreenAtATime() {
        let budget = BagPopInBudget()
        XCTAssertTrue(budget.acquireFlash())
        XCTAssertTrue(budget.acquireFlash())
        XCTAssertFalse(budget.acquireFlash(), "a third reveal has no flash")
        XCTAssertEqual(budget.flashesOnScreen, 2)
        budget.releaseFlash()
        XCTAssertTrue(budget.acquireFlash())
        XCTAssertEqual(BagPopInTiming.maxFlashes, 2)
    }

    func testRevealsOfOneBatchComeStaggeredInReadingOrder() {
        let budget = BagPopInBudget()
        XCTAssertEqual(budget.reserveStart(now: 0), 0, accuracy: 0.0001)
        XCTAssertEqual(budget.reserveStart(now: 0), BagPopInTiming.stagger, accuracy: 0.0001)
        XCTAssertEqual(budget.reserveStart(now: 0.05), 2 * BagPopInTiming.stagger - 0.05, accuracy: 0.0001)
        XCTAssertEqual(budget.reserveStart(now: 10), 0, accuracy: 0.0001, "a reveal long after the last starts at once")
    }

    // MARK: - The ledger and the input

    func testTheLedgerKeepsKeysUntilItIsCleared() {
        XCTAssertFalse(ledger.contains("picture:x"))
        ledger.insert("picture:x")
        XCTAssertTrue(ledger.contains("picture:x"))
        ledger.clear()
        XCTAssertFalse(ledger.contains("picture:x"))
    }

    func testTheInputOfABagWaitsForItsLabelOrItsPictureAndNeverForHalfOfThem() {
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
        XCTAssertEqual(BagPopInTiming.flashDuration, 0.6)
        XCTAssertEqual(BagPopInTiming.stagger, 0.12)
        XCTAssertEqual(BagPopInTiming.revealStartScale, 0.92)
        XCTAssertEqual(BagPopInTiming.flashPeakOpacity, 0.85)
    }

    func testTheGlowReachIsLargerThanItsBlurSoItIsNotCut() {
        XCTAssertGreaterThan(BagPopInTiming.glowReach, BagPopInTiming.glowBlurRadius)
        let rect = CGRect(x: 0, y: 0, width: 100, height: 50)
        let clipped = BagGlowReachClip().path(in: rect).boundingRect
        XCTAssertEqual(clipped.minX, 0, accuracy: 0.0001, "sideways the row keeps its own clip (the paging)")
        XCTAssertEqual(clipped.width, 100, accuracy: 0.0001)
        XCTAssertEqual(clipped.minY, -BagPopInTiming.glowReach, accuracy: 0.0001)
        XCTAssertEqual(clipped.height, 50 + 2 * BagPopInTiming.glowReach, accuracy: 0.0001)
    }

    func testTheGlowAndTheSilhouetteOpacitiesAreOrdered() {
        XCTAssertLessThan(Theme.ghostGlowLowOpacity, Theme.ghostGlowHighOpacity)
        XCTAssertGreaterThan(Theme.ghostGlowRestingOpacity, Theme.ghostGlowLowOpacity)
        XCTAssertLessThan(Theme.ghostGlowRestingOpacity, Theme.ghostGlowHighOpacity)
    }

    // MARK: - The ghost time limit (M14-T64)

    func testTheGhostLimitComesAfterTheGlowStarts() {
        XCTAssertEqual(BagPopInTiming.ghostLimit, 15)
        XCTAssertGreaterThan(BagPopInTiming.ghostLimit, BagPopInTiming.grace)
    }

    func testAGhostThatTimesOutIsTheStockBagAndALookThatComesLaterRevealsOnce() {
        var machine = BagPopInMachine(input: .making, key: "picture:a", ledger: ledger)
        machine.graceElapsed()
        XCTAssertEqual(machine.phase, .ghost)
        machine.ghostTimedOut()
        XCTAssertEqual(machine.phase, .plain)
        XCTAssertTrue(machine.failed)
        XCTAssertFalse(machine.showsSilhouette, "the stock bag, no silhouette")

        machine.receive(.making, key: "picture:a", ledger: ledger)
        XCTAssertEqual(machine.phase, .plain, "a timed-out silhouette never comes back")

        machine.receive(.finished(.label), key: "picture:a", ledger: ledger)
        XCTAssertEqual(machine.phase, .revealing, "the look that came later reveals")
        XCTAssertTrue(ledger.contains("picture:a"))
        machine.revealEnded()
        XCTAssertEqual(machine.phase, .shown)
        machine.receive(.finished(.label), key: "picture:a", ledger: ledger)
        XCTAssertEqual(machine.phase, .shown, "and only once")
    }

    func testAGhostThatTimesOutWhileWaitingIsTheStockBagToo() {
        var machine = BagPopInMachine(input: .making, key: "own:1", ledger: ledger)
        XCTAssertEqual(machine.phase, .waiting)
        machine.ghostTimedOut()
        XCTAssertEqual(machine.phase, .plain)
    }

    func testATimedOutGhostThatIsOffScreenIsShownFinishedWhenItsLookComes() {
        var machine = BagPopInMachine(input: .making, key: "picture:b", ledger: ledger)
        machine.graceElapsed()
        machine.leftScreen()
        machine.ghostTimedOut()
        machine.receive(.finished(.picture), key: "picture:b", ledger: ledger)
        XCTAssertEqual(machine.phase, .shown, "off screen a look is shown, never revealed")
        XCTAssertTrue(ledger.contains("picture:b"))
    }

    func testTheTimeLimitChangesNothingOnceTheLookIsReadyOrRevealing() {
        var ready = BagPopInMachine(input: .finished(.label), key: "picture:c", ledger: ledger)
        ready.ghostTimedOut()
        XCTAssertEqual(ready.phase, .shown)
        XCTAssertFalse(ready.failed)

        var revealing = BagPopInMachine(input: .making, key: "picture:d", ledger: ledger)
        revealing.receive(.finished(.label), key: "picture:d", ledger: ledger)
        XCTAssertEqual(revealing.phase, .revealing)
        revealing.ghostTimedOut()
        XCTAssertEqual(revealing.phase, .revealing, "a reveal in progress is not cut by the limit")
        XCTAssertFalse(revealing.failed)
    }
}
