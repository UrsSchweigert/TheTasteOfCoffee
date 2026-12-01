import Foundation

/// What the user may use on this device (ADR 0046, ADR 0044): the state the server computed for
/// `GET /profile` with its own clock, and the two dates it sent with it.
///
/// Features never look at `state` to decide; they ask the two rules,
/// `canAddOrEditPaidContent()` and `canReadOrDeleteExistingContent()`, so the rule lives in one
/// place. The state and the dates are for display (the settings row, the upgrade screen).
struct Entitlement: Codable, Hashable, Sendable {
    /// The contract's states: `trial`, `subscribed`, `expired`, `free` (`API.EntitlementState`).
    var state: API.EntitlementState
    /// The last day of the trial, a UTC date, when the server sent it.
    var trialEndsOn: API.CalendarDate?
    /// The UTC date of the subscription's effective expiry, when there is a subscription record.
    var expiresOn: API.CalendarDate?

    init(state: API.EntitlementState, trialEndsOn: API.CalendarDate? = nil, expiresOn: API.CalendarDate? = nil) {
        self.state = state
        self.trialEndsOn = trialEndsOn
        self.expiresOn = expiresOn
    }

    /// The entitlement of a profile the server sent. A profile without one (a backend from before
    /// M4) is `free`, as the contract says.
    init(_ entitlement: API.Entitlement?) {
        guard let entitlement else {
            self.init(state: .free)
            return
        }
        self.init(state: entitlement.state, trialEndsOn: entitlement.trialEndsOn, expiresOn: entitlement.expiresOn)
    }

    /// No paid access and nothing known: before the first answer, and with no profile yet.
    static let free = Entitlement(state: .free)

    // MARK: - The two rules (ADR 0044, ADR 0046)

    /// "Can add or edit paid content": in the trial or subscribed. A private note is added or
    /// edited only when this is true.
    func canAddOrEditPaidContent() -> Bool {
        switch state {
        case .trial, .subscribed:
            return true
        case .expired, .free:
            return false
        }
    }

    /// "Can read or delete what exists": always, in every state. What the user wrote while paying
    /// stays theirs to read and to delete after the subscription ends (ADR 0044).
    func canReadOrDeleteExistingContent() -> Bool {
        switch state {
        case .trial, .subscribed, .expired, .free:
            return true
        }
    }

    // MARK: - A cached value on a later day

    /// This value on `today` (a UTC date) when it was read from the server earlier and the server
    /// cannot be asked now. A state whose own date has passed counts as the lesser state, never
    /// a more generous one:
    /// - `trial` after `trialEndsOn` is `expired` when there is a subscription record
    ///   (`expiresOn`), otherwise `free`;
    /// - `subscribed` after `expiresOn` is `expired`;
    /// - `expired` and `free` stay as they are.
    /// A state without its date is kept: the server sends the date with the state, so the value
    /// is only as old as its fetch.
    func asOf(_ today: API.CalendarDate) -> Entitlement {
        var result = self
        switch state {
        case .trial:
            if let trialEndsOn, today > trialEndsOn {
                result.state = expiresOn == nil ? .free : .expired
            }
        case .subscribed:
            if let expiresOn, today > expiresOn {
                result.state = .expired
            }
        case .expired, .free:
            break
        }
        return result
    }
}
