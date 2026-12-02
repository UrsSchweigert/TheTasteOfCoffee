import XCTest
@testable import Cupmark

/// The community numbers next to the user's own (M4-T23, ADR 0046): what each answer of
/// `GET /beans/{bean_id}/community` lets a screen show, the row model that carries it, the
/// session cache, and the marker rule of the rating sliders. Every number in these tests is a
/// number the server's body holds; the app computes none.
@MainActor
final class CommunityNumbersTests: XCTestCase {
    private let beanID = "01JD00000000000000000000B1"

    // MARK: - Bodies

    private func criteria(overall: Double = 7.4) -> API.CommunityCriteria {
        let stats = { (mean: Double) in API.CriterionStats(mean: mean, spread: 1.0) }
        return API.CommunityCriteria(
            aroma: stats(7.0), flavour: stats(7.2), aftertaste: stats(6.8), acidity: stats(7.6),
            body: stats(7.1), sweetness: stats(7.3), balance: stats(7.5), overall: stats(overall)
        )
    }

    private func okBody(raters: Int = 12) -> API.Community {
        API.Community(status: .ok, verified: true, overall: 7.4, raters: raters, criteria: criteria())
    }

    private let entitled = Entitlement(state: .subscribed)
    private let trial = Entitlement(state: .trial)

    // MARK: - The state of an answer

    func testAnEntitledUserSeesEveryCriterionTheServerReturned() throws {
        for entitlement in [entitled, trial] {
            let state = CommunityState.state(from: okBody(), entitlement: entitlement)
            XCTAssertEqual(Set(state.values.keys), Set(Vocabulary.Criterion.allCases))
            XCTAssertEqual(state.values[.overall], CommunityValue(mean: 7.4, raters: 12))
            XCTAssertEqual(state.values[.aroma], CommunityValue(mean: 7.0, raters: 12))
        }
    }

    func testAFreeUserSeesTheOverallOnlyEvenIfABodyHeldMore() {
        for entitlement: Entitlement? in [.free, Entitlement(state: .expired), nil] {
            let state = CommunityState.state(from: okBody(), entitlement: entitlement)
            XCTAssertEqual(state.values, [.overall: CommunityValue(mean: 7.4, raters: 12)])
        }
    }

    func testTheGiveToGetAnswerShowsTheOverallForAFreeAndForAnEntitledUser() {
        let body = API.Community(status: .overallOnly, verified: true, overall: 7.4, raters: 12)
        for entitlement: Entitlement? in [.free, entitled] {
            XCTAssertEqual(
                CommunityState.state(from: body, entitlement: entitlement),
                .numbers(CommunityNumbers(values: [.overall: CommunityValue(mean: 7.4, raters: 12)], verified: true))
            )
        }
    }

    func testAWithheldPartIsSimplyAbsent() {
        // Withheld criteria: the body has no criteria object, only the overall.
        let withoutCriteria = API.Community(status: .ok, verified: false, overall: 6.5, raters: 9)
        XCTAssertEqual(CommunityState.state(from: withoutCriteria, entitlement: entitled).values, [.overall: CommunityValue(mean: 6.5, raters: 9)])
        // Nothing usable: no rater count, or no mean at all.
        XCTAssertEqual(CommunityState.state(from: API.Community(status: .ok, overall: 7, criteria: criteria()), entitlement: entitled), .hidden)
        XCTAssertEqual(CommunityState.state(from: API.Community(status: .ok, raters: 8), entitlement: entitled), .hidden)
    }

    func testABeanUnderFiveRatersSaysNotEnoughRatingsAndNeverShowsANumber() {
        XCTAssertEqual(CommunityState.state(from: API.Community(status: .notEnoughRatings), entitlement: entitled), .notEnoughRatings)
        // A body that says 4 raters with numbers breaks invariant 4: the app shows none of them.
        for entitlement: Entitlement? in [entitled, .free] {
            let state = CommunityState.state(from: okBody(raters: 4), entitlement: entitlement)
            XCTAssertEqual(state, .notEnoughRatings)
            XCTAssertTrue(state.values.isEmpty)
        }
        XCTAssertEqual(CommunityState.state(from: okBody(raters: 5), entitlement: entitled).values[.overall]?.raters, 5)
    }

    func testStaleNumbersAndAMeanOffTheScaleShowNothing() {
        XCTAssertEqual(CommunityState.state(from: API.Community(status: .notAvailable), entitlement: entitled), .hidden)
        let offScale = API.Community(status: .overallOnly, overall: 11, raters: 12)
        XCTAssertEqual(CommunityState.state(from: offScale, entitlement: entitled), .hidden)
    }

    func testAForbiddenReadIsTheLockedStateAndEveryOtherFailureShowsNothing() {
        XCTAssertEqual(CommunityState.state(from: APIError.entitlementRequired), .locked)
        let failures: [Error] = [
            APIError.notFound, APIError.unauthorized, APIError.serviceUnavailable, APIError.server(status: 500),
            APIError.transport(.notConnectedToInternet), APIError.undecodable, CancellationError()
        ]
        for error in failures {
            XCTAssertEqual(CommunityState.state(from: error), .hidden)
        }
    }

