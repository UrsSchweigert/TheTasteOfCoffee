import Foundation
import Observation
import SwiftUI

// "What's new" (M7-T136, M7-T143): after an update, one small screen says in plain words what is new. It shows at every
// start of a new build until the person ticks "Do not show again for this version", never on a first install. The one
// thing kept is the version string last hidden, on this device only (the app's defaults, like the welcome's "seen",
// privacy manifest reason `CA92.1`). Nothing is sent, counted or logged.

/// One release of the notes file (M14-T55): its number, the day it was written, the backlog tasks it covers and the
/// catalogue keys of its two to four lines (`whats_new.r<release>.line<n>`, English and German in the String Catalog).
struct WhatsNewRelease: Decodable, Equatable, Sendable {
    let release: Int
    let date: String
    let tasks: [String]
    let lines: [String]
    /// The build feature the release needs, or nil for a release every build shows. A release that names a feature the
    /// build does not have is skipped, and the newest of the others is shown (`WhatsNewLines.features`).
    let requires: String?
}

/// The lines "What's new" shows (M7-T136, M14-T55). They come from one file the build includes,
/// `WhatsNew/WhatsNewNotes.json`, a list of releases, newest last; the screen shows the newest release in the installed
/// build. The app's short version stays the same while TestFlight builds come and go, so a lookup by version (as before
/// M14-T55) showed the first lines at every build. `scripts/check-whats-new.mjs` keeps the file current: on a pull
/// request that changes the app it fails unless the file changes too (a new line, a new release, or at least the
/// task's id in the newest release), and it checks the keys, the 2 to 4 lines and both languages. Plain words only (no
/// "sync", "cache", "API"); a file without a usable release shows no screen, never an empty one.
enum WhatsNewLines {
    /// The shortest and the longest list of a release.
    static let allowedCounts = 2...4
    /// The notes file in the app bundle.
    static let resourceName = "WhatsNewNotes"

    private struct File: Decodable {
        let releases: [WhatsNewRelease]
    }

    /// Every release of the notes file in `bundle`, by release number; empty when the file is missing or unreadable.
    static func releases(bundle: Bundle = .main) -> [WhatsNewRelease] {
        guard
            let url = bundle.url(forResource: resourceName, withExtension: "json"),
            let data = try? Data(contentsOf: url),
            let file = try? JSONDecoder().decode(File.self, from: data)
        else {
            return []
        }
        return file.releases.sorted { $0.release < $1.release }
    }

    /// The `requires` value of a release that is about the sharing rule (ADR 0102): shown only while the build switch is on,
    /// which is no build since ADR 0124 (the rule is superseded by ADR 0112).
    static let sharingAlwaysOnFeature = "sharing_always_on"

    /// The `requires` value of a release about the consent screens (ADR 0112 to 0114) and what follows their switch: shown
    /// while `LawyerPreviewConsent` is on, which is every build since ADR 0124, the App Store build included (a UI-test
    /// launch without the switch skips them).
    static let lawyerPreviewFeature = "lawyer_preview"

    /// The features this build has: each rule while its build switch is on.
    static var features: Set<String> {
        var features: Set<String> = []
        if SharingAlwaysOn.live.isOn {
            features.insert(sharingAlwaysOnFeature)
        }
        if LawyerPreviewConsent.live.isOn {
            features.insert(lawyerPreviewFeature)
        }
        return features
    }

    /// The release the installed build shows: the newest one the build has the feature for, when it has two to four lines.
    static func newest(bundle: Bundle = .main, features: Set<String> = WhatsNewLines.features) -> WhatsNewRelease? {
        let shown = releases(bundle: bundle).filter { release in release.requires.map(features.contains) ?? true }
        guard let newest = shown.last, allowedCounts.contains(newest.lines.count) else {
            return nil
        }
        return newest
    }

    /// The keys of the lines the installed build shows; empty without a usable release.
    static func keys(bundle: Bundle = .main, features: Set<String> = WhatsNewLines.features) -> [String] {
        newest(bundle: bundle, features: features)?.lines ?? []
    }

    /// `keys` in the language of `strings` (the app bundle; tests pass a language's `.lproj`). `notes` holds the file.
    static func lines(keys: [String], strings: Bundle = .main) -> [String] {
        keys.map { key in strings.localizedString(forKey: key, value: nil, table: nil) }
    }

    /// The lines the installed build shows, in the app's language.
    static func current(bundle: Bundle = .main, features: Set<String> = WhatsNewLines.features) -> [String] {
        lines(keys: keys(bundle: bundle, features: features), strings: bundle)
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

/// The running app's version: `CFBundleShortVersionString` and the build. "Hidden" is kept for the short version and the
/// build together, so every new build shows the screen again (M7-T143). The lines do not depend on it (M14-T55).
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
    /// The lines of the newest release in the installed build, in the app's language; empty when it has none.
    private(set) var lines: [String]
    /// True once the screen was offered in this run: it comes once per start, not at every return to the home screen.
    @ObservationIgnored private var offeredInThisRun = false

    init(setting: WhatsNewSetting = .standard, version: WhatsNewVersion = WhatsNewVersion(), bundle: Bundle = .main) {
        self.setting = setting
        self.version = version
        self.lines = WhatsNewLines.current(bundle: bundle)
    }

    /// Whether Settings offers the row: only while the installed build has lines.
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
