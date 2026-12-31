import XCTest
@testable import Cupmark

/// "What's new" (M7-T136, M7-T143): shown at every start of a new build until it is hidden for that version, never on a
/// first install, nothing for a version without lines, the version last hidden kept in the device's defaults only, and
/// the lines in plain words in both languages.
@MainActor
final class WhatsNewTests: XCTestCase {
    private func setting(offered: Bool = true) throws -> WhatsNewSetting {
        let name = "WhatsNewTests-\(UUID().uuidString)"
        let defaults = try XCTUnwrap(UserDefaults(suiteName: name))
        addTeardownBlock { defaults.removePersistentDomain(forName: name) }
        return WhatsNewSetting(defaults: defaults, isOffered: offered)
    }

    private let version = WhatsNewVersion(short: "0.1.0", build: "7")
    private var appBundle: Bundle { Bundle(for: AppBundleToken.self) }

    func testTheDecisionIsAPureFunctionOfWhatWasHiddenAndWhatIsNew() {
        let v = version
        XCTAssertEqual(WhatsNewDecision.decide(hidden: nil, current: v, isFirstInstall: false, hasLines: true), .show, "an update from a build without the screen")
        XCTAssertEqual(WhatsNewDecision.decide(hidden: "0.0.9 (3)", current: v, isFirstInstall: false, hasLines: true), .show, "an update")
        XCTAssertEqual(WhatsNewDecision.decide(hidden: "0.1.0 (6)", current: v, isFirstInstall: false, hasLines: true), .show, "a new build of the same version")
        XCTAssertEqual(WhatsNewDecision.decide(hidden: v.token, current: v, isFirstInstall: false, hasLines: true), .skip, "hidden for this version")
        XCTAssertEqual(WhatsNewDecision.decide(hidden: nil, current: v, isFirstInstall: true, hasLines: true), .skipAndRemember, "a first install shows nothing")
        XCTAssertEqual(WhatsNewDecision.decide(hidden: "0.0.9 (3)", current: v, isFirstInstall: false, hasLines: false), .skipAndRemember, "no lines, no screen")
        XCTAssertEqual(WhatsNewDecision.decide(hidden: v.token, current: v, isFirstInstall: true, hasLines: false), .skip)
    }

    func testItShowsAtEveryStartUntilHiddenAndAgainForTheNextVersion() throws {
        let store = try setting()
        store.hiddenVersion = "0.0.9 (3)"
        let first = WhatsNewModel(setting: store, version: version, bundle: appBundle)
        XCTAssertTrue(first.hasLines)
        XCTAssertTrue(first.offerIfDue(isFirstInstall: false), "after an update")
        XCTAssertEqual(store.hiddenVersion, "0.0.9 (3)", "showing keeps nothing")
        XCTAssertFalse(first.offerIfDue(isFirstInstall: false), "once per start, not at every return to the home screen")
        XCTAssertTrue(WhatsNewModel(setting: store, version: version, bundle: appBundle).offerIfDue(isFirstInstall: false), "the next start shows it again")
        XCTAssertTrue(WhatsNewModel(setting: store, version: version, bundle: appBundle).offerIfDue(isFirstInstall: false), "and the one after")
    }

    func testTheTickHidesThisVersionAndTheNextBuildShowsItAgain() throws {
        let store = try setting()
        store.hiddenVersion = "0.0.9 (3)"
        let model = WhatsNewModel(setting: store, version: version, bundle: appBundle)
        XCTAssertTrue(model.offerIfDue(isFirstInstall: false))
        model.hideForThisVersion()
        XCTAssertEqual(store.hiddenVersion, version.token)
        XCTAssertFalse(WhatsNewModel(setting: store, version: version, bundle: appBundle).offerIfDue(isFirstInstall: false), "hidden at the next start")
        let nextBuild = WhatsNewVersion(short: "0.1.0", build: "8")
        XCTAssertTrue(WhatsNewModel(setting: store, version: nextBuild, bundle: appBundle).offerIfDue(isFirstInstall: false), "a new build shows it again")
    }

    func testAFirstInstallShowsNothingAndRemembersTheVersion() throws {
        let store = try setting()
        let model = WhatsNewModel(setting: store, version: version, bundle: appBundle)
        XCTAssertNil(store.hiddenVersion)
        XCTAssertFalse(model.offerIfDue(isFirstInstall: true))
        XCTAssertEqual(store.hiddenVersion, version.token, "the next start, an ordinary one, shows nothing")
        XCTAssertFalse(WhatsNewModel(setting: store, version: version, bundle: appBundle).offerIfDue(isFirstInstall: false))
    }

