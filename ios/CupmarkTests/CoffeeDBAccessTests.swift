import XCTest
@testable import Cupmark

/// CoffeeDB only with paid access (ADR 0093 points 4 and 5): a 403 is a typed result, a free or expired person asks no
/// CoffeeDB route except the two daily probes, the roaster lists and the pick entry stay away, and a bag of a CoffeeDB
/// coffee keeps its name and credit only. Every record is made up.
@MainActor
final class CoffeeDBAccessTests: XCTestCase {
    private var servers: [StubServer] = []
    private var suites: [String] = []

    override func tearDown() async throws {
        servers = []
        for suite in suites {
            UserDefaults().removePersistentDomain(forName: suite)
        }
        suites = []
        // No super call: XCTest\'s own async tearDown only reports success (it does nothing else), and calling it
        // from the main actor would send `self` off it, which Swift 6.1 rejects.
    }

    // MARK: - Fixtures

    private func defaults() throws -> UserDefaults {
        let suite = "coffeedb-access-\(UUID().uuidString)"
        suites.append(suite)
        return try XCTUnwrap(UserDefaults(suiteName: suite))
    }

    private func ledger(_ defaults: UserDefaults, day: Int = 18) -> (CoffeeDBProbeLedger, Clock) {
        let clock = Clock(day: day)
        return (CoffeeDBProbeLedger(defaults: defaults, now: { clock.date }), clock)
    }

    private final class Clock {
        var day: Int

        init(day: Int) {
            self.day = day
        }

        var date: Date {
            Date(timeIntervalSince1970: 1_796_000_000 + Double(day) * 86_400)
        }
    }

    private func client(status: Int, body: Data = Data()) throws -> (APIClient, StubServer) {
        let server = try StubServer { _ in StubResponse(status: status, body: body, headers: ["Content-Type": "application/json"]) }
        servers.append(server)
        return (APIClient(baseURL: server.baseURL, tokenProvider: FakeTokenProvider(), session: server.makeSession(), imageCache: nil), server)
    }

    private func okCountries() throws -> Data {
        try JSONEncoder().encode(API.RoasterCountryList(status: .ok, items: [API.RoasterCountry(countryId: FakeSyncBackend.id(803), label: "Germany", countryCode: "de")]))
    }

    private let states: [(API.EntitlementState, Bool)] = [(.free, false), (.expired, false), (.trial, true), (.subscribed, true)]

    // MARK: - The typed result

    func testA403IsASubscriptionNeededResultNotAnError() async throws {
        let (client, server) = try client(status: 403)
        let result = try await client.roasterCountriesResult()
        guard case .subscriptionNeeded = result else {
            return XCTFail("a 403 is the typed result")
        }
        XCTAssertEqual(server.requests.map(\.path), ["/roaster_countries"])
    }

    func testEveryCoffeeDBRouteMapsItsA403() async throws {
        let (client, _) = try client(status: 403)
        let id = try XCTUnwrap(ResourceID(FakeSyncBackend.id(801)))
        let daily = try await client.catalogueDailyResult()
        let roasters = try await client.roastersResult(countryID: id)
        let coffees = try await client.roasterCoffeesResult(id)
        let coffee = try await client.catalogueCoffeeResult(id)
        for isNeeded in [daily.value == nil, roasters.value == nil, coffees.value == nil, coffee.value == nil] {
            XCTAssertTrue(isNeeded)
        }
    }

    func testAnotherFailureIsStillThrown() async throws {
        let (client, _) = try client(status: 503)
        do {
            _ = try await client.roasterCountriesResult()
            XCTFail("a 503 is an error")
        } catch {
            XCTAssertEqual(error as? APIError, .serviceUnavailable)
        }
    }

    func testAnOkAnswerIsTheValue() async throws {
        let (client, _) = try client(status: 200, body: try okCountries())
        let result = try await client.roasterCountriesResult()
        XCTAssertEqual(result.value?.status, .ok)
    }

    // MARK: - The level

    func testOnlyTrialAndSubscribedOpenCoffeeDB() {
        for (state, isOpen) in states {
            XCTAssertEqual(CoffeeDBAccess.level(of: Entitlement(state: state)), isOpen ? .open : .locked, "\(state)")
        }
        XCTAssertEqual(CoffeeDBAccess.level(of: nil), .locked, "no provider counts as free")
    }

