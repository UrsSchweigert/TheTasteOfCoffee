import Foundation
import Observation
import SwiftUI

// "What's new" (M7-T136, M7-T143): after an update, one small screen says in plain words what is new. It shows at every
// start of a new build until the person ticks "Do not show again for this version", never on a first install. The one
// thing kept is the version string last hidden, on this device only (the app's defaults, like the welcome's "seen",
// privacy manifest reason `CA92.1`). Nothing is sent, counted or logged.

/// The lines of each app version, from the String Catalog in every language of the app (M7-T136). Two to four short
/// lines per version, in plain words (no "sync", "cache", "API"); a version without lines has no screen, so adding a
/// version to the app never shows an empty or a stale screen. The lines belong to the version's `CFBundleShortVersionString`.
enum WhatsNewLines {
    /// The shortest and the longest list of a version.
    static let allowedCounts = 2...4

    /// The keys of the lines by app version. The first entry is the version that brought the two-layer rating, the chips and
    /// wheels, the roaster's text, "Highlight of the day", community numbers from three people and see-through cards.
    static let keysByVersion: [String: [String]] = [
        "0.1.0": [
            "whats_new.v0_1_0.line1", "whats_new.v0_1_0.line2", "whats_new.v0_1_0.line3", "whats_new.v0_1_0.line4"
        ]
    ]

    /// The keys of `version`'s lines; empty for a version without lines.
    static func keys(for version: String) -> [String] {
        keysByVersion[version] ?? []
    }

    /// The lines of `version` in the language of `bundle` (the app bundle; tests pass a language's `.lproj`).
    static func lines(for version: String, bundle: Bundle = .main) -> [String] {
        keys(for: version).map { key in bundle.localizedString(forKey: key, value: nil, table: nil) }
    }
}

/// The version last hidden, in the device's defaults, and whether "What's new" is offered at all (the UI tests that are
/// not about it turn it off). Not per account: the screen is about the app, not a person.
struct WhatsNewSetting: @unchecked Sendable {
    // `UserDefaults` is thread-safe; the value is one string.
    static let key = "whatsNewHiddenVersion"

    /// The device's setting.
    static let standard = WhatsNewSetting(defaults: .standard)

    private let defaults: UserDefaults
    /// False where the screen is never offered: the UI tests that are not about it.
    let isOffered: Bool

    /// The key of the "last shown version" of M7-T136, before M7-T143 kept the hidden version instead; removed on init.
    static let retiredKey = "whatsNewLastShownVersion"

    init(defaults: UserDefaults, isOffered: Bool = true) {
        self.defaults = defaults
        self.isOffered = isOffered
        defaults.removeObject(forKey: WhatsNewSetting.retiredKey)
    }

    /// The version whose screen the person hid, or that a first install skipped; nil before either.
    var hiddenVersion: String? {
        get { defaults.string(forKey: WhatsNewSetting.key) }
        nonmutating set { defaults.set(newValue, forKey: WhatsNewSetting.key) }
    }
}

/// The running app's version: `CFBundleShortVersionString` and the build. The lines are looked up by the short version;
/// "hidden" is kept for the short version and the build together, so every new build shows the screen again (M7-T143).
struct WhatsNewVersion: Equatable, Sendable {
    let short: String
    let build: String

    /// The text kept as the hidden version: the short version and the build.
    var token: String { build.isEmpty ? short : "\(short) (\(build))" }

    init(short: String, build: String) {
        self.short = short
        self.build = build
    }

    /// The version of `bundle`.
    init(bundle: Bundle = .main) {
        self.init(
            short: bundle.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "",
            build: bundle.object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? ""
        )
    }
}

/// What to do with "What's new" now: a pure function, so the rules are tested without a screen.
enum WhatsNewDecision: Equatable, Sendable {
    /// Show the screen; nothing is kept until the person hides it for this version.
    case show
    /// Show nothing; keep the version (a first install, or a version without lines), so the next start decides again.
    case skipAndRemember
    /// Show nothing and keep nothing (the person hid it for this version, or it is not offered).
    case skip

    static func decide(hidden: String?, current: WhatsNewVersion, isFirstInstall: Bool, hasLines: Bool) -> WhatsNewDecision {
        if hidden == current.token {
            return .skip
        }
        if isFirstInstall || !hasLines {
            return .skipAndRemember
        }
        return .show
    }
}

/// "What's new" for the home screen: asks once per run of the app whether the screen is due.
@MainActor
@Observable
final class WhatsNewModel {
    @ObservationIgnored private let setting: WhatsNewSetting
    @ObservationIgnored private let version: WhatsNewVersion
    /// The lines of the running version, in the app's language; empty when it has none.
    private(set) var lines: [String]
    /// True once the screen was offered in this run: it comes once per start, not at every return to the home screen.
    @ObservationIgnored private var offeredInThisRun = false

    init(setting: WhatsNewSetting = .standard, version: WhatsNewVersion = WhatsNewVersion(), bundle: Bundle = .main) {
        self.setting = setting
        self.version = version
        self.lines = WhatsNewLines.lines(for: version.short, bundle: bundle)
    }

    /// Whether Settings offers the row: only while the running version has lines.
    var hasLines: Bool { !lines.isEmpty }

    /// True once per start of the app while the running build is not hidden, when the screen should appear now.
    /// `isFirstInstall` is true when the person is new on this device (the welcome is being offered for the first time);
    /// that start shows nothing and keeps the version as hidden. The caller checks that nothing else is in front (a brew,
    /// a pushed screen, another sheet) before it asks.
    func offerIfDue(isFirstInstall: Bool) -> Bool {
        guard setting.isOffered else {
            return false
        }
        let decision = WhatsNewDecision.decide(hidden: setting.hiddenVersion, current: version, isFirstInstall: isFirstInstall, hasLines: hasLines)
        switch decision {
        case .show:
            guard !offeredInThisRun else {
                return false
            }
            offeredInThisRun = true
            return true
        case .skipAndRemember:
            setting.hiddenVersion = version.token
            return false
        case .skip:
            return false
        }
    }

    /// The person ticked "Do not show again for this version": this build stays quiet, the next build shows it again.
    func hideForThisVersion() {
        setting.hiddenVersion = version.token
    }
}

private struct WhatsNewSettingKey: EnvironmentKey {
    static let defaultValue = WhatsNewSetting.standard
}

extension EnvironmentValues {
    /// Where the version last shown is kept; the device's defaults in the app, a throwaway suite or none in UI tests.
    var whatsNewSetting: WhatsNewSetting {
        get { self[WhatsNewSettingKey.self] }
        set { self[WhatsNewSettingKey.self] = newValue }
    }
}
