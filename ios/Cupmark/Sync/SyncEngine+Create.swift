import Foundation
import SwiftData

// Creates: `POST` of a shelf entry, brew or recipe, and of a bean (with its catalogue coffee and adoption rules). Part of `SyncEngine` (SyncEngine.swift); split out in M19-T74 without a change of behaviour.
extension SyncEngine {
    // MARK: - Create

    /// `POST` of a shelf entry, brew or recipe, with the operation's `Idempotency-Key` (M19-T64, ADR 0101).
    /// - A first send builds the body from the item as it is now.
    /// - A repeat after an answer that never came (`sentWithoutAnswer`) sends the body it sent then, with the same key:
    ///   the server answers the first result if it stored it (200), or creates it now (201). The user may have edited
    ///   the item since; that edit is queued as an update behind this create (`enqueueEdit`), and the server would
    ///   answer 409 to the same key with another body.
    /// - 409 (the key was used for another body; it cannot happen while the body is kept) parks the operation: sending
    ///   it again could make a second item.
    func create<Model: PersistentModel & ServerIdentified, Body: Sendable & Codable, Response: Sendable>(
        _ sequence: Int,
        _ localID: UUID,
        resource: OutboxResource,
        find: (UUID) throws -> Model?,
        body makeBody: (Model) throws -> Body,
        serverID: (Response) -> String,
        post: (Body, API.IdempotencyKey) async throws -> Response,
        accept: (Model, Response) -> Void
    ) async throws -> Outcome {
        guard let item = try find(localID) else {
            return try await drop(sequence)
        }
        if item.serverID != nil {
            // Adopted or created meanwhile.
            let isLast = try complete(sequence, localID: localID)
            settle(item, isLast: isLast)
            try await store.saveFollowed()
            return .next
        }
        let body: Body
        do {
            body = try makeBody(item)
        } catch LocalStoreError.missingServerID {
            return try await park(sequence, .missingReference, resource: resource, localID: localID)
        } catch {
            return try await park(sequence, .notSendable, resource: resource, localID: localID)
        }

        let repeated = try isRepeat(sequence)
        let sent = try bodyToSend(sequence, current: body)
        guard let key = try await markSending(sequence, sentBody: try? JSONEncoder().encode(sent), idempotent: true) else {
            return try await drop(sequence)
        }
        switch await call({ try await post(sent, key) }) {
        case .value(let server):
            return try await created(sequence, localID, serverID: serverID(server), response: server, find: find, accept: accept)
        case .cancelled:
            return .cancelled
        case .failed(.notFound):
            // `POST /shelf`: the bean does not exist or was rejected; `POST /brews`: the
            // shelf entry does not exist. Sending it again cannot help.
            return try await park(sequence, .rejected, resource: resource, localID: localID)
        case .failed(let error):
            // A refusal of a repeat says nothing about the earlier send: the key stays tied to its body.
            return try await failure(error, sequence, resource: resource, localID: localID, answersTheWrite: !repeated)
        }
    }

    /// Whether this send of a create repeats one that may have reached the server (`sentWithoutAnswer`). Then only an
    /// answer that says what the server holds (2xx) ends that: a refusal of the repeat (no connection made, 401, 409,
    /// 429) leaves the flag, so the next send keeps the key with the body sent then, and a delete of the item still
    /// goes to the server (`createMayHaveReachedServer`).
    private func isRepeat(_ sequence: Int) throws -> Bool {
        try store.outboxOperation(sequence: sequence)?.sentWithoutAnswer ?? false
    }

    /// The body of a create: after an answer that never came, the one sent then (so the same key goes with the same
    /// body, ADR 0101); otherwise `current`, the item as it is now.
    private func bodyToSend<Body: Codable>(_ sequence: Int, current: Body) throws -> Body {
        guard let operation = try store.outboxOperation(sequence: sequence), operation.sentWithoutAnswer,
              let data = operation.sentBody, let sent = try? JSONDecoder().decode(Body.self, from: data) else {
            return current
        }
        return sent
    }

