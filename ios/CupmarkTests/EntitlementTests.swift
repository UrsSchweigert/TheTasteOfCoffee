import XCTest
@testable import Cupmark

/// The entitlement on the device (M4-T18, ADR 0046, ADR 0044): the two rules for the four
/// states, a cached value on a later day (the lesser state, never a more generous one), and the
/// provider that reads `GET /profile`, keeps the answer with its fetch time and uses it offline.
final class EntitlementTests: XCTestCase {
    private var suiteName = ""
    private var defaults = UserDefaults.standard

    override func setUpWithError() throws {
        try super.setUpWithError()
        suiteName = "cupmark-entitlement-tests-\(UUID().uuidString)"
        defaults = try XCTUnwrap(UserDefaults(suiteName: suiteName))
    }

    override func tearDown() {
        defaults.removePersistentDomain(forName: suiteName)
        super.tearDown()
    }

    // MARK: - Fixtures

    private func day(_ year: Int, _ month: Int, _ dayOfMonth: Int) throws -> API.CalendarDate {
        try XCTUnwrap(API.CalendarDate(year: year, month: month, day: dayOfMonth))
    }

    /// An instant on a UTC day, at `hour` UTC.
    private func instant(_ year: Int, _ month: Int, _ dayOfMonth: Int, hour: Int = 12) throws -> Date {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = try XCTUnwrap(TimeZone(identifier: "UTC"))
        return try XCTUnwrap(calendar.date(from: DateComponents(year: year, month: month, day: dayOfMonth, hour: hour)))
    }

    private let account = AccountID(subject: "entitlement-test-subject")
    private let otherAccount = AccountID(subject: "entitlement-test-other-subject")

    private func profile(_ entitlement: API.Entitlement?) -> API.Profile {
        API.Profile(locale: VocabularyLanguage.fallback, consent: API.Consent(contributeToAggregates: false), entitlement: entitlement)
    }

    private func makeProvider(
        account: AccountID? = nil,
        clock: EntitlementTestClock,
        source: ProfileSource
    ) -> ServerEntitlementProvider {
        ServerEntitlementProvider(
            account: account ?? self.account,
            defaults: defaults,
            now: { clock.now },
            fetchProfile: { try source.fetch() }
        )
    }

    // MARK: - The two rules, all four states

    func testOnlyTrialAndSubscribedCanAddOrEditPaidContent() {
        let expected: [API.EntitlementState: Bool] = [.trial: true, .subscribed: true, .expired: false, .free: false]
        XCTAssertEqual(Set(expected.keys), Set(API.EntitlementState.allCases), "every state of the contract")
        for state in API.EntitlementState.allCases {
            XCTAssertEqual(Entitlement(state: state).canAddOrEditPaidContent(), expected[state], "\(state)")
        }
    }

    func testEveryStateCanReadOrDeleteWhatExists() {
        for state in API.EntitlementState.allCases {
            XCTAssertTrue(Entitlement(state: state).canReadOrDeleteExistingContent(), "\(state)")
        }
    }

    // MARK: - The value

    func testAProfileWithoutAnEntitlementIsFree() {
        XCTAssertEqual(Entitlement(nil), .free)
        XCTAssertEqual(Entitlement.free.state, .free)
    }

    func testTheValueKeepsTheServersStateAndDates() throws {
        let server = try API.Entitlement(state: .subscribed, trialEndsOn: day(2026, 12, 31), expiresOn: day(2027, 1, 31))
        let value = Entitlement(server)
        XCTAssertEqual(value.state, .subscribed)
        XCTAssertEqual(value.trialEndsOn, try day(2026, 12, 31))
        XCTAssertEqual(value.expiresOn, try day(2027, 1, 31))
    }

    func testATrialLastsThroughItsLastDayAndThenIsFree() throws {
        let trial = try Entitlement(state: .trial, trialEndsOn: day(2026, 12, 31))
        XCTAssertEqual(try trial.asOf(day(2026, 12, 30)).state, .trial)
        XCTAssertEqual(try trial.asOf(day(2026, 12, 31)).state, .trial, "the last day of the trial")
        XCTAssertEqual(try trial.asOf(day(2027, 1, 1)).state, .free)
    }

    func testATrialWithASubscriptionRecordLapsesToExpired() throws {
        let trial = try Entitlement(state: .trial, trialEndsOn: day(2026, 12, 31), expiresOn: day(2026, 12, 20))
        XCTAssertEqual(try trial.asOf(day(2027, 1, 1)).state, .expired)
    }

