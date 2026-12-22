import SwiftUI

/// The four headed groups of Settings (M14-T22, review N10; owner 2026-12-07). They reverse the wish of M2-T122 that
/// Settings has no section headings.
enum SettingsGroup: CaseIterable, Hashable, Sendable {
    case yourData
    case privacy
    case subscription
    case about

    /// The heading, from the String Catalog; a VoiceOver heading.
    var title: LocalizedStringKey {
        switch self {
        case .yourData: return L10n.settingsGroupYourData
        case .privacy: return L10n.settingsGroupPrivacy
        case .subscription: return L10n.settingsGroupSubscription
        case .about: return L10n.settingsGroupAbout
        }
    }

    /// The accessibility identifier of the heading, for the UI tests.
    var headingIdentifier: String {
        switch self {
        case .yourData: return "settings-heading-your-data"
        case .privacy: return "settings-heading-privacy"
        case .subscription: return "settings-heading-subscription"
        case .about: return "settings-heading-about"
        }
    }
}

/// Every entry of Settings, once. A row that needs something the screen may not have (the nearby settings, a sign-in,
/// the explainer video's address) is still listed here: it is left out of the screen, not out of the layout.
enum SettingsRow: CaseIterable, Hashable, Sendable {
    /// "Brewing Methods" (M9-T5).
    case methods
    /// The nearby places' switch and radii (M2-T73b).
    case nearby
    /// Brew photos in the device backup (M2-T45).
    case photoBackup
    /// The freshness reminders' switch and days (M12-T26, paid).
    case freshnessReminders
    /// CSV export (M2-T30).
    case export
    /// Removal of other accounts' data on this device (M2-T30).
    case localData
    /// The consent switch (M2-T29).
    case consent
    /// The shelf statistics switch (ADR 0086 point 4).
    case shelfStatistics
    /// The AI coach's consent and the credits left (ADR 0078); only while the coach can be asked or was agreed to.
    case coach
    /// The switch that lets the operator review the person's coaching sessions (ADR 0078 addendum, section 7).
    case coachReview
    /// Where private notes live (M4-T20).
    case notes
    /// Sign Out (M2-T51).
    case signOut
    /// Delete Account (M2-T31).
    case deleteAccount
    /// The subscription box: state, date, plans, manage, restore and the welcome row (M4-T22, M14-T10).
    case subscription
    /// "What's new" (M7-T136), only while the running version has lines.
    case whatsNew
    /// "Watch how it works" (M2-T124), only while there is a video.
    case explainerVideo
    /// "Sources" (M2-T146).
    case sources
    /// "Send Feedback" (M4-T27).
    case feedback
    /// "Rate Mokiva" (M4-T58): the App Store's write-review page, for everyone; only while the app has an App Store id.
    case rateApp
    /// "Test data" (M7-T144), only in a TestFlight, sandbox or Debug build (`TestDataGate`).
    case testData
}

/// Which row stands in which group, in the order of the screen; pure, so a test lists the rows before and after.
enum SettingsLayout {
    /// The groups, top to bottom.
    static let groups: [SettingsGroup] = [.yourData, .privacy, .subscription, .about]

    /// The rows of `group`, top to bottom, as before the lawyer preview.
    static func rows(in group: SettingsGroup) -> [SettingsRow] {
        rows(in: group, previewSwitch: LawyerPreviewConsent(isOn: false))
    }

    /// The rows of `group` under the lawyer preview's build switch (ADR 0112, 0113, 0114). With it on, `.consent` is the
    /// one sharing group (the three answers and the offers switch, once) and replaces the sharing row of ADR 0102 and the
    /// shelf statistics switch, which has no row of its own any more; `.coach` is the AI coach terms row. With it off the
    /// rows are the ones the app had.
    static func rows(in group: SettingsGroup, previewSwitch: LawyerPreviewConsent) -> [SettingsRow] {
        switch group {
        case .yourData: return [.methods, .nearby, .photoBackup, .freshnessReminders, .export, .localData, .testData]
        case .privacy:
            if previewSwitch.isOn {
                return [.consent, .coach, .coachReview, .notes, .signOut, .deleteAccount]
            }
            return [.consent, .shelfStatistics, .coach, .coachReview, .notes, .signOut, .deleteAccount]
        case .subscription: return [.subscription]
        case .about: return [.whatsNew, .explainerVideo, .sources, .feedback, .rateApp]
        }
    }

    /// The group of `row`.
    static func group(of row: SettingsRow) -> SettingsGroup? {
        groups.first { group in rows(in: group).contains(row) }
    }
}
