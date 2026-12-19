import XCTest
@testable import Cupmark

/// The shelf statistics choice (M16-T10, ADR 0086 point 4): off by default, a switch of its own, written only into the
/// profile's flag, and offered once to people who used the app before. Nothing here sends shelf data.
@MainActor
final class ShelfStatisticsChoiceTests: XCTestCase {
    private func defaults() throws -> UserDefaults {
        let name = "ShelfStatisticsChoiceTests-\(UUID().uuidString)"
        let defaults = try XCTUnwrap(UserDefaults(suiteName: name))
        addTeardownBlock { defaults.removePersistentDomain(forName: name) }
        return defaults
    }

    private func storeWithProfile() throws -> AccountStore {
        let store = try AccountStore.inMemory()
        try store.setProfile(API.Profile(locale: .en, consent: API.Consent(contributeToAggregates: false)))
        return store
    }

    // MARK: - Onboarding

    func testOnboardingWritesTheShelfFlagOffByDefault() throws {
        let store = try AccountStore.inMemory()
        let model = OnboardingModel(store: store, preferredLanguages: { ["en"] }, choiceMarker: ShelfStatisticsChoiceMarker(defaults: try defaults()))
        XCTAssertFalse(model.countsShelf, "off until the person turns it on")
        model.next()
        model.next()
        XCTAssertTrue(model.finished)
        XCTAssertEqual(try store.profile()?.isContributingShelfStatistics, false)
    }

    func testOnboardingWritesYesWithoutTouchingTheAggregatesConsent() throws {
        let store = try AccountStore.inMemory()
        let model = OnboardingModel(store: store, preferredLanguages: { ["de"] }, choiceMarker: ShelfStatisticsChoiceMarker(defaults: try defaults()))
        model.next()
        model.countsShelf = true
        model.next()
        let profile = try XCTUnwrap(try store.profile())
        XCTAssertTrue(profile.isContributingShelfStatistics)
        XCTAssertFalse(profile.contributeToAggregates, "a separate choice")
        XCTAssertTrue(try profile.apiProfile().consent.contributeShelfStatistics ?? false, "the profile write carries it")
    }

    func testSkipFinishesWithTheShelfFlagOffWhateverTheSwitchSays() throws {
        let store = try AccountStore.inMemory()
        let model = OnboardingModel(store: store, preferredLanguages: { ["en"] }, choiceMarker: ShelfStatisticsChoiceMarker(defaults: try defaults()))
        model.countsShelf = true
        model.skip()
        XCTAssertEqual(try store.profile()?.isContributingShelfStatistics, false)
    }

    func testOnboardingMarksTheChoiceAsShown() throws {
        let marker = ShelfStatisticsChoiceMarker(defaults: try defaults())
        let store = try AccountStore.inMemory()
        let model = OnboardingModel(store: store, preferredLanguages: { ["en"] }, choiceMarker: marker)
        XCTAssertFalse(marker.hasSeen(account: store.shared.accountID))
        model.skip()
        XCTAssertTrue(marker.hasSeen(account: store.shared.accountID), "the person saw the switch on page two")
    }

    // MARK: - The switch (Settings and the one-time sheet)

    func testTheSwitchStartsOffAndWithdrawsWithAPlainWrite() throws {
        let store = try storeWithProfile()
        let model = ShelfStatisticsModel(store: store)
        XCTAssertFalse(model.isOn)
        model.set(true)
        XCTAssertTrue(model.isOn)
        XCTAssertEqual(try store.profile()?.isContributingShelfStatistics, true)
        XCTAssertFalse(try XCTUnwrap(try store.profile()).contributeToAggregates, "never set by this switch")
        model.set(false)
        XCTAssertFalse(model.isOn)
        XCTAssertEqual(try store.profile()?.isContributingShelfStatistics, false, "withdrawn")
        XCTAssertEqual(try XCTUnwrap(try store.profile()).apiProfileFlag, false)
    }

    func testTheSameValueAgainQueuesNothingMore() throws {
        let store = try storeWithProfile()
        let model = ShelfStatisticsModel(store: store)
        let before = try store.outboxOperations().count
        model.set(false)
        XCTAssertEqual(try store.outboxOperations().count, before)
        model.set(true)
        let after = try store.outboxOperations().count
        model.set(true)
        XCTAssertEqual(try store.outboxOperations().count, after)
    }

    func testTheSwitchSnapsToWhatTheServerSaid() throws {
        let store = try storeWithProfile()
        let model = ShelfStatisticsModel(store: store)
        model.set(true)
        // The pull found an explicit off on the server (ADR 0025 addendum: on only if both say on).
        try store.writeAndSave {
            _ = try XCTUnwrap(try store.profile()).adoptShelfStatistics(from: API.Consent(contributeToAggregates: false, contributeShelfStatistics: false))
        }
        model.reload()
        XCTAssertFalse(model.isOn, "Settings shows what the server holds")
    }