    // MARK: - The row model

    private func averages() -> CoffeeAverages {
        CoffeeAverages(
            ratedBrews: 3,
            rows: [
                CoffeeAverageRow(criterion: .aroma, mean: 7.5, scoredBrews: 3, community: nil),
                CoffeeAverageRow(criterion: .overall, mean: 8, scoredBrews: 3, community: nil)
            ],
            methods: []
        )
    }

    func testTheRowsHaveNoCommunityValueWhileNothingIsSet() {
        let plain = averages()
        XCTAssertEqual(plain.withCommunity([:]), plain)
        XCTAssertTrue(plain.withCommunity(CommunityState.hidden.values).rows.allSatisfy { $0.community == nil })
        XCTAssertTrue(plain.withCommunity(CommunityState.locked.values).rows.allSatisfy { $0.community == nil })
        XCTAssertTrue(plain.withCommunity(CommunityState.notEnoughRatings.values).rows.allSatisfy { $0.community == nil })
    }

    func testAnEntitledReadFillsEveryRowItHasAndAFreeReadTheOverallRowOnly() {
        let full = CommunityState.state(from: okBody(), entitlement: entitled)
        let rows = averages().withCommunity(full.values).rows
        XCTAssertEqual(rows.map(\.community), [CommunityValue(mean: 7.0, raters: 12), CommunityValue(mean: 7.4, raters: 12)])
        XCTAssertEqual(rows.map(\.mean), [7.5, 8], "the user's own values are untouched")

        let free = CommunityState.state(from: okBody(), entitlement: .free)
        XCTAssertEqual(averages().withCommunity(free.values).rows.map(\.community), [nil, CommunityValue(mean: 7.4, raters: 12)])
    }

    func testTheMethodBreakdownKeepsTheUsersOwnNumbersOnly() {
        let method = CoffeeMethodAverages(method: Vocabulary.Method.allCases[0], ratedBrews: 3, rows: averages().rows)
        let withMethod = CoffeeAverages(ratedBrews: 3, rows: averages().rows, methods: [method])
        let merged = withMethod.withCommunity([.overall: CommunityValue(mean: 7.4, raters: 12)])
        XCTAssertEqual(merged.methods, [method])
    }

    // MARK: - Spoken text

    private func bundle(_ language: VocabularyLanguage) throws -> Bundle {
        let appBundle = Bundle(for: AppBundleToken.self)
        let path = try XCTUnwrap(appBundle.path(forResource: language.rawValue, ofType: "lproj"))
        return try XCTUnwrap(Bundle(path: path))
    }

    func testTheCommunityValueReadsWithItsOwnVoiceOverText() throws {
        let value = CommunityValue(mean: 7.4, raters: 12)
        XCTAssertEqual(
            CommunitySpoken.text(value, locale: Locale(identifier: "en_US"), bundle: try bundle(.en)),
            "Community average 7.4 of 10, from 12 raters"
        )
        XCTAssertEqual(
            CommunitySpoken.text(value, locale: Locale(identifier: "de_DE"), bundle: try bundle(.de)),
            "Community-Durchschnitt 7,4 von 10, bei 12 Bewertenden"
        )
    }

    // MARK: - The loader and its session cache

    private actor FakeReader: CommunityReading {
        private(set) var calls: [String] = []
        private var answers: [Result<API.Community, Error>]

        init(_ answers: [Result<API.Community, Error>]) {
            self.answers = answers
        }

        func getBeanCommunity(_ beanID: ResourceID) async throws -> API.Community {
            calls.append(beanID.rawValue)
            let answer = answers.count > 1 ? answers.removeFirst() : (answers.first ?? .failure(APIError.serviceUnavailable))
            return try answer.get()
        }
    }

    func testASuccessfulReadIsKeptForTheSessionAndAskedOnce() async throws {
        let reader = FakeReader([.success(okBody())])
        let loader = CommunityLoader(reader: reader)
        let first = await loader.state(forBean: beanID, entitlement: entitled)
        let second = await loader.state(forBean: beanID, entitlement: entitled)
        XCTAssertEqual(first, second)
        XCTAssertEqual(first.values[.overall]?.raters, 12)
        let calls = await reader.calls
        XCTAssertEqual(calls, [beanID])
    }

    func testAFailedOrForbiddenReadIsNotKeptAndTheNextOneAsksAgain() async {
        let reader = FakeReader([.failure(APIError.transport(.notConnectedToInternet)), .failure(APIError.entitlementRequired), .success(okBody())])
        let loader = CommunityLoader(reader: reader)
        let offline = await loader.state(forBean: beanID, entitlement: entitled)
        let forbidden = await loader.state(forBean: beanID, entitlement: entitled)
        let back = await loader.state(forBean: beanID, entitlement: entitled)
        XCTAssertEqual(offline, .hidden)
        XCTAssertEqual(forbidden, .locked)
        XCTAssertEqual(back.values[.overall]?.mean, 7.4)
        let calls = await reader.calls
        XCTAssertEqual(calls.count, 3)
    }

