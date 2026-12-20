import Foundation
import SwiftData

// Replaces: `PUT` of a shelf entry, brew or recipe, and the shelf entry's coffee checks (D14, ADR 0064 point 9). Part of `SyncEngine` (SyncEngine.swift); split out in M19-T74 without a change of behaviour.
extension SyncEngine {
    // MARK: - Replace

    /// `PUT` of a shelf entry, brew or recipe.
    func replace<Model: PersistentModel & ServerIdentified, Body: Sendable, Response: Sendable>(
        _ sequence: Int,
        _ localID: UUID,
        resource: OutboxResource,
        countsAttempt: Bool = true,
        find: (UUID) throws -> Model?,
        body makeBody: (Model) throws -> Body,
        put: (ResourceID, Body) async throws -> Response,
        get: (ResourceID) async throws -> Void,
        accept: (Model, Response) -> Void
    ) async throws -> Outcome {
        guard let item = try find(localID) else {
            return try await drop(sequence)
        }
        if item.syncState == .pendingDelete {
            // The delete behind it says the rest.
            return try await drop(sequence)
        }
        guard let serverID = item.serverID else {
            return try await park(sequence, .notOnServer, resource: resource, localID: localID)
        }
        guard let id = ResourceID(serverID) else {
            return try await park(sequence, .unexpectedResponse, resource: resource, localID: localID)
        }
        let body: Body
        do {
            body = try makeBody(item)
        } catch LocalStoreError.missingServerID {
            return try await park(sequence, .missingReference, resource: resource, localID: localID)
        } catch {
            return try await park(sequence, .notSendable, resource: resource, localID: localID)
        }

        try await markSending(sequence, countsAttempt: countsAttempt)
        switch await call({ try await put(id, body) }) {
        case .value(let server):
            guard let current = try find(localID) else {
                return try await drop(sequence)
            }
            let isLast = try complete(sequence, localID: localID)
            if isLast, current.syncState != .pendingDelete {
                accept(current, server)
            }
            settle(current, isLast: isLast)
            try await store.saveFollowed()
            return .next
        case .cancelled:
            return .cancelled
        case .failed(.notFound):
            // The item may be gone, or a reference in the body may be (an unknown or
            // rejected bean, a deleted shelf entry): only a read of the item tells.
            switch await call({ try await get(id) }) {
            case .value:
                return try await park(sequence, .rejected, resource: resource, localID: localID)
            case .failed(.notFound):
                // Gone on the server (deleted on another device): gone here too.
                return try await removeLocally(sequence, localID, find: find)
            case .cancelled:
                return .cancelled
            case .failed(let error):
                return try await failure(error, sequence, resource: resource, localID: localID, answersTheWrite: false)
            }
        case .failed(.conflict) where resource == .shelfEntry:
            return try await revertBean(sequence, localID, id: id)
        case .failed(let error):
            return try await failure(error, sequence, resource: resource, localID: localID)
        }
    }

    /// 409 on `PUT /shelf/{id}` (D14): the bean may not change while brews reference the
    /// entry. The entry gets the server's bean back, is flagged `beanChangeReverted`, and the
    /// same operation goes again at once with the other values.
    private func revertBean(_ sequence: Int, _ localID: UUID, id: ResourceID) async throws -> Outcome {
        let server: API.ShelfEntry
        switch await call({ try await self.client.getShelfEntry(id) }) {
        case .value(let value):
            server = value
        case .cancelled:
            return .cancelled
        case .failed(.notFound):
            return try await removeLocally(sequence, localID, find: store.shelfEntry(localID:))
        case .failed(let error):
            return try await failure(error, sequence, resource: .shelfEntry, localID: localID)
        }

        var bean = try store.bean(serverID: server.values.beanId)
        if bean == nil {
            guard let beanID = ResourceID(server.values.beanId) else {
                return try await park(sequence, .unexpectedResponse, resource: .shelfEntry, localID: localID)
            }
            switch await call({ try await self.client.getBean(beanID) }) {
            case .value(let fetched):
                store.holdInSession(fetched)
                if let cached = try store.bean(serverID: fetched.beanId) {
                    bean = cached
                } else {
                    let copy = StoredBean(fetched)
                    copy.syncState = .synced
                    store.context.insert(copy)
                    bean = copy
                }
            case .cancelled:
                return .cancelled
            case .failed(let error):
                return try await failure(error, sequence, resource: .shelfEntry, localID: localID)
            }
        }
        guard let entry = try store.shelfEntry(localID: localID) else {
            return try await drop(sequence)
        }
        entry.bean = bean
        entry.syncIssue = .beanChangeReverted
        if let operation = try store.outboxOperation(sequence: sequence) {
            operation.nextAttemptAt = Date.distantPast
        }
        try await store.saveFollowed()
        return .next
    }

