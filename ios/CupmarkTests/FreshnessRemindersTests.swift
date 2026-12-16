import XCTest
@testable import Cupmark

/// Freshness reminders (M12-T26, ADR 0083 point h): the pure planner with a fixed clock and calendar, the service with a
/// fake notification centre (so no test needs the permission dialog), the setting, the paywall entry and the text.
@MainActor
final class FreshnessRemindersTests: XCTestCase {
    // Set in `setUp` and read by the tests on the main actor only.
    private var defaults: UserDefaults!
    private var suiteName = ""

    override func setUp() async throws {
        // No super call: XCTest\'s own async setUp only reports success (it does nothing else), and calling it
        // from the main actor would send `self` off it, which Swift 6.1 rejects.
        suiteName = "FreshnessRemindersTests.\(UUID().uuidString)"
        defaults = UserDefaults(suiteName: suiteName)
    }

    override func tearDown() async throws {
        defaults.removePersistentDomain(forName: suiteName)
        defaults = nil
        // No super call: XCTest\'s own async tearDown only reports success (it does nothing else), and calling it
        // from the main actor would send `self` off it, which Swift 6.1 rejects.
    }

    // MARK: - Fixtures

    private var berlin: Calendar {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "Europe/Berlin") ?? .gmt
        return calendar
    }

    /// 2026-12-01 at 12:00 in Berlin.
    private var now: Date {
        berlin.date(from: DateComponents(year: 2026, month: 12, day: 1, hour: 12)) ?? .distantPast
    }

    private func date(_ text: String) throws -> API.CalendarDate {
        try XCTUnwrap(API.CalendarDate(text))
    }

    private func components(_ year: Int, _ month: Int, _ day: Int) -> DateComponents {
        DateComponents(year: year, month: month, day: day, hour: FreshnessReminderPlanner.hour, minute: 0)
    }

    private func makeService(_ center: FakeNotificationCenter) -> (FreshnessReminderService, FreshnessReminderSetting) {
        let setting = FreshnessReminderSetting(defaults: defaults)
        let calendar = berlin
        let fixed = now
        return (FreshnessReminderService(center: center, setting: setting, now: { fixed }, calendar: { calendar }), setting)
    }

    // MARK: - Planner

    func testTheDateForEachChoiceIsThatManyDaysAfterTheRoastAtNine() throws {
        let roast = try date("2026-11-30")
        let expected: [FreshnessReminderDays: DateComponents] = [
            .seven: components(2026, 12, 7),
            .fourteen: components(2026, 12, 14),
            .twentyOne: components(2026, 12, 21),
            .thirtyFive: components(2027, 1, 4)
        ]
        XCTAssertEqual(FreshnessReminderDays.allCases.map(\.rawValue), [7, 14, 21, 35], "the closed choice")
        for choice in FreshnessReminderDays.allCases {
            let bag = FreshnessBag(localID: UUID(), roastDate: roast, isOpen: true)
            let plan = FreshnessReminderPlanner.plan(bags: [bag], days: choice, now: now, calendar: berlin)
            XCTAssertEqual(plan.count, 1, "\(choice)")
            XCTAssertEqual(plan.first?.fireDate, expected[choice], "\(choice)")
            XCTAssertEqual(plan.first?.identifier, FreshnessReminderPlanner.identifier(for: bag.localID))
        }
    }

    func testTheDateCrossesAMonthEndAndALeapDay() throws {
        let fire = FreshnessReminderPlanner.fireDate(roastDate: try date("2028-02-22"), days: .seven, calendar: berlin)
        XCTAssertEqual(fire, components(2028, 2, 29))
    }

    func testABagWithoutARoastDateIsSkipped() {
        let bag = FreshnessBag(localID: UUID(), roastDate: nil, isOpen: true)
        XCTAssertTrue(FreshnessReminderPlanner.plan(bags: [bag], days: .seven, now: now, calendar: berlin).isEmpty)
    }

    func testAFinishedBagGetsNoReminder() throws {
        let bag = FreshnessBag(localID: UUID(), roastDate: try date("2026-11-30"), isOpen: false)
        XCTAssertTrue(FreshnessReminderPlanner.plan(bags: [bag], days: .fourteen, now: now, calendar: berlin).isEmpty)
    }

    func testAMomentAlreadyPastGetsNoReminder() throws {
        // Roasted 2026-11-01: seven days later is long gone, 35 days later (2026-12-06) is still ahead.
        let bag = FreshnessBag(localID: UUID(), roastDate: try date("2026-11-01"), isOpen: true)
        XCTAssertTrue(FreshnessReminderPlanner.plan(bags: [bag], days: .seven, now: now, calendar: berlin).isEmpty)
        XCTAssertEqual(FreshnessReminderPlanner.plan(bags: [bag], days: .thirtyFive, now: now, calendar: berlin).count, 1)
        // The same day before nine still gets it; after nine it does not.
        let today = FreshnessBag(localID: UUID(), roastDate: try date("2026-11-17"), isOpen: true)
        let morning = berlin.date(from: DateComponents(year: 2026, month: 12, day: 1, hour: 8)) ?? .distantPast
        XCTAssertEqual(FreshnessReminderPlanner.plan(bags: [today], days: .fourteen, now: morning, calendar: berlin).count, 1)
        XCTAssertTrue(FreshnessReminderPlanner.plan(bags: [today], days: .fourteen, now: now, calendar: berlin).isEmpty)
    }

    func testOneReminderPerOpenBag() throws {
        let bags = [
            FreshnessBag(localID: UUID(), roastDate: try date("2026-11-28"), isOpen: true),
            FreshnessBag(localID: UUID(), roastDate: try date("2026-11-29"), isOpen: true),
            FreshnessBag(localID: UUID(), roastDate: nil, isOpen: true),
            FreshnessBag(localID: UUID(), roastDate: try date("2026-11-29"), isOpen: false)
        ]
        let plan = FreshnessReminderPlanner.plan(bags: bags, days: .seven, now: now, calendar: berlin)
        XCTAssertEqual(plan.map(\.identifier), [bags[0], bags[1]].map { FreshnessReminderPlanner.identifier(for: $0.localID) })
    }

    func testThePlanIsSoonestFirstAndKeepsAtMostSixty() throws {
        // 70 open bags roasted on 70 different days after 2026-12-01: the 60 soonest stay, in order of their day.
        let calendar = berlin
        let startDay = try XCTUnwrap(calendar.date(from: DateComponents(year: 2026, month: 12, day: 1)))
        let bags: [FreshnessBag] = (0..<70).reversed().compactMap { (offset: Int) -> FreshnessBag? in
            guard let day = calendar.date(byAdding: .day, value: offset, to: startDay) else {
                return nil
            }
            let parts = calendar.dateComponents([.year, .month, .day], from: day)
            guard let year = parts.year, let month = parts.month, let dayNumber = parts.day,
                  let roast = API.CalendarDate(year: year, month: month, day: dayNumber) else {
                return nil
            }
            return FreshnessBag(localID: UUID(), roastDate: roast, isOpen: true)
        }
        XCTAssertEqual(bags.count, 70)
        let plan = FreshnessReminderPlanner.plan(bags: bags, days: .seven, now: now, calendar: berlin)
        XCTAssertEqual(plan.count, FreshnessReminderPlanner.maximumPending)
        XCTAssertEqual(FreshnessReminderPlanner.maximumPending, 60, "below the 64 pending notifications iOS keeps")
        let moments = plan.compactMap { berlin.date(from: $0.fireDate) }
        XCTAssertEqual(moments, moments.sorted(), "soonest first")
        XCTAssertEqual(plan.first?.fireDate, components(2026, 12, 8))
        XCTAssertEqual(plan.last?.fireDate, components(2027, 2, 5), "the ten latest are left out")
        // The same bags in another order give the same plan.
        XCTAssertEqual(FreshnessReminderPlanner.plan(bags: bags.shuffled(), days: .seven, now: now, calendar: berlin), plan)
    }

    func testTheServiceSchedulesAtMostSixty() async throws {
        let center = FakeNotificationCenter(grants: true)
        let (service, _) = makeService(center)
        _ = await service.turnOn()
        let roast = try date("2026-11-30")
        let bags = (0..<70).map { _ in FreshnessBag(localID: UUID(), roastDate: roast, isOpen: true) }
        await service.reconcile(bags: bags, isPaid: true)
        XCTAssertEqual(center.pending.count, 60)
    }

    // MARK: - Refused line

    func testTheRefusedLineGoesWhenThePermissionIsGivenInTheIPhoneSettings() {
        XCTAssertFalse(FreshnessRefusedLine.isShown(wasShown: true, isOn: false, isAuthorized: true), "allowed again: the line goes")
        XCTAssertFalse(FreshnessRefusedLine.isShown(wasShown: true, isOn: true, isAuthorized: true))
        XCTAssertTrue(FreshnessRefusedLine.isShown(wasShown: false, isOn: true, isAuthorized: false), "taken away while on")
        XCTAssertTrue(FreshnessRefusedLine.isShown(wasShown: true, isOn: false, isAuthorized: false), "a refusal just now stays")
        XCTAssertFalse(FreshnessRefusedLine.isShown(wasShown: false, isOn: false, isAuthorized: false), "never asked: no line")
    }

    // MARK: - Service

    func testTurningOnAsksThePermissionThenAndNotBefore() async throws {
        let center = FakeNotificationCenter(grants: true)
        let (service, setting) = makeService(center)
        XCTAssertFalse(setting.isOn, "off by default")
        let bag = FreshnessBag(localID: UUID(), roastDate: try date("2026-11-30"), isOpen: true)
        await service.reconcile(bags: [bag], isPaid: true)
        XCTAssertEqual(center.permissionRequests, 0, "nothing asks while the switch is off")
        XCTAssertTrue(center.pending.isEmpty)
        let granted = await service.turnOn()
        XCTAssertTrue(granted)
        XCTAssertEqual(center.permissionRequests, 1)
        XCTAssertTrue(setting.isOn)
        await service.reconcile(bags: [bag], isPaid: true)
        XCTAssertEqual(Array(center.pending.keys), [FreshnessReminderPlanner.identifier(for: bag.localID)])
        XCTAssertEqual(center.pending.values.first?.fireDate, components(2026, 12, 14))
    }

    func testARefusedPermissionKeepsTheSwitchOffAndSchedulesNothing() async throws {
        let center = FakeNotificationCenter(grants: false)
        let (service, setting) = makeService(center)
        let granted = await service.turnOn()
        XCTAssertFalse(granted)
        XCTAssertFalse(setting.isOn)
        await service.reconcile(bags: [FreshnessBag(localID: UUID(), roastDate: try date("2026-11-30"), isOpen: true)], isPaid: true)
        XCTAssertTrue(center.pending.isEmpty)
    }

    func testAFinishedOrDeletedBagIsCancelled() async throws {
        let center = FakeNotificationCenter(grants: true)
        let (service, _) = makeService(center)
        _ = await service.turnOn()
        let kept = FreshnessBag(localID: UUID(), roastDate: try date("2026-11-30"), isOpen: true)
        var finished = FreshnessBag(localID: UUID(), roastDate: try date("2026-11-29"), isOpen: true)
        let deleted = FreshnessBag(localID: UUID(), roastDate: try date("2026-11-28"), isOpen: true)
        await service.reconcile(bags: [kept, finished, deleted], isPaid: true)
        XCTAssertEqual(center.pending.count, 3)
        // A reminder of the finished bag was already shown: it leaves the notification list too.
        center.delivered.insert(FreshnessReminderPlanner.identifier(for: finished.localID))
        finished.isOpen = false
        await service.reconcile(bags: [kept, finished], isPaid: true)
        XCTAssertEqual(Set(center.pending.keys), [FreshnessReminderPlanner.identifier(for: kept.localID)])
        XCTAssertTrue(center.delivered.isEmpty)
    }

    func testAChangedDayChoiceMovesTheReminder() async throws {
        let center = FakeNotificationCenter(grants: true)
        let (service, setting) = makeService(center)
        _ = await service.turnOn()
        let bag = FreshnessBag(localID: UUID(), roastDate: try date("2026-11-30"), isOpen: true)
        await service.reconcile(bags: [bag], isPaid: true)
        setting.setDays(.twentyOne)
        await service.reconcile(bags: [bag], isPaid: true)
        XCTAssertEqual(center.pending.count, 1)
        XCTAssertEqual(center.pending.values.first?.fireDate, components(2026, 12, 21))
    }

    func testAFreePersonOrTheSwitchOffRemovesEveryReminderButNoOtherNotification() async throws {
        let center = FakeNotificationCenter(grants: true)
        center.pending["someone-else"] = PlannedFreshnessReminder(identifier: "someone-else", fireDate: DateComponents())
        let (service, _) = makeService(center)
        _ = await service.turnOn()
        let bag = FreshnessBag(localID: UUID(), roastDate: try date("2026-11-30"), isOpen: true)
        await service.reconcile(bags: [bag], isPaid: true)
        XCTAssertEqual(center.pending.count, 2)
        await service.reconcile(bags: [bag], isPaid: false)
        XCTAssertEqual(Set(center.pending.keys), ["someone-else"], "an expired trial stops the reminders")
        await service.reconcile(bags: [bag], isPaid: true)
        await service.turnOff()
        XCTAssertEqual(Set(center.pending.keys), ["someone-else"])
    }

    func testPermissionTakenAwayLaterRemovesTheReminders() async throws {
        let center = FakeNotificationCenter(grants: true)
        let (service, _) = makeService(center)
        _ = await service.turnOn()
        let bag = FreshnessBag(localID: UUID(), roastDate: try date("2026-11-30"), isOpen: true)
        await service.reconcile(bags: [bag], isPaid: true)
        center.authorized = false
        await service.reconcile(bags: [bag], isPaid: true)
        XCTAssertTrue(center.pending.isEmpty)
    }

    func testCancelAllRemovesPendingAndShownReminders() async throws {
        let center = FakeNotificationCenter(grants: true)
        let (service, _) = makeService(center)
        _ = await service.turnOn()
        let bag = FreshnessBag(localID: UUID(), roastDate: try date("2026-11-30"), isOpen: true)
        await service.reconcile(bags: [bag], isPaid: true)
        center.delivered.insert(FreshnessReminderPlanner.identifier(for: UUID()))
        await service.cancelAll()
        XCTAssertTrue(center.pending.isEmpty)
        XCTAssertTrue(center.delivered.isEmpty)
    }

    // MARK: - Setting

    func testTheSettingIsOffWithFourteenDaysByDefaultAndIsForgotten() {
        let setting = FreshnessReminderSetting(defaults: defaults)
        XCTAssertFalse(setting.isOn)
        XCTAssertEqual(setting.days, .fourteen)
        setting.setOn(true)
        setting.setDays(.thirtyFive)
        XCTAssertTrue(setting.isOn)
        XCTAssertEqual(setting.days, .thirtyFive)
        setting.forget()
        XCTAssertFalse(setting.isOn)
        XCTAssertEqual(setting.days, .fourteen)
    }

    func testSignOutAccountDeletionAndRemoveLocalDataCancelTheReminders() async throws {
        let folder = FileManager.default.temporaryDirectory.appending(path: "freshness-\(UUID().uuidString)", directoryHint: .isDirectory)
        defer { try? FileManager.default.removeItem(at: folder) }
        let calls = CallCounter()
        let local = AccountLocalData(
            storesDirectory: folder,
            labelPhotos: LabelPhotoFolders(root: folder.appending(path: "labels")),
            brewPhotos: BrewPhotoFolders(root: folder.appending(path: "brews")),
            catalogueImages: nil,
            catalogueBagLooks: nil,
            exports: ExportFileStore(root: folder.appending(path: "exports")),
            forgetEntitlement: {},
            welcome: WelcomeSetting(defaults: defaults),
            forgetPlacementEvents: {},
            forgetFreshnessReminders: { calls.increment() }
        )
        local.removeCaches()
        XCTAssertEqual(calls.value, 1, "account deletion")
        let remover = LocalDataRemover(
            storesDirectory: folder,
            labelPhotos: LabelPhotoFolders(root: folder.appending(path: "labels")),
            brewPhotos: BrewPhotoFolders(root: folder.appending(path: "brews")),
            forgetPlacementEvents: {},
            cancelFreshnessReminders: { calls.increment() }
        )
        let account = try XCTUnwrap(AccountID(rawValue: String(repeating: "a", count: 64)))
        _ = try? remover.removeOtherAccounts(keeping: account)
        XCTAssertEqual(calls.value, 2, "Remove local data")
        let auth = AuthModel(
            hostedUI: try AuthFixtures.devHostedUI(),
            session: AuthSession(endpoint: FakeTokenEndpoint(), store: FakeCredentialStore()),
            authenticator: FakeWebAuthenticator(respond: FakeWebAuthenticator.returningCode("code-1")),
            forgetEntitlement: {},
            forgetCatalogueBagLooks: {},
            forgetFreshnessReminders: { calls.increment() }
        )
        await auth.signOut()
        XCTAssertEqual(calls.value, 3, "sign-out")
    }

    // MARK: - Text and paywall

    /// The text is generic and never an offer (Apple 2.5.18, ADR 0081): checked in both languages.
    func testTheReminderTextNamesNoBagAndCarriesNoOffer() throws {
        let expected = ["en": "A bag is at its best now", "de": "Eine Packung schmeckt jetzt am besten"]
        let forbidden = ["%", "€", "$", "offer", "deal", "sale", "discount", "coupon", "code", "price", "buy", "shop", "subscri", "plan", "trial", "free",
                         "angebot", "rabatt", "gutschein", "preis", "kauf", "abo", "gratis", "http", "www"]
        for (language, text) in expected {
            let path = try XCTUnwrap(Bundle(for: AppBundleToken.self).path(forResource: language, ofType: "lproj"))
            let bundle = try XCTUnwrap(Bundle(path: path))
            let value = bundle.localizedString(forKey: "freshness.reminder.body", value: nil, table: nil)
            XCTAssertEqual(value, text, language)
            for word in forbidden {
                XCTAssertFalse(value.lowercased().contains(word), "\(language): \(word)")
            }
        }
        XCTAssertFalse(FreshnessReminderText.body.isEmpty)
    }

    func testTheNotificationCarriesOnlyTheGenericText() async throws {
        let center = FakeNotificationCenter(grants: true)
        let (service, _) = makeService(center)
        _ = await service.turnOn()
        await service.reconcile(bags: [FreshnessBag(localID: UUID(), roastDate: try date("2026-11-30"), isOpen: true)], isPaid: true)
        XCTAssertEqual(center.bodies, [FreshnessReminderText.body])
    }

    func testTheDayChoicesHaveTextInBothLanguages() throws {
        for language in ["en", "de"] {
            let path = try XCTUnwrap(Bundle(for: AppBundleToken.self).path(forResource: language, ofType: "lproj"))
            let bundle = try XCTUnwrap(Bundle(path: path))
            for key in ["settings.freshness.toggle", "settings.freshness.days", "settings.freshness.days.option %@", "settings.freshness.locked", "settings.freshness.refused"] {
                XCTAssertNotEqual(bundle.localizedString(forKey: key, value: key, table: nil), key, "\(key) has no \(language) text")
            }
        }
        XCTAssertTrue(FreshnessReminderDays.fourteen.label.contains("14"))
    }

    func testThePaywallNamesTheReminders() {
        XCTAssertTrue(PaywallFeature.freshnessReminders.isAvailable)
        XCTAssertNotNil(PaywallFeature.freshnessReminders.name)
        XCTAssertNotNil(PaywallFeature.freshnessReminders.sentenceName)
        XCTAssertTrue(PaywallFeatureList.shown(in: .personal).contains(.freshnessReminders))
    }
}

