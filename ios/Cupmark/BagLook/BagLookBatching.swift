import CoreGraphics
import Foundation

/// What one bag shows of its look, published as one group (M14-T63): the look, its whole picture where it has one, and
/// whether the look is still being made. One value, so the look's body and its label (or its picture) are ready in
/// the same frame and the pop-in is never shown for half of them.
struct BagMade {
    var look: BagLook?
    var photo: CGImage?
    var making = false
}

/// Runs the bag-look work (`BagLookMaker.make`: Vision text and mask requests, image encoding) one or a few at a time,
/// off the main actor at utility priority (M14-T56). Build 100 froze while a flood of looks ran at once next to the
/// main thread's layout: every finished look then changed the observed state of the whole Home.
actor BagLookWorkGate {
    /// The app's gate: one look at a time, so a shelf of bags never starts a dozen text recognitions together.
    static let shared = BagLookWorkGate(limit: 1)

    private let limit: Int
    private var running = 0
    private var waiting: [CheckedContinuation<Void, Never>] = []

    init(limit: Int) {
        self.limit = max(1, limit)
    }

    /// Waits for a free place, runs `work` detached at utility priority, and gives the place back.
    func run<Result: Sendable>(_ work: @escaping @Sendable () -> Result) async -> Result {
        await acquire()
        let result = await Task.detached(priority: .utility, operation: work).value
        release()
        return result
    }

    /// Places running now (for tests).
    var runningCount: Int {
        running
    }

    private func acquire() async {
        if running < limit {
            running += 1
            return
        }
        // The place is handed over by `release`, so `running` does not change while a caller waits.
        await withCheckedContinuation { continuation in
            waiting.append(continuation)
        }
    }

    private func release() {
        if waiting.isEmpty {
            running -= 1
        } else {
            waiting.removeFirst().resume()
        }
    }
}

/// Collects the changes of one observed dictionary and publishes them as one update, at most once per `delay`
/// (M14-T56): a finished look is not a state change of its own, so the screens that read the looks re-render once
/// for a group of them. A change is `nil` to remove a key.
@MainActor
final class LookBatch<Key: Hashable, Value> {
    typealias Changes = [Key: Value?]

    /// Applies the changes in one assignment of the observed property. Set by the owner after its own setup.
    var onFlush: ((Changes) -> Void)?

    private var pending: Changes = [:]
    private var scheduled: Task<Void, Never>?
    private let delay: Duration

    init(delay: Duration = .milliseconds(250)) {
        self.delay = delay
    }

    /// The change waiting for `key`: nil when none waits, `.some(nil)` for a removal, `.some(value)` for a value.
    func pendingChange(for key: Key) -> Value?? {
        pending[key]
    }

    func set(_ key: Key, _ value: Value?) {
        pending[key] = .some(value)
        scheduleFlush()
    }

    /// Publishes what waits now.
    func flush() {
        scheduled?.cancel()
        scheduled = nil
        guard !pending.isEmpty else {
            return
        }
        let changes = pending
        pending = [:]
        onFlush?(changes)
    }

    /// Drops what waits without publishing it.
    func cancel() {
        scheduled?.cancel()
        scheduled = nil
        pending = [:]
    }

    private func scheduleFlush() {
        guard scheduled == nil else {
            return
        }
        scheduled = Task { [weak self, delay] in
            try? await Task.sleep(for: delay)
            guard !Task.isCancelled else {
                return
            }
            self?.flush()
        }
    }
}