    func testReloadReadsTheProviderAndTellsWhenTheLevelChanged() async throws {
        let (ledger, _) = ledger(try defaults())
        let access = CoffeeDBAccess(ledger: ledger)
        XCTAssertEqual(access.level, .unknown)
        XCTAssertFalse(access.isOpen)
        let changedToFree = await access.reload(from: FixedEntitlementProvider(.free))
        XCTAssertTrue(changedToFree)
        XCTAssertTrue(access.isLocked)
        let again = await access.reload(from: FixedEntitlementProvider(.free))
        XCTAssertFalse(again)
        let changedToPaid = await access.reload(from: FixedEntitlementProvider(Entitlement(state: .subscribed)))
        XCTAssertTrue(changedToPaid)
        XCTAssertTrue(access.isOpen)
        let withoutProvider = await access.reload(from: nil)
        XCTAssertTrue(withoutProvider)
        XCTAssertTrue(access.isLocked)
    }

    // MARK: - Requests per state

    /// What one opening of the title screen asks per entitlement: the probes for a locked person, nothing of the kind for a
    /// paid one (whose reads are the ordinary ones).
    func testAFakeClientCountsTheProbesPerState() async throws {
        for (state, isOpen) in states {
            let (ledger, _) = ledger(try defaults())
            let access = CoffeeDBAccess(ledger: ledger)
            let (client, server) = try client(status: 403)
            await access.reload(from: FixedEntitlementProvider(Entitlement(state: state)))
            for _ in 0..<3 {
                await access.probe(.roasterCountries) { try await client.roasterCountriesResult() }
                await access.probe(.catalogueDaily) { try await client.catalogueDailyResult() }
            }
            let paths = server.requests.map(\.path).sorted()
            if isOpen {
                XCTAssertEqual(paths, [], "\(state): a paid person is not probed")
                XCTAssertFalse(access.showsRoasterTeaser)
                XCTAssertFalse(access.showsHighlightTeaser)
            } else {
                XCTAssertEqual(paths, ["/catalogue_daily", "/roaster_countries"], "\(state): each probe once a day")
                XCTAssertTrue(access.showsRoasterTeaser)
                XCTAssertTrue(access.showsHighlightTeaser)
            }
        }
    }

    func testTheProbeIsAskedAgainOnTheNextDayOnly() async throws {
        let (ledger, clock) = ledger(try defaults())
        let access = CoffeeDBAccess(ledger: ledger)
        let (client, server) = try client(status: 403)
        await access.reload(from: FixedEntitlementProvider(.free))
        await access.probe(.roasterCountries) { try await client.roasterCountriesResult() }
        await access.probe(.roasterCountries) { try await client.roasterCountriesResult() }
        XCTAssertEqual(server.requests.count, 1)
        clock.day += 1
        await access.probe(.roasterCountries) { try await client.roasterCountriesResult() }
        XCTAssertEqual(server.requests.count, 2)
    }

    func testAFindingOfTodayIsKeptAcrossLaunches() async throws {
        let store = try defaults()
        let (first, _) = ledger(store)
        let access = CoffeeDBAccess(ledger: first)
        let (client, server) = try client(status: 403)
        await access.reload(from: FixedEntitlementProvider(.free))
        await access.probe(.catalogueDaily) { try await client.catalogueDailyResult() }
        // A new launch: a new model and a new ledger on the same defaults. The teaser is there before any request.
        let (second, _) = ledger(store)
        let relaunched = CoffeeDBAccess(ledger: second)
        await relaunched.reload(from: FixedEntitlementProvider(.free))
        XCTAssertTrue(relaunched.showsHighlightTeaser)
        XCTAssertFalse(relaunched.showsRoasterTeaser, "the other path was not asked")
        XCTAssertEqual(server.requests.count, 1)
    }