    func testASubscriptionPastItsExpiryIsExpired() throws {
        let subscribed = try Entitlement(state: .subscribed, expiresOn: day(2027, 1, 31))
        XCTAssertEqual(try subscribed.asOf(day(2027, 1, 31)).state, .subscribed, "the day of the expiry")
        let lapsed = try subscribed.asOf(day(2027, 2, 1))
        XCTAssertEqual(lapsed.state, .expired)
        XCTAssertFalse(lapsed.canAddOrEditPaidContent())
        XCTAssertEqual(lapsed.expiresOn, try day(2027, 1, 31), "the dates stay for display")
    }

    func testALaterDayNeverMakesAStateMoreGenerous() throws {
        let days = try [day(2026, 1, 1), day(2026, 12, 31), day(2027, 1, 1), day(2030, 6, 15)]
        for state in API.EntitlementState.allCases {
            let value = try Entitlement(state: state, trialEndsOn: day(2026, 12, 31), expiresOn: day(2026, 12, 31))
            for today in days {
                let later = value.asOf(today)
                if later.canAddOrEditPaidContent() {
                    XCTAssertTrue(value.canAddOrEditPaidContent(), "\(state) on \(today)")
                }
                if !value.canAddOrEditPaidContent() {
                    XCTAssertEqual(later, value, "\(state) on \(today) stays as it is")
                }
            }
        }
    }

    // MARK: - The fake

    func testTheFixedProviderAnswersItsValueWithoutARequest() async {
        for state in API.EntitlementState.allCases {
            let provider = FixedEntitlementProvider(Entitlement(state: state))
            let current = await provider.current()
            let refreshed = await provider.refresh()
            XCTAssertEqual(current.state, state)
            XCTAssertEqual(refreshed.state, state)
        }
    }

    // MARK: - The server's provider

    func testWithoutAnAnswerYetTheUserIsFree() async throws {
        let clock = try EntitlementTestClock(instant(2026, 12, 10))
        let source = ProfileSource(.failure(APIError.transport(.notConnectedToInternet)))
        let provider = makeProvider(clock: clock, source: source)
        let current = await provider.current()
        XCTAssertEqual(current, Entitlement.free)
        XCTAssertEqual(source.count, 0, "current() sends no request")
        let refreshed = await provider.refresh()
        XCTAssertEqual(refreshed, Entitlement.free)
        XCTAssertNil(provider.cached)
    }

    func testARefreshKeepsTheServersAnswerWithItsFetchTime() async throws {
        let fetchedAt = try instant(2026, 12, 10)
        let clock = EntitlementTestClock(fetchedAt)
        let server = try API.Entitlement(state: .trial, trialEndsOn: day(2026, 12, 31))
        let source = ProfileSource(.success(profile(server)))
        let provider = makeProvider(clock: clock, source: source)

        let refreshed = await provider.refresh()

        XCTAssertEqual(refreshed, Entitlement(server))
        XCTAssertEqual(source.count, 1, "one profile read, nothing else")
        let cached = try XCTUnwrap(provider.cached)
        XCTAssertEqual(cached.entitlement, Entitlement(server))
        XCTAssertEqual(cached.fetchedAt, fetchedAt)
        XCTAssertEqual(cached.account, account.rawValue)
        // Nothing is stored beyond the cached value.
        let stored = try XCTUnwrap(defaults.persistentDomain(forName: suiteName))
        XCTAssertEqual(Set(stored.keys), [ServerEntitlementProvider.cacheKey])
    }

    func testOfflineTheCachedValueIsUsed() async throws {
        let clock = try EntitlementTestClock(instant(2026, 12, 10))
        let source = try ProfileSource(.success(profile(API.Entitlement(state: .subscribed, expiresOn: day(2027, 1, 31)))))
        let provider = makeProvider(clock: clock, source: source)
        _ = await provider.refresh()

        source.result = .failure(APIError.transport(.notConnectedToInternet))
        try clock.set(instant(2026, 12, 20))
        let offline = await provider.refresh()

        XCTAssertEqual(offline.state, .subscribed)
        XCTAssertTrue(offline.canAddOrEditPaidContent())
        // A new provider (the next launch) reads the same cache.
        let nextLaunch = makeProvider(clock: clock, source: source)
        let current = await nextLaunch.current()
        XCTAssertEqual(current.state, .subscribed)
    }

