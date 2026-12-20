import XCTest
@testable import Cupmark

/// Settings in four headed groups (M14-T22, review N10): every entry stands in exactly one group, in the order of the
/// ADR-less owner decision of 2026-12-07 (Your data, Privacy, Subscription, About), and the headings are in both
/// languages.
final class SettingsLayoutTests: XCTestCase {
    func testThereAreExactlyFourGroupsInTheDecidedOrder() {
        XCTAssertEqual(SettingsLayout.groups, [.yourData, .privacy, .subscription, .about])
        XCTAssertEqual(Set(SettingsLayout.groups), Set(SettingsGroup.allCases), "no group is left out of the layout")
    }

    /// The list of entries before M14-T22 (the sections of the old screen, Statistics gone since M14-T20; "What's new" added by
    /// M7-T136), now in groups.
    func testEveryExistingRowStandsInExactlyOneGroup() {
        let before: Set<SettingsRow> = [
            .consent, .shelfStatistics, .coach, .coachReview, .nearby, .photoBackup, .methods, .subscription, .notes, .feedback, .export, .whatsNew, .explainerVideo, .sources, .localData,
            .signOut, .deleteAccount, .testData, .rateApp, .freshnessReminders
        ]
        XCTAssertEqual(Set(SettingsRow.allCases), before, "a row was added or lost")
        let listed = SettingsLayout.groups.flatMap { group in SettingsLayout.rows(in: group) }
        XCTAssertEqual(listed.count, Set(listed).count, "a row stands in two groups")
        XCTAssertEqual(Set(listed), before, "a row stands in no group")
        for row in SettingsRow.allCases {
            XCTAssertNotNil(SettingsLayout.group(of: row), "\(row) has no group")
        }
    }

    func testTheGroupsHoldWhatTheirNamesPromise() {
        XCTAssertEqual(SettingsLayout.group(of: .consent), .privacy)
        XCTAssertEqual(SettingsLayout.group(of: .deleteAccount), .privacy)
        XCTAssertEqual(SettingsLayout.group(of: .export), .yourData)
        XCTAssertEqual(SettingsLayout.group(of: .testData), .yourData)
        XCTAssertEqual(SettingsLayout.group(of: .freshnessReminders), .yourData, "the reminders are a phone setting about your bags (M12-T26)")
        XCTAssertEqual(SettingsLayout.group(of: .subscription), .subscription)
        XCTAssertEqual(SettingsLayout.rows(in: .subscription), [.subscription], "the subscription box holds its own rows, welcome included")
        XCTAssertEqual(SettingsLayout.group(of: .sources), .about)
        XCTAssertEqual(SettingsLayout.group(of: .feedback), .about)
        XCTAssertEqual(SettingsLayout.group(of: .whatsNew), .about)
        XCTAssertEqual(SettingsLayout.group(of: .rateApp), .about)
        for group in SettingsGroup.allCases {
            XCTAssertFalse(SettingsLayout.rows(in: group).isEmpty, "\(group) is an empty group")
        }
    }

    func testTheHeadingsHaveUniqueIdentifiersAndAreInBothLanguages() throws {
        let identifiers = SettingsGroup.allCases.map(\.headingIdentifier)
        XCTAssertEqual(Set(identifiers).count, 4)
        let app = Bundle(for: AppBundleToken.self)
        let expected: [String: [String]] = [
            "en": ["Your data", "Privacy", "Subscription", "About"],
            "de": ["Deine Daten", "Datenschutz", "Abo", "Über die App"]
        ]
        let keys = ["settings.group.your_data", "settings.group.privacy", "settings.group.subscription", "settings.group.about"]
        for (language, titles) in expected {
            let bundle = try XCTUnwrap(app.path(forResource: language, ofType: "lproj").flatMap(Bundle.init(path:)))
            for (key, title) in zip(keys, titles) {
                XCTAssertEqual(bundle.localizedString(forKey: key, value: nil, table: nil), title, "\(language) \(key)")
            }
        }
    }
}
