import XCTest
@testable import Cupmark

/// A subscription store whose answers a test sets (M4-T22).
@MainActor
final class FakeSubscriptionStore: SubscriptionStore {
    var products: [StoreProduct] = []
    var listings: [StoreProduct] = []
    var purchaseOutcome: PurchaseOutcome = .cancelled
    var restoreOutcome: SubscriptionRestoreOutcome = .nothingToRestore
    private(set) var purchased: [String] = []
    private(set) var restoreCalls = 0

    func loadProducts() async {
        products = listings
    }

    func purchase(_ product: StoreProduct) async -> PurchaseOutcome {
        purchased.append(product.id)
        return purchaseOutcome
    }

    func restore() async -> SubscriptionRestoreOutcome {
        restoreCalls += 1
        return restoreOutcome
    }

    func bind(_ sink: SubscriptionTransactionSink?) {}

    func retry() async {}
}

/// The trial banner, the paywall and the Settings row (M4-T22): days left from the server's dates, the
/// choice in the last 5 days, nothing numeric after the trial, what a purchase or a restore does to the
/// paywall, and the row's state and date.
@MainActor
final class PaywallTests: XCTestCase {
    private func day(_ text: String) throws -> API.CalendarDate {
        try XCTUnwrap(API.CalendarDate(text))
    }

    private func trial(endsOn: String?) throws -> Entitlement {
        Entitlement(state: .trial, trialEndsOn: try endsOn.map(day))
    }

    private let annual = StoreProduct(id: "a", plan: .exploreAnnual, displayName: "Yearly", description: "", displayPrice: "P-Y")
    private let monthly = StoreProduct(id: "m", plan: .exploreMonthly, displayName: "Monthly", description: "", displayPrice: "P-M")

    // MARK: - Days

    func testDaysBetweenTwoDaysDoNotDependOnTheMonthLengthOrALeapYear() throws {
        XCTAssertEqual(try day("2026-12-02").days(until: day("2026-12-02")), 0)
        XCTAssertEqual(try day("2026-12-02").days(until: day("2027-01-01")), 30)
        XCTAssertEqual(try day("2028-02-28").days(until: day("2028-03-01")), 2)
        XCTAssertEqual(try day("2026-12-05").days(until: day("2026-12-02")), -3)
    }

    // MARK: - The banner

    func testTheLastDayOfTheTrialHasOneDayLeft() throws {
        let state = TrialBannerState(entitlement: try trial(endsOn: "2026-12-10"), today: try day("2026-12-10"), stayedFree: false)
        XCTAssertEqual(state, .trialEnding(daysLeft: 1))
    }

    func testMoreThanFiveDaysLeftShowsTheCountWithoutTheChoice() throws {
        let entitlement = try trial(endsOn: "2026-12-30")
        XCTAssertEqual(TrialBannerState(entitlement: entitlement, today: try day("2026-12-02"), stayedFree: false), .trial(daysLeft: 29))
        // Six days left (the end day counts): still no choice.
        XCTAssertEqual(TrialBannerState(entitlement: entitlement, today: try day("2026-12-25"), stayedFree: false), .trial(daysLeft: 6))
    }

    func testTheLastFiveDaysOfferTheChoice() throws {
        let entitlement = try trial(endsOn: "2026-12-30")
        XCTAssertEqual(TrialBannerState(entitlement: entitlement, today: try day("2026-12-26"), stayedFree: false), .trialEnding(daysLeft: 5))
        XCTAssertEqual(TrialBannerState(entitlement: entitlement, today: try day("2026-12-29"), stayedFree: false), .trialEnding(daysLeft: 2))
    }

    func testStayingFreeHidesTheChoiceButNotTheEarlierCount() throws {
        let entitlement = try trial(endsOn: "2026-12-30")
        XCTAssertEqual(TrialBannerState(entitlement: entitlement, today: try day("2026-12-28"), stayedFree: true), .hidden)
        XCTAssertEqual(TrialBannerState(entitlement: entitlement, today: try day("2026-12-02"), stayedFree: true), .trial(daysLeft: 29))
    }

    func testATrialStateNeverShowsLessThanOneDay() throws {
        // The server said trial; a device clock a day ahead does not turn it into zero or a negative number.
        let state = TrialBannerState(entitlement: try trial(endsOn: "2026-12-10"), today: try day("2026-12-12"), stayedFree: false)
        XCTAssertEqual(state, .trialEnding(daysLeft: 1))
    }

    func testATrialWithoutAnEndDateShowsNothing() throws {
        XCTAssertEqual(TrialBannerState(entitlement: try trial(endsOn: nil), today: try day("2026-12-02"), stayedFree: false), .hidden)
    }

