import XCTest
@testable import Cupmark

/// "What's new" (M7-T136): shown once per version after an update, never on a first install, nothing for a version without
/// lines, the version last shown kept in the device's defaults only, and the lines in plain words in both languages.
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

    func testTheDecisionIsAPureFunctionOfWhatWasShownAndWhatIsNew() {
        let v = version
        XCTAssertEqual(WhatsNewDecision.decide(lastShown: nil, current: v, isFirstInstall: false, hasLines: true), .show, "an update from a build without the screen")
        XCTAssertEqual(WhatsNewDecision.decide(lastShown: "0.0.9 (3)", current: v, isFirstInstall: false, hasLines: true), .show, "an update")
        XCTAssertEqual(WhatsNewDecision.decide(lastShown: v.token, current: v, isFirstInstall: false, hasLines: true), .skip, "once per version")
        XCTAssertEqual(WhatsNewDecision.decide(lastShown: nil, current: v, isFirstInstall: true, hasLines: true), .skipAndRemember, "a first install shows nothing")
        XCTAssertEqual(WhatsNewDecision.decide(lastShown: "0.0.9 (3)", current: v, isFirstInstall: false, hasLines: false), .skipAndRemember, "no lines, no screen")
        XCTAssertEqual(WhatsNewDecision.decide(lastShown: v.token, current: v, isFirstInstall: true, hasLines: false), .skip)
    }

    func testItShowsOncePerVersionAndAgainForTheNextOne() throws {
        let store = try setting()
        store.lastShownVersion = "0.0.9 (3)"
        let first = WhatsNewModel(setting: store, version: version, bundle: appBundle)
        XCTAssertTrue(first.hasLines)
        XCTAssertTrue(first.offerIfDue(isFirstInstall: false), "after an update")
        XCTAssertEqual(store.lastShownVersion, version.token, "kept at once")
        XCTAssertFalse(first.offerIfDue(isFirstInstall: false), "not again in this run")
        XCTAssertFalse(WhatsNewModel(setting: store, version: version, bundle: appBundle).offerIfDue(isFirstInstall: false), "not at the next start")
        // The next version with the same lines (a new build of the short version) shows once more, then no more.
        let next = WhatsNewVersion(short: "0.1.0", build: "8")
        XCTAssertTrue(WhatsNewModel(setting: store, version: next, bundle: appBundle).offerIfDue(isFirstInstall: false))
        XCTAssertFalse(WhatsNewModel(setting: store, version: next, bundle: appBundle).offerIfDue(isFirstInstall: false))
    }

    func testAFirstInstallShowsNothingAndRemembersTheVersion() throws {
        let store = try setting()
        let model = WhatsNewModel(setting: store, version: version, bundle: appBundle)
        XCTAssertNil(store.lastShownVersion)
        XCTAssertFalse(model.offerIfDue(isFirstInstall: true))
        XCTAssertEqual(store.lastShownVersion, version.token, "the next start, an ordinary one, shows nothing")
        XCTAssertFalse(WhatsNewModel(setting: store, version: version, bundle: appBundle).offerIfDue(isFirstInstall: false))
    }

    func testAVersionWithoutLinesShowsNoScreenAndNoRowInSettings() throws {
        let store = try setting()
        store.lastShownVersion = "0.0.9 (3)"
        let model = WhatsNewModel(setting: store, version: WhatsNewVersion(short: "9.9.9", build: "1"), bundle: appBundle)
        XCTAssertFalse(model.hasLines)
        XCTAssertFalse(model.offerIfDue(isFirstInstall: false))
        XCTAssertEqual(WhatsNewLines.keys(for: "9.9.9"), [])
        XCTAssertEqual(WhatsNewLines.lines(for: "9.9.9", bundle: appBundle), [])
    }

    func testNothingIsOfferedWhereTheScreenIsOff() throws {
        let store = try setting(offered: false)
        let model = WhatsNewModel(setting: store, version: version, bundle: appBundle)
        XCTAssertFalse(model.offerIfDue(isFirstInstall: false))
        XCTAssertNil(store.lastShownVersion, "nothing is kept either")
    }

    func testTheRunningAppHasLinesForItsVersionSoTheScreenIsNotSilentlyEmpty() {
        let running = WhatsNewVersion(bundle: appBundle)
        XCTAssertFalse(running.short.isEmpty)
        XCTAssertFalse(WhatsNewLines.keys(for: running.short).isEmpty, "\(running.short) has no What's new lines: add them to WhatsNewLines or the owner sees no screen")
    }

    func testTheVersionTokenNamesTheBuild() {
        XCTAssertEqual(WhatsNewVersion(short: "1.2.0", build: "45").token, "1.2.0 (45)")
        XCTAssertEqual(WhatsNewVersion(short: "1.2.0", build: "").token, "1.2.0")
    }

    /// Two to four short lines for every version, in both languages, in plain words: no technical terms.
    func testEveryVersionHasTwoToFourShortPlainLinesInBothLanguages() throws {
        let banned = ["sync", "cache", "api", "swiftdata", "outbox", "token", "backend", "server", "synchron", "zwischenspeicher"]
        XCTAssertFalse(WhatsNewLines.keysByVersion.isEmpty)
        for (version, keys) in WhatsNewLines.keysByVersion {
            XCTAssertTrue(WhatsNewLines.allowedCounts.contains(keys.count), "\(version): \(keys.count) lines")
            for language in ["en", "de"] {
                let bundle = try XCTUnwrap(appBundle.path(forResource: language, ofType: "lproj").flatMap(Bundle.init(path:)))
                let lines = WhatsNewLines.lines(for: version, bundle: bundle)
                XCTAssertEqual(lines.count, keys.count)
                for (key, line) in zip(keys, lines) {
                    XCTAssertNotEqual(line, key, "\(language): \(key) has no text")
                    XCTAssertFalse(line.isEmpty)
                    XCTAssertLessThanOrEqual(line.count, 140, "\(language) \(key): a short line")
                    for word in banned {
                        XCTAssertFalse(line.lowercased().contains(word), "\(language) \(key) uses a technical word: \(word)")
                    }
                    XCTAssertFalse(line.contains("Mokiva"), "the new app name stays out of the app")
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
        store.lastShownVersion = "0.1.0 (1)"
        XCTAssertEqual(defaults.persistentDomain(forName: name)?.keys.sorted(), [WhatsNewSetting.key])
    }
}