    func testOtherAnswersThanA403ShowNoTeaser() async throws {
        for status in [200, 404, 429, 503] {
            let (ledger, _) = ledger(try defaults())
            let access = CoffeeDBAccess(ledger: ledger)
            let body = status == 200 ? try okCountries() : Data()
            let (client, server) = try client(status: status, body: body)
            await access.reload(from: FixedEntitlementProvider(.free))
            await access.probe(.roasterCountries) { try await client.roasterCountriesResult() }
            XCTAssertFalse(access.showsRoasterTeaser, "\(status) is the switch off, a limit or a fault: no teaser")
            await access.probe(.roasterCountries) { try await client.roasterCountriesResult() }
            XCTAssertEqual(server.requests.count, 1, "\(status) is not asked again the same day")
        }
    }

    func testARequestThatNeverAnsweredIsNotRecordedSoTheNextOpeningAsks() async throws {
        let (ledger, _) = ledger(try defaults())
        let access = CoffeeDBAccess(ledger: ledger)
        let server = try StubServer { _ in throw URLError(.notConnectedToInternet) }
        servers.append(server)
        let client = APIClient(baseURL: server.baseURL, tokenProvider: FakeTokenProvider(), session: server.makeSession(), imageCache: nil)
        await access.reload(from: FixedEntitlementProvider(.free))
        await access.probe(.roasterCountries) { try await client.roasterCountriesResult() }
        await access.probe(.roasterCountries) { try await client.roasterCountriesResult() }
        XCTAssertEqual(server.requests.count, 2)
        XCTAssertFalse(access.showsRoasterTeaser)
    }

    func testPaidAccessTakesTheTeaserAway() async throws {
        let (ledger, _) = ledger(try defaults())
        let access = CoffeeDBAccess(ledger: ledger)
        let (client, _) = try client(status: 403)
        await access.reload(from: FixedEntitlementProvider(.free))
        await access.probe(.roasterCountries) { try await client.roasterCountriesResult() }
        XCTAssertTrue(access.showsRoasterTeaser)
        await access.reload(from: FixedEntitlementProvider(Entitlement(state: .trial)))
        XCTAssertFalse(access.showsRoasterTeaser)
    }

    // MARK: - The pick entry and the roaster lists

    private final class Counter {
        var reads = 0
    }

    func testThePickEntryIsHiddenWithoutPaidAccessAndAsksNothing() async throws {
        for (state, isOpen) in states {
            let counter = Counter()
            let entry = CataloguePickEntry()
            let store = try AccountStore.inMemory()
            let list = API.RoasterCountryList(status: .ok, items: [API.RoasterCountry(countryId: FakeSyncBackend.id(803), label: "Germany", countryCode: "de")])
            await entry.checkOnce(read: {
                counter.reads += 1
                return list
            }, session: store.catalogueSession, isOpen: CoffeeDBAccess.level(of: Entitlement(state: state)) == .open)
            XCTAssertEqual(entry.isOffered, isOpen, "\(state)")
            XCTAssertEqual(counter.reads, isOpen ? 1 : 0, "\(state)")
        }
    }

    func testTheGlobeFollowsTheTeaserAndNeverShowsBothRows() throws {
        let model = ExploreSectionModel()
        XCTAssertFalse(model.rowParts.showsAll)
        model.setTeaser(true)
        XCTAssertTrue(model.rowParts.showsAll, "the teaser stands in the globe's place")
        XCTAssertFalse(model.showsBrowse, "but it is not the list of countries")
        XCTAssertTrue(model.showsNearMe, "More Artisans stays for everyone")
    }

    func testTheDirectoryReadsNothingWithoutPaidAccess() async throws {
        for isOpen in [false, true] {
            let counter = Counter()
            let store = try AccountStore.inMemory()
            let directory = NearbyRoasterDirectory(
                session: store.catalogueSession,
                locale: Locale(identifier: "en"),
                readCountries: {
                    counter.reads += 1
                    return API.RoasterCountryList(status: .notAvailable, items: [])
                },
                readRoasters: { _, _ in
                    counter.reads += 1
                    return API.RoasterPage(items: [])
                },
                isOpen: isOpen
            )
            let result = try await directory.read(around: NearbyCoordinate(latitude: 52.5, longitude: 13.4), radiusMeters: 50_000)
            XCTAssertNil(result)
            if !isOpen {
                XCTAssertEqual(counter.reads, 0, "no CoffeeDB request without paid access")
            }
        }
    }

