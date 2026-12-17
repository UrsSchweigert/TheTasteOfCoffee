import Observation

/// The sharing row of Settings, group "Privacy" (ADR 0102 points 2 and 3). What it shows follows the two switches and
/// the server's computed state, never a flag of the client:
/// - a switch off (the build or the server's): today's row, the opt-in switch;
/// - both on and the server offers the opt-out (`opt_out_available`, true only while subscribed): the subscriber's
///   switch, on by default, which writes the opt-out into the store and so into the sync;
/// - both on, the opt-out not offered (free, the trial, expired): the explanation and "View plans", no switch.
/// If the server refuses a stored opt-out (403 `entitlement_required`), the sync clears it and says the opt-out is not
/// offered, so the switch snaps back and the explanation shows.
///
/// The hidden offer preview shows the other tier on the screen only: its switch changes this model's own state and
/// never the store, so nothing is queued, sent or cleared by a later pull.
@MainActor
@Observable
final class SharingRowModel {
    enum Presentation: Equatable, Sendable {
        /// The row as before the change: the opt-in switch.
        case optIn
        /// The subscriber's switch with its explanation.
        case subscriberSwitch
        /// The explanation, with "View plans".
        case explanation
    }

    let store: AccountStore
    /// Both switches are on and the server's answer is known.
    private(set) var isActive = false
    /// The server offers the opt-out.
    private(set) var isOptOutAvailable = false
    /// The stored opt-out is off, so the person's ratings count.
    private(set) var storedSharing = true
    /// The last change could not be saved.
    private(set) var saveFailed = false
    /// The switch of the preview, in memory only.
    private var previewSharing = true
    /// The subscribed state a pull was last asked for, so a state that stays different asks once.
    @ObservationIgnored private var pullAskedFor: Bool?

    init(store: AccountStore) {
        self.store = store
        reload()
    }

    /// What the row shows. `preview` is the hidden preview's tier (`OfferPreviewModel.Mode`, nil off); it changes the
    /// shape only while the rule is active.
    func presentation(preview: OfferPreviewModel.Mode?) -> Presentation {
        guard isActive else {
            return .optIn
        }
        if let preview {
            return preview == .paid ? .subscriberSwitch : .explanation
        }
        return isOptOutAvailable ? .subscriberSwitch : .explanation
    }

    /// Whether the subscriber's switch is on.
    func isSharing(preview: OfferPreviewModel.Mode?) -> Bool {
        preview == nil ? storedSharing : previewSharing
    }

    /// Reads the sync's state and the store again.
    func reload() {
        let sharing = store.shared.sharing
        isActive = sharing.isActive
        isOptOutAvailable = sharing.serverSharing?.optOutAvailable ?? false
        storedSharing = !((try? store.profile())?.isSharingOptedOut ?? false)
    }

    /// The subscriber's switch. The same value again writes nothing. In the preview only the screen changes.
    func setSharing(_ on: Bool, preview: OfferPreviewModel.Mode?) {
        saveFailed = false
        if preview != nil {
            previewSharing = on
            return
        }
        do {
            guard let profile = try store.profile() else {
                saveFailed = true
                return
            }
            let wantedOptOut = !on
            if profile.isSharingOptedOut == wantedOptOut {
                storedSharing = on
                return
            }
            try store.update(profile) { $0.isSharingOptedOut = wantedOptOut }
            storedSharing = on
        } catch {
            saveFailed = true
            reload()
        }
    }

    /// Whether the screen should ask for a pull now. `entitlement` is the real one, as the purchase or the server just
    /// said it. A person who just subscribed (or lapsed) has an entitlement the server's last `sharing` answer does not
    /// match, and the switch must not show before it does (`opt_out_available`). It asks once per state.
    func needsPull(for entitlement: Entitlement) -> Bool {
        guard isActive else {
            return false
        }
        let isSubscribed = entitlement.state == .subscribed
        guard isSubscribed != isOptOutAvailable else {
            pullAskedFor = nil
            return false
        }
        guard pullAskedFor != isSubscribed else {
            return false
        }
        pullAskedFor = isSubscribed
        return true
    }
}