    /// Stores the server id and, when no later operation changes the item, the server values.
    private func created<Model: PersistentModel & ServerIdentified, Response>(
        _ sequence: Int,
        _ localID: UUID,
        serverID: String,
        response: Response,
        find: (UUID) throws -> Model?,
        accept: (Model, Response) -> Void
    ) async throws -> Outcome {
        guard let item = try find(localID) else {
            return try await drop(sequence)
        }
        let isLast = try complete(sequence, localID: localID)
        item.serverID = serverID
        if isLast, item.syncState != .pendingDelete {
            accept(item, response)
        }
        settle(item, isLast: isLast)
        try await store.saveFollowed()
        return .next
    }

    /// `POST /beans`. A 409 for a barcode the catalogue already has adopts that bean: the
    /// usual answer to a retried create whose first answer was lost.
    ///
    /// A bean from a catalogue coffee (`catalogue_coffee_id`, M7-T26, ADR 0067) follows the same
    /// rules with the coffee in place of the barcode, and two of its own:
    /// - 409: the coffee already has a bean (another person picked it, or this create's first
    ///   answer was lost). `GET /catalogue_coffees/{id}` names it, and `GET /beans/{bean_id}` gives
    ///   it, adopted like a barcode's (`adoptBean`). Without a `bean_id` (that bean was rejected)
    ///   the create is parked as `rejected`.
    /// - 404 (the lookup is switched off or not set up, or the server no longer knows the coffee):
    ///   parked as `catalogueCoffeeNotFound`, on the sync issues screen, where it can be tried
    ///   again or discarded. What names the bean is parked in turn when it comes (`missing_reference`);
    ///   nothing else waits for it.
    /// - A retryable failure (CoffeeDB down or over its limits is 503 or 429; also no network or
    ///   another 5xx), of the create or of the reads after a 409, backs off with the usual delay
    ///   (ADR 0025) but does not hold the queue: only the operations that need this bean wait
    ///   (`AccountStore.nextOutboxOperation(at:)`), as for a waiting look-up (ADR 0067 point 6).
    ///   A retried create after an answer that never came is safe: it carries the same
    ///   `Idempotency-Key` (M19-T64), so the server answers the first bean (200), or 409 and the
    ///   bean is adopted.
    func createBean(_ sequence: Int, _ localID: UUID) async throws -> Outcome {
        guard let bean = try store.bean(localID: localID) else {
            return try await drop(sequence)
        }
        if bean.serverID != nil {
            let isLast = try complete(sequence, localID: localID)
            settle(bean, isLast: isLast)
            try await store.saveFollowed()
            return .next
        }
        let body: API.BeanCreate
        do {
            body = try bean.apiCreate()
        } catch {
            return try await park(sequence, .notSendable, resource: .bean, localID: localID)
        }
        let repeated = try isRepeat(sequence)
        let sent = try bodyToSend(sequence, current: body)
        let barcode = bean.barcode.flatMap { code in LookupBarcode(code) }
        let catalogueCoffeeID = sent.catalogueCoffeeId

        guard let key = try await markSending(sequence, sentBody: try? JSONEncoder().encode(sent), idempotent: true) else {
            return try await drop(sequence)
        }
        let answer = await call({ try await self.client.createBean(sent, idempotencyKey: key) })
        if let catalogueCoffeeID {
            return try await createdCatalogueBean(answer, catalogueCoffeeID, sequence, localID, repeated: repeated)
        }
        switch answer {
        case .value(let server):
            return try await adoptBean(server, sequence, localID)
        case .cancelled:
            return .cancelled
        case .failed(.conflict):
            guard let barcode else {
                return try await park(sequence, .rejected, resource: .bean, localID: localID)
            }
            switch await call({ try await self.client.lookupBarcode(barcode) }) {
            case .value(let server):
                return try await adoptBean(server, sequence, localID)
            case .cancelled:
                return .cancelled
            case .failed(.notFound):
                return try await park(sequence, .rejected, resource: .bean, localID: localID)
            case .failed(let error):
                return try await failure(error, sequence, resource: .bean, localID: localID, answersTheWrite: !repeated)
            }
        case .failed(let error):
            // As in `create`: a refused repeat leaves the key tied to the body sent then.
            return try await failure(error, sequence, resource: .bean, localID: localID, answersTheWrite: !repeated)
        }
    }

