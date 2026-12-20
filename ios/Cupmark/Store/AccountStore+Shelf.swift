import Foundation
import SwiftData

// Reads and writes the shelf screens need (M2-T18). Like every `AccountStore` write, a write
// here changes the models and saves in one step on the caller's actor, so the sync engine,
// which shares the context, never sees half of it (ADR 0025).

extension StoredShelfEntry {
    /// The brews on this device that reference the entry, not counting brews removed on the
    /// device (`pendingDelete`). While it is above 0 the entry cannot be removed (ADR 0012); since
    /// ADR 0064 the coffee can change, and these brews move with it.
    var liveBrewCount: Int {
        brews.filter { brew in brew.syncState != .pendingDelete }.count
    }

    /// The live brews that are rated: what moves to a new coffee as ratings (ADR 0064 point 16).
    var liveRatedBrewCount: Int {
        brews.filter { brew in brew.syncState != .pendingDelete && brew.rating != nil }.count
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
    /// Finishing the bag records the day `now` falls on in `calendar`'s time zone as its finished date (ADR 0086
    /// point 3); putting it back clears the date (`StoredShelfEntry.markFinished`).
    ///
    /// Returns false and writes nothing when the entry already has the value or is removed on the
    /// device (`pendingDelete`). On failure nothing is changed: the write runs apart (`writeApart`).
    @discardableResult
    func setFinished(
        _ finished: Bool,
        for entry: StoredShelfEntry,
        now: Date = Date(),
        calendar: Calendar = .current
    ) throws -> Bool {
        guard entry.syncState != .pendingDelete, entry.finished != finished else {
            return false
        }
        let localID = entry.localID
        try writeApart {
            guard let entry = try shelfEntry(localID: localID) else {
                throw WriteApartError.modelNotFound
            }
            entry.markFinished(finished, now: now, calendar: calendar)
            if finished {
                entry.position = nil
            } else {
                try placeAtEnd(entry)
            }
            try markUpdated(entry)
        }
        return true
    }

    // MARK: - Another coffee for the same bag (M2-T152, ADR 0064)

    /// Puts `entry` on `bean`, also while it has brews (ADR 0064): one local write of the bag and one queued update,
    /// offline too. The brews do not change and queue nothing: a brew's coffee is its bag's, so its rating, photos
    /// and notes follow, and the personal statistics with them. The bag keeps its dates (its finished date too), size,
    /// price, finished state, order, own characteristics, own name and own maker; its own package photo goes after the
    /// save (M2-T129).
    /// A pending scan the bag was the last live bag of is dropped with its operations. Returns false and writes
    /// nothing when the bag already has that coffee or is removed on the device. On failure nothing is changed: the
    /// write runs apart (`writeApart`), on the bag and the bean of its own context.
    @discardableResult
    func changeCoffee(of entry: StoredShelfEntry, to bean: StoredBean) throws -> Bool {
        guard entry.syncState != .pendingDelete, entry.bean?.localID != bean.localID else {
            return false
        }
        try writeApart {
            try stageCoffeeChange(of: try sameItem(entry), to: try sameItem(bean))
            try save()
        }
        return true
    }

    /// The change of `changeCoffee` without the save. Call it inside a write, with models of its context. Does
    /// nothing for the same coffee.
    func stageCoffeeChange(of entry: StoredShelfEntry, to bean: StoredBean) throws {
        guard entry.bean?.localID != bean.localID else {
            return
        }
        var orphanedScan: StoredBean?
        if let previous = entry.bean, try isOrphanedScan(previous, without: entry) {
            orphanedScan = previous
        }
        entry.bean = bean
        // The own label photo shows the old package (M2-T129): it goes after the save, and the bag falls back to the
        // new coffee's catalogue picture or none.
        stageBagLabelPhotoRemoval(ofShelfEntry: entry.localID)
        if let orphanedScan {
            try dropPendingBean(orphanedScan)
        }
        entry.syncState = entry.syncState.afterLocalEdit
        try enqueueCoffeeChange(of: entry)
    }

    /// Queues the coffee change as `changeBean` (ADR 0064 point 9), so the engine sends it without taking the
    /// server's coffee first. A create that is not sent yet carries the coffee anyway; an update that is not sent
    /// yet becomes the change (it is sent with the values of then); a parked operation stops the queueing, as for
    /// every edit (ADR 0025).
    private func enqueueCoffeeChange(of entry: StoredShelfEntry) throws {
        // A local-only bag (M7-T144) is never sent.
        if try isLocalOnly(entry) {
            return
        }
        let operations = try outboxOperations(for: entry.localID)
        if operations.contains(where: { operation in operation.parked }) {
            return
        }
        let unsent = operations.filter { operation in !operation.sentWithoutAnswer }
        if unsent.contains(where: { operation in operation.action == .create || operation.action == .changeBean }) {
            return
        }
        if let update = unsent.first(where: { operation in operation.action == .update }) {
            update.actionRaw = OutboxAction.changeBean.rawValue
            return
        }
        try enqueue(.changeBean, .shelfEntry, localID: entry.localID)
    }

    /// The local copy of a catalogue bean the API returned (lookup, confirmation or pick-list
    /// entry), inserted as `synced` if the device has none. A synced copy takes the server's
    /// values; a copy with local changes keeps them. Does not save: the caller saves it with
    /// the shelf entry that names it, so both are on disk together or not at all.
    func catalogueBean(_ bean: API.Bean) throws -> StoredBean {
        // Its roaster is held for the session only (M7-T26).
        catalogueSession.take(bean)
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