    // MARK: - The highlight

    func testTheHighlightIsLockedAndAsksNothingWithoutPaidAccess() async throws {
        let counter = Counter()
        let model = NewTodayModel()
        model.lock()
        await model.load(read: {
            counter.reads += 1
            throw APIError.entitlementRequired
        })
        XCTAssertEqual(counter.reads, 0)
        XCTAssertEqual(model.state, .unavailable)
        XCTAssertTrue(model.cards.isEmpty)
    }

    func testLockingDropsTheHeldAndTheKeptListAndUnlockingReadsAgain() async throws {
        let keeperURL = FileManager.default.temporaryDirectory.appendingPathComponent("highlight-\(UUID().uuidString).json")
        let keeper = HighlightKeeper(url: keeperURL)
        defer {
            keeper.remove()
        }
        let daily = API.CatalogueDaily(
            date: try XCTUnwrap(API.CalendarDate(year: 2026, month: 12, day: 7)),
            nextChangeAt: try XCTUnwrap(API.Timestamp(Date(timeIntervalSince1970: 1_796_600_000 + 86_400))),
            coffees: [
                API.CatalogueDailyItem(
                    coffee: API.CatalogueCoffee(
                        catalogueCoffeeId: FakeSyncBackend.id(901),
                        name: "Made-up coffee",
                        available: true,
                        vocabularyVersion: Vocabulary.version,
                        prefillAttributes: API.BeanAttributes(),
                        imageId: nil,
                        coffeedbUrl: "https://coffeedb.pro/coffees/made-up"
                    ),
                    roaster: API.RoasterSummary(roasterId: FakeSyncBackend.id(951), name: "Made-up roaster", city: "Berlin", coffeedbUrl: "https://coffeedb.pro/roasters/made-up")
                ),
            ]
        )
        let model = NewTodayModel(now: { Date(timeIntervalSince1970: 1_796_600_000) }, keeper: keeper)
        await model.load(read: { daily })
        XCTAssertEqual(model.cards.count, 1)
        XCTAssertTrue(FileManager.default.fileExists(atPath: keeperURL.path))

        model.lock()
        XCTAssertTrue(model.cards.isEmpty)
        XCTAssertNil(model.item(coffeeID: FakeSyncBackend.id(901)))
        XCTAssertFalse(FileManager.default.fileExists(atPath: keeperURL.path), "CoffeeDB text is not kept for a person who may not see it")

        model.unlock()
        await model.load(read: { daily })
        XCTAssertEqual(model.cards.count, 1)
    }

    // MARK: - The bag of a CoffeeDB coffee

    func testABagKeepsItsNameAndCreditWithoutRoasterAfterA403AndAllWithPaidAccess() async throws {
        let store = try AccountStore.inMemory()
        let roaster = API.Roaster(
            roasterId: FakeSyncBackend.id(902),
            name: "Made-up Roasters",
            city: "Berlin",
            website: nil,
            countryId: FakeSyncBackend.id(903),
            countryCode: "de",
            coffeedbUrl: "https://coffeedb.pro/roasters/made-up",
            linkSource: .catalogue
        )
        let bean = try catalogueBean(roaster: roaster)
        try store.addBean(syncState: .synced) { StoredBean(try catalogueBean()) }
        let counter = Counter()
        let read: CatalogueRoasterReader.Read = { _ in
            counter.reads += 1
            return bean
        }
        let reader = CatalogueRoasterReader()

        // After a 403: nothing is read and no roaster stands on the page; the kept name and its credit do.
        await reader.show(beanServerID: bean.beanId, isFromCatalogueCoffee: true, isOpen: false, store: store, read: read)
        XCTAssertNil(reader.roaster)
        XCTAssertEqual(counter.reads, 0)
        let kept = CatalogueRecord(stored: try store.bean(serverID: bean.beanId), roaster: reader.roaster, locale: Locale(identifier: "en"))
        XCTAssertNotNil(kept.coffee, "the kept name and its credit")
        XCTAssertNil(kept.roaster)

        // With paid access again: the roaster is read and shown.
        await reader.show(beanServerID: bean.beanId, isFromCatalogueCoffee: true, isOpen: true, store: store, read: read)
        XCTAssertEqual(reader.roaster?.name, "Made-up Roasters")
        XCTAssertEqual(counter.reads, 1)
    }

