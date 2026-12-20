import os

/// A value of a test fake that code on another actor or thread reads or changes (a clock the store reads, a count a
/// hook or a fake client moves): kept behind a lock, so the fake is `Sendable` without `@unchecked` (M19-T75b).
final class Locked<Value: Sendable>: Sendable {
    private let state: OSAllocatedUnfairLock<Value>

    init(_ value: Value) {
        state = OSAllocatedUnfairLock(initialState: value)
    }

    /// The value now; a set replaces it whole. A change that reads the old value uses `change`.
    var value: Value {
        get { state.withLock { value in value } }
        set { state.withLock { value in value = newValue } }
    }

    /// Changes the value in one hold of the lock (a count, a list) and returns what `body` returns.
    @discardableResult
    func change<Result: Sendable>(_ body: @Sendable (inout Value) -> Result) -> Result {
        state.withLock(body)
    }
}
