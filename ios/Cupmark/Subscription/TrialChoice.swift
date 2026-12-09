import Foundation
import os

/// The user's choices about the trial banner, kept on this device in the app's defaults (privacy
/// manifest reason `CA92.1`): "Stay free" at the end of the trial (hides the banner) and, since
/// M4-T57, "Hide" (the banner vanishes, outside the last days). Each is kept against
/// the trial's end date, so a later trial starts open. The server's trial and state are not
/// touched, and nothing is sent. Both are forgotten with the cached entitlement at sign-out and
/// account deletion (`ServerEntitlementProvider.forgetCachedEntitlement`).
struct TrialChoice: Sendable {
    static let defaultsKey = "trialStayFree"
    /// The trial end the banner was hidden at (M4-T44 kept it as the chip, M4-T57 makes it vanish; the key
    /// stays, so a choice made before still holds).
    static let hiddenKey = "trialBannerCollapsed"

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

    // MARK: - Hidden (M4-T57)

    /// True when the user hid the banner of the trial that ends on `endsOn`. The banner applies it only
    /// before the last days (`TrialBannerState.isHideableForGood`); the plans stay in Settings.
    func isHidden(for endsOn: API.CalendarDate?) -> Bool {
        guard let endsOn else {
            return false
        }
        return defaults.string(forKey: TrialChoice.hiddenKey).flatMap { API.CalendarDate($0) } == endsOn
    }

    // MARK: - Hidden until the next launch (M4-T57)

    private static let hiddenThisLaunchEnd = OSAllocatedUnfairLock<API.CalendarDate?>(initialState: nil)

    /// The trial end the banner was hidden at for this launch only (the last 5 days); in memory, so a
    /// new launch starts open. Forgotten at sign-out with the cached entitlement.
    static var hiddenThisLaunchEndsOn: API.CalendarDate? {
        hiddenThisLaunchEnd.withLock { $0 }
    }

    static func hideForThisLaunch(endsOn: API.CalendarDate?) {
        hiddenThisLaunchEnd.withLock { $0 = endsOn }
    }

    func hide(endsOn: API.CalendarDate) {
        defaults.set(endsOn.description, forKey: TrialChoice.hiddenKey)
    }
}