/// A notification centre in memory: what the service added and removed, and whether permission is given.
@MainActor
private final class FakeNotificationCenter: FreshnessNotificationCenter {
    let grants: Bool
    var authorized = false
    var permissionRequests = 0
    var pending: [String: PlannedFreshnessReminder] = [:]
    var delivered: Set<String> = []
    var bodies: [String] = []

    init(grants: Bool) {
        self.grants = grants
    }

    nonisolated func requestAuthorization() async -> Bool {
        await MainActor.run {
            permissionRequests += 1
            authorized = grants
            return grants
        }
    }

    nonisolated func isAuthorized() async -> Bool {
        await MainActor.run { authorized }
    }

    nonisolated func pendingIdentifiers() async -> [String] {
        await MainActor.run { Array(pending.keys) }
    }

    nonisolated func deliveredIdentifiers() async -> [String] {
        await MainActor.run { Array(delivered) }
    }

    nonisolated func add(_ reminder: PlannedFreshnessReminder, body: String) async throws {
        await MainActor.run {
            pending[reminder.identifier] = reminder
            bodies.append(body)
        }
    }

    nonisolated func removePending(_ identifiers: [String]) {
        MainActor.assumeIsolated {
            for identifier in identifiers {
                pending[identifier] = nil
            }
        }
    }

    nonisolated func removeDelivered(_ identifiers: [String]) {
        MainActor.assumeIsolated {
            delivered.subtract(identifiers)
        }
    }
}

private final class CallCounter: @unchecked Sendable {
    private let lock = NSLock()
    private var count = 0

    var value: Int {
        lock.withLock { count }
    }

    func increment() {
        lock.withLock { count += 1 }
    }
}
