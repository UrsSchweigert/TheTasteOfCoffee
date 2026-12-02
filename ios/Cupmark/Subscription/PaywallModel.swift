import Foundation
import Observation

/// The state of the paywall sheet (M4-T22, ADR 0039, ADR 0046 point 8, docs/08).
///
/// The plans and their prices come from the subscription store, which gets them from StoreKit
/// (`Product.displayPrice`); this model never holds a price. A purchase or a restore goes through
/// the store, which sends the signed transaction to the API and finishes it only after the API
/// accepted it; the entitlement the API answers is what unlocks the screens (the provider holds
/// it). The model records nothing about the paywall: no event, no count (docs/08 says no
/// client-side paywall analytics).
@MainActor
@Observable
final class PaywallModel {
    /// What the sheet says about a purchase or a restore that did not end in paid access. A
    /// closed purchase sheet and a cancelled App Store sign-in say nothing.
    enum Notice: Equatable, Sendable {
        /// StoreKit has the purchase but the server did not confirm it yet; it is sent again.
        case notConfirmed
        /// The server refused the transaction for good (for example another account owns it).
        case refused
        /// Waiting for approval (Ask to Buy).
        case pending
        /// StoreKit could not verify the purchase or failed.
        case failed
        /// Restore found no subscription for this Apple ID.
        case nothingToRestore
    }

    /// Where the user stands, for the words above the plans.
    enum Situation: Equatable, Sendable {
        /// In the free first month; `daysLeft` from the server's end date, nil without one.
        case trial(daysLeft: Int?)
        /// The first month is over, or there never was one.
        case free
        /// Already subscribed (the sheet is then only a way to restore or manage).
        case subscribed
    }

    /// The plans, annual first; empty until StoreKit answered.
    private(set) var products: [StoreProduct] = []
    /// StoreKit was asked and has nothing to sell (offline, or the products are not set up).
    private(set) var productsUnavailable = false
    private(set) var isLoading = false
    /// A purchase or a restore is running; the buttons wait for it.
    private(set) var isWorking = false
    private(set) var notice: Notice?
    /// Paid access came from a purchase or a restore: the sheet closes.
    private(set) var isDone = false
    private(set) var entitlement: Entitlement = .free

    private let store: (any SubscriptionStore)?

    init(store: (any SubscriptionStore)?) {
        self.store = store
    }

    /// There is a store to buy from. Nil in a build without a stage configuration.
    var canTransact: Bool { store != nil }

    func situation(today: API.CalendarDate?) -> Situation {
        switch entitlement.state {
        case .subscribed:
            return .subscribed
        case .trial:
            guard let endsOn = entitlement.trialEndsOn, let today else {
                return .trial(daysLeft: nil)
            }
            return .trial(daysLeft: max(1, today.days(until: endsOn) + 1))
        case .expired, .free:
            return .free
        }
    }

    /// Reads the entitlement the device knows (no request) and the plans from StoreKit.
    func load(using provider: (any EntitlementProvider)?) async {
        if let provider {
            entitlement = await provider.current()
        }
        guard let store else {
            productsUnavailable = true
            return
        }
        isLoading = true
        await store.loadProducts()
        products = store.products
        productsUnavailable = products.isEmpty
        isLoading = false
    }

    func buy(_ product: StoreProduct) async {
        guard let store, !isWorking else {
            return
        }
        isWorking = true
        notice = nil
        let outcome = await store.purchase(product)
        isWorking = false
        switch outcome {
        case .purchased(let answer):
            entitlement = answer
            // Paid access unlocks; an answer that is not paid (a transaction that already ended) does not.
            if answer.canAddOrEditPaidContent() {
                isDone = true
            } else {
                notice = .notConfirmed
            }
        case .notConfirmed:
            notice = .notConfirmed
        case .refused:
            notice = .refused
        case .pending:
            notice = .pending
        case .cancelled:
            break
        case .unverified, .failed:
            notice = .failed
        }
    }

    func restore() async {
        guard let store, !isWorking else {
            return
        }
        isWorking = true
        notice = nil
        let outcome = await store.restore()
        isWorking = false
        apply(outcome)
    }

    private func apply(_ outcome: SubscriptionRestoreOutcome) {
        switch outcome {
        case .restored(let answer):
            entitlement = answer
            if answer.canAddOrEditPaidContent() {
                isDone = true
            } else {
                notice = .nothingToRestore
            }
        case .nothingToRestore:
            notice = .nothingToRestore
        case .notConfirmed:
            notice = .notConfirmed
        case .refused:
            notice = .refused
        case .cancelled:
            break
        case .failed:
            notice = .failed
        }
    }
}

/// The period a plan renews for, said after its price: from the contract's plan, never from the
/// price or from StoreKit's text.
extension API.SubscriptionProduct {
    var isAnnual: Bool {
        self == .exploreAnnual
    }
}