    /// `PUT /shelf/{id}` of a plain update or of a change of coffee. `beanID`, when given, is sent instead of the
    /// bag's own coffee: the server's, which this device could not read (see `takeServerBean`).
    func replaceShelfEntry(_ sequence: Int, _ localID: UUID, countsAttempt: Bool = true, beanID: String? = nil) async throws -> Outcome {
        try await replace(
            sequence, localID, resource: .shelfEntry, countsAttempt: countsAttempt,
            find: store.shelfEntry(localID:),
            body: { (entry: StoredShelfEntry) in
                var input = try entry.apiInput()
                if let beanID {
                    input.beanId = beanID
                }
                return input
            },
            put: { id, body in try await self.client.replaceShelfEntry(id, with: body) },
            get: { id in _ = try await self.client.getShelfEntry(id) },
            accept: { (entry: StoredShelfEntry, server: API.ShelfEntry) in entry.apply(server.values) }
        )
    }

    enum BeanCheck {
        /// Send the `PUT` now; `counted` when the read already counted the attempt. `serverBeanID` is the server's
        /// coffee to send although the bag here could not be put on it (it could not be read); nil sends the bag's.
        case proceed(counted: Bool, serverBeanID: String? = nil)
        /// The operation ended (dropped, removed, parked) or must wait.
        case finished(Outcome)
    }

    /// Whether a change of coffee of the bag is queued now: the operation being sent was turned into one while a read
    /// was on its way (`AccountStore.stageCoffeeChange` turns an unsent `update` into `changeBean`), or another one
    /// waits. Then the coffee on the device is the newer word and must not be replaced by the server's.
    private func coffeeChangeQueued(_ sequence: Int, _ localID: UUID) throws -> Bool {
        if try store.outboxOperation(sequence: sequence)?.action == .changeBean {
            return true
        }
        return try store.outboxOperations(for: localID).contains { operation in
            !operation.parked && operation.action == .changeBean
        }
    }

