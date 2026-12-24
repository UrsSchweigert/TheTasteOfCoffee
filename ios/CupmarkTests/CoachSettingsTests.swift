import XCTest
@testable import Cupmark

/// The coach row and the review switch of Settings, and the review switch of onboarding (ADR 0078 and its addendum of
/// 2026-12-09 section 7): each is the person's own choice on the stored profile, one never changes the other, and
/// nothing is typed.
@MainActor
final class CoachSettingsTests: XCTestCase {

    override func tearDown() async throws {
        // The status read of a test is the process's memory; the next test starts as a phone that never read it.
        CoachAvailability.shared.set(false)
    }
    private func storeWithProfile() throws -> AccountStore {
        let store = try AccountStore.inMemory()
        try store.addSyncedProfile(API.Profile(locale: .en, consent: API.Consent(contributeToAggregates: false)))
        return store
    }

    private func defaults() throws -> UserDefaults {
        let name = "CoachSettingsTests-\(UUID().uuidString)"
        let defaults = try XCTUnwrap(UserDefaults(suiteName: name))
        addTeardownBlock { defaults.removePersistentDomain(forName: name) }
        return defaults
    }

    // MARK: - Settings

    func testBothSwitchesStartOffAndAnOlderProfileReadsAsOff() throws {
        let model = CoachSettingsModel(store: try storeWithProfile())
        XCTAssertFalse(model.isCoachOn)
    }

    func testTheCoachSwitchGivesAndWithdrawsTheConsentWithoutTouchingTheReviewFlag() throws {
        let store = try storeWithProfile()
        let model = CoachSettingsModel(store: store)
        model.setCoach(true)
        XCTAssertTrue(model.isCoachOn)
        XCTAssertEqual(try store.profile()?.aiCoach, true)
        XCTAssertNil(try store.profile()?.coachReview, "never set from the other")
        XCTAssertEqual(try store.apiProfileConsent().aiCoach, true)
        model.setCoach(false)
        XCTAssertEqual(try store.profile()?.aiCoach, false)
        XCTAssertEqual(try store.apiProfileConsent().aiCoach, false, "a withdrawal is a plain write of false")
    }

    func testTheSameValueAgainQueuesNothingMore() throws {
        let store = try storeWithProfile()
        let model = CoachSettingsModel(store: store)
        model.setCoach(true)
        let queued = try store.outboxOperations().count
        model.setCoach(true)
        XCTAssertEqual(try store.outboxOperations().count, queued)
    }

    func testWithoutAProfileASwitchSaysItCouldNotSave() throws {
        let model = CoachSettingsModel(store: try AccountStore.inMemory())
        model.setCoach(true)
        XCTAssertTrue(model.saveFailed)
        XCTAssertFalse(model.isCoachOn)
    }

    func testTheCoachRowShowsOnlyForPaidAccessWhileAvailableOrToWithdraw() async throws {
        let available = FakeCoachService(status: .success(API.CoachStatus(available: true, creditsLeftThisMonth: 120, creditsAllowanceThisMonth: 150)))
        let off = FakeCoachService(status: .success(API.CoachStatus(available: false, creditsLeftThisMonth: 120, creditsAllowanceThisMonth: 150)))

        let free = CoachSettingsModel(store: try storeWithProfile())
        await free.loadStatus(hasPaidAccess: false, service: available)
        XCTAssertFalse(free.showsCoachRow)
        XCTAssertEqual(available.statusCalls, 0, "a free person asks nothing")

        let paid = CoachSettingsModel(store: try storeWithProfile())
        await paid.loadStatus(hasPaidAccess: true, service: available)
        XCTAssertTrue(paid.showsCoachRow)
        let credits = try XCTUnwrap(paid.credits)
        XCTAssertEqual(credits.left, 120)
        XCTAssertEqual(credits.allowance, 150)

        let unavailable = CoachSettingsModel(store: try storeWithProfile())
        await unavailable.loadStatus(hasPaidAccess: true, service: off)
        XCTAssertFalse(unavailable.showsCoachRow, "not available: no row, no error")
        XCTAssertNil(unavailable.credits)

        let agreed = CoachSettingsModel(store: try storeWithProfile())
        agreed.setCoach(true)
        await agreed.loadStatus(hasPaidAccess: true, service: off)
        XCTAssertTrue(agreed.showsCoachRow, "a person who agreed can always withdraw")
        XCTAssertNil(agreed.credits, "but the credits show only while available")
    }