    /// A bundle without the notes file (the test bundle) has no lines: no screen and no row in Settings.
    func testABuildWithoutNotesShowsNoScreenAndNoRowInSettings() throws {
        let store = try setting()
        store.hiddenVersion = "0.0.9 (3)"
        let bare = Bundle(for: WhatsNewTests.self)
        XCTAssertNil(bare.url(forResource: WhatsNewLines.resourceName, withExtension: "json"), "the test bundle has no notes file")
        let model = WhatsNewModel(setting: store, version: version, bundle: bare)
        XCTAssertFalse(model.hasLines)
        XCTAssertFalse(model.offerIfDue(isFirstInstall: false))
        XCTAssertEqual(WhatsNewLines.releases(bundle: bare), [])
        XCTAssertEqual(WhatsNewLines.keys(bundle: bare), [])
        XCTAssertEqual(store.hiddenVersion, version.token, "no lines: nothing to show, the next start decides again")
    }

    /// M14-T55, the cause of the owner's finding: the short version stays 0.1.0 across TestFlight builds, and the lines
    /// were looked up by it, so every build showed the first lines. Now the screen shows the newest release of the notes
    /// file in the installed build, whatever the version string says.
    func testTheScreenShowsTheNewestReleaseOfTheBuildWhateverTheVersion() throws {
        let releases = WhatsNewLines.releases(bundle: appBundle)
        let newest = try XCTUnwrap(releases.last, "the app has no notes file")
        XCTAssertGreaterThan(releases.count, 1, "release 1 and the release of this build")
        let all: Set = [WhatsNewLines.sharingAlwaysOnFeature, WhatsNewLines.lawyerPreviewFeature]
        XCTAssertEqual(WhatsNewLines.keys(bundle: appBundle, features: all), newest.lines)
        let expected = WhatsNewLines.lines(keys: newest.lines, strings: appBundle)
        for running in [version, WhatsNewVersion(short: "0.1.0", build: "99"), WhatsNewVersion(short: "9.9.9", build: "1")] {
            let model = WhatsNewModel(setting: try setting(), version: running, bundle: appBundle)
            XCTAssertEqual(model.lines, WhatsNewLines.current(bundle: appBundle), "\(running.token): the newest release the build shows")
        }
        XCTAssertFalse(expected.isEmpty)
        XCTAssertNotEqual(newest.lines, releases[0].lines, "not the first release's lines")
    }

    /// The release about the sharing rule names its feature, so a build without the build switch (every App Store build
    /// before the owner's go) shows the newest release before it, never a half-empty screen and never the sharing words.
    func testTheSharingReleaseIsShownOnlyWhileTheBuildSwitchIsOn() throws {
        let releases = WhatsNewLines.releases(bundle: appBundle)
        let sharing = try XCTUnwrap(releases.last { $0.requires == WhatsNewLines.sharingAlwaysOnFeature }, "the release about sharing")
        let before = try XCTUnwrap(releases.last { $0.requires == nil }, "a release every build shows")
        let newestOverall = try XCTUnwrap(releases.last, "the newest release")
        // Later neutral releases may follow the sharing one: it is gated, not necessarily the newest.
        XCTAssertGreaterThan(sharing.release, 0)
        XCTAssertGreaterThanOrEqual(newestOverall.release, sharing.release)
        let all: Set = [WhatsNewLines.sharingAlwaysOnFeature, WhatsNewLines.lawyerPreviewFeature]
        let withSwitch = try XCTUnwrap(WhatsNewLines.newest(bundle: appBundle, features: all))
        XCTAssertEqual(withSwitch.release, newestOverall.release, "switch on: every release is included")
        if newestOverall.requires == WhatsNewLines.sharingAlwaysOnFeature {
            XCTAssertEqual(withSwitch.release, sharing.release)
        }
        let withoutSwitch = try XCTUnwrap(WhatsNewLines.newest(bundle: appBundle, features: []))
        XCTAssertNil(withoutSwitch.requires, "switch off: the sharing release is skipped")
        XCTAssertNotEqual(withoutSwitch.release, sharing.release)
        XCTAssertEqual(withoutSwitch.release, before.release, "switch off: the newest release without the feature")
        XCTAssertEqual(WhatsNewLines.newest(bundle: appBundle, features: ["another"])?.release, before.release)
        XCTAssertEqual(WhatsNewLines.keys(bundle: appBundle, features: []), before.lines)
        for language in ["en", "de"] {
            let strings = try XCTUnwrap(appBundle.path(forResource: language, ofType: "lproj").flatMap(Bundle.init(path:)))
            let texts = WhatsNewLines.lines(keys: sharing.lines, strings: strings)
            XCTAssertEqual(texts.count, 2, language)
            let offTexts = WhatsNewLines.lines(keys: before.lines, strings: strings)
            for line in offTexts {
                XCTAssertFalse(line.lowercased().contains("community"), "\(language): the neutral lines say nothing about the numbers")
            }
        }
    }

