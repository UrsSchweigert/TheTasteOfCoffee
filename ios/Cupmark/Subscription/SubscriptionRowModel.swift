import Foundation
import Observation

/// What the "Subscription" row of Settings shows (M4-T22): the state and its date from the
/// entitlement the server computed, and the result of Restore Purchases. It never decides what
/// is allowed (features ask `Entitlement`'s two rules); it only describes.
struct SubscriptionRowContent: Equatable, Sendable {
    enum State: Equatable, Sendable {
        case trial
        case subscribed
        case expired
        case free
    }

    /// Which date line the row shows, with the day.
    enum DateLine: Equatable, Sendable {
        /// "Your free month ends on ...".
        case trialEnds(API.CalendarDate)
        /// "Active until ...".
        case subscribedUntil(API.CalendarDate)
        /// "Ended on ...".
        case endedOn(API.CalendarDate)
    }

    let state: State
    let dateLine: DateLine?

    init(_ entitlement: Entitlement) {
        switch entitlement.state {
        case .trial:
            state = .trial
            dateLine = entitlement.trialEndsOn.map(DateLine.trialEnds)
        case .subscribed:
            state = .subscribed
            dateLine = entitlement.expiresOn.map(DateLine.subscribedUntil)
        case .expired:
            state = .expired
            dateLine = entitlement.expiresOn.map(DateLine.endedOn)
        case .free:
            state = .free
            dateLine = nil
        }
    }
}

/// The state of the Settings row: the entitlement as the device knows it, and a restore.
@MainActor
@Observable
final class SubscriptionRowModel {
    /// What Restore Purchases ended in, for one line under the buttons.
    enum RestoreResult: Equatable, Sendable {
        case restored
        case nothingToRestore
        case notConfirmed
        case refused
        case failed
    }

    private(set) var content = SubscriptionRowContent(.free)
    private(set) var isRestoring = false
    private(set) var restoreResult: RestoreResult?

    private let store: (any SubscriptionStore)?

    init(store: (any SubscriptionStore)?) {
        self.store = store
    }

    /// Restore Purchases needs the store; a build without one has none.
    var canRestore: Bool { store != nil && !isRestoring }

    func reload(using provider: (any EntitlementProvider)?) async {
        if let provider {
            content = SubscriptionRowContent(await provider.current())
        } else {
            content = SubscriptionRowContent(.free)
        }
    }

    func restore() async {
        guard let store, !isRestoring else {
            return
        }
        isRestoring = true
        restoreResult = nil
        let outcome = await store.restore()
        isRestoring = false
        switch outcome {
        case .restored(let entitlement):
            content = SubscriptionRowContent(entitlement)
            restoreResult = entitlement.canAddOrEditPaidContent() ? .restored : .nothingToRestore
        case .nothingToRestore:
            restoreResult = .nothingToRestore
        case .notConfirmed:
            restoreResult = .notConfirmed
        case .refused:
            restoreResult = .refused
        case .cancelled:
            restoreResult = nil
        case .failed:
            restoreResult = .failed
        }
    }
}
