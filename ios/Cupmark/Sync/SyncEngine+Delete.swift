import Foundation
import SwiftData

// Deletes: `DELETE` of a shelf entry, brew or recipe. Part of `SyncEngine` (SyncEngine.swift); split out in M19-T74 without a change of behaviour.
extension SyncEngine {
    // MARK: - Delete

    /// `DELETE` of a shelf entry, brew or recipe. 2xx and 404 both mean the server has no
    /// such item any more; 409 (shelf entries only) brings the entry back.
    func delete<Model: PersistentModel & ServerIdentified>(
        _ sequence: Int,
        _ localID: UUID,
        resource: OutboxResource,
        find: (UUID) throws -> Model?,
        send: (ResourceID) async throws -> Void
    ) async throws -> Outcome {
        guard let item = try find(localID) else {
            return try await drop(sequence)
        }
        guard let serverID = item.serverID else {
            // Its create never reached the server.
            return try await removeLocally(sequence, localID, find: find)
        }
        guard let id = ResourceID(serverID) else {
            return try await park(sequence, .unexpectedResponse, resource: resource, localID: localID)
        }

        try await markSending(sequence)
        switch await call({ try await send(id) }) {
        case .value, .failed(.notFound):
            return try await removeLocally(sequence, localID, find: find)
        case .cancelled:
            return .cancelled
        case .failed(.conflict) where resource == .shelfEntry:
            // Brews the device does not have yet still reference the entry: it stays.
            guard let current = try find(localID) else {
                return try await drop(sequence)
            }
            let isLast = try complete(sequence, localID: localID)
            current.syncState = isLast ? .synced : .pendingUpdate
            current.syncIssue = .deleteRestored
            try await store.saveFollowed()
            return .next
        case .failed(let error):
            return try await failure(error, sequence, resource: resource, localID: localID)
        }
    }
}