    func testOfflineACachedTrialPastItsEndIsTheLesserState() async throws {
        let clock = try EntitlementTestClock(instant(2026, 12, 10))
        let source = try ProfileSource(.success(profile(API.Entitlement(state: .trial, trialEndsOn: day(2026, 12, 31)))))
        let provider = makeProvider(clock: clock, source: source)
        _ = await provider.refresh()
        source.result = .failure(APIError.transport(.notConnectedToInternet))

        try clock.set(instant(2026, 12, 31, hour: 23))
        let lastDay = await provider.refresh()
        XCTAssertEqual(lastDay.state, .trial)

        try clock.set(instant(2027, 1, 1, hour: 0))
        let after = await provider.refresh()
        XCTAssertEqual(after.state, .free)
        XCTAssertFalse(after.canAddOrEditPaidContent())
        XCTAssertTrue(after.canReadOrDeleteExistingContent())
    }

    func testOfflineACachedSubscriptionPastItsExpiryIsExpired() async throws {
        let clock = try EntitlementTestClock(instant(2027, 1, 20))
        let source = try ProfileSource(.success(profile(API.Entitlement(state: .subscribed, expiresOn: day(2027, 1, 31)))))
        let provider = makeProvider(clock: clock, source: source)
        _ = await provider.refresh()
        source.result = .failure(APIError.transport(.timedOut))

        try clock.set(instant(2027, 2, 1))
        let current = await provider.current()
        XCTAssertEqual(current.state, .expired)
    }

    func testAClockSetBackBeforeTheFetchCountsAsTheFetchDay() async throws {
        // The cache says the trial ended on the 10th and was fetched on the 15th; a device clock
        // set back to the 5th does not bring the trial back.
        let cached = try ServerEntitlementProvider.Cached(
            account: account.rawValue,
            entitlement: Entitlement(state: .trial, trialEndsOn: day(2026, 12, 10)),
            fetchedAt: instant(2026, 12, 15)
        )
        let data = try JSONEncoder().encode(cached)
        defaults.set(data, forKey: ServerEntitlementProvider.cacheKey)
        let clock = try EntitlementTestClock(instant(2026, 12, 5))
        let provider = makeProvider(clock: clock, source: ProfileSource(.failure(APIError.transport(.notConnectedToInternet))))

        let current = await provider.current()

        XCTAssertEqual(current.state, .free)
    }

    func testTheServersAnswerReplacesTheCacheWhateverTheDeviceClockSays() async throws {
        // The device clock is far in the past; the server's state is what counts online.
        let clock = try EntitlementTestClock(instant(2020, 1, 1))
        let source = try ProfileSource(.success(profile(API.Entitlement(state: .expired, expiresOn: day(2026, 11, 30)))))
        let provider = makeProvider(clock: clock, source: source)

        let refreshed = await provider.refresh()

        XCTAssertEqual(refreshed.state, .expired)
        XCTAssertFalse(refreshed.canAddOrEditPaidContent())
    }

    func testAFailedRefreshKeepsTheCache() async throws {
        let clock = try EntitlementTestClock(instant(2026, 12, 10))
        let source = try ProfileSource(.success(profile(API.Entitlement(state: .trial, trialEndsOn: day(2026, 12, 31)))))
        let provider = makeProvider(clock: clock, source: source)
        _ = await provider.refresh()
        let before = try XCTUnwrap(provider.cached)

        let errors: [any Error] = [
            APIError.unauthorized, APIError.tooManyRequests, APIError.server(status: 500),
            APIError.undecodable, APIError.transport(.timedOut), CancellationError(),
        ]
        for error in errors {
            source.result = .failure(error)
            try clock.set(instant(2026, 12, 11))
            let answer = await provider.refresh()
            XCTAssertEqual(answer.state, .trial, "\(error)")
            XCTAssertEqual(provider.cached, before, "\(error)")
        }
    }

    func testNoProfileYetIsFree() async throws {
        let clock = try EntitlementTestClock(instant(2026, 12, 10))
        let source = try ProfileSource(.success(profile(API.Entitlement(state: .trial, trialEndsOn: day(2026, 12, 31)))))
        let provider = makeProvider(clock: clock, source: source)
        _ = await provider.refresh()

        source.result = .failure(APIError.notFound)
        let answer = await provider.refresh()

        XCTAssertEqual(answer, Entitlement.free)
        XCTAssertEqual(provider.cached?.entitlement, Entitlement.free)
    }

