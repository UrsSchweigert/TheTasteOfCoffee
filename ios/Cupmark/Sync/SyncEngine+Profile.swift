import Foundation
import SwiftData

// The profile: `PUT /profile`, with the check of a profile the server never confirmed. Part of `SyncEngine` (SyncEngine.swift); split out in M19-T74 without a change of behaviour.
extension SyncEngine {
    // MARK: - Profile

    /// `PUT /profile`. The profile has no server id; the token says whose it is.
    ///
    /// A profile made on this device that the server never confirmed (`pendingCreate`, for
    /// example from onboarding while offline, M2-T29) is first checked with `GET /profile`
    /// (ADR 0025 Addendum M2-T29). A 404 sends ours. A 200 is merged with the local profile as
    /// it is after the read (an edit made meanwhile counts): the locale is the server's, and
    /// consent is on only if both say so, so neither a profile made on another device nor the
    /// user's own "no" on this device is undone silently. If that equals the server's
    /// profile it is adopted and nothing is sent; otherwise it is stored, the profile becomes
    /// `pendingUpdate`, and it is sent as the one `PUT` of this operation. In both branches
    /// every other operation of the profile is removed, parked ones included; the profile's
    /// flag stays until the screen's "OK" clears it (ADR 0025 addenda M2-T18 and M2-T37).
    ///
    /// The shelf-statistics consent (ADR 0086 point 4) goes out in every write with its current value, false when
    /// none was set, and is taken from the answer like the other values. The coach consent and the session-review
    /// consent (ADR 0078) are merged and taken from the answer the same way, each on its own, but go out only once set.
    ///
    /// The sharing opt-out (ADR 0102) is read and written only while `SharingSyncState.isActive`; otherwise the body is
    /// as before. A write of `true` is refused with 403 `entitlement_required` for a person who is no longer
    /// subscribed: the stored opt-out is then cleared and the write is sent once more with `false`.
    func putProfile(_ sequence: Int, _ localID: UUID, afterRefusal: Bool = false) async throws -> Outcome {
        let sharing = store.shared.sharing
        guard let checked = try store.profile(), checked.localID == localID else {
            return try await drop(sequence)
        }
        var counted = false
        if checked.syncState == .pendingCreate {
            let answer = await call({ try await self.client.getProfile() })
            if case .cancelled = answer {
                return .cancelled
            }
            // The check counts as an attempt, so a failing read backs off like a send.
            if let operation = try store.outboxOperation(sequence: sequence) {
                operation.attemptCount += 1
                try await store.saveFollowed()
                counted = true
            }
            switch answer {
            case .value(let server):
                // Read after the answer: the user may have changed it during the check.
                guard let current = try store.profile(), current.localID == localID else {
                    return try await drop(sequence)
                }
                sharing.learn(from: server)
                let resolved = SyncEngine.resolvedProfile(server: server, localConsent: current.contributeToAggregates)
                // A throw or a failed save drops all of this with the sync store's context
                // (`saveFollowed`).
                current.apply(resolved)
                var sameAsServer = resolved.hasSameCoreValues(as: server)
                // The shelf-statistics consent as the aggregates consent: on only if both say so; a side that never
                // set it takes the other's word.
                let shelfStatistics = SyncEngine.mergedShelfStatistics(
                    local: current.contributeShelfStatistics,
                    server: server.consent.contributeShelfStatistics
                )
                current.contributeShelfStatistics = shelfStatistics
                sameAsServer = sameAsServer && (shelfStatistics ?? false) == (server.consent.contributeShelfStatistics ?? false)
                // The two coach consents the same way, each on its own: a local "no" stays, a side that never set one
                // takes the other's word.
                let aiCoach = SyncEngine.mergedOptIn(local: current.aiCoach, server: server.consent.aiCoach)
                let coachReview = SyncEngine.mergedOptIn(local: current.coachReview, server: server.consent.coachReview)
                current.aiCoach = aiCoach
                current.coachReview = coachReview
                sameAsServer = sameAsServer
                    && (aiCoach ?? false) == (server.consent.aiCoach ?? false)
                    && (coachReview ?? false) == (server.consent.coachReview ?? false)
                if sharing.isActive {
                    // An opt-out stays true if either side says true, and only while it is available.
                    let optOut = sharing.mergedOptOut(localOptOut: current.isSharingOptedOut, server: server.consent)
                    if current.isSharingOptedOut && !optOut {
                        // Only a lapse turns a stored opt-out off here.
                        sharing.markLapse()
                    }
                    current.isSharingOptedOut = optOut
                    sameAsServer = sameAsServer && optOut == (server.consent.sharingOptOut ?? false)
                }
                // Locale and consent only: the server's answer also carries the entitlement
                // it computes (ADR 0046), which a client never writes.
                if sameAsServer {
                    try store.removeOutboxOperations(for: localID)
                    current.syncState = .synced
                    try await store.saveFollowed()
                    return .next
                }
                // Ours differs: keep this one operation and send the merged values. Every
                // other operation of the profile goes, parked ones too, as in the adopt
                // branch above (ADR 0025 Addendum M2-T37): the body is built from the
                // profile's current values, so a parked one has nothing else to send, and
                // kept it would stop every later edit from being queued (`enqueueEdit`).
                for operation in try store.outboxOperations(for: localID) where operation.sequence != sequence {
                    store.context.delete(operation)
                }
                current.syncState = .pendingUpdate
                try await store.saveFollowed()
            case .failed(.notFound):
                // None on the server: ours goes out.
                break
            case .cancelled:
                return .cancelled
            case .failed(let error):
                // A read on the way; the PUT has not been sent.
                return try await failure(error, sequence, resource: .profile, localID: localID, answersTheWrite: false)
            }
        }
        // Read again: the user may have changed it during the check.
        guard let profile = try store.profile(), profile.localID == localID else {
            return try await drop(sequence)
        }
        if sharing.isLapse(localOptOut: profile.isSharingOptedOut) {
            // The subscription ended while the edit waited: the opt-out is gone, and this write says so.
            profile.isSharingOptedOut = false
            sharing.markLapse()
        }
        var body: API.ProfileInput
        do {
            body = try profile.apiProfile().input
        } catch {
            return try await park(sequence, .notSendable, resource: .profile, localID: localID)
        }
        body.consent.sharingOptOut = sharing.optOutToSend(localOptOut: profile.isSharingOptedOut)

        try await markSending(sequence, countsAttempt: !counted)
        switch await call({ try await self.client.putProfile(body) }) {
        case .value(let server):
            guard let current = try store.profile(), current.localID == localID else {
                return try await drop(sequence)
            }
            sharing.learn(from: server)
            let isLast = try complete(sequence, localID: localID)
            if isLast {
                current.apply(server)
                current.adoptShelfStatistics(from: server.consent)
                current.adoptCoachConsent(from: server.consent)
            }
            settle(current, isLast: isLast)
            try await store.saveFollowed()
            return .next
        case .cancelled:
            return .cancelled
        case .failed(.entitlementRequired) where body.consent.sharingOptOut == true && !afterRefusal:
            // The server says the person is not subscribed: the opt-out is gone, nothing was stored there. Clear it
            // here and send the write again with `false`, once.
            guard let current = try store.profile(), current.localID == localID else {
                return try await drop(sequence)
            }
            current.isSharingOptedOut = false
            sharing.learnRefusal()
            if let operation = try store.outboxOperation(sequence: sequence) {
                operation.sentWithoutAnswer = false
            }
            try await store.saveFollowed()
            return try await putProfile(sequence, localID, afterRefusal: true)
        case .failed(let error):
            return try await failure(error, sequence, resource: .profile, localID: localID)
        }
    }

