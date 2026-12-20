import Foundation
import SwiftData

// A brew's `PUT` and the check of its bag before a plain edit (ADR 0104 point 4). Part of `SyncEngine` (SyncEngine.swift).
extension SyncEngine {
    /// `PUT /brews/{brew_id}` of a plain update or of a move. `shelfEntryID`, when given, is sent instead of the brew's
    /// own bag: the server's, which this device does not have as a bag (see `takeServerBag`).
    func replaceBrew(_ sequence: Int, _ localID: UUID, countsAttempt: Bool = true, shelfEntryID: String? = nil) async throws -> Outcome {
        try await replace(
            sequence, localID, resource: .brew, countsAttempt: countsAttempt,
            find: store.brew(localID:),
            body: { (brew: StoredBrew) in
                var input = try brew.apiInput()
                if let shelfEntryID {
                    input.shelfEntryId = shelfEntryID
                }
                return input
            },
            put: { id, body in try await self.client.replaceBrew(id, with: body) },
            get: { id in _ = try await self.client.getBrew(id) },
            accept: { (brew: StoredBrew, server: API.Brew) in _ = try? brew.apply(server.values) }
        )
    }

    enum BagCheck {
        /// Send the `PUT` now; `counted` when the read already counted the attempt. `serverShelfEntryID` is the
        /// server's bag to send although the brew here could not be put on it (the device has no such bag, or has it
        /// removed); nil sends the brew's own bag.
        case proceed(counted: Bool, serverShelfEntryID: String? = nil)
        /// The operation ended (dropped, removed, parked) or must wait.
        case finished(Outcome)
    }

    /// Whether a move of the brew is queued now: the operation being sent was turned into one while a read was on its
    /// way (`AccountStore.moveBrews` turns an unsent `update` into `moveBrew`), or another one waits. Then the bag on
    /// the device is the newer word and must not be replaced by the server's.
    private func moveQueued(_ sequence: Int, _ localID: UUID) throws -> Bool {
        if try store.outboxOperation(sequence: sequence)?.action == .moveBrew {
            return true
        }
        return try store.outboxOperations(for: localID).contains { operation in
            !operation.parked && operation.action == .moveBrew
        }
    }

    /// Before a brew `PUT` that does not itself move the brew (ADR 0104 point 4): `GET /brews/{brew_id}`, and when the
    /// server's `shelf_entry_id` differs from the brew's bag, the brew takes the server's bag before the body is built.
    /// A `PUT` is a full replace and the last write wins, so without this an edit made on a device that has not pulled
    /// a move made elsewhere (a rating, for example) would put the brew back on its old bag. The brew's photos and
    /// note are the brew's and stay with it. Nothing is flagged: the person made the move on the other device.
    /// - The brew is gone here, removed, or not on the server yet: nothing to read; `replace` handles it.
    /// - A move of this brew is queued (`moveBrew`), before the read or made while the read was on its way (checked
    ///   again after the answer): the bag on the device is the newer one; the brew is not touched and the `PUT` sends
    ///   it.
    /// - 404 on the brew: it is gone on the server, so it is removed here (as for a 404 on the `PUT`).
    /// - The server's bag is not on this device, or is removed here: the brew stays as it is, as the pull leaves it
    ///   until it has the bag, and the `PUT` sends the server's `shelf_entry_id`, so the edit goes out without moving
    ///   the brew back.
    /// - A failed read wrote nothing on the server: it backs off like a send.
    func takeServerBag(_ sequence: Int, _ localID: UUID) async throws -> BagCheck {
        guard let brew = try store.brew(localID: localID), brew.syncState != .pendingDelete,
              let serverID = brew.serverID, let id = ResourceID(serverID) else {
            return .proceed(counted: false)
        }
        if try moveQueued(sequence, localID) {
            return .proceed(counted: false)
        }
        // The read counts as an attempt, so a failing one backs off; the `PUT` after it is not counted again.
        if let operation = try store.outboxOperation(sequence: sequence) {
            operation.attemptCount += 1
            try await store.saveFollowed()
        }
        let server: API.Brew
        switch await call({ try await self.client.getBrew(id) }) {
        case .value(let value):
            server = value
        case .cancelled:
            return .finished(.cancelled)
        case .failed(.notFound):
            return .finished(try await removeLocally(sequence, localID, find: store.brew(localID:)))
        case .failed(let error):
            return .finished(try await failure(error, sequence, resource: .brew, localID: localID, answersTheWrite: false))
        }
        guard let current = try store.brew(localID: localID) else {
            return .finished(try await drop(sequence))
        }
        let serverBag = server.values.shelfEntryId
        if try moveQueued(sequence, localID) || current.syncState == .pendingDelete || current.shelfEntry?.serverID == serverBag {
            return .proceed(counted: true)
        }
        // A throw or a failed save drops this with the sync store's context (`saveFollowed`).
        if let entry = try store.shelfEntry(serverID: serverBag), entry.syncState != .pendingDelete {
            current.shelfEntry = entry
            try await store.saveFollowed()
            return .proceed(counted: true)
        }
        return .proceed(counted: true, serverShelfEntryID: serverBag)
    }
}