    private func catalogueBean(roaster: API.Roaster? = nil) throws -> API.Bean {
        API.Bean(
            beanId: FakeSyncBackend.id(904),
            vocabularyVersion: Vocabulary.version,
            verified: false,
            openFoodFactsMatch: false,
            pickedAttributes: API.BeanAttributes(process: try StoreFixtures.first(Vocabulary.Process.self)),
            operatorAttributes: API.BeanAttributes(),
            roaster: roaster,
            catalogueCoffee: API.BeanCatalogueCoffee(
                catalogueCoffeeId: FakeSyncBackend.id(901),
                name: "Made-up Lot",
                coffeedbUrl: "https://coffeedb.pro/coffees/00000000-0000-4000-8000-000000000901"
            )
        )
    }

    // MARK: - The teaser

    /// A teaser holds no CoffeeDB value: no name, picture, count or country, only its kind.
    func testATeaserModelHasNoCoffeeDBValueField() {
        let labels = Mirror(reflecting: CoffeeDBTeaserModel(kind: .highlight)).children.compactMap(\.label)
        XCTAssertEqual(labels, ["kind"])
        for label in labels {
            for forbidden in ["name", "picture", "image", "count", "country", "roaster", "coffee"] {
                XCTAssertFalse(label.lowercased().contains(forbidden), "\(label) must not be a CoffeeDB value")
            }
        }
    }

    func testEachTeaserHasItsOwnIdentifierAndALineInBothLanguages() throws {
        let kinds: [CoffeeDBTeaserModel.Kind] = [.highlight, .roasters, .artisans]
        XCTAssertEqual(Set(kinds.map { CoffeeDBTeaserModel(kind: $0).identifier }).count, 3)
        let keys = ["teaser.highlight", "teaser.roasters", "teaser.artisans"]
        for language in ["en", "de"] {
            let path = try XCTUnwrap(Bundle(for: AppBundleToken.self).path(forResource: language, ofType: "lproj"))
            let bundle = try XCTUnwrap(Bundle(path: path))
            for key in keys {
                let text = bundle.localizedString(forKey: key, value: "MISSING", table: nil)
                XCTAssertNotEqual(text, "MISSING", "\(key) in \(language)")
                XCTAssertNotEqual(text, key)
            }
        }
        let english = try XCTUnwrap(Bundle(path: try XCTUnwrap(Bundle(for: AppBundleToken.self).path(forResource: "en", ofType: "lproj"))))
        XCTAssertEqual(english.localizedString(forKey: "teaser.highlight", value: nil, table: nil), "Three new coffees from German roasters every day, with a subscription")
        XCTAssertEqual(english.localizedString(forKey: "teaser.artisans", value: nil, table: nil), "More specialty roasters with a subscription")
    }

    /// No teaser in onboarding or in the add flow (docs/08: no paid door in the logging flow). The sources of those screens
    /// do not mention a teaser or the paywall; the pick entry there is hidden with no replacement.
    func testNoTeaserIsInOnboardingOrTheAddFlow() throws {
        let app = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .appendingPathComponent("Cupmark")
        var files: [URL] = []
        for folder in ["Onboarding", "Scanner", "BeanEntry"] {
            let enumerator = FileManager.default.enumerator(at: app.appendingPathComponent(folder), includingPropertiesForKeys: nil)
            while let url = enumerator?.nextObject() as? URL {
                if url.pathExtension == "swift" {
                    files.append(url)
                }
            }
        }
        files.append(app.appendingPathComponent("Lookup/LookupScreen.swift"))
        XCTAssertGreaterThan(files.count, 3, "the sources were found")
        for file in files {
            let text = try String(contentsOf: file, encoding: .utf8)
            for word in ["CoffeeDBTeaser", "CoffeeDBHighlightTeaserCard", "teaser-", "PaywallSheet"] {
                XCTAssertFalse(text.contains(word), "\(file.lastPathComponent) must not hold \(word)")
            }
        }
    }
}
