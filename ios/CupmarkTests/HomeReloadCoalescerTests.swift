import XCTest
@testable import Cupmark

/// The Home screen's reload coalescing (M19-T15): a counting reload closure and a manual clock, no real waiting.
@MainActor
final class HomeReloadCoalescerTests: XCTestCase {
    /// A clock that runs a scheduled action only when the test moves it forward.
    @MainActor
    final class ManualClock {
        private(set) var now: Duration = .zero
        private var pending: [(id: Int, due: Duration, action: @MainActor () -> Void)] = []
        private var nextID = 0

        var scheduler: HomeReloadCoalescer.Scheduler {
            { [self] delay, action in
                let id = nextID
                nextID += 1
                pending.append((id, now + delay, action))
                return { [self] in pending.removeAll { $0.id == id } }
            }
        }

        func advance(by step: Duration) {
            now += step
            let due = pending.filter { $0.due <= now }
            pending.removeAll { entry in due.contains { $0.id == entry.id } }
            due.forEach { $0.action() }
        }
    }

    private var reloads = 0
    private let clock = ManualClock()

    private func makeCoalescer() -> HomeReloadCoalescer {
        HomeReloadCoalescer(scheduler: clock.scheduler) { [self] in reloads += 1 }
    }

    func testIntervalIsThreeHundredMilliseconds() {
        XCTAssertEqual(HomeReloadCoalescer.interval, .milliseconds(300))
    }

    func testTenSavesInOneHundredMillisecondsGiveOneReload() {
        let coalescer = makeCoalescer()
        coalescer.show()
        for _ in 0..<10 {
            coalescer.saved()
            clock.advance(by: .milliseconds(10))
        }
        XCTAssertEqual(reloads, 0, "nothing is read before the interval is over")
        clock.advance(by: .milliseconds(300))
        XCTAssertEqual(reloads, 1)
        clock.advance(by: .seconds(5))
        XCTAssertEqual(reloads, 1, "one burst, one reload")
    }

    func testASaveAfterTheBurstStartsANewOne() {
        let coalescer = makeCoalescer()
        coalescer.show()
        coalescer.saved()
        clock.advance(by: .milliseconds(300))
        coalescer.saved()
        clock.advance(by: .milliseconds(300))
        XCTAssertEqual(reloads, 2)
    }

    func testASaveWhileHiddenGivesNoReloadUntilShownThenOne() {
        let coalescer = makeCoalescer()
        coalescer.show()
        coalescer.hide()
        coalescer.saved()
        coalescer.saved()
        clock.advance(by: .seconds(2))
        XCTAssertEqual(reloads, 0)
        coalescer.show()
        XCTAssertEqual(reloads, 1)
        coalescer.hide()
        coalescer.show()
        XCTAssertEqual(reloads, 1, "no save missed, no reload")
    }

    func testAReloadWaitingWhenHomeIsHiddenIsDroppedAndOneRunsOnReturn() {
        let coalescer = makeCoalescer()
        coalescer.show()
        coalescer.saved()
        coalescer.hide()
        clock.advance(by: .seconds(1))
        XCTAssertEqual(reloads, 0)
        coalescer.show()
        XCTAssertEqual(reloads, 1)
    }

    func testASaveIsNeverSkippedBecauseItOnlyTouchedOutboxOperations() throws {
        // Home shows bean questions, pending states and sync issues, all read from the outbox.
        let store = try AccountStore.inMemory()
        let coalescer = makeCoalescer()
        coalescer.show()
        let token = NotificationCenter.default.addObserver(forName: AccountStore.didSaveNotification, object: store, queue: nil) { _ in
            MainActor.assumeIsolated { coalescer.saved() }
        }
        defer { NotificationCenter.default.removeObserver(token) }
        try store.writeAndSave {
            try store.enqueue(.create, .brew, localID: UUID())
        }
        clock.advance(by: .milliseconds(300))
        XCTAssertEqual(reloads, 1)
    }

    func testShowingForceReloadsOnceWithoutAMissedSave() {
        let coalescer = makeCoalescer()
        coalescer.show(force: true)
        XCTAssertEqual(reloads, 1)
    }
}