    func testAfterTheTrialThereIsNoNumberOnlyThePlaceOfTheTeaser() throws {
        for state in [API.EntitlementState.expired, .free] {
            let entitlement = Entitlement(state: state, trialEndsOn: try day("2026-11-01"))
            XCTAssertEqual(TrialBannerState(entitlement: entitlement, today: try day("2026-12-02"), stayedFree: false), .afterTrial, "\(state)")
        }
    }

    func testSubscribedShowsNoBanner() throws {
        let entitlement = Entitlement(state: .subscribed, expiresOn: try day("2027-12-01"))
        XCTAssertEqual(TrialBannerState(entitlement: entitlement, today: try day("2026-12-02"), stayedFree: false), .hidden)
    }

    // MARK: - Stay free

    func testStayFreeIsRememberedForThatTrialOnly() throws {
        let suite = "cupmark-trial-choice-\(UUID().uuidString)"
        defer { UserDefaults.standard.removePersistentDomain(forName: suite) }
        let choice = TrialChoice(suiteName: suite)
        XCTAssertFalse(choice.hasStayedFree(for: try day("2026-12-30")))
        choice.stayFree(endsOn: try day("2026-12-30"))
        XCTAssertTrue(choice.hasStayedFree(for: try day("2026-12-30")))
        XCTAssertFalse(choice.hasStayedFree(for: try day("2027-01-15")), "another trial is another choice")
        XCTAssertFalse(choice.hasStayedFree(for: nil))
    }

    // MARK: - Hide makes the banner vanish (M4-T57)

    func testOnlyBeforeTheLastDaysIsHidingRememberedForGood() throws {
        let entitlement = try trial(endsOn: "2026-12-30")
        for today in ["2026-12-02", "2026-12-24"] {
            let state = TrialBannerState(entitlement: entitlement, today: try day(today), stayedFree: false)
            XCTAssertTrue(state.isHideableForGood, today)
        }
        for today in ["2026-12-26", "2026-12-29", "2026-12-30"] {
            let state = TrialBannerState(entitlement: entitlement, today: try day(today), stayedFree: false)
            XCTAssertFalse(state.isHideableForGood, today)
        }
        XCTAssertFalse(TrialBannerState.hidden.isHideableForGood)
        XCTAssertFalse(TrialBannerState.afterTrial.isHideableForGood)
    }

    func testHidingIsRememberedForThatTrialOnly() throws {
        let suite = "cupmark-trial-hide-\(UUID().uuidString)"
        defer { UserDefaults.standard.removePersistentDomain(forName: suite) }
        let choice = TrialChoice(suiteName: suite)
        XCTAssertFalse(choice.isHidden(for: try day("2026-12-30")))
        choice.hide(endsOn: try day("2026-12-30"))
        XCTAssertTrue(choice.isHidden(for: try day("2026-12-30")))
        XCTAssertFalse(choice.isHidden(for: try day("2027-01-15")), "another trial starts open")
        XCTAssertFalse(choice.isHidden(for: nil))
        XCTAssertFalse(choice.hasStayedFree(for: try day("2026-12-30")), "hiding is not staying free")
    }

    @MainActor
    func testTheModelHidesTheBannerAndKeepsItHiddenOnTheNextLoadBeforeTheLastDays() async throws {
        TrialBannerModel.startNewLaunch()
        let suite = "cupmark-trial-model-\(UUID().uuidString)"
        defer { UserDefaults.standard.removePersistentDomain(forName: suite) }
        let provider = FixedEntitlementProvider(try trial(endsOn: "2026-12-30"))
        let today = try day("2026-12-10")
        let model = TrialBannerModel(choice: TrialChoice(suiteName: suite))
        await model.reload(from: provider)
        XCTAssertEqual(model.state(today: today), .trial(daysLeft: 21))
        model.hide(today: today)
        XCTAssertEqual(model.state(today: today), .hidden)
        let again = TrialBannerModel(choice: TrialChoice(suiteName: suite))
        await again.reload(from: provider)
        XCTAssertEqual(again.state(today: today), .hidden, "remembered")
    }

