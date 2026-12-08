import Foundation
import Observation

// The welcome screen (M2-T124): what the first month includes and the two ways to go on afterwards. It appears once
// (M14-T10, ADR 0074 d): on the home screen after onboarding, the first time the app is opened or a person signs in on
// this device. Afterwards it is a row in Settings, in the subscription group, with the same content. That it was seen
// is kept on this device only, per account; nothing is sent.

/// "The welcome was seen", per account, in the app's defaults (privacy manifest reason `CA92.1`). The accounts are kept
/// as their `AccountID` (already a hash of the sign-in's subject). Not forgotten at sign-out.
///
/// The list is the one the former "Do not show again" switch wrote (the key is unchanged, no store or sync change): an
/// account that switched it on is in the list and so has seen the welcome; it stays off for it.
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

    private var seenAccounts: [String] {
        defaults.stringArray(forKey: WelcomeSetting.key) ?? []
    }

    /// Whether the welcome was shown to `account` on this device (or the account had set "Do not show again").
    func hasSeen(_ account: AccountID) -> Bool {
        seenAccounts.contains(account.rawValue)
    }

    func setSeen(_ seen: Bool, for account: AccountID) {
        var accounts = seenAccounts.filter { stored in stored != account.rawValue }
        if seen {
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

/// The welcome's state: whether it is due on the home screen, and what it says of the first month. The home screen
/// makes one for the signed-in account; the Settings row makes one without an account, which is never due and only
/// reads the content.
@MainActor
@Observable
final class WelcomeModel {
    let account: AccountID?
    private(set) var content: WelcomeContent = .unknown
    @ObservationIgnored private let setting: WelcomeSetting

    init(account: AccountID?, setting: WelcomeSetting = .standard) {
        self.account = account
        self.setting = setting
    }

    /// True once per account on this device, when the screen should appear now: offered on this device and not seen
    /// yet. The answer is kept at once, so a later start, a later sign-in and a return to the home screen get false.
    /// The caller checks that nothing else is in front (a brew, a pushed screen, another sheet) before it asks.
    func offerIfDue() -> Bool {
        guard setting.isOffered, let account, !setting.hasSeen(account) else {
            return false
        }
        setting.setSeen(true, for: account)
        return true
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
