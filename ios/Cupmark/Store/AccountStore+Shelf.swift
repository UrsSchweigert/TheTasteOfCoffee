import Foundation
import SwiftData

// Reads and writes the shelf screens need (M2-T18). Like every `AccountStore` write, a write
// here changes the models and saves in one step on the caller's actor, so the sync engine,
// which shares the context, never sees half of it (ADR 0025).

extension StoredShelfEntry {
    /// The brews on this device that reference the entry, not counting brews removed on the
    /// device (`pendingDelete`). While it is above 0 the bean cannot change (D14) and the
    /// entry cannot be removed (ADR 0012).
    var liveBrewCount: Int {
        brews.filter { brew in brew.syncState != .pendingDelete }.count
    }

    /// Whole days from the roast date to the day `date` falls on in `calendar`'s time zone
    /// (`BrewDerivedValues.daysSinceRoast`), nil without a roast date or before it.
    func daysSinceRoast(on date: Date, calendar: Calendar = .current) -> Int? {
        BrewDerivedValues.daysSinceRoast(roastDate: roastDate, brewedAt: date, calendar: calendar)
    }
}

extension AccountStore {
    /// Every bean on this device (the catalogue cache and beans made here), for the bean
    /// choice of a shelf entry. Beans with a server id first, then by local id, so the order
    /// is stable.
    func beans() throws -> [StoredBean] {
        try context.fetch(FetchDescriptor<StoredBean>()).sorted { lhs, rhs in
            switch (lhs.serverID, rhs.serverID) {
            case let (left?, right?): return left < right
            case (.some, nil): return true
            case (nil, .some): return false
            case (nil, nil): return lhs.localID.uuidString < rhs.localID.uuidString
            }
        }
    }

    /// Marks `entry` finished (`true`) or puts it back on the shelf (`false`), M2-T67, ADR 0038.
    /// The user does this by hand only; nothing else calls it.
    ///
    /// The change is an edit like any other of the entry (`markUpdated`): one write that sets the
    /// flag, makes the entry `pendingUpdate` (a `pendingCreate` stays one) and queues it in the
    /// same save. An update or create that is not sent yet already carries it, so setting it
    /// again before the next sync, or back and forth, still leaves one operation; a parked
    /// operation of the entry stops the queueing until the user resolves the flag (ADR 0025).
    /// The body is built from the entry when it is sent, so it has the bean, dates and lists as
    /// they are then, and `finished` as a boolean. The bean does not change, so the bean rule for
    /// entries with brews (D14) does not apply, and brews are not touched: a finished bag keeps
    /// them, and a 409 on the `PUT` reverts only the bean as before.
    ///
    /// The order of the current bags (M2-T78, ADR 0041) follows in the same save: a finished bag
    /// leaves it (its position is removed), a bag put back joins it at the end (`placeAtEnd`, which
    /// may renumber the other current bags and queue them too).
    ///
    /// Returns false and writes nothing when the entry already has the value or is removed on the
    /// device (`pendingDelete`). On failure nothing is changed (`write`).
    @discardableResult
    func setFinished(_ finished: Bool, for entry: StoredShelfEntry) throws -> Bool {
        guard entry.syncState != .pendingDelete, entry.finished != finished else {
            return false
        }
        try write {
            entry.finished = finished
            if finished {
                entry.position = nil
            } else {
                try placeAtEnd(entry)
            }
            try markUpdated(entry)
        }
        return true
    }

    /// The local copy of a catalogue bean the API returned (lookup, confirmation or pick-list
    /// entry), inserted as `synced` if the device has none. A synced copy takes the server's
    /// values; a copy with local changes keeps them. Does not save: the caller saves it with
    /// the shelf entry that names it, so both are on disk together or not at all.
    func catalogueBean(_ bean: API.Bean) throws -> StoredBean {
        if let local = try self.bean(serverID: bean.beanId) {
            if local.syncState == .synced, try outboxOperations(for: local.localID).isEmpty {
                local.apply(bean)
            }
            return local
        }
        let copy = StoredBean(bean)
        copy.syncState = .synced
        context.insert(copy)
        return copy
    }
}