    @MainActor
    func testInTheLastDaysHidingLastsUntilTheNextLaunchOnly() async throws {
        TrialBannerModel.startNewLaunch()
        defer { TrialBannerModel.startNewLaunch() }
        let suite = "cupmark-trial-model-ending-\(UUID().uuidString)"
        defer { UserDefaults.standard.removePersistentDomain(forName: suite) }
        let provider = FixedEntitlementProvider(try trial(endsOn: "2026-12-30"))
        let today = try day("2026-12-28")
        let model = TrialBannerModel(choice: TrialChoice(suiteName: suite))
        await model.reload(from: provider)
        XCTAssertEqual(model.state(today: today), .trialEnding(daysLeft: 3))
        model.hide(today: today)
        XCTAssertEqual(model.state(today: today), .hidden, "gone for this launch")
        XCTAssertFalse(TrialChoice(suiteName: suite).isHidden(for: try day("2026-12-30")), "not kept for good")
        TrialBannerModel.startNewLaunch()
        let next = TrialBannerModel(choice: TrialChoice(suiteName: suite))
        await next.reload(from: provider)
        XCTAssertEqual(next.state(today: today), .trialEnding(daysLeft: 3), "back at the next launch")
    }

    @MainActor
    func testAHideFromBeforeTheLastDaysDoesNotHideTheLastDaysBanner() async throws {
        TrialBannerModel.startNewLaunch()
        let suite = "cupmark-trial-model-migrate-\(UUID().uuidString)"
        defer { UserDefaults.standard.removePersistentDomain(forName: suite) }
        let provider = FixedEntitlementProvider(try trial(endsOn: "2026-12-30"))
        let model = TrialBannerModel(choice: TrialChoice(suiteName: suite))
        await model.reload(from: provider)
        model.hide(today: try day("2026-12-10"))
        XCTAssertEqual(model.state(today: try day("2026-12-10")), .hidden)
        // The stored key holds the end date, as a choice of M4-T44 does.
        XCTAssertEqual(UserDefaults(suiteName: suite)?.string(forKey: TrialChoice.hiddenKey), "2026-12-30")
        let later = TrialBannerModel(choice: TrialChoice(suiteName: suite))
        await later.reload(from: provider)
        XCTAssertEqual(later.state(today: try day("2026-12-28")), .trialEnding(daysLeft: 3), "the last days show it again")
    }

    @MainActor
    func testSignOutForgetsTheHideOfTheLastDays() async throws {
        TrialBannerModel.startNewLaunch()
        defer { TrialBannerModel.startNewLaunch() }
        let suite = "cupmark-trial-model-signout-\(UUID().uuidString)"
        let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
        defer { defaults.removePersistentDomain(forName: suite) }
        let provider = FixedEntitlementProvider(try trial(endsOn: "2026-12-30"))
        let today = try day("2026-12-28")
        let model = TrialBannerModel(choice: TrialChoice(suiteName: suite))
        await model.reload(from: provider)
        model.hide(today: today)
        XCTAssertEqual(model.state(today: today), .hidden)
        ServerEntitlementProvider.forgetCachedEntitlement(in: defaults)
        await model.reload(from: provider)
        XCTAssertEqual(model.state(today: today), .trialEnding(daysLeft: 3), "sign-in in the same launch starts open")
        // Another trial end is another choice.
        model.hide(today: today)
        let other = TrialBannerModel(choice: TrialChoice(suiteName: suite))
        await other.reload(from: FixedEntitlementProvider(try trial(endsOn: "2027-01-02")))
        XCTAssertEqual(other.state(today: try day("2026-12-30")), .trialEnding(daysLeft: 4))
    }

    func testForgettingTheCachedEntitlementForgetsTheHiddenBanner() throws {
        let suite = "cupmark-trial-forget-hide-\(UUID().uuidString)"
        let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
        defer { defaults.removePersistentDomain(forName: suite) }
        defaults.set("2026-12-30", forKey: TrialChoice.hiddenKey)
        ServerEntitlementProvider.forgetCachedEntitlement(in: defaults)
        XCTAssertNil(defaults.string(forKey: TrialChoice.hiddenKey))
    }

    func testForgettingTheCachedEntitlementForgetsTheChoice() throws {
        let suite = "cupmark-trial-forget-\(UUID().uuidString)"
        let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
        defer { defaults.removePersistentDomain(forName: suite) }
        defaults.set("2026-12-30", forKey: TrialChoice.defaultsKey)
        ServerEntitlementProvider.forgetCachedEntitlement(in: defaults)
        XCTAssertNil(defaults.string(forKey: TrialChoice.defaultsKey))
    }

    // MARK: - The paywall

    private func loadedModel(_ store: FakeSubscriptionStore, entitlement: Entitlement = .free) async -> PaywallModel {
        store.listings = [annual, monthly]
        let model = PaywallModel(store: store)
        await model.load(using: FixedEntitlementProvider(entitlement))
        return model
    }

    func testThePlansAndPricesAreTheStoresAndTheAnnualPlanComesFirst() async {
        let model = await loadedModel(FakeSubscriptionStore())
        XCTAssertEqual(model.products.map(\.displayPrice), ["P-Y", "P-M"])
        XCTAssertFalse(model.productsUnavailable)
    }

