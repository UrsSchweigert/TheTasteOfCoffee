import XCTest

/// The paywall (M4-T22, ADR 0039, docs/08): never at launch or at onboarding, opened from a locked
/// paid feature, with both plans (the prices come from the store: in a UI-test launch a stand-in that gives fixture
/// prices), Restore Purchases, the two links and "Not now"; and the Subscription row of Settings.
final class PaywallUITests: XCTestCase {
    private let entitlementArgument = "-CupmarkUITestEntitlement"

    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    /// The paywall appears at neither start of the app, whatever the entitlement.
    @MainActor
    func testThePaywallIsNotShownAtLaunchOrAtOnboarding() throws {
        for state in ["free", "expired", "trial"] {
            let shelf = UITestKit.launch(screen: "shelf", extraArguments: [entitlementArgument, state])
            XCTAssertTrue(shelf.buttons["shelf-scan"].waitForExistence(timeout: 30), "\(state): the shelf did not appear")
            XCTAssertTrue(UITestKit.isAbsentOnceSettled(UITestKit.element("paywall", in: shelf), anchor: shelf.buttons["shelf-scan"]), "\(state): no paywall at launch")
            XCTAssertFalse(shelf.buttons["paywall-not-now"].exists, "\(state): no paywall at launch")
            shelf.terminate()

            let onboarding = UITestKit.launch(screen: "onboarding", extraArguments: [entitlementArgument, state])
            XCTAssertTrue(onboarding.buttons["onboarding-next"].waitForExistence(timeout: 30), "\(state): onboarding did not appear")
            XCTAssertTrue(UITestKit.isAbsentOnceSettled(UITestKit.element("paywall", in: onboarding), anchor: onboarding.buttons["onboarding-next"]), "\(state): no paywall at onboarding")
            XCTAssertFalse(onboarding.buttons["paywall-not-now"].exists, "\(state): no paywall at onboarding")
            onboarding.terminate()
        }
    }

    /// The sheet from a locked note: both plans with the store's prices, the terms, Restore, both links, Not now.
    @MainActor
    func testThePaywallShowsBothPlansWithTheStoresPricesAndTheRequiredLinks() throws {
        // The rating's note row with the access of the rating opened from the brew list (see NoteEditorUITests).
        let app = UITestKit.launch(screen: "note-row-later", extraArguments: [entitlementArgument, "free"])
        let upgrade = app.buttons["note-upgrade"]
        XCTAssertTrue(upgrade.waitForExistence(timeout: 30), "the locked note entry")
        XCTAssertTrue(UITestKit.scrollUntilHittable(upgrade, in: app), "the locked note entry is in reach")
        upgrade.tap()
        let annual = app.buttons["paywall-plan-annual"]
        let monthly = app.buttons["paywall-plan-monthly"]
        XCTAssertTrue(annual.waitForExistence(timeout: 10), "the yearly plan")
        XCTAssertTrue(monthly.exists, "the monthly plan")
        // The personal features come first, the community ones after (M12-T19).
        let personal = UITestKit.element("paywall-features-personal", in: app)
        let community = UITestKit.element("paywall-features-community", in: app)
        XCTAssertTrue(personal.exists, "the personal features are listed")
        XCTAssertTrue(community.exists, "the community features are listed")
        XCTAssertLessThan(personal.frame.minY, community.frame.minY, "the personal features come before the community ones")
        // The price in the button is the one the store gave.
        XCTAssertTrue(annual.label.contains("FIXTURE-PRICE-YEAR"), "the yearly price comes from the store: \(annual.label)")
        XCTAssertTrue(monthly.label.contains("FIXTURE-PRICE-MONTH"), "the monthly price comes from the store: \(monthly.label)")
        XCTAssertTrue(UITestKit.element("paywall-terms-text", in: app).exists, "the renewal and cancellation terms")
        XCTAssertTrue(UITestKit.scrollUntilHittable(app.buttons["paywall-restore"], in: app, attempts: 10), "Restore Purchases")
        XCTAssertTrue(app.buttons["paywall-manage"].exists, "Manage subscription (ADR 0046 point 8)")
        XCTAssertTrue(UITestKit.element("paywall-terms", in: app).exists, "the link to the terms")
        XCTAssertTrue(UITestKit.element("paywall-privacy", in: app).exists, "the link to the privacy policy")
        // Restore on the stand-in finds nothing and says so.
        app.buttons["paywall-restore"].tap()
        XCTAssertTrue(UITestKit.element("paywall-notice", in: app).waitForExistence(timeout: 10), "restore says what happened")
        XCTAssertTrue(app.buttons["paywall-not-now"].isHittable, "Not now is within reach")
        app.buttons["paywall-not-now"].tap()
        XCTAssertTrue(UITestKit.waitUntilClosed(app.buttons["paywall-plan-annual"], behind: upgrade), "the paywall is closed")
    }