    func testAFailedStatusReadLeavesNoCreditsAndNoError() async throws {
        let model = CoachSettingsModel(store: try storeWithProfile())
        await model.loadStatus(hasPaidAccess: true, service: FakeCoachService(status: .failure(.transport(.timedOut))))
        XCTAssertNil(model.credits)
        XCTAssertFalse(model.showsCoachRow)
        XCTAssertFalse(model.saveFailed)
    }

    func testSettingsHasNoReviewRow() {
        let rows = SettingsLayout.rows(in: .privacy)
        XCTAssertEqual(rows, [.consent, .shelfStatistics, .coach, .notes, .signOut, .deleteAccount])
    }

    // MARK: - Onboarding

    func testOnboardingNeverSendsTheReviewFlag() throws {
        let store = try AccountStore.inMemory()
        let model = OnboardingModel(store: store, preferredLanguages: { ["en"] }, marker: SharingNoticeMarker(defaults: try defaults()), choiceMarker: ShelfStatisticsChoiceMarker(defaults: try defaults()))
        model.next()
        model.next()
        let profile = try XCTUnwrap(try store.profile())
        XCTAssertNil(try profile.apiProfile().consent.coachReview, "the switch is gone, so nothing is sent for it")
        XCTAssertNil(try profile.apiProfile().consent.aiCoach, "the coach consent is only ever asked at the button")
        XCTAssertNil(OnboardingRules.profile(agreed: true, preferredLanguages: ["en"]).consent.coachReview)
    }

    // MARK: - The paywall

    func testThePaywallNamesTheCoachOnlyWhileTheStatusSaysAvailable() {
        XCTAssertFalse(PaywallFeatureList.shown(coachIsAvailable: false).contains(.coach))
        XCTAssertFalse(PaywallFeatureList.sentence(locale: Locale(identifier: "en"), coachIsAvailable: false).contains(PaywallFeature.coach.sentenceName ?? "?"))
        XCTAssertTrue(PaywallFeatureList.shown(coachIsAvailable: true).contains(.coach))
        XCTAssertEqual(PaywallFeatureList.shown(in: .personal, coachIsAvailable: true).first, .dialIn, "the dial-in help still leads")
        XCTAssertEqual(PaywallFeatureList.shown(in: .personal, coachIsAvailable: true).dropFirst().first, .coach, "the coach follows it")
    }

    func testTheCoachLineNamesTheMonthlyCredits() throws {
        let path = try XCTUnwrap(Bundle(for: AppBundleToken.self).path(forResource: "en", ofType: "lproj"))
        let bundle = try XCTUnwrap(Bundle(path: path))
        XCTAssertTrue(bundle.localizedString(forKey: "paywall.feature.coach", value: nil, table: nil).contains("500 coaching credits a month"))
    }

    func testTheWordingIsInBothLanguages() throws {
        let app = Bundle(for: AppBundleToken.self)
        for language in ["en", "de"] {
            let bundle = try XCTUnwrap(Bundle(path: try XCTUnwrap(app.path(forResource: language, ofType: "lproj"))))
            for key in ["coach.answer.label", "coach.answer.not_coffee", "coach.explain.button"] {
                let value = bundle.localizedString(forKey: key, value: "MISSING", table: nil)
                XCTAssertNotEqual(value, "MISSING", "\(key) in \(language)")
            }
        }
        let en = try XCTUnwrap(Bundle(path: try XCTUnwrap(app.path(forResource: "en", ofType: "lproj"))))
        let de = try XCTUnwrap(Bundle(path: try XCTUnwrap(app.path(forResource: "de", ofType: "lproj"))))
        XCTAssertEqual(en.localizedString(forKey: "coach.answer.label", value: nil, table: nil), "Written by AI. It can be wrong.")
        XCTAssertEqual(de.localizedString(forKey: "coach.answer.label", value: nil, table: nil), "Von KI geschrieben. Kann falsch sein.")
        XCTAssertEqual(en.localizedString(forKey: "coach.answer.not_coffee", value: nil, table: nil), "I can only help with coffee.")
        XCTAssertEqual(de.localizedString(forKey: "coach.answer.not_coffee", value: nil, table: nil), "Ich kann nur bei Kaffee helfen.")
        XCTAssertEqual(en.localizedString(forKey: "coach.explain.button", value: nil, table: nil), "Explain this")
    }
}

private extension AccountStore {
    /// The consent of the `PUT /profile` body the stored profile would send.
    func apiProfileConsent() throws -> API.Consent {
        try XCTUnwrap(try profile()).apiProfile().consent
    }
}
