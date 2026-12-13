import XCTest
@testable import Cupmark

/// The countdown of the brew timer (M14-T68): the wheel's steps, the default per method and what the timer shows and
/// stores while it counts down. An injected clock moves only when a test moves it, as in `BrewTimerTests`.
@MainActor
final class BrewCountdownTests: XCTestCase {
    @MainActor
    private final class ManualClock {
        private let origin = ContinuousClock.now
        private var offset = Duration.zero

        var now: ContinuousClock.Instant {
            origin.advanced(by: offset)
        }

        func advance(seconds: Int) {
            offset += .seconds(seconds)
        }
    }

    @MainActor
    private final class Announcements {
        var messages: [String] = []
    }

    private func model(_ clock: ManualClock, _ announcements: Announcements = Announcements()) -> BrewTimerModel {
        BrewTimerModel(now: { clock.now }, announce: { message in announcements.messages.append(message) })
    }

    // MARK: - The wheel's steps

    func testTheStepsRunFromFiveSecondsToADayAndAreAscendingAndUnique() {
        let steps = BrewCountdown.steps
        XCTAssertEqual(steps.first, 5)
        XCTAssertEqual(steps.last, 86_400, "a cold brew takes hours")
        XCTAssertEqual(steps, steps.sorted())
        XCTAssertEqual(Set(steps).count, steps.count)
        XCTAssertTrue(steps.prefix { $0 <= 600 }.allSatisfy { $0 % 5 == 0 }, "every 5 seconds up to ten minutes")
        XCTAssertTrue(steps.filter { $0 > 600 }.allSatisfy { $0 % 900 == 0 }, "every 15 minutes after that")
        XCTAssertTrue(steps.allSatisfy { $0 >= 1 && Double($0) <= BrewDraft.brewTimeRange.maximum })
    }

    func testSnappingGoesToTheNearestStepAndStaysInTheSteps() {
        XCTAssertEqual(BrewCountdown.snapped(0), 5, "below the first step: the first")
        XCTAssertEqual(BrewCountdown.snapped(.nan), 5)
        XCTAssertEqual(BrewCountdown.snapped(7), 5)
        XCTAssertEqual(BrewCountdown.snapped(8), 10)
        XCTAssertEqual(BrewCountdown.snapped(215.4), 215)
        XCTAssertEqual(BrewCountdown.snapped(1_000), 900, "a tie of distance goes to the smaller step")
        XCTAssertEqual(BrewCountdown.snapped(1_350), 900, "halfway between two steps: the smaller one")
        XCTAssertEqual(BrewCountdown.snapped(1_351), 1_800)
        XCTAssertEqual(BrewCountdown.snapped(1e12), 86_400, "above the last step: the last")
        for seconds in stride(from: 0.0, through: 90_000, by: 37.3) {
            XCTAssertTrue(BrewCountdown.steps.contains(BrewCountdown.snapped(seconds)))
        }
    }

    // MARK: - The default per method

    func testEveryMethodHasADefaultOnTheWheel() {
        for method in Vocabulary.Method.allCases {
            let seconds = BrewCountdown.defaultSeconds(method: method, typical: nil)
            XCTAssertTrue(BrewCountdown.steps.contains(seconds), "\(method.rawValue): \(seconds)")
            XCTAssertEqual(seconds, BrewCountdown.snapped(Double(BrewCountdown.fallbackSeconds(for: method))))
        }
        XCTAssertEqual(BrewCountdown.defaultSeconds(method: nil, typical: nil), BrewCountdown.defaultSeconds)
    }

    func testAMethodClassDefaultsAreSensible() {
        XCTAssertLessThan(BrewCountdown.fallbackSeconds(for: .espresso), 60, "a shot is under a minute")
        XCTAssertLessThan(BrewCountdown.fallbackSeconds(for: .fullyAutomatic), 120)
        XCTAssertEqual(BrewCountdown.fallbackSeconds(for: .v60), 180, "a filter brew is about three minutes")
        XCTAssertGreaterThan(BrewCountdown.fallbackSeconds(for: .coldBrew), 3_600, "cold brew steeps for hours")
    }

    func testTheReferenceMedianIsTheDefaultWhenThereIsOne() {
        let typical = ReferenceRange(
            recipes: 3,
            doseG: ReferenceSpread(p10: 15, median: 18, p90: 20),
            waterG: ReferenceSpread(p10: 250, median: 300, p90: 320),
            ratioWaterPerDose: ReferenceSpread(p10: 14, median: 16, p90: 17),
            waterTempC: nil,
            brewTimeS: ReferenceSpread(p10: 20, median: 27.4, p90: 32),
            grindNormalised: nil
        )
        XCTAssertEqual(BrewCountdown.defaultSeconds(method: .espresso, typical: typical), 25, "the median 27.4 s on its step")
        XCTAssertEqual(BrewCountdown.defaultSeconds(method: .espresso, typical: nil), 30, "without a range: the class default")
    }

