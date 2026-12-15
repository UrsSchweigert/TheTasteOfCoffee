import XCTest
@testable import Cupmark

/// When the welcome (M2-T124) appears and what it says of the first month. It shows once (M14-T10, ADR 0074 d): a fresh
/// install, an install whose old "Do not show again" switch was on or off, the second launch, another account, the
/// Settings row's model; then the first month running and over, subscribed, and not known yet. Each test keeps the
/// flag in its own throwaway suite, never the device's defaults.
@MainActor
final class WelcomeTests: XCTestCase {
    private var suiteName = ""
    private var defaults = UserDefaults()

    override func setUp() async throws {
        suiteName = "WelcomeTests-\(UUID().uuidString)"
        defaults = try XCTUnwrap(UserDefaults(suiteName: suiteName))
    }

    override func tearDown() async throws {
        defaults.removePersistentDomain(forName: suiteName)
    }

    private let anna = AccountID(subject: "welcome-anna")
    private let ben = AccountID(subject: "welcome-ben")

    private func day(_ text: String) throws -> API.CalendarDate {
        try XCTUnwrap(API.CalendarDate(text))
    }

    func testAFreshInstallIsOfferedTheWelcomeOnce() {
        let setting = WelcomeSetting(defaults: defaults)
        XCTAssertFalse(setting.hasSeen(anna), "nothing is kept before the first start")
        let start = WelcomeModel(account: anna, setting: setting)
        XCTAssertTrue(start.offerIfDue(), "the first time")
        XCTAssertFalse(start.offerIfDue(), "coming back to the home screen does not offer it again")
        XCTAssertTrue(setting.hasSeen(anna), "kept at once, so a start that is cut short does not show it again")
    }

    func testTheSecondLaunchIsNotOfferedTheWelcome() {
        let setting = WelcomeSetting(defaults: defaults)
        XCTAssertTrue(WelcomeModel(account: anna, setting: setting).offerIfDue(), "the first launch")
        XCTAssertFalse(WelcomeModel(account: anna, setting: setting).offerIfDue(), "the second launch")
        XCTAssertFalse(WelcomeModel(account: anna, setting: setting).offerIfDue(), "and every later one")
    }

    /// An install from before M14-T10 whose "Do not show again" switch was on: the old flag is read as "seen".
    func testInstalledWithTheOldSwitchOnStaysOff() {
        defaults.set([anna.rawValue], forKey: "welcomeHiddenAccounts")
        let setting = WelcomeSetting(defaults: defaults)
        XCTAssertTrue(setting.hasSeen(anna))
        XCTAssertFalse(WelcomeModel(account: anna, setting: setting).offerIfDue(), "switched off before: stays off")
        XCTAssertEqual(defaults.stringArray(forKey: "welcomeHiddenAccounts"), [anna.rawValue], "the old value is not rewritten")
    }

    /// An install from before M14-T10 whose switch was off (the sheet came at every start): once more, then never.
    func testInstalledWithTheOldSwitchOffSeesItOnceMore() {
        defaults.set([String](), forKey: "welcomeHiddenAccounts")
        let setting = WelcomeSetting(defaults: defaults)
        XCTAssertTrue(WelcomeModel(account: anna, setting: setting).offerIfDue(), "the next start after the update")
        XCTAssertFalse(WelcomeModel(account: anna, setting: setting).offerIfDue(), "and then no more")
    }

    func testTheFlagIsPerAccountAndKeptAsTheAccountsHashOnly() throws {
        let setting = WelcomeSetting(defaults: defaults)
        XCTAssertTrue(WelcomeModel(account: anna, setting: setting).offerIfDue())
        XCTAssertFalse(WelcomeModel(account: anna, setting: setting).offerIfDue())
        XCTAssertTrue(WelcomeModel(account: ben, setting: setting).offerIfDue(), "another account signs in on this device")
        XCTAssertEqual(defaults.stringArray(forKey: WelcomeSetting.key), [anna.rawValue, ben.rawValue])
        XCTAssertEqual(WelcomeSetting.key, "welcomeHiddenAccounts", "the existing flag: no new key, no store or sync change")
    }

    /// The Settings row's model has no account: it is never due, keeps nothing and reads the same content.
    func testTheSettingsRowsModelIsNeverDueAndKeepsNothing() async throws {
        let model = WelcomeModel(account: nil, setting: WelcomeSetting(defaults: defaults))
        XCTAssertFalse(model.offerIfDue())
        XCTAssertNil(defaults.stringArray(forKey: WelcomeSetting.key))
        await model.reload(from: FixedEntitlementProvider(Entitlement(state: .trial)), today: try day("2026-12-05"))
        XCTAssertEqual(model.content, .trial, "the same content as the sheet after onboarding")
    }

    func testNeverOfferedWhereTheLaunchSwitchesItOff() {
        let setting = WelcomeSetting(defaults: defaults, isOffered: false)
        XCTAssertFalse(WelcomeModel(account: anna, setting: setting).offerIfDue())
    }

    func testAccountDeletionForgetsThatTheWelcomeWasSeen() throws {
        let setting = WelcomeSetting(defaults: defaults)
        setting.setSeen(true, for: anna)
        setting.setSeen(true, for: ben)
        let root = FileManager.default.temporaryDirectory.appending(path: "WelcomeTests-\(UUID().uuidString)")
        defer { try? FileManager.default.removeItem(at: root) }
        let local = AccountLocalData(
            storesDirectory: root.appending(path: "Stores"),
            labelPhotos: LabelPhotoFolders(root: root.appending(path: "LabelPhotos")),
            brewPhotos: BrewPhotoFolders(root: root.appending(path: "BrewPhotos")),
            catalogueImages: nil,
            forgetEntitlement: {},
            welcome: setting
        )
        try local.remove(anna)
        XCTAssertFalse(setting.hasSeen(anna))
        XCTAssertTrue(setting.hasSeen(ben), "other accounts keep theirs")
    }

