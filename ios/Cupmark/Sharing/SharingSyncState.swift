import Foundation

/// What the sync knows about sharing (ADR 0102 points 2, 3, 4 and 8), in memory only and for one account: the
/// server's computed `sharing` object and the entitlement of the last profile answer, and a flag that says the
/// "your subscription ended" notice is due. The store's `StoredProfile.sharingOptOut` is the person's choice; this
/// is what the server said about it. Nothing here is saved, sent or exported.
///
/// The rules of the opt-out live here so the pull, the profile send and the tests share one reading:
/// - The state is active only when the build switch is on and the last profile answer carried a `sharing` object (the
///   server switch is on). Inactive, the profile is sent as before and nothing here changes it.
/// - `true` goes out only while the entitlement of that answer is `subscribed`.
/// - A pull or a second device never turns an opt-out on; it can only turn it off.
/// - After a lapse the local opt-out is cleared, and the next write sends `false`.
final class SharingSyncState: @unchecked Sendable {
    // Every property is read and written with `lock` held.
    private let lock = NSLock()
    private var sharing: API.Sharing?
    private var entitlement: Entitlement?
    private var lapseDue = false

    /// The build switch (`SharingAlwaysOn`).
    let isSwitchOn: Bool

    init(isSwitchOn: Bool = SharingAlwaysOn.live.isOn) {
        self.isSwitchOn = isSwitchOn
    }

    /// True when the build switch is on and the server sent a `sharing` object.
    var isActive: Bool {
        lock.withLock { isSwitchOn && sharing != nil }
    }

    /// The server's computed state for the screens, nil while inactive.
    var serverSharing: API.Sharing? {
        lock.withLock { isSwitchOn ? sharing : nil }
    }

    /// True when the last profile answer said the person is subscribed.
    var isSubscribed: Bool {
        lock.withLock { entitlement?.state == .subscribed }
    }

    /// True once the app learned that an opt-out no longer holds and the notice has not been taken (M20-T10).
    var isLapseNoticeDue: Bool {
        lock.withLock { lapseDue }
    }

    /// Takes the state of a profile answer (a pull or the answer of a `PUT`).
    func learn(from profile: API.Profile) {
        lock.withLock {
            sharing = isSwitchOn ? profile.sharing : nil
            entitlement = Entitlement(profile.entitlement)
        }
    }

    /// The notice was shown or handled.
    func clearLapseNotice() {
        lock.withLock { lapseDue = false }
    }

    /// The server refused a stored opt-out (403 `entitlement_required`): the person is not subscribed, whatever this
    /// device believed.
    func learnRefusal() {
        lock.withLock {
            guard isSwitchOn else { return }
            sharing = API.Sharing(countsInAggregates: true, optOutAvailable: false)
            entitlement = Entitlement(state: .free)
            lapseDue = true
        }
    }

    /// Whether a stored opt-out no longer holds: the server counts the person and offers no opt-out.
    func isLapse(localOptOut: Bool) -> Bool {
        lock.withLock {
            guard isSwitchOn, let sharing else { return false }
            return localOptOut && sharing.countsInAggregates && !sharing.optOutAvailable
        }
    }

    /// Raises the notice after the caller cleared the stored opt-out.
    func markLapse() {
        lock.withLock { lapseDue = true }
    }

    /// The `sharing_opt_out` of a profile write: nil while inactive (the write is as before), else the stored choice,
    /// and `true` only while subscribed.
    func optOutToSend(localOptOut: Bool) -> Bool? {
        lock.withLock {
            guard isSwitchOn, let sharing else { return nil }
            return localOptOut && entitlement?.state == .subscribed && sharing.optOutAvailable
        }
    }

    /// The local opt-out after a pull: the server can turn it off, never on.
    func pulledOptOut(localOptOut: Bool, server: API.Consent) -> Bool {
        localOptOut && (server.sharingOptOut ?? true)
    }

    /// The opt-out after a conflict of a profile the server never confirmed: kept only while the opt-out is
    /// available (this replaces "no on either device becomes yes" for this field only).
    func conflictOptOut(localOptOut: Bool) -> Bool {
        lock.withLock { localOptOut && (sharing?.optOutAvailable ?? false) }
    }
}
