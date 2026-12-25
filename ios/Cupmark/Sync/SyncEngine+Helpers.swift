import Foundation
import SwiftData

// The steps every operation shares: the request, marking as sent, failures, parking, dropping and settling. Part of `SyncEngine` (SyncEngine.swift); split out in M19-T74 without a change of behaviour.
extension SyncEngine {
    // MARK: - Helpers

    /// Runs one request, after checking that the engine's account is still signed in (if
    /// not, the engine stops and nothing is sent). `APIClient` throws only `APIError` and
    /// `CancellationError`.
    func call<Value: Sendable>(_ request: () async throws -> Value) async -> Answer<Value> {
        guard !isStopped, await isCurrentAccount(), !isStopped else {
            stop()
            return .cancelled
        }
        // Whatever the answer, the step that writes it begins now: every item is read again.
        defer { store.beginSyncStep() }
        do {
            return .value(try await request())
        } catch let error as APIError {
            return .failed(error)
        } catch {
            if error is CancellationError || Task.isCancelled {
                return .cancelled
            }
            return .failed(.invalidResponse)
        }
    }

    /// Counts the attempt and marks the operation as possibly on the server, on disk, before
    /// the request leaves. If the app is ended before the answer, the next launch knows.
    /// `sentBody`, when given, is saved on the operation: the encoded body of a create, sent
    /// again after an answer that never came. `countsAttempt` is false right after a read that
    /// was counted already. `idempotent` (a create, M19-T64): the operation's `Idempotency-Key`
    /// is made now if it has none, saved in the same save, and returned; a repeat reuses it.
    /// Returns nil when the operation is gone.
    @discardableResult
    func markSending(_ sequence: Int, sentBody: Data? = nil, countsAttempt: Bool = true, idempotent: Bool = false) async throws -> API.IdempotencyKey? {
        guard let operation = try store.outboxOperation(sequence: sequence) else {
            return nil
        }
        if countsAttempt {
            operation.attemptCount += 1
        }
        if let sentBody {
            operation.sentBody = sentBody
        }
        if idempotent, operation.idempotencyKey.map(APIClient.isValidIdempotencyKey) != true {
            operation.idempotencyKey = UUID().uuidString.lowercased()
        }
        operation.sentWithoutAnswer = true
        try await store.saveFollowed()
        return idempotent ? operation.idempotencyKey : nil
    }

    /// What an answer without a rule of its own means.
    /// `answersTheWrite` is false for the answer to a read made on the way: it then leaves
    /// `sentWithoutAnswer` as it is.
    func failure(
        _ error: APIError,
        _ sequence: Int,
        resource: OutboxResource,
        localID: UUID,
        answersTheWrite: Bool = true
    ) async throws -> Outcome {
        if answersTheWrite, !SyncEngine.mayHaveActed(error), let operation = try store.outboxOperation(sequence: sequence) {
            // The server said it did nothing, so no check is needed before the next send.
            operation.sentWithoutAnswer = false
            try await store.saveFollowed()
        }
        if error.isRetryable {
            return .retry
        }
        switch error {
        case .consentRequired:
            return try await holdForConsent(sequence)
        case .unauthorized:
            // After the client's refresh and retry: sign in again. Also the answer to a
            // write with a token of a deleted account (ADR 0017, Addendum).
            return .signInRequired
        case .badRequest:
            return try await park(sequence, .rejected, resource: resource, localID: localID)
        default:
            return try await park(sequence, .unexpectedResponse, resource: resource, localID: localID)
        }
    }

    /// Whether the server may have done the write although this error came back: the
    /// request was lost on the way back (transport), or the server failed while working
    /// (5xx), or the answer could not be read. 400, 401, 403, 404, 409 and 429 say it did nothing,
    /// and so do the transport failures in `neverSentCodes` (no connection was made).
    nonisolated static let neverSentCodes: Set<URLError.Code> = [
        .notConnectedToInternet, .cannotFindHost, .cannotConnectToHost, .dnsLookupFailed,
    ]

