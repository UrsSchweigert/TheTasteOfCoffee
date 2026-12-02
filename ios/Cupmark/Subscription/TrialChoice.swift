import Foundation

/// The user's "Stay free" choice at the end of the trial, kept on this device in the app's
/// defaults (privacy manifest reason `CA92.1`). It only hides the banner; the server's trial and
/// state are not touched, and nothing is sent. Forgotten with the cached entitlement at sign-out
/// and account deletion (`ServerEntitlementProvider.forgetCachedEntitlement`).
struct TrialChoice: Sendable {
    static let defaultsKey = "trialStayFree"

    private let suiteName: String?

    /// The standard defaults, or a named suite in tests.
    init(suiteName: String? = nil) {
        self.suiteName = suiteName
    }

    private var defaults: UserDefaults {
        suiteName.flatMap { UserDefaults(suiteName: $0) } ?? .standard
    }

    /// The trial end the user chose to stay free at; nil when no choice was made.
    var stayedFreeAt: API.CalendarDate? {
        defaults.string(forKey: TrialChoice.defaultsKey).flatMap { API.CalendarDate($0) }
    }

    /// True when the user chose to stay free for the trial that ends on `endsOn`.
    func hasStayedFree(for endsOn: API.CalendarDate?) -> Bool {
        guard let endsOn else {
            return false
        }
        return stayedFreeAt == endsOn
    }

    func stayFree(endsOn: API.CalendarDate) {
        defaults.set(endsOn.description, forKey: TrialChoice.defaultsKey)
    }
}