    func testAProfileWithoutAnEntitlementIsCachedAsFree() async throws {
        let clock = try EntitlementTestClock(instant(2026, 12, 10))
        let provider = makeProvider(clock: clock, source: ProfileSource(.success(profile(nil))))
        let answer = await provider.refresh()
        XCTAssertEqual(answer, Entitlement.free)
        XCTAssertEqual(provider.cached?.entitlement, Entitlement.free)
    }

    func testAnotherAccountsCacheIsNeverUsed() async throws {
        let clock = try EntitlementTestClock(instant(2026, 12, 10))
        let offline = ProfileSource(.failure(APIError.transport(.notConnectedToInternet)))
        let subscribed = try ProfileSource(.success(profile(API.Entitlement(state: .subscribed, expiresOn: day(2027, 1, 31)))))
        _ = await makeProvider(account: otherAccount, clock: clock, source: subscribed).refresh()

        let provider = makeProvider(clock: clock, source: offline)
        let current = await provider.current()

        XCTAssertEqual(current, Entitlement.free)
        XCTAssertNil(provider.cached)
    }

    func testRecordKeepsAProfileReadElsewhereWithoutARequest() async throws {
        let clock = try EntitlementTestClock(instant(2026, 12, 10))
        let source = ProfileSource(.failure(APIError.transport(.notConnectedToInternet)))
        let provider = makeProvider(clock: clock, source: source)

        try provider.record(profile(API.Entitlement(state: .trial, trialEndsOn: day(2026, 12, 31))))
        let current = await provider.current()

        XCTAssertEqual(current.state, .trial)
        XCTAssertEqual(source.count, 0)
    }

    func testAnAnswerToAnOlderRequestDoesNotReplaceANewerOne() async throws {
        // M4-T21: the pull's `GET /profile` started before a subscription post, its answer lands after.
        let start = try instant(2026, 12, 10)
        let clock = EntitlementTestClock(start.addingTimeInterval(120))
        let provider = makeProvider(clock: clock, source: ProfileSource(.failure(APIError.transport(.notConnectedToInternet))))

        provider.record(Entitlement(state: .subscribed), requestedAt: start.addingTimeInterval(60))
        provider.record(Entitlement(state: .free), requestedAt: start.addingTimeInterval(30))
        let afterOlder = await provider.current()
        provider.record(Entitlement(state: .expired), requestedAt: start.addingTimeInterval(90))
        let afterNewer = await provider.current()

        XCTAssertEqual(afterOlder.state, .subscribed, "the older request's answer is ignored")
        XCTAssertEqual(afterNewer.state, .expired, "a newer request's answer replaces it")
    }

    func testAClockSetBackDoesNotFreezeTheCache() async throws {
        let start = try instant(2026, 12, 10)
        let clock = EntitlementTestClock(start.addingTimeInterval(3600))
        let provider = makeProvider(clock: clock, source: ProfileSource(.failure(APIError.transport(.notConnectedToInternet))))
        provider.record(Entitlement(state: .subscribed))

        clock.set(start)
        provider.record(Entitlement(state: .expired))
        let current = await provider.current()

        XCTAssertEqual(current.state, .expired)
    }

    func testForgetRemovesTheCache() async throws {
        let clock = try EntitlementTestClock(instant(2026, 12, 10))
        let provider = try makeProvider(clock: clock, source: ProfileSource(.success(profile(API.Entitlement(state: .trial, trialEndsOn: day(2026, 12, 31))))))
        _ = await provider.refresh()

        provider.forget()

        XCTAssertNil(defaults.object(forKey: ServerEntitlementProvider.cacheKey))
        let current = await provider.current()
        XCTAssertEqual(current, Entitlement.free)
    }
}

/// A device clock the test sets.
private final class EntitlementTestClock: @unchecked Sendable {
    private let lock = NSLock()
    private var current: Date

    init(_ start: Date) {
        current = start
    }

    var now: Date {
        lock.withLock { current }
    }

    func set(_ date: Date) {
        lock.withLock { current = date }
    }
}

/// The profile read of a test: a fixed answer, and how often it was asked.
private final class ProfileSource: @unchecked Sendable {
    private let lock = NSLock()
    private var stored: Result<API.Profile, any Error>
    private var calls = 0

    init(_ result: Result<API.Profile, any Error>) {
        stored = result
    }

    var result: Result<API.Profile, any Error> {
        get { lock.withLock { stored } }
        set { lock.withLock { stored = newValue } }
    }

    var count: Int {
        lock.withLock { calls }
    }

    func fetch() throws -> API.Profile {
        let answer = lock.withLock { () -> Result<API.Profile, any Error> in
            calls += 1
            return stored
        }
        return try answer.get()
    }
}