    func testWithoutPlansThePaywallSaysSoAndNothingCanBeBought() async {
        let store = FakeSubscriptionStore()
        let model = PaywallModel(store: store)
        await model.load(using: nil)
        XCTAssertTrue(model.products.isEmpty)
        XCTAssertTrue(model.productsUnavailable)
        let none = PaywallModel(store: nil)
        await none.load(using: nil)
        XCTAssertTrue(none.productsUnavailable)
        XCTAssertFalse(none.canTransact)
    }

    func testAConfirmedPurchaseClosesThePaywall() async {
        let store = FakeSubscriptionStore()
        let model = await loadedModel(store)
        store.purchaseOutcome = .purchased(Entitlement(state: .subscribed))
        await model.buy(annual)
        XCTAssertEqual(store.purchased, ["a"])
        XCTAssertTrue(model.isDone)
        XCTAssertNil(model.notice)
    }

    func testEveryOtherPurchaseOutcomeKeepsThePaywallOpenAndSaysItHonestly() async {
        let expectations: [(PurchaseOutcome, PaywallModel.Notice?)] = [
            (.notConfirmed, .notConfirmed),
            (.refused, .refused),
            (.pending, .pending),
            (.cancelled, nil),
            (.unverified, .failed),
            (.failed, .failed),
            (.purchased(Entitlement(state: .expired)), .notConfirmed),
        ]
        for (outcome, notice) in expectations {
            let store = FakeSubscriptionStore()
            let model = await loadedModel(store)
            store.purchaseOutcome = outcome
            await model.buy(monthly)
            XCTAssertFalse(model.isDone, "\(outcome)")
            XCTAssertEqual(model.notice, notice, "\(outcome)")
            XCTAssertFalse(model.isWorking)
        }
    }

    func testRestoreUnlocksOrSaysWhyNot() async {
        let expectations: [(SubscriptionRestoreOutcome, PaywallModel.Notice?, Bool)] = [
            (.restored(Entitlement(state: .subscribed)), nil, true),
            (.restored(Entitlement(state: .expired)), .nothingToRestore, false),
            (.nothingToRestore, .nothingToRestore, false),
            (.notConfirmed, .notConfirmed, false),
            (.refused, .refused, false),
            (.cancelled, nil, false),
            (.failed, .failed, false),
        ]
        for (outcome, notice, done) in expectations {
            let store = FakeSubscriptionStore()
            let model = await loadedModel(store)
            store.restoreOutcome = outcome
            await model.restore()
            XCTAssertEqual(store.restoreCalls, 1)
            XCTAssertEqual(model.isDone, done, "\(outcome)")
            XCTAssertEqual(model.notice, notice, "\(outcome)")
        }
    }

    func testTheSituationFollowsTheServersEntitlement() async throws {
        let today = try day("2026-12-02")
        let free = await loadedModel(FakeSubscriptionStore(), entitlement: .free)
        XCTAssertEqual(free.situation(today: today), .free)
        let expired = await loadedModel(FakeSubscriptionStore(), entitlement: Entitlement(state: .expired))
        XCTAssertEqual(expired.situation(today: today), .free)
        let subscribed = await loadedModel(FakeSubscriptionStore(), entitlement: Entitlement(state: .subscribed))
        XCTAssertEqual(subscribed.situation(today: today), .subscribed)
        let running = await loadedModel(FakeSubscriptionStore(), entitlement: try trial(endsOn: "2026-12-11"))
        XCTAssertEqual(running.situation(today: today), .trial(daysLeft: 10))
        let undated = await loadedModel(FakeSubscriptionStore(), entitlement: try trial(endsOn: nil))
        XCTAssertEqual(undated.situation(today: today), .trial(daysLeft: nil))
    }

    // MARK: - The entry point

    func testTheLoggingFlowNeverGetsAPaywallEntry() {
        // The rating straight after a brew is the logging flow: its locked note is plain text (docs/08).
        XCTAssertEqual(RatingScreen.Mode.afterBrew.paywallAccess, .notInLoggingFlow)
        // The rating opened from the brew list is not: its locked note opens the paywall.
        XCTAssertEqual(RatingScreen.Mode.later.paywallAccess, .allowed)
    }

    // MARK: - The terms and privacy links