    /// The answer to `POST /beans` for a bean from a catalogue coffee (M7-T26; see `createBean`).
    private func createdCatalogueBean(
        _ answer: Answer<API.Bean>,
        _ catalogueCoffeeID: API.Id,
        _ sequence: Int,
        _ localID: UUID,
        repeated: Bool
    ) async throws -> Outcome {
        switch answer {
        case .value(let server):
            return try await adoptBean(server, sequence, localID)
        case .cancelled:
            return .cancelled
        case .failed(.conflict):
            // The server wrote nothing; the coffee's bean is read instead.
            if let operation = try store.outboxOperation(sequence: sequence) {
                operation.sentWithoutAnswer = false
                try await store.saveFollowed()
            }
            return try await adoptCatalogueCoffeeBean(catalogueCoffeeID, sequence, localID)
        case .failed(.notFound):
            return try await park(sequence, .catalogueCoffeeNotFound, resource: .bean, localID: localID)
        case .failed(let error):
            return try await catalogueFailure(error, sequence, localID, answersTheWrite: !repeated)
        }
    }

    /// After a 409 for a catalogue coffee: `GET /catalogue_coffees/{id}` names the coffee's bean,
    /// `GET /beans/{bean_id}` reads it, and it is adopted as a barcode's bean is.
    private func adoptCatalogueCoffeeBean(_ catalogueCoffeeID: API.Id, _ sequence: Int, _ localID: UUID) async throws -> Outcome {
        guard let coffeeID = ResourceID(catalogueCoffeeID) else {
            return try await park(sequence, .notSendable, resource: .bean, localID: localID)
        }
        let beanID: ResourceID
        switch await call({ try await self.client.getCatalogueCoffee(coffeeID) }) {
        case .value(let coffee):
            guard let id = coffee.beanId.flatMap({ value in ResourceID(value) }) else {
                // The coffee's bean was rejected: no bean to use, and none can be made.
                return try await park(sequence, .rejected, resource: .bean, localID: localID)
            }
            beanID = id
        case .cancelled:
            return .cancelled
        case .failed(.notFound):
            return try await park(sequence, .catalogueCoffeeNotFound, resource: .bean, localID: localID)
        case .failed(let error):
            return try await catalogueFailure(error, sequence, localID, answersTheWrite: false)
        }
        switch await call({ try await self.client.getBean(beanID) }) {
        case .value(let server):
            return try await adoptBean(server, sequence, localID)
        case .cancelled:
            return .cancelled
        case .failed(.notFound):
            return try await park(sequence, .rejected, resource: .bean, localID: localID)
        case .failed(let error):
            return try await catalogueFailure(error, sequence, localID, answersTheWrite: false)
        }
    }

    /// A failure on the way to a bean from a catalogue coffee: as `failure`, but a retry waits
    /// for its next attempt without holding the queue (`createBean`).
    private func catalogueFailure(_ error: APIError, _ sequence: Int, _ localID: UUID, answersTheWrite: Bool = true) async throws -> Outcome {
        let outcome = try await failure(error, sequence, resource: .bean, localID: localID, answersTheWrite: answersTheWrite)
        guard case .retry = outcome else {
            return outcome
        }
        return try await deferLookUp(sequence, by: backoffDelay(sequence))
    }

    /// Takes the server's bean. If another local bean already stands for it, the shelf
    /// entries move to that one and this copy goes, so one server bean has one local bean.
    /// Its roaster is held for the session only (M7-T26).
    func adoptBean(_ server: API.Bean, _ sequence: Int, _ localID: UUID) async throws -> Outcome {
        store.holdInSession(server)
        guard let bean = try store.bean(localID: localID) else {
            return try await drop(sequence)
        }
        let isLast = try complete(sequence, localID: localID)
        if let existing = try store.bean(serverID: server.beanId), existing.localID != localID {
            let entries = bean.shelfEntries
            for entry in entries {
                entry.bean = existing
            }
            existing.apply(server)
            try store.moveQueuedLabelPhotos(from: localID, to: existing.localID)
            try store.removeOutboxOperations(for: localID)
            store.context.delete(bean)
        } else {
            bean.apply(server)
            settle(bean, isLast: isLast)
        }
        try await store.saveFollowed()
        return .next
    }
}
