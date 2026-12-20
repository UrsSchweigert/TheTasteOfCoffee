import Foundation
import SwiftData

// Moving brews to another bag (ADR 0104). Like every `AccountStore` write, the move changes the brews and queues their
// operations in one save on the caller's actor, so the sync engine never sees half of it (ADR 0025). It runs apart
// (`writeApart`).

/// Why a move of brews wrote nothing.
enum BrewMoveError: Error, Equatable {
    /// The target bag is removed on the device (`pendingDelete`) or no longer in the store.
    case targetRemoved
    /// A brew to move is removed on the device (`pendingDelete`) or no longer in the store.
    case brewRemoved
    /// One of the two stays on this device only (a test bag or its brew, ADR 0091) and the other does not. Such a
    /// brew would either never be sent or be sent naming a bag the server never gets.
    case localOnlyMismatch
}

extension AccountStore {
    /// Puts `brews` on `bag` (ADR 0104), in one write apart with one save: every brew gets `shelfEntry = bag`, becomes
    /// `pendingUpdate` (a `pendingCreate` stays one), and is queued (`stageMove`). Nothing else of a brew changes: its
    /// rating, `vocabularyVersion`, photos and private note stay as they are (photos and notes are the brew's, so they
    /// follow it). No network call and no entitlement are needed.
    ///
    /// - A brew already on `bag` is skipped; a brew listed twice moves once. An empty list does nothing.
    /// - Throws, and changes nothing, when the target is removed (`BrewMoveError.targetRemoved`), when any brew is
    ///   removed (`brewRemoved`), when any brew was stored with a newer vocabulary than `appVersion`
    ///   (`LocalStoreError.newerVocabulary`; such a brew is read-only), when a brew and the target are not both normal
    ///   or both local-only (`localOnlyMismatch`), and when the write itself fails. Every brew is checked before any is
    ///   changed, and a failure drops the whole write with its throwaway context.
    func moveBrews(_ brews: [StoredBrew], to bag: StoredShelfEntry, appVersion: Int = Vocabulary.version) throws {
        guard !brews.isEmpty else {
            return
        }
        var brewIDs: [UUID] = []
        for brew in brews where !brewIDs.contains(brew.localID) {
            brewIDs.append(brew.localID)
        }
        let bagID = bag.localID
        try writeApart {
            guard let target = try shelfEntry(localID: bagID), target.syncState != .pendingDelete else {
                throw BrewMoveError.targetRemoved
            }
            let targetIsLocalOnly = try isLocalOnly(target)
            var moving: [StoredBrew] = []
            for id in brewIDs {
                guard let brew = try brew(localID: id), brew.syncState != .pendingDelete else {
                    throw BrewMoveError.brewRemoved
                }
                guard brew.vocabularyVersion <= appVersion else {
                    throw LocalStoreError.newerVocabulary(version: brew.vocabularyVersion)
                }
                if brew.shelfEntry?.localID == target.localID {
                    continue
                }
                guard try isLocalOnly(brew) == targetIsLocalOnly else {
                    throw BrewMoveError.localOnlyMismatch
                }
                moving.append(brew)
            }
            guard !moving.isEmpty else {
                return
            }
            for brew in moving {
                brew.shelfEntry = target
                brew.syncState = brew.syncState.afterLocalEdit
                try stageMove(of: brew)
            }
            try save()
        }
    }

    /// Queues the move of `brew`, made inside the same write, as `moveBrew` (ADR 0104 point 4), so the engine sends it
    /// without taking the server's bag first. Does not save.
    /// - A local-only brew is never sent.
    /// - A create that is not sent yet carries the new bag anyway (the body is built when it is sent); so does an
    ///   unsent `moveBrew`.
    /// - An unsent `update` becomes the move: one operation, sent with the values of then.
    /// - A parked `update` becomes a parked move, so a redo sends the new bag and does not take the server's bag back;
    ///   any other parked operation stops the queueing, as for every edit (ADR 0025).
    /// - Otherwise (nothing queued, or an update or move that may be on its way) a new `moveBrew` goes after them.
    private func stageMove(of brew: StoredBrew) throws {
        // The rating does not change, but an edit never queues a brew whose rating is off its scale (`enqueueEdit`).
        try brew.checkRatingScale()
        if try isLocalOnly(brew) {
            return
        }
        let operations = try outboxOperations(for: brew.localID)
        let parked = operations.filter { operation in operation.parked }
        if !parked.isEmpty {
            for operation in parked where operation.action == .update {
                operation.actionRaw = OutboxAction.moveBrew.rawValue
            }
            return
        }
        let unsent = operations.filter { operation in !operation.sentWithoutAnswer }
        if unsent.contains(where: { operation in operation.action == .create || operation.action == .moveBrew }) {
            return
        }
        if let update = unsent.first(where: { operation in operation.action == .update }) {
            update.actionRaw = OutboxAction.moveBrew.rawValue
            return
        }
        try enqueue(.moveBrew, .brew, localID: brew.localID)
    }
}
