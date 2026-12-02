import Foundation

/// The user's choices about the trial banner, kept on this device in the app's defaults (privacy
/// manifest reason `CA92.1`): "Stay free" at the end of the trial (hides the banner) and, since
/// M4-T44, "Hide" (collapses the banner to the hourglass chip, at any time). Each is kept against
/// the trial's end date, so a later trial starts open. The server's trial and state are not
/// touched, and nothing is sent. Both are forgotten with the cached entitlement at sign-out and
/// account deletion (`ServerEntitlementProvider.forgetCachedEntitlement`).
struct TrialChoice: Sendable {
    static let defaultsKey = "trialStayFree"
    /// The trial end the banner was collapsed to the chip at (M4-T44).
    static let collapsedKey = "trialBannerCollapsed"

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

    // MARK: - Collapsed to the chip (M4-T44)

    /// True when the banner of the trial that ends on `endsOn` is collapsed to the chip. Allowed at any
    /// time, also in the last days (owner decision 2026-12-02): the chip stays and brings it back.
    func isCollapsed(for endsOn: API.CalendarDate?) -> Bool {
        guard let endsOn else {
            return false
        }
        return defaults.string(forKey: TrialChoice.collapsedKey).flatMap { API.CalendarDate($0) } == endsOn
    }

    func collapse(endsOn: API.CalendarDate) {
        defaults.set(endsOn.description, forKey: TrialChoice.collapsedKey)
    }

    func expand() {
        defaults.removeObject(forKey: TrialChoice.collapsedKey)
    }
}
