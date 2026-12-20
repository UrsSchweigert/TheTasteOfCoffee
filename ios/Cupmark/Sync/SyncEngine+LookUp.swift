import Foundation
import SwiftData

// The pending bean look-up (M2-T25). Part of `SyncEngine` (SyncEngine.swift); split out in M19-T74 without a change of behaviour.
extension SyncEngine {
    // MARK: - Pending bean look-up (M2-T25)

    /// A bean scanned while the lookup could not answer: `GET /barcodes/{barcode}`, then
    /// `GET /barcodes/{barcode}/open_food_facts`.
    /// - 200 from the catalogue: that bean is used (`adoptBean`), without asking.
    /// - An Open Food Facts hit: kept on the bean, and the operation waits for the user's
    ///   confirmation (`awaitConfirmation`); what depends on the bean waits with it.
    /// - An Open Food Facts miss (404): the operation waits for the user to describe the bean or
    ///   skip that (`awaitDescription`, docs/04 F1 step 4); what depends on it waits with it.
    /// - A bean with no live shelf entry (its form was never saved, or its entries are gone) is
    ///   dropped without a request.
    /// - 409 from Open Food Facts: the barcode got a bean meanwhile; the next attempt finds it.
    /// - No network, 5xx, 429 (throttling, or the daily lookup cap of the Open Food Facts route):
    ///   the look-up waits for its next attempt (backoff, or `lookUpLimitWait` for the cap)
    ///   without holding the queue.
    func lookUpBean(_ sequence: Int, _ localID: UUID) async throws -> Outcome {
        guard let bean = try store.bean(localID: localID) else {
            return try await drop(sequence)
        }
        if bean.serverID != nil {
            let isLast = try complete(sequence, localID: localID)
            settle(bean, isLast: isLast)
            try await store.saveFollowed()
            return .next
        }
        if !bean.hasLiveShelfEntries {
            // Nothing on the device needs it: no catalogue bean is made for it.
            try store.dropPendingBean(bean)
            try await store.saveFollowed()
            return .next
        }
        guard let barcode = bean.barcode.flatMap({ code in LookupBarcode(code) }) else {
            // Nothing to look up: created from what it has.
            return try await createAfterLookUp(sequence, localID)
        }
        // A look-up counts as an attempt, so a failing one backs off.
        if let operation = try store.outboxOperation(sequence: sequence) {
            operation.attemptCount += 1
            try await store.saveFollowed()
        }

        switch await call({ try await self.client.lookupBarcode(barcode) }) {
        case .value(let server):
            return try await adoptBean(server, sequence, localID)
        case .cancelled:
            return .cancelled
        case .failed(.notFound):
            break
        case .failed(let error):
            return try await lookUpFailed(error, sequence, localID, openFoodFactsRoute: false)
        }

        switch await call({ try await self.client.lookupOpenFoodFacts(barcode) }) {
        case .value(let product):
            guard let current = try store.bean(localID: localID),
                  let operation = try store.outboxOperation(sequence: sequence) else {
                return try await drop(sequence)
            }
            // A failed save drops these changes with the sync store's context (`saveFollowed`).
            current.holdOpenFoodFactsProduct(product)
            operation.actionRaw = OutboxAction.awaitConfirmation.rawValue
            operation.attemptCount = 0
            operation.nextAttemptAt = Date.distantPast
            try await store.saveFollowed()
            return .deferred
        case .cancelled:
            return .cancelled
        case .failed(.notFound):
            // No product: the user describes the bean, or skips that, next time (F1 step 4).
            return try await askForDescription(sequence)
        case .failed(.conflict):
            // The barcode points to a bean now: the next attempt's catalogue lookup finds it.
            return try await deferLookUp(sequence, by: backoffDelay(sequence))
        case .failed(let error):
            return try await lookUpFailed(error, sequence, localID, openFoodFactsRoute: true)
        }
    }

    /// The look-up found no bean and no product (or had no barcode): the operation becomes the
    /// bean's create and is sent at once.
    private func createAfterLookUp(_ sequence: Int, _ localID: UUID) async throws -> Outcome {
        guard let operation = try store.outboxOperation(sequence: sequence) else {
            return .next
        }
        operation.actionRaw = OutboxAction.create.rawValue
        operation.attemptCount = 0
        operation.nextAttemptAt = Date.distantPast
        try await store.saveFollowed()
        return try await createBean(sequence, localID)
    }

    /// The operation waits for the user's description (`awaitDescription`). When the save
    /// fails the operation stays the look-up it was (the change is dropped with the sync store's
    /// context, `saveFollowed`), so no question is shown that the store does not hold, and the
    /// look-up is tried again.
    private func askForDescription(_ sequence: Int) async throws -> Outcome {
        guard let operation = try store.outboxOperation(sequence: sequence) else {
            return .next
        }
        operation.actionRaw = OutboxAction.awaitDescription.rawValue
        operation.attemptCount = 0
        operation.nextAttemptAt = Date.distantPast
        try await store.saveFollowed()
        return .deferred
    }

    /// A failed catalogue or Open Food Facts lookup. Nothing was written on the server, so
    /// there is nothing to check before the next attempt.
    private func lookUpFailed(_ error: APIError, _ sequence: Int, _ localID: UUID, openFoodFactsRoute: Bool) async throws -> Outcome {
        if openFoodFactsRoute, case .tooManyRequests = error {
            // The daily lookup cap: try again later, and let everything else go meanwhile.
            return try await deferLookUp(sequence, by: SyncEngine.lookUpLimitWait)
        }
        if error.isRetryable {
            return try await deferLookUp(sequence, by: backoffDelay(sequence))
        }
        switch error {
        case .unauthorized:
            return .signInRequired
        case .badRequest:
            return try await park(sequence, .rejected, resource: .bean, localID: localID)
        default:
            return try await park(sequence, .unexpectedResponse, resource: .bean, localID: localID)
        }
    }

    /// The backoff after the operation's attempts so far.
    func backoffDelay(_ sequence: Int) throws -> TimeInterval {
        let attempts = try store.outboxOperation(sequence: sequence)?.attemptCount ?? 1
        return backoff.delay(afterAttempt: max(1, attempts), jitter: jitter())
    }

    /// The look-up (or the create of a bean from a catalogue coffee, M7-T26) waits `seconds`
    /// without holding the queue.
    func deferLookUp(_ sequence: Int, by seconds: TimeInterval) async throws -> Outcome {
        if let operation = try store.outboxOperation(sequence: sequence) {
            operation.nextAttemptAt = now().addingTimeInterval(seconds)
            try await store.saveFollowed()
        }
        return .deferred
    }
}