    func testWithoutAProfileTheSwitchSaysItCouldNotSave() throws {
        let model = ShelfStatisticsModel(store: try AccountStore.inMemory())
        model.set(true)
        XCTAssertTrue(model.saveFailed)
        XCTAssertFalse(model.isOn)
    }

    // MARK: - The one-time choice

    func testTheChoiceIsDueOnceForAPersonWhoUsedTheAppBefore() {
        XCTAssertTrue(ShelfStatisticsChoiceRules.isDue(isBuildOn: true, hasProfile: true, hasSeen: false, otherSheetIsDue: false))
        XCTAssertFalse(ShelfStatisticsChoiceRules.isDue(isBuildOn: true, hasProfile: true, hasSeen: true, otherSheetIsDue: false), "once")
        XCTAssertFalse(ShelfStatisticsChoiceRules.isDue(isBuildOn: true, hasProfile: false, hasSeen: false, otherSheetIsDue: false), "onboarding comes first")
        XCTAssertFalse(ShelfStatisticsChoiceRules.isDue(isBuildOn: true, hasProfile: true, hasSeen: false, otherSheetIsDue: true), "one sheet at a time")
        XCTAssertFalse(ShelfStatisticsChoiceRules.isDue(isBuildOn: false, hasProfile: true, hasSeen: false, otherSheetIsDue: false))
    }

    func testTheChoiceShowsOnceAndPresetsNothing() throws {
        let marker = ShelfStatisticsChoiceMarker(defaults: try defaults())
        let store = try storeWithProfile()
        let model = ShelfStatisticsChoiceModel(store: store, marker: marker, isBuildOn: true)
        model.refresh()
        XCTAssertTrue(model.isShowing)
        XCTAssertFalse(model.switchModel.isOn, "nothing is pre-set")
        XCTAssertNil(try store.profile()?.contributeShelfStatistics, "showing it writes nothing")
        model.confirm()
        XCTAssertFalse(model.isShowing)
        XCTAssertNil(try store.profile()?.contributeShelfStatistics, "closing it unanswered writes nothing")
        model.refresh()
        XCTAssertFalse(model.isShowing, "never again")
        let second = ShelfStatisticsChoiceModel(store: store, marker: marker, isBuildOn: true)
        second.refresh()
        XCTAssertFalse(second.isShowing, "also after a restart")
    }

    func testTheMarkerIsPerAccountAndForgottenWithTheLocalData() throws {
        let defaults = try defaults()
        let marker = ShelfStatisticsChoiceMarker(defaults: defaults)
        let first = AccountID(subject: "first"), second = AccountID(subject: "second")
        marker.markSeen(account: first)
        XCTAssertTrue(marker.hasSeen(account: first))
        XCTAssertFalse(marker.hasSeen(account: second))
        SharingNoticeMarker(defaults: defaults).forget()
        XCTAssertFalse(marker.hasSeen(account: first), "Remove local data forgets it")
    }

    func testTheApprovedWordingIsInBothLanguages() throws {
        let app = Bundle(for: AppBundleToken.self)
        let expected: [String: [String: String]] = [
            "en": [
                "shelf_stats.short": "Count my shelf in combined statistics. Only we see them, without your name. They help us negotiate deals and discounts with roasters.",
                "shelf_stats.under_switch": "Everything works with this off. You can change it any time in Settings.",
                "shelf_stats.settings.title": "Count my shelf in statistics",
                "shelf_stats.settings.subtitle": "Only we see them, without your name."
            ],
            "de": [
                "shelf_stats.short": "Mein Regal in gemeinsamen Statistiken mitzählen. Nur wir sehen sie, ohne deinen Namen. Sie helfen uns, Angebote und Rabatte mit Röstereien auszuhandeln.",
                "shelf_stats.under_switch": "Alles funktioniert auch ohne. Du kannst das jederzeit in den Einstellungen ändern.",
                "shelf_stats.settings.title": "Mein Regal in Statistiken mitzählen",
                "shelf_stats.settings.subtitle": "Nur wir sehen sie, ohne deinen Namen."
            ]
        ]
        for (language, strings) in expected {
            let bundle = try XCTUnwrap(app.path(forResource: language, ofType: "lproj").flatMap(Bundle.init(path:)))
            for (key, value) in strings {
                XCTAssertEqual(bundle.localizedString(forKey: key, value: nil, table: nil), value, "\(language) \(key)")
            }
            let full = bundle.localizedString(forKey: "shelf_stats.full", value: nil, table: nil)
            XCTAssertFalse(full.localizedCaseInsensitiveContains("required") || full.localizedCaseInsensitiveContains("necessary") || full.localizedCaseInsensitiveContains("erforderlich") || full.localizedCaseInsensitiveContains("notwendig"), "never called required")
        }
    }
}

private extension StoredProfile {
    var apiProfileFlag: Bool? { try? apiProfile().consent.contributeShelfStatistics }
}