    nonisolated static func mayHaveActed(_ error: APIError) -> Bool {
        switch error {
        case .transport(let code):
            // These fail before a byte reaches the server.
            return !SyncEngine.neverSentCodes.contains(code)
        case .server, .serviceUnavailable, .undecodable, .invalidResponse, .unexpectedStatus:
            return true
        case .badRequest, .unauthorized, .entitlementRequired, .consentRequired, .notFound, .conflict, .tooManyRequests,
             .invalidRequest:
            // A 403 `entitlement_required` (ADR 0046) or `consent_required` (ADR 0120) is a refusal before the route
            // does anything.
            return false
        }
    }

    /// A 403 `consent_required` (ADR 0120): nothing was written on the server. The operation stays queued as it was, its
    /// attempt not counted, uploads are held and a pull is due (`AgreementsSyncState.noteConsentRefusal()`). A profile
    /// write or a delete is never refused by the contract and goes through the hold, so one so answered backs off
    /// instead of being sent again at once.
    func holdForConsent(_ sequence: Int) async throws -> Outcome {
        store.shared.agreements.noteConsentRefusal()
        guard let operation = try store.outboxOperation(sequence: sequence) else {
            return .next
        }
        if operation.resource == .profile || operation.action == .delete {
            return .retry
        }
        operation.attemptCount = max(0, operation.attemptCount - 1)
        try await store.saveFollowed()
        return .held
    }

    /// Parks the operation for good and flags its item.
    func park(_ sequence: Int, _ reason: OutboxParkReason, resource: OutboxResource?, localID: UUID) async throws -> Outcome {
        if let operation = try store.outboxOperation(sequence: sequence) {
            operation.parked = true
            operation.parkReason = reason
        }
        if let resource, let item = try trackedItem(resource, localID) {
            item.syncIssue = .rejected
        }
        try await store.saveFollowed()
        return .next
    }

    /// Removes an operation whose item is gone.
    func drop(_ sequence: Int) async throws -> Outcome {
        if let operation = try store.outboxOperation(sequence: sequence) {
            store.context.delete(operation)
        }
        try await store.saveFollowed()
        return .next
    }

    /// Removes the item and every operation of it; a brew takes its photos with it (M2-T42,
    /// `AccountStore.deleteFromDevice(_:)`).
    func removeLocally<Model: PersistentModel>(_ sequence: Int, _ localID: UUID, find: (UUID) throws -> Model?) async throws -> Outcome {
        try store.removeOutboxOperations(for: localID)
        if let item = try find(localID) {
            try store.deleteFromDevice(item)
        }
        try await store.saveFollowed()
        return .next
    }

    /// Removes the finished operation. True when the item has no other operation waiting.
    func complete(_ sequence: Int, localID: UUID) throws -> Bool {
        if let operation = try store.outboxOperation(sequence: sequence) {
            store.context.delete(operation)
        }
        let others = try store.outboxOperations(for: localID).filter { operation in
            operation.sequence != sequence && !operation.parked
        }
        return others.isEmpty
    }

    /// The sync state after a success: synced, unless more is queued or it is being deleted.
    func settle(_ item: some SyncTracked, isLast: Bool) {
        if item.syncState != .pendingDelete {
            item.syncState = isLast ? .synced : .pendingUpdate
        }
    }

    private func trackedItem(_ resource: OutboxResource, _ localID: UUID) throws -> (any SyncTracked)? {
        switch resource {
        case .bean: return try store.bean(localID: localID)
        case .shelfEntry: return try store.shelfEntry(localID: localID)
        case .brew: return try store.brew(localID: localID)
        case .recipe: return try store.recipe(localID: localID)
        case .profile:
            let profile = try store.profile()
            return profile?.localID == localID ? profile : nil
        }
    }
}
