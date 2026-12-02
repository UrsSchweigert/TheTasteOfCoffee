import SwiftUI

/// The rule for every list of the app (owner, 2026-12-02, M2-T112): when something is removed from a list, the removed row
/// goes and the rows below move up in a short, calm slide, never a jump. One helper, so the look is the same everywhere:
/// `animatesRemovals(of:)` on the list or the container, keyed on the ids of what it shows.
///
/// - The motion is 0.25 s, eased. With Reduce Motion on there is no movement at all (`animation(reduceMotion:)` is nil):
///   the row is simply gone.
/// - The key is the SET of ids, not the rows: a row that changes (a score, a label) or moves (a reorder) does not start an
///   animation, a removal does. A list that is rebuilt from the store keeps its row identities (`Identifiable` with the
///   store's id), so the slide is a move and not a redraw.
/// - A removal that fails changes no ids, so nothing animates away and back: the row stays where it is.
enum RemovalMotion {
    /// How long the rows below take to move up.
    static let duration: TimeInterval = 0.25

    /// The animation of a removal; nil (none) with Reduce Motion.
    static func animation(reduceMotion: Bool) -> Animation? {
        reduceMotion ? nil : .easeInOut(duration: duration)
    }
}

/// What a list showed before and after its last reload: whether the last change took a row away. Models that must not
/// animate any other change (the title screen's list animates no finish or put back, M2-T68) keep one and hand
/// `removedLast` to `animatesRemovals(whenRemoved:value:)`.
struct RemovalTracker<ID: Hashable>: Equatable {
    private(set) var ids: Set<ID> = []
    /// True when the last `update` no longer had an id the one before had.
    private(set) var removedLast = false

    mutating func update(_ newIDs: [ID]) {
        let new = Set(newIDs)
        removedLast = !ids.subtracting(new).isEmpty
        ids = new
    }
}

private struct AnimatesRemovals<ID: Hashable>: ViewModifier {
    let ids: Set<ID>
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    func body(content: Content) -> some View {
        content.animation(RemovalMotion.animation(reduceMotion: reduceMotion), value: ids)
    }
}

private struct AnimatesRemovalsOnly<Value: Equatable>: ViewModifier {
    let removed: Bool
    let value: Value
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    func body(content: Content) -> some View {
        // Any other change of `value` gets no animation at all, as before.
        content.animation(removed ? RemovalMotion.animation(reduceMotion: reduceMotion) : nil, value: value)
    }
}

extension View {
    /// Animates the rows below a removed row moving up (M2-T112). `ids` are the ids of everything the list shows.
    func animatesRemovals<ID: Hashable>(of ids: some Collection<ID>) -> some View {
        modifier(AnimatesRemovals(ids: Set(ids)))
    }

    /// The same, for a list that animates nothing else: `removed` is `RemovalTracker.removedLast`, `value` what the
    /// list shows.
    func animatesRemovals<Value: Equatable>(whenRemoved removed: Bool, value: Value) -> some View {
        modifier(AnimatesRemovalsOnly(removed: removed, value: value))
    }
}