    /// Settings opened from the shelf's gear, as in the app, shows the account's entitlement: Settings is a pushed
    /// screen, and the provider must reach it through the app's own injection (the device bug of M4-T22: a
    /// subscribed account read "Free" there). The launch hands its fixed provider to where the app makes the real
    /// one, never to the top of the tree.
    @MainActor
    func testSettingsOpenedFromTheShelfShowsTheAccountsEntitlement() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: [entitlementArgument, "subscribed"])
        let gear = app.buttons["shelf-settings"]
        XCTAssertTrue(gear.waitForExistence(timeout: 30), "the shelf did not appear")
        gear.tap()
        XCTAssertTrue(UITestKit.element("settings-heading-your-data", in: app).waitForExistence(timeout: 30), "Settings did not appear")
        let state = UITestKit.element("settings-subscription-state", in: app)
        XCTAssertTrue(UITestKit.scrollUntilHittable(state, in: app, attempts: 25), "the state row")
        let subscribed = NSPredicate(format: "label CONTAINS %@", "Subscribed")
        _ = XCTWaiter().wait(for: [XCTNSPredicateExpectation(predicate: subscribed, object: state)], timeout: 10)
        XCTAssertTrue(state.label.contains("Subscribed"), "Settings shows the account's subscription: \(state.label)")
        XCTAssertFalse(state.label.contains("Free"), "not the state of a missing provider: \(state.label)")
    }

    /// The trial banner (M4-T57, and issue 276): "View plans" opens the paywall; "Hide" makes the banner vanish and
    /// no chip stays, before the last 5 days and in them (then "Stay free" is the third choice).
    @MainActor
    func testTheTrialBannerVanishesOnHideAndNoChipStaysAndViewPlansOpensThePaywall() throws {
        for (daysLeft, endingChoice) in [("20", false), ("3", true)] {
            let app = UITestKit.launch(screen: "shelf", extraArguments: [entitlementArgument, "trial", "-CupmarkUITestTrialDaysLeft", daysLeft])
            let plans = app.buttons["trial-banner-view-plans"]
            XCTAssertTrue(plans.waitForExistence(timeout: 30), "\(daysLeft) days: View plans")
            XCTAssertEqual(plans.label, "View plans", "\(daysLeft) days: the label says plans, not Subscribe")
            XCTAssertTrue(app.buttons["trial-banner-hide"].exists, "\(daysLeft) days: Hide")
            XCTAssertEqual(app.buttons["trial-banner-stay-free"].exists, endingChoice, "\(daysLeft) days: Stay free only in the last days")
            XCTAssertFalse(app.buttons["trial-banner-chip"].exists, "\(daysLeft) days: no chip")

            // View plans opens the paywall; Not now closes it and the banner is still there.
            plans.tap()
            XCTAssertTrue(app.buttons["paywall-plan-annual"].waitForExistence(timeout: 10), "\(daysLeft) days: the plans")
            app.buttons["paywall-not-now"].tap()
            XCTAssertTrue(app.buttons["trial-banner-hide"].waitForExistence(timeout: 10), "\(daysLeft) days: the banner after the paywall")

            // Hide: the banner is gone and nothing stays in its place.
            app.buttons["trial-banner-hide"].tap()
            // Positive sign: the title screen stands still without the banner (its scan tile can be hit and does not move).
            XCTAssertTrue(UITestKit.isAbsentOnceSettled(app.buttons["trial-banner-view-plans"], anchor: app.buttons["shelf-scan"]), "\(daysLeft) days: the banner vanished")
            XCTAssertFalse(app.buttons["trial-banner-view-plans"].exists, "\(daysLeft) days: the banner vanished")
            XCTAssertFalse(app.buttons["trial-banner-hide"].exists, "\(daysLeft) days: Hide is gone with it")
            XCTAssertFalse(app.buttons["trial-banner-chip"].exists, "\(daysLeft) days: no chip stays")
            app.terminate()
        }
    }

    /// Settings gains the Subscription row: the state, Manage subscription and Restore.
    @MainActor
    func testSettingsShowsTheSubscriptionRow() throws {
        let app = UITestKit.launch(screen: "settings", extraArguments: [entitlementArgument, "free"])
        let state = UITestKit.element("settings-subscription-state", in: app)
        XCTAssertTrue(UITestKit.element("settings-heading-your-data", in: app).waitForExistence(timeout: 30), "Settings did not appear")
        XCTAssertTrue(UITestKit.scrollUntilHittable(state, in: app, attempts: 25), "the state row")
        XCTAssertTrue(state.label.hasPrefix("Subscription Status"), "the row names the subscription, with no heading (M2-T122): \(state.label)")
        XCTAssertTrue(UITestKit.scrollUntilHittable(app.buttons["settings-subscription-manage"], in: app, attempts: 25), "Manage subscription")
        XCTAssertTrue(app.buttons["settings-subscription-restore"].exists, "Restore Purchases")
        XCTAssertFalse(UITestKit.element("paywall", in: app).exists, "Settings does not open the paywall")
    }

    /// A trial user finds "View plans" in Settings and it opens the paywall with both plans.
    @MainActor
    func testViewPlansInSettingsOpensThePaywallForATrialUser() throws {
        let app = UITestKit.launch(screen: "settings", extraArguments: [entitlementArgument, "trial"])
        XCTAssertTrue(UITestKit.element("settings-heading-your-data", in: app).waitForExistence(timeout: 30), "Settings did not appear")
        let plans = app.buttons["settings-subscription-plans"]
        XCTAssertTrue(UITestKit.scrollUntilHittable(plans, in: app, attempts: 25), "View plans")
        plans.tap()
        XCTAssertTrue(app.buttons["paywall-plan-annual"].waitForExistence(timeout: 10), "the yearly plan")
        XCTAssertTrue(app.buttons["paywall-plan-monthly"].exists, "the monthly plan")
    }
}
