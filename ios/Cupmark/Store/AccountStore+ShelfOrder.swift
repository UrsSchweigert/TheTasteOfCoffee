import Foundation
import SwiftData

// The order of the bags on the shelf (M2-T78, ADR 0041). Only current bags (not finished, not
// removed on the device) have a place in it. The order lives in `StoredShelfEntry.position`
// and is synced with the entry (a PUT is a full replace, so the body always carries the
// current value, `apiInput()`); two devices that change it meanwhile are resolved per entry by
// the last write to reach the server (ADR 0025), and the duplicates or gaps that can leave are
// repaired by the reading order below, never written back on their own.

/// The reading order of the current bags. Pure, so it is tested without a store.
enum ShelfOrder {
    /// The contract's largest `position` (0 to 9999).
    static let maxPosition = 9999

    /// What one bag is ordered by.
    struct Key: Equatable, Sendable {
        let position: Int?
        /// `purchase_date`, `YYYY-MM-DD`, so it sorts as a string.
        let purchaseDateRaw: String
        let createdAt: Date
        let localID: UUID
    }

    /// Bags with a position first, lower first; bags without one after them. Within the same
    /// position (a duplicate after a conflict) and among the bags without one, the shelf's own
    /// order decides: latest purchase first, then latest made on the device, then the local id,
    /// so an upgraded store keeps its carousel as it was and the order is total.
    static func areInIncreasingOrder(_ lhs: Key, _ rhs: Key) -> Bool {
        switch (lhs.position, rhs.position) {
        case let (left?, right?) where left != right:
            return left < right
        case (.some, nil):
            return true
        case (nil, .some):
            return false
        default:
            break
        }
        if lhs.purchaseDateRaw != rhs.purchaseDateRaw {
            return lhs.purchaseDateRaw > rhs.purchaseDateRaw
        }
        if lhs.createdAt != rhs.createdAt {
            return lhs.createdAt > rhs.createdAt
        }
        return lhs.localID.uuidString < rhs.localID.uuidString
    }

    /// Where one bag stands among the current bags: whether "Move up" and "Move down" can move it,
    /// and whether it is the first, the default for Add Brew. The one rule of the scene's tiles and
    /// of the bag screen's buttons (M2-T78).
    struct Place: Equatable, Sendable {
        let canMoveUp: Bool
        let canMoveDown: Bool
        let isFirst: Bool

        /// Not a current bag: no place, nothing to move.
        static let none = Place(canMoveUp: false, canMoveDown: false, isFirst: false)

        /// There is another current bag to move past.
        var isOffered: Bool { canMoveUp || canMoveDown }
    }

    /// The place of `id` in `ids` (the current bags in order); `.none` when it is not in them.
    static func place(of id: UUID, in ids: [UUID]) -> Place {
        guard let index = ids.firstIndex(of: id) else {
            return .none
        }
        return Place(canMoveUp: index > 0, canMoveDown: index < ids.count - 1, isFirst: index == 0)
    }

    /// `ids` with `id` moved to `index` (clamped to the list), nil when `id` is not in it or
    /// stays where it is.
    static func moving(_ id: UUID, to index: Int, in ids: [UUID]) -> [UUID]? {
        guard let from = ids.firstIndex(of: id) else {
            return nil
        }
        let target = max(0, min(index, ids.count - 1))
        guard target != from else {
            return nil
        }
        var moved = ids
        moved.remove(at: from)
        moved.insert(id, at: target)
        return moved
    }
}

extension ShelfOrder {
    /// The current bags of `entries` in the user's order.
    static func current(_ entries: [StoredShelfEntry]) -> [StoredShelfEntry] {
        entries
            .filter(\.isCurrent)
            .sorted { lhs, rhs in areInIncreasingOrder(lhs.shelfOrderKey, rhs.shelfOrderKey) }
    }
}

extension StoredShelfEntry {
    var shelfOrderKey: ShelfOrder.Key {
        ShelfOrder.Key(position: position, purchaseDateRaw: purchaseDateRaw, createdAt: createdAt, localID: localID)
    }

    /// On the shelf now: not finished and not removed on the device.
    var isCurrent: Bool {
        !finished && syncState != .pendingDelete
    }
}

extension AccountStore {
    /// The current bags in the user's order (`ShelfOrder`): the title screen's shelf scene, and
    /// its first bag is the default for Add Brew. Reads only.
    func currentShelfEntriesInOrder() throws -> [StoredShelfEntry] {
        try ShelfOrder.current(shelfEntries())
    }