    /// The profile after `GET /profile` found one for a profile the server never confirmed
    /// (ADR 0025 Addendum M2-T29): the server's locale, and consent only if both agree. It has
    /// no entitlement (the server's own, never written by a client), so compare it with the
    /// server's profile by `input` (locale and consent), never as a whole (M4-T18).
    nonisolated static func resolvedProfile(server: API.Profile, localConsent: Bool) -> API.Profile {
        API.Profile(
            locale: server.locale,
            consent: API.Consent(contributeToAggregates: server.consent.contributeToAggregates && localConsent)
        )
    }

    /// The shelf-statistics consent when a profile the server never confirmed meets the server's (ADR 0086 point 4,
    /// ADR 0025 addendum 2026-12-18): true only if both say true, false if either says false, and the other side's
    /// value when one side has none. Never taken from the aggregates consent.
    nonisolated static func mergedShelfStatistics(local: Bool?, server: Bool?) -> Bool? {
        mergedOptIn(local: local, server: server)
    }

    /// An opt-in consent when a profile the server never confirmed meets the server's: true only if both say true,
    /// false if either says false, and the other side's value when one side has none. The shelf-statistics consent and
    /// each coach consent are merged with it, each on its own.
    nonisolated static func mergedOptIn(local: Bool?, server: Bool?) -> Bool? {
        switch (local, server) {
        case (nil, let server): return server
        case (let local, nil): return local
        case (let local?, let server?): return local && server
        }
    }
}
