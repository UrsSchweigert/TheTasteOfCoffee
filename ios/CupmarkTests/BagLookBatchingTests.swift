import Foundation
import Observation
import XCTest
@testable import Cupmark

/// The bag-look work gate and the coalesced publishing of looks (M14-T56, after the freeze of build 100: a flood of
/// look makes next to the main thread's layout, and a state change for every finished look).
final class BagLookBatchingTests: XCTestCase {
    /// Counts the work running at once.
    private final class Meter: @unchecked Sendable {
        private let lock = NSLock()
        private var running = 0
        private(set) var highest = 0

        func enter() {
            lock.lock()
            running += 1
            highest = max(highest, running)
            lock.unlock()
        }

        func leave() {
            lock.lock()
            running -= 1
            lock.unlock()
        }
    }

    private final class Counter: Sendable {
        private let count = Locked(0)

        var value: Int { count.value }

        func add() {
            count.change { count in count += 1 }
        }
    }

    /// An observed dictionary fed by a batch, as the libraries are.
    @MainActor
    @Observable
    final class Holder {
        var values: [String: Int] = [:]
        @ObservationIgnored let batch = LookBatch<String, Int>(delay: .milliseconds(10))

        init() {
            batch.onFlush = { [weak self] changes in
                guard let self else {
                    return
                }
                var next = self.values
                for (key, value) in changes {
                    next[key] = value
                }
                self.values = next
            }
        }
    }

    func testTheGateNeverRunsMoreWorkThanItsLimit() async {
        for limit in [1, 2] {
            let gate = BagLookWorkGate(limit: limit)
            let meter = Meter()
            await withTaskGroup(of: Int.self) { group in
                for index in 0..<8 {
                    group.addTask {
                        await gate.run { () -> Int in
                            // The work is slow enough for the others to be asked for their places meanwhile.
                            meter.enter()
                            Thread.sleep(forTimeInterval: 0.01)
                            meter.leave()
                            return index
                        }
                    }
                }
                var results: [Int] = []
                for await value in group {
                    results.append(value)
                }
                XCTAssertEqual(results.sorted(), Array(0..<8), "every piece of work ran")
            }
            let highest = meter.highest
            XCTAssertLessThanOrEqual(highest, limit, "no more than \(limit) look at a time")
            XCTAssertGreaterThan(highest, 0)
            let running = await gate.runningCount
            XCTAssertEqual(running, 0, "every place was given back")
        }
    }

    func testTheGateHandsItsPlaceOnWithoutLosingIt() async {
        let gate = BagLookWorkGate(limit: 1)
        let first = await gate.run { 1 }
        let second = await gate.run { 2 }
        XCTAssertEqual(first + second, 3)
        let running = await gate.runningCount
        XCTAssertEqual(running, 0)
    }

    @MainActor
    func testChangesWithinOnePauseArePublishedAsOneUpdate() async throws {
        let holder = Holder()
        let fired = Counter()
        func watch() {
            withObservationTracking {
                _ = holder.values
            } onChange: {
                fired.add()
            }
        }
        watch()
        for index in 0..<5 {
            holder.batch.set("bag-\(index)", index)
        }
        XCTAssertTrue(holder.values.isEmpty, "nothing is shown before the pause")
        XCTAssertNotNil(holder.batch.pendingChange(for: "bag-3") as Any?, "the change waits")
        try await Task.sleep(for: .milliseconds(200))
        XCTAssertEqual(holder.values.count, 5)
        XCTAssertEqual(fired.value, 1, "five looks, one state change of the observed dictionary")
    }

    @MainActor
    func testFlushShowsWhatWaitsAtOnceAndAFlushWithNothingIsSilent() {
        let holder = Holder()
        holder.batch.set("a", 1)
        holder.batch.set("b", nil)
        holder.batch.flush()
        XCTAssertEqual(holder.values, ["a": 1])
        let fired = Counter()
        withObservationTracking {
            _ = holder.values
        } onChange: {
            fired.add()
        }
        holder.batch.flush()
        XCTAssertEqual(fired.value, 0, "nothing waited, nothing published")
    }

    @MainActor
    func testACancelledBatchPublishesNothing() async throws {
        let holder = Holder()
        holder.batch.set("a", 1)
        holder.batch.cancel()
        try await Task.sleep(for: .milliseconds(50))
        XCTAssertTrue(holder.values.isEmpty)
        XCTAssertNil(holder.batch.pendingChange(for: "a") as Any?)
    }
}