    /// What the sharing release says is true and promises nothing is lost: no "need", "stop" or "only works".
    func testTheSharingLinesSayOnlyWhatIsTrue() throws {
        let sharing = try XCTUnwrap(WhatsNewLines.releases(bundle: appBundle).first { $0.requires == WhatsNewLines.sharingAlwaysOnFeature })
        let english = try XCTUnwrap(appBundle.path(forResource: "en", ofType: "lproj").flatMap(Bundle.init(path:)))
        let german = try XCTUnwrap(appBundle.path(forResource: "de", ofType: "lproj").flatMap(Bundle.init(path:)))
        let en = WhatsNewLines.lines(keys: sharing.lines, strings: english)
        let de = WhatsNewLines.lines(keys: sharing.lines, strings: german)
        XCTAssertTrue(en[0].contains("community numbers") && en[0].contains("at least \(CommunityState.minimumRaters) people"), en[0])
        XCTAssertTrue(en[1].contains("Subscribers can switch sharing off"), en[1])
        XCTAssertTrue(de[0].contains("Community-Werte") && de[0].contains("ab \(CommunityState.minimumRaters) Personen"), de[0])
        XCTAssertTrue(de[1].contains("ausschalten"), de[1])
        for line in en + de {
            for word in ["need", "stop", "only works", "ohne Teilen", "sonst", "funktioniert nur", "consent", "agree", "Zustimmung"] {
                XCTAssertFalse(line.contains(word), "\(line): \(word)")
            }
        }
    }

    /// The release about the lawyer preview shows only while its build switch is on, and says only what is true: nothing
    /// about something that stops working.
    func testTheLawyerPreviewReleaseIsShownOnlyWhileTheBuildSwitchIsOn() throws {
        let releases = WhatsNewLines.releases(bundle: appBundle)
        let preview = try XCTUnwrap(releases.first { $0.release == 98 }, "the release about the Deals row")
        XCTAssertEqual(preview.requires, WhatsNewLines.lawyerPreviewFeature)
        let withSwitch = try XCTUnwrap(WhatsNewLines.newest(bundle: appBundle, features: [WhatsNewLines.lawyerPreviewFeature]))
        // Later neutral releases may follow the preview one: it is gated, not necessarily the newest.
        XCTAssertGreaterThanOrEqual(withSwitch.release, preview.release)
        let withoutSwitch = try XCTUnwrap(WhatsNewLines.newest(bundle: appBundle, features: []))
        XCTAssertNil(withoutSwitch.requires, "switch off: the preview release is skipped")
        XCTAssertNotEqual(withoutSwitch.release, preview.release)
        for language in ["en", "de"] {
            let strings = try XCTUnwrap(appBundle.path(forResource: language, ofType: "lproj").flatMap(Bundle.init(path:)))
            let texts = WhatsNewLines.lines(keys: preview.lines, strings: strings)
            XCTAssertEqual(texts.count, 3, language)
            XCTAssertTrue(texts[1].contains("Werbung"), texts[1])
            for line in texts {
                for word in ["stop", "only works", "ohne Teilen", "sonst", "funktioniert nur", "no longer", "nicht mehr"] {
                    XCTAssertFalse(line.contains(word), "\(line): \(word)")
                }
            }
        }
    }