    func testLegalLinksAreSettingsValuesAndOnlyPlainHTTPSAddresses() {
        let set = LegalLinks(info: [LegalLinks.termsKey: "https://example.org/terms", LegalLinks.privacyKey: "https://example.org/privacy"])
        XCTAssertEqual(set.terms?.absoluteString, "https://example.org/terms")
        XCTAssertEqual(set.privacy?.absoluteString, "https://example.org/privacy")
        for bad in ["", "$(CUPMARK_TERMS_URL)", "http://example.org", "https://", "not a url", "javascript:alert(1)"] {
            let links = LegalLinks(info: [LegalLinks.termsKey: bad, LegalLinks.privacyKey: bad])
            XCTAssertNil(links.terms, bad)
            XCTAssertNil(links.privacy, bad)
        }
        XCTAssertEqual(LegalLinks(info: [:]), LegalLinks(terms: nil, privacy: nil))
    }

    // MARK: - The Settings row

    func testTheRowDescribesTheStateAndItsDate() throws {
        let ends = try day("2026-12-30")
        XCTAssertEqual(SubscriptionRowContent(Entitlement(state: .trial, trialEndsOn: ends)).state, .trial)
        XCTAssertEqual(SubscriptionRowContent(Entitlement(state: .trial, trialEndsOn: ends)).dateLine, .trialEnds(ends))
        XCTAssertEqual(SubscriptionRowContent(Entitlement(state: .subscribed, expiresOn: ends)).dateLine, .subscribedUntil(ends))
        XCTAssertEqual(SubscriptionRowContent(Entitlement(state: .expired, expiresOn: ends)).dateLine, .endedOn(ends))
        XCTAssertNil(SubscriptionRowContent(.free).dateLine)
        XCTAssertNil(SubscriptionRowContent(Entitlement(state: .subscribed)).dateLine, "no date the server did not send")
        XCTAssertEqual(SubscriptionRowContent(Entitlement(state: .expired)).state, .expired)
    }

    func testViewPlansShowsForEveryStateButSubscribedAndUnknown() async throws {
        let ends = try day("2026-12-30")
        let model = SubscriptionRowModel(store: nil)
        XCTAssertFalse(model.showsViewPlans, "unknown before the first answer")
        let table: [(Entitlement, Bool)] = [
            (Entitlement(state: .trial, trialEndsOn: ends), true),
            (.free, true),
            (Entitlement(state: .expired, expiresOn: ends), true),
            (Entitlement(state: .subscribed, expiresOn: ends), false)
        ]
        for (entitlement, expected) in table {
            let row = SubscriptionRowModel(store: nil)
            await row.reload(using: FixedEntitlementProvider(entitlement))
            XCTAssertEqual(row.showsViewPlans, expected, "\(entitlement.state)")
        }
        await model.reload(using: nil)
        XCTAssertTrue(model.showsViewPlans, "no provider means free")
    }

    func testTheRowReadsTheProviderAndRestoreUpdatesIt() async throws {
        let store = FakeSubscriptionStore()
        let model = SubscriptionRowModel(store: store)
        await model.reload(using: FixedEntitlementProvider(Entitlement(state: .expired, expiresOn: try day("2026-11-01"))))
        XCTAssertEqual(model.content.state, .expired)
        store.restoreOutcome = .restored(Entitlement(state: .subscribed, expiresOn: try day("2027-11-01")))
        await model.restore()
        XCTAssertEqual(model.restoreResult, .restored)
        XCTAssertEqual(model.content.state, .subscribed)
        XCTAssertEqual(model.content.dateLine, .subscribedUntil(try day("2027-11-01")))
    }

    func testRestoreResultsAreSilentWhenCancelledAndHonestOtherwise() async {
        let table: [(SubscriptionRestoreOutcome, SubscriptionRowModel.RestoreResult?)] = [
            (.cancelled, nil),
            (.nothingToRestore, .nothingToRestore),
            (.notConfirmed, .notConfirmed),
            (.refused, .refused),
            (.failed, .failed),
            (.restored(Entitlement(state: .expired)), .nothingToRestore),
        ]
        for (outcome, result) in table {
            let store = FakeSubscriptionStore()
            store.restoreOutcome = outcome
            let model = SubscriptionRowModel(store: store)
            await model.restore()
            XCTAssertEqual(model.restoreResult, result, "\(outcome)")
            XCTAssertFalse(model.isRestoring)
        }
    }

    func testWithoutAStoreRestoreIsOff() async {
        let model = SubscriptionRowModel(store: nil)
        XCTAssertFalse(model.canRestore)
        await model.restore()
        XCTAssertNil(model.restoreResult)
    }

    func testTheRowOfAUserWithoutAProviderIsFree() async {
        let model = SubscriptionRowModel(store: nil)
        await model.reload(using: nil)
        XCTAssertEqual(model.content.state, .free)
    }
}