    // MARK: - What the timer shows and stores

    func testTheCountdownStartsFromTheTargetAndCountsDown() {
        let clock = ManualClock()
        let timer = model(clock)
        timer.setDefaultTarget(180)
        timer.start()
        XCTAssertEqual(timer.remainingSeconds(), 180, "the full target at the start")
        clock.advance(seconds: 60)
        XCTAssertEqual(timer.remainingSeconds(), 120)
        XCTAssertEqual(timer.remaining(), .seconds(120))
    }

    func testTheRemainingTimeIsZeroWhenItIsOverAndTheStoredTimeIsStillTheElapsedOne() {
        let clock = ManualClock()
        let announcements = Announcements()
        let timer = model(clock, announcements)
        timer.setDefaultTarget(60)
        timer.start()
        clock.advance(seconds: 75)
        XCTAssertEqual(timer.remaining(), .zero)
        XCTAssertEqual(timer.remainingSeconds(), 0)
        XCTAssertEqual(timer.elapsed(), .seconds(75))
        XCTAssertEqual(timer.stop(), 75, "the brew time is the time the timer ran, not the target")
    }

    func testTimeIsUpIsAnnouncedOnceAtTheTargetAndAgainAfterAFreshStart() {
        let clock = ManualClock()
        let announcements = Announcements()
        let timer = model(clock, announcements)
        timer.setDefaultTarget(30)
        timer.start()
        timer.announceEndIfDue()
        XCTAssertEqual(announcements.messages, [L10n.brewTimerAnnounceStarted])
        clock.advance(seconds: 29)
        timer.announceEndIfDue()
        XCTAssertEqual(announcements.messages.count, 1, "not before the target")
        clock.advance(seconds: 1)
        timer.announceEndIfDue()
        timer.announceEndIfDue()
        clock.advance(seconds: 10)
        timer.announceEndIfDue()
        XCTAssertEqual(announcements.messages, [L10n.brewTimerAnnounceStarted, L10n.brewTimerAnnounceEnded], "once")

        _ = timer.stop()
        timer.announceEndIfDue()
        XCTAssertEqual(announcements.messages.count, 3, "a stopped timer is not counting down")
        timer.start()
        clock.advance(seconds: 30)
        timer.announceEndIfDue()
        XCTAssertEqual(announcements.messages.last, L10n.brewTimerAnnounceEnded, "a new run announces its own end")
    }

    func testAChosenTargetWinsOverTheDefaultAndCanOnlyChangeBeforeTheStart() {
        let clock = ManualClock()
        let timer = model(clock)
        timer.setDefaultTarget(180)
        XCTAssertEqual(timer.targetSeconds, 180)
        XCTAssertTrue(timer.chooseTarget(300))
        timer.setDefaultTarget(45)
        XCTAssertEqual(timer.targetSeconds, 300, "a time the person chose stays when the method changes")
        timer.start()
        XCTAssertFalse(timer.chooseTarget(120), "no change while it runs")
        XCTAssertEqual(timer.targetSeconds, 300)
        _ = timer.stop()
        XCTAssertFalse(timer.chooseTarget(7), "a value that is not a step is refused")
        XCTAssertTrue(timer.chooseTarget(120))
        XCTAssertEqual(timer.targetSeconds, 120)
    }

    func testTheDefaultIsSnappedToAStep() {
        let timer = model(ManualClock())
        timer.setDefaultTarget(127)
        XCTAssertEqual(timer.defaultTarget, 125)
        XCTAssertTrue(BrewCountdown.steps.contains(timer.defaultTarget))
    }

    func testResetKeepsTheTargetAndClearsTheRun() {
        let clock = ManualClock()
        let announcements = Announcements()
        let timer = model(clock, announcements)
        timer.setDefaultTarget(60)
        XCTAssertTrue(timer.chooseTarget(90))
        timer.start()
        clock.advance(seconds: 100)
        timer.announceEndIfDue()
        timer.reset()
        XCTAssertFalse(timer.isRunning)
        XCTAssertEqual(timer.targetSeconds, 90)
        XCTAssertEqual(timer.remainingSeconds(), 90, "the next start counts from the target")
    }
}