    /// The bag Add Brew starts with when no bag is selected: the first current bag, nil without
    /// one.
    func defaultBrewBag() throws -> StoredShelfEntry? {
        try currentShelfEntriesInOrder().first
    }

    /// Moves the current bag `localID` to `index` of the current bags (clamped), in one write:
    /// every current bag gets the position of its place, 0, 1, 2 …, and each one whose position
    /// changed is queued as an update in the same save (a create or update not sent yet carries
    /// it). Returns false and writes nothing when the bag is not current or stays where it is.
    /// On failure nothing is changed: the write runs apart (`writeApart`), and reads the bags
    /// there.
    @discardableResult
    func moveShelfEntry(_ localID: UUID, to index: Int) throws -> Bool {
        guard ShelfOrder.moving(localID, to: index, in: try currentShelfEntriesInOrder().map(\.localID)) != nil else {
            return false
        }
        return try writeApart { () throws -> Bool in
            let current = try currentShelfEntriesInOrder()
            guard let order = ShelfOrder.moving(localID, to: index, in: current.map(\.localID)) else {
                return false
            }
            let byID = Dictionary(current.map { entry in (entry.localID, entry) }, uniquingKeysWith: { first, _ in first })
            let ordered = order.compactMap { id in byID[id] }
            for entry in renumber(ordered) {
                try stagePositionEdit(of: entry)
            }
            try save()
            return true
        }
    }

    /// Moves the current bag `localID` one place earlier (`offset` -1) or later (+1): "Move up"
    /// and "Move down". False at either end.
    @discardableResult
    func moveShelfEntry(_ localID: UUID, by offset: Int) throws -> Bool {
        let ids = try currentShelfEntriesInOrder().map(\.localID)
        guard let from = ids.firstIndex(of: localID), ids.indices.contains(from + offset) else {
            return false
        }
        return try moveShelfEntry(localID, to: from + offset)
    }

    // MARK: - Staged by other writes (no save of their own)

    /// Puts the new, not yet saved `entry` in front of every current bag: the position below the
    /// lowest one, or 0 when no current bag has one. When the lowest is already 0 the others are
    /// renumbered 1, 2 … behind it, and each one whose position changed is queued. The entry
    /// itself is not queued here: its own create carries the position. Bags without a position
    /// are left as they are while there is room, so a shelf that was never ordered stays so.
    func placeInFront(_ entry: StoredShelfEntry) throws {
        let others = try currentShelfEntriesInOrder().filter { other in other.localID != entry.localID }
        let lowest = others.compactMap(\.position).min()
        switch lowest {
        case nil:
            entry.position = 0
        case let lowest? where lowest > 0:
            // `lowest` is at most the maximum, so one below it is in range.
            entry.position = lowest - 1
        default:
            entry.position = 0
            for other in renumber(others, from: 1) {
                try stagePositionEdit(of: other)
            }
        }
    }

    /// Puts `entry`, just put back on the shelf, behind every current bag: one more than the
    /// highest position. When a current bag has no position (it would sort after the entry) or
    /// the highest is the contract's maximum, every current bag is renumbered, the entry last,
    /// and each other one whose position changed is queued. The caller queues `entry` itself.
    func placeAtEnd(_ entry: StoredShelfEntry) throws {
        let others = try currentShelfEntriesInOrder().filter { other in other.localID != entry.localID }
        let positions = others.compactMap(\.position)
        if positions.count == others.count, (positions.max() ?? -1) < ShelfOrder.maxPosition {
            entry.position = (positions.max() ?? -1) + 1
            return
        }
        for other in renumber(others + [entry]) where other.localID != entry.localID {
            try stagePositionEdit(of: other)
        }
    }

    /// Sets the positions `start`, `start + 1` … (at most the contract's maximum) on `ordered` and
    /// returns the entries whose position changed. Queues nothing.
    private func renumber(_ ordered: [StoredShelfEntry], from start: Int = 0) -> [StoredShelfEntry] {
        var changed: [StoredShelfEntry] = []
        for (offset, entry) in ordered.enumerated() {
            let position = min(start + offset, ShelfOrder.maxPosition)
            if entry.position != position {
                entry.position = position
                changed.append(entry)
            }
        }
        return changed
    }

    /// Records a position change of `entry` as a local edit and queues it, as `markUpdated` does,
    /// without saving: the caller saves once for every bag it changed.
    private func stagePositionEdit(of entry: StoredShelfEntry) throws {
        entry.syncState = entry.syncState.afterLocalEdit
        try enqueueEdit(of: entry)
    }
}
