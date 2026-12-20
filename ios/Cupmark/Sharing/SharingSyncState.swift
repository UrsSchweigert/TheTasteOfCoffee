import Foundation

/// What the sync knows about sharing (ADR 0102 points 2, 3, 4 and 8), in memory only and for one account: the
/// server's computed `sharing` object and the entitlement the last `GET /profile` computed, and a flag that says the
/// "your subscription ended" notice is due. The store's `StoredProfile.sharingOptOut` is the person's choice; this
/// is what the server said about it. Nothing here is saved, sent or exported.
///
/// The rules of the opt-out live here so the pull, the profile send and the tests share one reading:
/// - The state is active only when the build switch is on and the last profile answer carried a `sharing` object (the
///   server switch is on). Inactive, the profile is sent as before and nothing here changes it.
/// - `true` goes out only while the entitlement of the last read is `subscribed` (a `PUT` answer has none).
/// - A pull with no waiting local edit takes the server's value both ways, so another device's opt-out and a deliberate
///   opt-in-again arrive. When a local edit waits, or the profile was never confirmed, the opt-out stays true if either
///   side says true: a sync never turns an opt-out off by itself, except on a lapse.
/// - After a lapse the local opt-out is cleared, and the next write sends `false`.
final class SharingSyncState: @unchecked Sendable {
    /// Posted (on any thread, the state as the object) after what the screens read changed: the server's answer, the
    /// entitlement, a refusal or the notice flag. A screen reads the state again on it.
    static let didChangeNotification = Notification.Name("app.cupmark.SharingSyncState.didChange")

    // Every property is read and written with `lock` held.
    private let lock = NSLock()
    private var sharing: API.Sharing?
    private var entitlement: Entitlement?
    private var lapseDue = false
    /// Where the lapse notice flag is kept so it survives a restart; nil keeps it in memory (tests).
    private let lapseFlag: SharingLapseFlag?

    /// The build switch (`SharingAlwaysOn`).
    let isSwitchOn: Bool

    init(isSwitchOn: Bool = SharingAlwaysOn.live.isOn, lapseFlag: SharingLapseFlag? = nil) {
        self.isSwitchOn = isSwitchOn
        self.lapseFlag = lapseFlag
    }

    /// True when the build switch is on and the server sent a `sharing` object.
    var isActive: Bool {
        lock.withLock { isSwitchOn && sharing != nil }
    }

    /// The server's computed state for the screens, nil while inactive.
    var serverSharing: API.Sharing? {
        lock.withLock { isSwitchOn ? sharing : nil }
    }

    /// True when the last answer that carried an entitlement said the person is subscribed.
    var isSubscribed: Bool {
        lock.withLock { entitlement?.state == .subscribed }
    }

    /// True once the app learned that an opt-out no longer holds and the notice has not been taken.
    var isLapseNoticeDue: Bool {
        lock.withLock { lapseFlag?.isSet ?? lapseDue }
    }

    /// Takes the state of a profile answer. The `sharing` object comes from every answer (a pull or a `PUT`). The
    /// entitlement comes only from an answer that carries one: `GET /profile` computes it, the answer of a `PUT` is
    /// the stored profile and has none, so a write never resets what the last read said.
    func learn(from profile: API.Profile) {
        lock.withLock {
            sharing = isSwitchOn ? profile.sharing : nil
            if let answered = profile.entitlement {
                entitlement = Entitlement(answered)
            }
        }
        announceChange()
    }

    /// The notice was shown or handled.
    func clearLapseNotice() {
        lock.withLock {
            lapseDue = false
            lapseFlag?.clear()
        }
        announceChange()
    }

    /// The server refused a stored opt-out (403 `entitlement_required`): the person is not subscribed, whatever this
    /// device believed.
    func learnRefusal() {
        let changed = lock.withLock { () -> Bool in
            guard isSwitchOn else { return false }
            sharing = API.Sharing(countsInAggregates: true, optOutAvailable: false)
            entitlement = Entitlement(state: .free)
            raiseLapseFlag()
            return true
        }
        if changed {
            announceChange()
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
        lock.withLock { raiseLapseFlag() }
        announceChange()
    }

    private func announceChange() {
        NotificationCenter.default.post(name: SharingSyncState.didChangeNotification, object: self)
    }

    /// Written before the store save that clears the opt-out, so a restart in between still shows the notice. Called
    /// with `lock` held.
    private func raiseLapseFlag() {
        lapseDue = true
        lapseFlag?.set()
    }

    /// The `sharing_opt_out` of a profile write: nil while inactive (the write is as before), else the stored choice,
    /// and `true` only while subscribed.
    func optOutToSend(localOptOut: Bool) -> Bool? {
        lock.withLock {
            guard isSwitchOn, let sharing else { return nil }
            return localOptOut && entitlement?.state == .subscribed && sharing.optOutAvailable
        }
    }

    /// The local opt-out after a pull with no waiting local edit: the server's value both ways while the opt-out is
    /// available (a missing value keeps ours). Not available: unchanged, a lapse is cleared by the caller.
    func pulledOptOut(localOptOut: Bool, server: API.Consent) -> Bool {
        lock.withLock {
            guard sharing?.optOutAvailable == true else { return localOptOut }
            return server.sharingOptOut ?? localOptOut
        }
    }

    /// The opt-out when two sides meet (a waiting local edit, or a profile the server never confirmed): true if either
    /// side says true, and only while the opt-out is available. Not available is a lapse: false.
    func mergedOptOut(localOptOut: Bool, server: API.Consent) -> Bool {
        lock.withLock {
            guard sharing?.optOutAvailable == true else { return false }
            return localOptOut || server.sharingOptOut == true
        }
    }
}