    /// Before a shelf `PUT` that does not itself change the coffee (ADR 0064 point 9, M2-T152): `GET
    /// /shelf/{shelf_entry_id}`, and when the server's `bean_id` differs from the bag's, the bag takes the server's
    /// coffee (fetched with `GET /beans/{bean_id}` if this device does not have it) before the body is built. A `PUT`
    /// is a full replace and the last write wins, so without this an edit made on a device that has not pulled a
    /// change of coffee made elsewhere (finished, order, dates) would put the bag, with all its brews, back on the old
    /// coffee. The bag's own package photo goes, as with a pull of that change (M2-T129). Nothing is flagged: the
    /// person made the change on the other device.
    /// - The item is gone here, removed, or not on the server yet: nothing to read; `replace` handles it.
    /// - A change of coffee of this bag is queued (`changeBean`), before the read or made while a read was on its way
    ///   (checked again after every answer): the coffee on the device is the newer one; the bag is not touched and
    ///   the `PUT` sends it.
    /// - 404 on the bag: it is gone on the server, so it is removed here (as for a 404 on the `PUT`).
    /// - The server's coffee cannot be read (`GET /beans` 404, an answer this build cannot decode, an id that is not a
    ///   contract id): the bag here stays as it is, as the pull leaves it (`Puller`), and the `PUT` sends the server's
    ///   `bean_id`, so the edit goes out without putting the old coffee back.
    /// - A failed read wrote nothing on the server: it backs off like a send.
    func takeServerBean(_ sequence: Int, _ localID: UUID) async throws -> BeanCheck {
        guard let entry = try store.shelfEntry(localID: localID), entry.syncState != .pendingDelete,
              let serverID = entry.serverID, let id = ResourceID(serverID) else {
            return .proceed(counted: false)
        }
        if try coffeeChangeQueued(sequence, localID) {
            return .proceed(counted: false)
        }
        // The read counts as an attempt, so a failing one backs off; the `PUT` after it is not counted again.
        if let operation = try store.outboxOperation(sequence: sequence) {
            operation.attemptCount += 1
            try await store.saveFollowed()
        }
        let server: API.ShelfEntry
        switch await call({ try await self.client.getShelfEntry(id) }) {
        case .value(let value):
            server = value
        case .cancelled:
            return .finished(.cancelled)
        case .failed(.notFound):
            return .finished(try await removeLocally(sequence, localID, find: store.shelfEntry(localID:)))
        case .failed(let error):
            return .finished(try await failure(error, sequence, resource: .shelfEntry, localID: localID, answersTheWrite: false))
        }
        guard let current = try store.shelfEntry(localID: localID) else {
            return .finished(try await drop(sequence))
        }
        if try coffeeChangeQueued(sequence, localID) || current.bean?.serverID == server.values.beanId {
            return .proceed(counted: true)
        }
        var bean = try store.bean(serverID: server.values.beanId)
        if bean == nil {
            guard let beanID = ResourceID(server.values.beanId) else {
                return .proceed(counted: true, serverBeanID: server.values.beanId)
            }
            switch await call({ try await self.client.getBean(beanID) }) {
            case .value(let fetched):
                store.holdInSession(fetched)
                bean = try store.bean(serverID: fetched.beanId)
                if bean == nil {
                    let copy = StoredBean(fetched)
                    copy.syncState = .synced
                    bean = copy
                }
            case .cancelled:
                return .finished(.cancelled)
            case .failed(.notFound), .failed(.undecodable), .failed(.invalidResponse):
                // Rejected, or not readable by this build: the bag stays, the server's coffee is still sent.
                if try coffeeChangeQueued(sequence, localID) {
                    return .proceed(counted: true)
                }
                return .proceed(counted: true, serverBeanID: server.values.beanId)
            case .failed(let error):
                return .finished(try await failure(error, sequence, resource: .shelfEntry, localID: localID, answersTheWrite: false))
            }
        }
        guard let serverBean = bean, let entry = try store.shelfEntry(localID: localID), entry.syncState != .pendingDelete else {
            return .finished(try await drop(sequence))
        }
        // A change of coffee made while the bean was fetched wins (nothing awaits from here to the write).
        if try coffeeChangeQueued(sequence, localID) {
            return .proceed(counted: true)
        }
        // A throw or a failed save drops all of this with the sync store's context (`saveFollowed`).
        if serverBean.modelContext == nil {
            store.context.insert(serverBean)
        }
        var orphanedScan: StoredBean?
        if let previous = entry.bean, try store.isOrphanedScan(previous, without: entry) {
            orphanedScan = previous
        }
        entry.bean = serverBean
        store.stageBagLabelPhotoRemoval(ofShelfEntry: entry.localID)
        if let orphanedScan {
            try store.dropPendingBean(orphanedScan)
        }
        try await store.saveFollowed()
        return .proceed(counted: true)
    }
}
