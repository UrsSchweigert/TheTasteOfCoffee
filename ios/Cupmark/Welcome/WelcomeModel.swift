import Foundation
import Observation

// The welcome screen (M2-T124): what the first month includes and the two ways to go on afterwards. It appears on
// the title screen after onboarding, the first time the app is opened or a person signs in, and again at every later
// app start until "Do not show again" is set. That choice is kept on this device only, per account; nothing is sent.

/// "Do not show again", per account, in the app's defaults (privacy manifest reason `CA92.1`). The accounts are kept
/// as their `AccountID` (already a hash of the sign-in's subject). Not forgotten at sign-out: it is the person's
/// choice for this device.
struct WelcomeSetting: @unchecked Sendable {
    // `UserDefaults` is thread-safe; the value is one list of strings.
    static let key = "welcomeHiddenAccounts"

    /// The device's setting.
    static let standard = WelcomeSetting(defaults: .standard)

    private let defaults: UserDefaults
    /// False where the screen is never offered: the UI tests that are not about it.
    let isOffered: Bool

    init(defaults: UserDefaults, isOffered: Bool = true) {
        self.defaults = defaults
        self.isOffered = isOffered
    }

    private var hiddenAccounts: [String] {
        defaults.stringArray(forKey: WelcomeSetting.key) ?? []
    }

    func isHidden(for account: AccountID) -> Bool {
        hiddenAccounts.contains(account.rawValue)
    }

    func setHidden(_ hidden: Bool, for account: AccountID) {
        var accounts = hiddenAccounts.filter { stored in stored != account.rawValue }
        if hidden {
            accounts.append(account.rawValue)
        }
        defaults.set(accounts, forKey: WelcomeSetting.key)
    }
}

/// What the welcome says about the first month, from the entitlement (ADR 0039: the trial is 30 days from when the
/// profile was created). It never says the first month is running when it is over or the person is subscribed.
enum WelcomeContent: Equatable, Sendable {
    /// Not known yet (the first answer of the server has not come): the first month is described, not said to run.
    case unknown
    /// The first month is running.
    case trial
    /// The first month is over or never ran: free use, or the subscription.
    case afterTrial
    case subscribed

    /// The content for `entitlement` on `today` (a UTC day); a state whose date has passed counts as the lesser one.
    init(entitlement: Entitlement?, today: API.CalendarDate?) {
        guard let entitlement else {
            self = .unknown
            return
        }
        let current = today.map { day in entitlement.asOf(day) } ?? entitlement
        switch current.state {
        case .trial:
            self = .trial
        case .subscribed:
            self = .subscribed
        case .expired, .free:
            self = .afterTrial
        }
    }
}

/// The welcome's state on the title screen. One model per title screen, which is made anew at every app start and at
/// every sign-in, so it is offered once each time.
@MainActor
@Observable
final class WelcomeModel {
    let account: AccountID
    private(set) var content: WelcomeContent = .unknown
    /// "Do not show again" is set for this account.
    private(set) var doNotShowAgain: Bool
    /// The screen was offered since this model was made.
    private(set) var wasOffered = false
    @ObservationIgnored private let setting: WelcomeSetting

    init(account: AccountID, setting: WelcomeSetting = .standard) {
        self.account = account
        self.setting = setting
        doNotShowAgain = setting.isHidden(for: account)
    }

    /// True once, when the screen should appear now: offered on this device, not set to hide for this account, and not
    /// offered yet since this start or sign-in. The caller checks that nothing else is in front (a brew, a pushed
    /// screen, another sheet).
    func offerIfDue() -> Bool {
        guard setting.isOffered, !wasOffered, !setting.isHidden(for: account) else {
            return false
        }
        wasOffered = true
        return true
    }

    func setDoNotShowAgain(_ value: Bool) {
        setting.setHidden(value, for: account)
        doNotShowAgain = value
    }

    /// Reads the entitlement the provider knows, without a request. A server provider without an answer yet gives
    /// `unknown`, so a new person's welcome does not say the free month is over before the server answered.
    func reload(from provider: (any EntitlementProvider)?, today: API.CalendarDate? = API.CalendarDate.utcDay(of: Date())) async {
        guard let provider else {
            content = .unknown
            return
        }
        if let server = ((provider as? PreviewEntitlementProvider)?.base ?? provider) as? ServerEntitlementProvider, server.cached == nil {
            content = .unknown
            return
        }
        let entitlement = await provider.current()
        content = WelcomeContent(entitlement: entitlement, today: today)
    }
}