    /// ADR 0126: the App Store build has the consent screens' feature and not the superseded sharing rule, so it shows the
    /// newest release about the screens (this task's release) and never the "sharing always on" words.
    func testTheStoreBuildShowsTheConsentReleasesAndNotTheSupersededSharingRule() throws {
        // This test process is not a UI-test launch: `features` is what every build outside one has.
        XCTAssertEqual(WhatsNewLines.features, [WhatsNewLines.lawyerPreviewFeature])
        let releases = WhatsNewLines.releases(bundle: appBundle)
        // Release 102 (this task) needs the feature every build has, so a store build may show it.
        let release = try XCTUnwrap(releases.first { $0.release == 102 })
        XCTAssertEqual(release.requires, WhatsNewLines.lawyerPreviewFeature)
        XCTAssertTrue(release.tasks.contains("M6-T12"))
        XCTAssertEqual(WhatsNewLines.newest(bundle: appBundle, features: WhatsNewLines.features).map(\.release).map { $0 >= 102 }, true)
        XCTAssertEqual(WhatsNewLines.features.contains(WhatsNewLines.sharingAlwaysOnFeature), false)
        let english = try XCTUnwrap(appBundle.path(forResource: "en", ofType: "lproj").flatMap(Bundle.init(path:)))
        let german = try XCTUnwrap(appBundle.path(forResource: "de", ofType: "lproj").flatMap(Bundle.init(path:)))
        // Deletes still go in local-only mode, so the line speaks of new coffees and ratings only.
        XCTAssertTrue(WhatsNewLines.lines(keys: release.lines, strings: english)[1].contains("new coffees and ratings"))
        XCTAssertTrue(WhatsNewLines.lines(keys: release.lines, strings: german)[1].contains("neuen Kaffees und Bewertungen"))
        for language in ["en", "de"] {
            let strings = try XCTUnwrap(appBundle.path(forResource: language, ofType: "lproj").flatMap(Bundle.init(path:)))
            for line in WhatsNewLines.lines(keys: release.lines, strings: strings) {
                for word in ["Subscribers can switch sharing off", "always", "immer", "stop", "only works", "funktioniert nur"] {
                    XCTAssertFalse(line.contains(word), "\(line): \(word)")
                }
            }
        }
    }

    /// What only a build with the preview has (the three-box screen, the Settings choices, the AI terms,
    /// "Turn this on?") is in gated releases; the hidden Highlight is told in every build.
    func testPreviewOnlyLinesAreGatedAndTheHighlightLineIsNot() throws {
        let releases = WhatsNewLines.releases(bundle: appBundle)
        for number in [80, 81, 84] {
            XCTAssertEqual(releases.first { $0.release == number }?.requires, WhatsNewLines.lawyerPreviewFeature, "release \(number)")
        }
        let highlight = try XCTUnwrap(releases.first { $0.release == 83 })
        XCTAssertNil(highlight.requires)
        for language in ["en", "de"] {
            let strings = try XCTUnwrap(appBundle.path(forResource: language, ofType: "lproj").flatMap(Bundle.init(path:)))
            XCTAssertTrue(WhatsNewLines.lines(keys: highlight.lines, strings: strings)[0].contains("Highlight"), language)
            for release in releases where release.requires == nil && release.release >= 80 {
                for line in WhatsNewLines.lines(keys: release.lines, strings: strings) {
                    for words in ["three-box", "drei Kästchen", "Turn this on", "Das einschalten"] {
                        XCTAssertFalse(line.contains(words), "release \(release.release): \(line)")
                    }
                }
            }
        }
    }

    /// The file is the one source: releases numbered 1, 2, 3 ... in order, dated, naming their tasks, each line's key
    /// named after its release and place (`scripts/check-whats-new.mjs` checks the same on Linux).
    func testTheReleasesAreNumberedInOrderAndTheirKeysNameThem() throws {
        let releases = WhatsNewLines.releases(bundle: appBundle)
        XCTAssertEqual(releases.map(\.release), Array(1...max(releases.count, 1)))
        var lastDate = ""
        for release in releases {
            XCTAssertTrue(WhatsNewLines.allowedCounts.contains(release.lines.count), "release \(release.release): \(release.lines.count) lines")
            XCTAssertEqual(release.lines, (1...release.lines.count).map { "whats_new.r\(release.release).line\($0)" })
            XCTAssertNotNil(release.date.wholeMatch(of: /20[0-9]{2}-[01][0-9]-[0-3][0-9]/), release.date)
            XCTAssertGreaterThanOrEqual(release.date, lastDate, "dates do not go back")
            lastDate = release.date
            XCTAssertFalse(release.tasks.isEmpty)
            for task in release.tasks {
                // A task split in parts keeps a letter after its number (M19-T75b).
                XCTAssertNotNil(task.wholeMatch(of: /M[0-9]+-T[0-9]+[a-z]?/), task)
            }
        }
    }

