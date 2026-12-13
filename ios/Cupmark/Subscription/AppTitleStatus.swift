import SwiftUI

/// The word after the app's name on Home (M7-T129, docs/design/brand-rename-and-signature.md, section 3): "Trial" in
/// the server's free month, "Premium" while a subscription is on, nothing on the free tier or after it ended.
///
/// The one mapping of the entitlement to the word. It reads the entitlement the app already has (the cached
/// `GET /profile` answer, lapsed on its own date by `Entitlement.asOf`), so no request and no StoreKit call are made,
/// and it works offline. It never shows a price, a date or a count of days.
enum AppTitleStatus: Hashable, Sendable {
    case trial
    case premium

    /// The word for `entitlement`, or nil when nothing is shown (`expired`, `free`).
    init?(entitlement: Entitlement) {
        switch entitlement.state {
        case .trial:
            self = .trial
        case .subscribed:
            self = .premium
        case .expired, .free:
            return nil
        }
    }

    /// The catalogue text of the word (the same in English and German).
    var label: LocalizedStringKey {
        switch self {
        case .trial:
            L10n.appStatusTrial
        case .premium:
            L10n.appStatusPremium
        }
    }
}