    // MARK: - What it says of the first month

    func testTheTrialRunningIsSaidToRun() throws {
        let running = Entitlement(state: .trial, trialEndsOn: try day("2026-12-20"))
        XCTAssertEqual(WelcomeContent(entitlement: running, today: try day("2026-12-05")), .trial)
        XCTAssertEqual(WelcomeContent(entitlement: running, today: try day("2026-12-20")), .trial, "the last day still runs")
    }

    func testATrialThatIsOverIsNeverSaidToRun() throws {
        let over = Entitlement(state: .trial, trialEndsOn: try day("2026-12-01"))
        XCTAssertEqual(WelcomeContent(entitlement: over, today: try day("2026-12-05")), .afterTrial, "the cached trial's end date has passed")
        XCTAssertEqual(WelcomeContent(entitlement: Entitlement(state: .free), today: try day("2026-12-05")), .afterTrial)
        XCTAssertEqual(WelcomeContent(entitlement: Entitlement(state: .expired), today: try day("2026-12-05")), .afterTrial)
    }

    func testSubscribedIsNotToldAboutTheFirstMonth() throws {
        let subscribed = Entitlement(state: .subscribed, expiresOn: try day("2027-01-05"))
        XCTAssertEqual(WelcomeContent(entitlement: subscribed, today: try day("2026-12-05")), .subscribed)
        XCTAssertEqual(WelcomeContent(entitlement: subscribed, today: try day("2027-01-06")), .afterTrial, "a subscription that ended")
    }

    func testTheModelReadsTheProvider() async throws {
        let model = WelcomeModel(account: anna, setting: WelcomeSetting(defaults: defaults))
        XCTAssertEqual(model.content, .unknown)
        await model.reload(from: FixedEntitlementProvider(Entitlement(state: .subscribed)), today: try day("2026-12-05"))
        XCTAssertEqual(model.content, .subscribed)
        await model.reload(from: FixedEntitlementProvider(Entitlement(state: .trial)), today: try day("2026-12-05"))
        XCTAssertEqual(model.content, .trial)
        await model.reload(from: nil)
        XCTAssertEqual(model.content, .unknown)
    }

    /// A new person: until the server answered, the first month is described, not said to be over.
    func testUnknownUntilTheServerAnswered() async throws {
        let model = WelcomeModel(account: anna, setting: WelcomeSetting(defaults: defaults))
        let provider = ServerEntitlementProvider(account: anna, defaults: defaults, fetchProfile: {
            throw APIError.notFound
        })
        await model.reload(from: provider, today: try day("2026-12-05"))
        XCTAssertEqual(model.content, .unknown, "no answer yet")
        provider.record(Entitlement(state: .trial, trialEndsOn: try day("2027-01-04")))
        await model.reload(from: provider, today: try day("2026-12-05"))
        XCTAssertEqual(model.content, .trial)
    }

    // MARK: - Strings

    func testEveryTextIsInBothLanguages() throws {
        let app = Bundle(for: AppBundleToken.self)
        let keys = [
            "welcome.title", "welcome.close", "welcome.first_month.title", "welcome.first_month.body", "welcome.trial.title",
            "welcome.trial.body", "welcome.after_trial.title", "welcome.after_trial.body", "welcome.subscribed.title",
            "welcome.subscribed.body", "welcome.afterwards.title", "welcome.ways.title", "welcome.free.title", "welcome.free.body",
            "welcome.subscription.title", "welcome.subscription.body", "welcome.watch_video", "welcome.watch_video.hint",
            "settings.welcome.row", "settings.welcome.row.hint",
        ]
        for language in ["en", "de"] {
            let bundle = try XCTUnwrap(app.path(forResource: language, ofType: "lproj").flatMap(Bundle.init(path:)))
            for key in keys {
                let text = bundle.localizedString(forKey: key, value: "MISSING", table: nil)
                XCTAssertNotEqual(text, "MISSING", "\(language): \(key)")
                XCTAssertNotEqual(text, key, "\(language): \(key)")
            }
        }
        let english = try XCTUnwrap(app.path(forResource: "en", ofType: "lproj").flatMap(Bundle.init(path:)))
        let german = try XCTUnwrap(app.path(forResource: "de", ofType: "lproj").flatMap(Bundle.init(path:)))
        // The switch is gone (M14-T10): its strings are not in the catalogue any more.
        for bundle in [english, german] {
            XCTAssertEqual(bundle.localizedString(forKey: "welcome.do_not_show_again", value: "GONE", table: nil), "GONE")
        }
        // No price is written: plans and prices are StoreKit's, on the paywall.
        for bundle in [english, german] {
            for key in keys {
                let text = bundle.localizedString(forKey: key, value: nil, table: nil)
                XCTAssertNil(text.range(of: #"[€$£]|\d+[.,]\d\d"#, options: .regularExpression), key)
            }
        }
    }

    func testTheVideoAddressIsHiddenUntilThereIsOne() {
        XCTAssertNil(ExplainerVideoLink.load(), "the bundled build has no video yet")
        XCTAssertNil(LegalLinks.url(""))
        XCTAssertNil(LegalLinks.url("$(CUPMARK_EXPLAINER_VIDEO_URL)"))
        XCTAssertNil(LegalLinks.url("http://example.com/video"))
        XCTAssertNotNil(LegalLinks.url("https://example.com/video"))
    }
}