    func testNothingIsOfferedWhereTheScreenIsOff() throws {
        let store = try setting(offered: false)
        let model = WhatsNewModel(setting: store, version: version, bundle: appBundle)
        XCTAssertFalse(model.offerIfDue(isFirstInstall: false))
        XCTAssertNil(store.hiddenVersion, "nothing is kept either")
    }

    func testTheRunningAppHasLinesSoTheScreenIsNotSilentlyEmpty() {
        let running = WhatsNewVersion(bundle: appBundle)
        XCTAssertFalse(running.short.isEmpty)
        XCTAssertFalse(WhatsNewLines.keys(bundle: appBundle).isEmpty, "the build has no What's new lines: add a release to WhatsNew/WhatsNewNotes.json")
    }

    func testTheVersionTokenIsTheShortVersionAndTheBuild() {
        XCTAssertEqual(WhatsNewVersion(short: "1.2.0", build: "45").token, "1.2.0 (45)")
        XCTAssertEqual(WhatsNewVersion(short: "1.2.0", build: "").token, "1.2.0")
    }

    /// Two to four short lines for every release, in both languages, in plain words: no technical terms.
    func testEveryReleaseHasTwoToFourShortPlainLinesInBothLanguages() throws {
        let banned = ["sync", "cache", "api", "swiftdata", "outbox", "token", "backend", "server", "synchron", "zwischenspeicher"]
        let releases = WhatsNewLines.releases(bundle: appBundle)
        XCTAssertFalse(releases.isEmpty)
        for release in releases {
            let keys = release.lines
            let version = "release \(release.release)"
            XCTAssertTrue(WhatsNewLines.allowedCounts.contains(keys.count), "\(version): \(keys.count) lines")
            for language in ["en", "de"] {
                let bundle = try XCTUnwrap(appBundle.path(forResource: language, ofType: "lproj").flatMap(Bundle.init(path:)))
                let lines = WhatsNewLines.lines(keys: keys, strings: bundle)
                XCTAssertEqual(lines.count, keys.count)
                for (key, line) in zip(keys, lines) {
                    XCTAssertNotEqual(line, key, "\(language): \(key) has no text")
                    XCTAssertFalse(line.isEmpty)
                    XCTAssertLessThanOrEqual(line.count, 140, "\(language) \(key): a short line")
                    for word in banned {
                        XCTAssertFalse(line.lowercased().contains(word), "\(language) \(key) uses a technical word: \(word)")
                    }
                    XCTAssertFalse(line.contains("New today") || line.contains("Neu heute"), "the old name of the Highlight of the day")
                }
            }
        }
    }

    /// The version last shown is written only to the defaults key of this feature, one string.
    func testTheVersionIsKeptInOneDefaultsKeyOnly() throws {
        let name = "WhatsNewTests-keys-\(UUID().uuidString)"
        let defaults = try XCTUnwrap(UserDefaults(suiteName: name))
        defer { defaults.removePersistentDomain(forName: name) }
        let store = WhatsNewSetting(defaults: defaults)
        store.hiddenVersion = "0.1.0 (1)"
        XCTAssertEqual(defaults.persistentDomain(forName: name)?.keys.sorted(), [WhatsNewSetting.key])
    }

    /// The old key of M7-T136 is removed, so the only thing kept is the hidden version.
    func testTheRetiredKeyIsRemoved() throws {
        let name = "WhatsNewTests-retired-\(UUID().uuidString)"
        let defaults = try XCTUnwrap(UserDefaults(suiteName: name))
        defer { defaults.removePersistentDomain(forName: name) }
        defaults.set("0.1.0", forKey: WhatsNewSetting.retiredKey)
        _ = WhatsNewSetting(defaults: defaults)
        XCTAssertNil(defaults.object(forKey: WhatsNewSetting.retiredKey))
        XCTAssertTrue(defaults.persistentDomain(forName: name)?.isEmpty ?? true)
    }
}