    func testABoughtSubscriptionReadsAgainInsteadOfShowingTheFreeUsersAnswer() async {
        let overall = API.Community(status: .overallOnly, verified: true, overall: 7.4, raters: 12)
        let reader = FakeReader([.success(overall), .success(okBody())])
        let loader = CommunityLoader(reader: reader)
        let free = await loader.state(forBean: beanID, entitlement: .free)
        let paid = await loader.state(forBean: beanID, entitlement: entitled)
        XCTAssertEqual(free.values.count, 1)
        XCTAssertEqual(paid.values.count, Vocabulary.Criterion.allCases.count)
    }

    func testABeanWithoutAServerIdOrWithABadOneIsNeverAsked() async {
        let reader = FakeReader([.success(okBody())])
        let loader = CommunityLoader(reader: reader)
        let none = await loader.state(forBean: nil, entitlement: entitled)
        let bad = await loader.state(forBean: "not an id", entitlement: entitled)
        XCTAssertEqual(none, .hidden)
        XCTAssertEqual(bad, .hidden)
        let calls = await reader.calls
        XCTAssertTrue(calls.isEmpty)
    }

    func testSigningOutDropsTheLoaderAndItsSessionCache() throws {
        struct NoTokens: TokenProvider {
            func currentAccessToken() async throws -> String { "token" }
            func refresh() async throws {}
        }
        let client = APIClient(
            baseURL: try XCTUnwrap(URL(string: "https://api.cupmark.test")),
            tokenProvider: NoTokens(),
            session: URLSession(configuration: .ephemeral),
            imageCache: nil
        )
        let cache = CommunityLoaderCache()
        let account = AccountID(subject: "community-test")
        let first = cache.loader(for: account, client: client)
        XCTAssertTrue(cache.loader(for: account, client: client) === first, "the same account keeps its loader")
        cache.reset()
        XCTAssertFalse(cache.hasLoader)
        XCTAssertFalse(cache.loader(for: account, client: client) === first, "a new sign-in starts with an empty cache")
    }

    func testTheModelIsHiddenWithoutALoaderAndAfterAFailedRead() async {
        let model = CommunityModel()
        await model.load(bean: beanID, loader: nil, provider: FixedEntitlementProvider(entitled))
        XCTAssertEqual(model.state, .hidden)
        let loader = CommunityLoader(reader: FakeReader([.failure(APIError.serviceUnavailable)]))
        await model.load(bean: beanID, loader: loader, provider: FixedEntitlementProvider(entitled))
        XCTAssertEqual(model.state, .hidden)
    }

    func testTheModelAsksWithTheEntitlementOfTheProvider() async {
        let loader = CommunityLoader(reader: FakeReader([.success(okBody())]))
        let model = CommunityModel()
        await model.load(bean: beanID, loader: loader, provider: FixedEntitlementProvider(.free))
        XCTAssertEqual(Set(model.state.values.keys), [.overall], "a free user's device narrows the answer to the overall")
        await model.load(bean: beanID, loader: loader, provider: nil)
        XCTAssertEqual(Set(model.state.values.keys), [.overall], "no provider is treated as free")
    }

    func testNothingCommunityIsWrittenToTheDefaults() async {
        let before = UserDefaults.standard.dictionaryRepresentation().keys.sorted()
        let loader = CommunityLoader(reader: FakeReader([.success(okBody())]))
        _ = await loader.state(forBean: beanID, entitlement: entitled)
        XCTAssertEqual(UserDefaults.standard.dictionaryRepresentation().keys.sorted(), before)
    }

    // MARK: - The rating sliders

    func testTheSecondMarkerAppearsOnlyAfterTheSliderIsSetAndOnlyForTheCriteriaTheServerReturned() throws {
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        let brew = try StoredBrew(try StoreFixtures.brewInput(brewedAt: "2026-11-25T08:00:00.000Z", rated: false))
        try store.addBrew(brew, shelfEntry: entry)
        let model = RatingFormModel(brew: brew.localID, store: store)

        // A free user's answer holds the overall only.
        model.setCommunityValues(CommunityState.state(from: okBody(), entitlement: .free).values)
        XCTAssertNil(model.markers(for: .overall), "hidden until the user set the slider")
        model.beginSliding(.overall)
        model.beginSliding(.aroma)
        XCTAssertEqual(model.markers(for: .overall)?.community, CommunityValue(mean: 7.4, raters: 12))
        XCTAssertNil(model.markers(for: .aroma), "no value for a criterion the server withheld")

        // Not enough ratings: no marker at all.
        model.setCommunityValues(CommunityState.notEnoughRatings.values)
        XCTAssertNil(model.markers(for: .overall))
    }
}
