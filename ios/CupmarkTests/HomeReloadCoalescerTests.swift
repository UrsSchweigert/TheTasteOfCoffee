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
            coalescer.saved(outboxOnly: false)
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
        coalescer.saved(outboxOnly: false)
        clock.advance(by: .milliseconds(300))
        coalescer.saved(outboxOnly: false)
        clock.advance(by: .milliseconds(300))
        XCTAssertEqual(reloads, 2)
    }

    func testASaveWhileHiddenGivesNoReloadUntilShownThenOne() {
        let coalescer = makeCoalescer()
        coalescer.show()
        coalescer.hide()
        coalescer.saved(outboxOnly: false)
        coalescer.saved(outboxOnly: false)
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
        coalescer.saved(outboxOnly: false)
        coalescer.hide()
        clock.advance(by: .seconds(1))
        XCTAssertEqual(reloads, 0)
        coalescer.show()
        XCTAssertEqual(reloads, 1)
    }

    func testAnOutboxOnlySaveGivesNoReload() {
        let coalescer = makeCoalescer()
        coalescer.show()
        coalescer.saved(outboxOnly: true)
        clock.advance(by: .seconds(1))
        XCTAssertEqual(reloads, 0)
        coalescer.hide()
        coalescer.saved(outboxOnly: true)
        coalescer.show()
        XCTAssertEqual(reloads, 0, "not even a missed one")
    }

    func testShowingForceReloadsOnceWithoutAMissedSave() {
        let coalescer = makeCoalescer()
        coalescer.show(force: true)
        XCTAssertEqual(reloads, 1)
    }

    // MARK: The store says what a save touched

    private func notification(of store: AccountStore, during write: () throws -> Void) throws -> Bool? {
        var flag: Bool?
        let token = NotificationCenter.default.addObserver(forName: AccountStore.didSaveNotification, object: store, queue: nil) { note in
            flag = note.userInfo?[AccountStore.outboxOnlyKey] as? Bool
        }
        defer { NotificationCenter.default.removeObserver(token) }
        try write()
        return flag
    }

    func testASaveOfOnlyAnOutboxOperationIsMarkedOutboxOnly() throws {
        let store = try AccountStore.inMemory()
        let flag = try notification(of: store) {
            try store.enqueue(.create, .brew, localID: UUID())
            try store.save()
        }
        XCTAssertEqual(flag, true)
    }

    func testAnEmptySaveIsNotOutboxOnly() throws {
        let store = try AccountStore.inMemory()
        let flag = try notification(of: store) { try store.save() }
        XCTAssertEqual(flag, false)
    }
}
