import XCTest
@testable import Cupmark

/// Explore (M4-T25, docs/04 F4): the rankings, the bean page and the method breakdown, with a fake reader in place of
/// `GET /rankings`, `GET /beans/{bean_id}/community` and `GET /beans/{bean_id}`. Every number is the server's: the
/// device shows the parts it got, in the server's order, and never counts raters, reorders or marks a place.
@MainActor
final class ExploreModelTests: XCTestCase {
    private let firstBean = "01JD00000000000000000000B1"
    private let secondBean = "01JD00000000000000000000B2"
    private let subscribed = Entitlement(state: .subscribed)
    private let trial = Entitlement(state: .trial)
    private let expired = Entitlement(state: .expired)
    private let free = Entitlement(state: .free)

    /// The fake reader: fixed answers, and every request it got.
    private actor FakeReader: ExploreReading {
        struct RankingCall: Equatable {
            let filter: APIClient.RankingFilter?
            let cursor: API.Cursor?
            let limit: Int?
        }

        private(set) var rankingCalls: [RankingCall] = []
        private(set) var beanCalls: [String] = []
        private(set) var communityCalls: [String] = []
        private(set) var topCalls: [Vocabulary.Method] = []
        private var pages: [Result<API.RankingPage, Error>]
        private let community: Result<API.Community, Error>
        private let beans: [String: API.Bean]
        private var top: [Vocabulary.Method: Result<API.TopRecipes, Error>]

        init(
            pages: [Result<API.RankingPage, Error>] = [],
            community: Result<API.Community, Error> = .failure(APIError.serviceUnavailable),
            beans: [String: API.Bean] = [:],
            top: [Vocabulary.Method: Result<API.TopRecipes, Error>] = [:]
        ) {
            self.pages = pages
            self.community = community
            self.beans = beans
            self.top = top
        }

        /// The next answer for `method` (the server is back after a failed read).
        func answerTop(_ answer: Result<API.TopRecipes, Error>, for method: Vocabulary.Method) {
            top[method] = answer
        }

        func getBeanTopRecipes(_ beanID: ResourceID, method: Vocabulary.Method) async throws -> API.TopRecipes {
            topCalls.append(method)
            guard let answer = top[method] else {
                return API.TopRecipes(status: .notEnoughRatings)
            }
            return try answer.get()
        }

        func listRankings(filter: APIClient.RankingFilter?, cursor: API.Cursor?, limit: Int?) async throws -> API.RankingPage {
            rankingCalls.append(RankingCall(filter: filter, cursor: cursor, limit: limit))
            guard !pages.isEmpty else {
                throw APIError.serviceUnavailable
            }
            return try pages.removeFirst().get()
        }

        func getBean(_ beanID: ResourceID) async throws -> API.Bean {
            beanCalls.append(beanID.rawValue)
            guard let bean = beans[beanID.rawValue] else {
                throw APIError.serviceUnavailable
            }
            return bean
        }

        func getBeanCommunity(_ beanID: ResourceID) async throws -> API.Community {
            communityCalls.append(beanID.rawValue)
            return try community.get()
        }
    }

    private func bean(_ id: String, name: String) -> API.Bean {
        API.Bean(
            beanId: id,
            vocabularyVersion: Vocabulary.version,
            verified: true,
            openFoodFactsMatch: true,
            openFoodFacts: API.OpenFoodFactsProduct(name: name, brand: nil),
            pickedAttributes: API.BeanAttributes(),
            operatorAttributes: API.BeanAttributes()
        )
    }

    private func page(_ items: [(String, Double)], next: API.Cursor? = nil) -> API.RankingPage {
        API.RankingPage(status: .ok, items: items.map { item in API.RankingItem(beanId: item.0, overall: item.1) }, nextCursor: next)
    }

    // MARK: - Rankings

    func testWithoutPaidAccessTheRankingsAreLockedAndNothingIsAsked() async {
        for entitlement in [free, expired, nil] as [Entitlement?] {
            let reader = FakeReader(pages: [.success(page([(firstBean, 4.2)]))])
            let model = ExploreRankingsModel(reader: reader, names: ExploreNames())
            await model.load(entitlement: entitlement)
            XCTAssertEqual(model.state, .locked)
            XCTAssertTrue(model.rows.isEmpty)
            let calls = await reader.rankingCalls
            XCTAssertTrue(calls.isEmpty, "no request without paid access")
        }
    }

    func testAForbiddenAnswerIsTheLockedState() async {
        let model = ExploreRankingsModel(reader: FakeReader(pages: [.failure(APIError.entitlementRequired)]), names: ExploreNames())
        await model.load(entitlement: subscribed)
        XCTAssertEqual(model.state, .locked)
    }

    func testTheRowsKeepTheServersOrderAndRanksAndNamesComeFromTheBeans() async {
        // The server's order is not the order of the means: the device must not sort it.
        let reader = FakeReader(
            pages: [.success(page([(firstBean, 3.9), (secondBean, 4.4)]))],
            beans: [firstBean: bean(firstBean, name: "Guji")]
        )
        let model = ExploreRankingsModel(reader: reader, names: ExploreNames())
        await model.load(entitlement: trial)
        XCTAssertEqual(model.state, .loaded)
        XCTAssertEqual(model.rows, [
            RankingRow(rank: 1, beanID: firstBean, overall: 3.9),
            RankingRow(rank: 2, beanID: secondBean, overall: 4.4),
        ])
        XCTAssertEqual(model.names.beans[firstBean]?.title, "Guji")
        XCTAssertNil(model.names.beans[secondBean], "a bean whose read failed has no name")
        let calls = await reader.rankingCalls
        XCTAssertEqual(calls, [FakeReader.RankingCall(filter: nil, cursor: nil, limit: ExploreRankingsModel.pageSize)])
    }

    func testShowMoreAppendsTheNextPageAndTheRanksGoOn() async {
        let reader = FakeReader(pages: [
            .success(page([(firstBean, 4.4)], next: "cursor-2")),
            .success(page([(secondBean, 4.1)])),
        ])
        let model = ExploreRankingsModel(reader: reader, names: ExploreNames())
        await model.load(entitlement: subscribed)
        XCTAssertEqual(model.nextCursor, "cursor-2")
        await model.loadMore()
        XCTAssertEqual(model.rows.map(\.rank), [1, 2])
        XCTAssertEqual(model.rows.map(\.beanID), [firstBean, secondBean])
        XCTAssertNil(model.nextCursor)
        let calls = await reader.rankingCalls
        XCTAssertEqual(calls.last?.cursor, "cursor-2")
    }

    func testAFacetWaitsForItsValueAndThenSendsOneFilter() async throws {
        let reader = FakeReader(pages: [.success(page([(firstBean, 4.0)]))])
        let model = ExploreRankingsModel(reader: reader, names: ExploreNames())
        model.facet = .process
        await model.load(entitlement: subscribed)
        XCTAssertEqual(model.state, .needsValue)
        var calls = await reader.rankingCalls
        XCTAssertTrue(calls.isEmpty, "nothing is asked before the value is picked")

        let washed = try XCTUnwrap(RankingFacetValues.processes.first)
        model.process = washed
        XCTAssertNotEqual(model.requestKey, "all")
        await model.load(entitlement: subscribed)
        calls = await reader.rankingCalls
        XCTAssertEqual(calls.map(\.filter), [.process(washed)])
        // Another facet's value is not sent along: one filter per request.
        model.origin = RankingFacetValues.origins.first
        XCTAssertEqual(model.filter, .process(washed))
    }

    func testTheOriginFacetOffersCountriesOnlyAndTheValuesComeFromTheVocabulary() {
        let origins = RankingFacetValues.origins
        XCTAssertFalse(origins.isEmpty)
        XCTAssertTrue(origins.allSatisfy { origin in origin.country == nil }, "a region ranks as its country")
        for left in [Vocabulary.Origin.blend, .other, .unknown] {
            XCTAssertFalse(origins.contains(left), "\(left) is not ranked")
        }
        XCTAssertFalse(RankingFacetValues.processes.contains(.other))
        XCTAssertFalse(RankingFacetValues.processes.contains(.unknown))
        XCTAssertEqual(RankingFacetValues.roastLevels, Vocabulary.RoastLevel.allCases)
        XCTAssertEqual(RankingFacetValues.methods, Vocabulary.Method.allCases)
        XCTAssertEqual(RankingFacetValues.priceBands, Vocabulary.PriceBand.allCases)
    }

    func testEmptyNotAvailableOfflineAndOffScaleAnswers() async {
        let empty = ExploreRankingsModel(reader: FakeReader(pages: [.success(page([]))]), names: ExploreNames())
        await empty.load(entitlement: subscribed)
        XCTAssertEqual(empty.state, .empty)

        let old = ExploreRankingsModel(reader: FakeReader(pages: [.success(API.RankingPage(status: .notAvailable, items: []))]), names: ExploreNames())
        await old.load(entitlement: subscribed)
        XCTAssertEqual(old.state, .notAvailable)

        let offline = ExploreRankingsModel(reader: FakeReader(pages: [.failure(APIError.serviceUnavailable)]), names: ExploreNames())
        await offline.load(entitlement: subscribed)
        XCTAssertEqual(offline.state, .failed)

        // 8.4 is on the old 1 to 10 scale: shown as a whole or not at all.
        let offScale = ExploreRankingsModel(reader: FakeReader(pages: [.success(page([(firstBean, 4.2), (secondBean, 8.4)]))]), names: ExploreNames())
        await offScale.load(entitlement: subscribed)
        XCTAssertEqual(offScale.state, .failed)
        XCTAssertTrue(offScale.rows.isEmpty)

        let noReader = ExploreRankingsModel(reader: nil, names: ExploreNames())
        await noReader.load(entitlement: subscribed)
        XCTAssertEqual(noReader.state, .failed)
    }

    // MARK: - Names, sparingly (the stage-wide throttle)

    /// Counts the reads of `GET /beans/{id}`: all, per bean, and the most in flight at once. Each read takes a moment,
    /// so reads that are started together overlap.
    private actor CountingReader: ExploreReading {
        private(set) var beanReads = 0
        private(set) var readsPerBean: [String: Int] = [:]
        private(set) var inFlight = 0
        private(set) var maximumInFlight = 0
        private var pages: [API.RankingPage]
        private let failing: Set<String>

        init(pages: [API.RankingPage], failing: Set<String>) {
            self.pages = pages
            self.failing = failing
        }

        func listRankings(filter: APIClient.RankingFilter?, cursor: API.Cursor?, limit: Int?) async throws -> API.RankingPage {
            guard !pages.isEmpty else {
                throw APIError.serviceUnavailable
            }
            return pages.removeFirst()
        }

        func getBean(_ beanID: ResourceID) async throws -> API.Bean {
            beanReads += 1
            readsPerBean[beanID.rawValue, default: 0] += 1
            inFlight += 1
            maximumInFlight = max(maximumInFlight, inFlight)
            try? await Task.sleep(for: .milliseconds(5))
            inFlight -= 1
            if failing.contains(beanID.rawValue) {
                throw APIError.serviceUnavailable
            }
            return API.Bean(
                beanId: beanID.rawValue, vocabularyVersion: Vocabulary.version, verified: true, openFoodFactsMatch: true,
                openFoodFacts: API.OpenFoodFactsProduct(name: "Bean " + beanID.rawValue.suffix(4), brand: nil),
                pickedAttributes: API.BeanAttributes(), operatorAttributes: API.BeanAttributes()
            )
        }

        func getBeanCommunity(_ beanID: ResourceID) async throws -> API.Community {
            throw APIError.serviceUnavailable
        }

        func getBeanTopRecipes(_ beanID: ResourceID, method: Vocabulary.Method) async throws -> API.TopRecipes {
            throw APIError.serviceUnavailable
        }
    }

    private func beanIDs(_ range: Range<Int>) -> [String] {
        range.map { number in String(format: "01JD%022d", number) }
    }

    private func fullPage(_ ids: [String], next: API.Cursor?) -> API.RankingPage {
        API.RankingPage(status: .ok, items: ids.map { id in API.RankingItem(beanId: id, overall: 4.0) }, nextCursor: next)
    }

    func testNamesAreReadAtMostTwoAtATimeOncePerSessionAndNeverForTheShelfsCoffees() async {
        let first = beanIDs(0..<20)
        let second = beanIDs(20..<40)
        let third = beanIDs(40..<60)
        let failing: Set<String> = [first[5], first[6], first[7]]
        let reader = CountingReader(
            pages: [fullPage(first, next: "2"), fullPage(second, next: "3"), fullPage(third, next: nil), fullPage(first, next: "2")],
            failing: failing
        )
        let names = ExploreNames(owned: [ExploreCoffee(beanID: first[0], title: "Mine"), ExploreCoffee(beanID: first[1], title: "Also mine")])
        let model = ExploreRankingsModel(reader: reader, names: names)

        await model.load(entitlement: subscribed)
        var reads = await reader.beanReads
        XCTAssertEqual(reads, 18, "one read per bean of the page, none for the two on the shelf")
        let vocabulary = try? VocabularyStore.load(from: Bundle(for: AppBundleToken.self))
        if let vocabulary {
            XCTAssertEqual(names.title(of: first[0], vocabulary: vocabulary, language: .en), "Mine")
            XCTAssertNil(names.title(of: first[5], vocabulary: vocabulary, language: .en), "a failed read has no name ('Coffee')")
        }

        // The next page: its 20 beans, and the 3 failed ones once more.
        await model.loadMore()
        reads = await reader.beanReads
        XCTAssertEqual(reads, 18 + 20 + 3)

        // The page after: its own beans only; the failed ones are not tried a third time.
        await model.loadMore()
        reads = await reader.beanReads
        XCTAssertEqual(reads, 18 + 20 + 3 + 20)

        // Reading the first page again (another facet and back) reads no name again.
        await model.load(entitlement: subscribed)
        reads = await reader.beanReads
        XCTAssertEqual(reads, 18 + 20 + 3 + 20)

        let most = await reader.maximumInFlight
        XCTAssertLessThanOrEqual(most, ExploreNames.maximumInFlight)
        XCTAssertEqual(ExploreNames.maximumInFlight, 2)
        let perBean = await reader.readsPerBean
        XCTAssertEqual(perBean[first[5]], 2, "a failed name is tried once more, with the next page, then not again")
        XCTAssertEqual(perBean.values.filter { count in count > 1 }.count, failing.count)
    }

    func testTheBeanPageReadsNoNameTheShelfOrTheSessionHas() async {
        let reader = CountingReader(pages: [], failing: [])
        let owned = beanIDs(0..<1)[0]
        let names = ExploreNames(owned: [ExploreCoffee(beanID: owned, title: "Mine")])
        await ExploreBeanModel(beanID: owned, reader: reader, names: names).load(entitlement: subscribed)
        var reads = await reader.beanReads
        XCTAssertEqual(reads, 0, "a coffee of the shelf needs no read")

        let other = beanIDs(1..<2)[0]
        await ExploreBeanModel(beanID: other, reader: reader, names: names).load(entitlement: subscribed)
        await ExploreBeanModel(beanID: other, reader: reader, names: names).load(entitlement: subscribed)
        reads = await reader.beanReads
        XCTAssertEqual(reads, 1, "a name read once is kept for the session")
    }

    // MARK: - The bean page

    private func criteria(spread: Double = 0.4) -> API.CommunityCriteria {
        let stats = { (mean: Double) in API.CriterionStats(mean: mean, spread: spread) }
        return API.CommunityCriteria(
            aroma: stats(3.5), flavour: stats(3.6), aftertaste: stats(3.4), acidity: stats(3.8),
            body: stats(3.6), sweetness: stats(3.7), balance: stats(3.8), overall: stats(3.7)
        )
    }

    private func fullBody(raters: Int = 12) -> API.Community {
        API.Community(
            status: .ok, verified: false, overall: 3.7, raters: raters, criteria: criteria(),
            buyAgainShare: 0.62,
            intensities: API.CommunityIntensities(body: API.IntensityShares(low: 0.2, medium: 0.5, high: 0.3)),
            flavourNotes: Array(Vocabulary.FlavourNote.allCases.prefix(3)),
            methods: [API.MethodOverall(method: .v60, overall: 3.9), API.MethodOverall(method: .espresso, overall: 4.1)]
        )
    }

    private func numbers(_ state: BeanPageState) -> BeanPageNumbers? {
        if case .numbers(let numbers) = state {
            return numbers
        }
        return nil
    }

    func testAnEntitledUserSeesEveryPartTheServerSentAsSent() throws {
        for entitlement in [subscribed, trial] {
            let shown = try XCTUnwrap(numbers(BeanPageState.state(from: fullBody(), entitlement: entitlement)))
            XCTAssertFalse(shown.isOverallOnly)
            XCTAssertEqual(shown.raters, 12, "the raters are the server's")
            XCTAssertEqual(shown.overall, 3.7)
            XCTAssertEqual(shown.verified, false)
            XCTAssertEqual(shown.criteria.map(\.criterion), Vocabulary.Criterion.allCases)
            XCTAssertEqual(shown.criteria.first?.spread, 0.4)
            XCTAssertEqual(shown.flavourNotes, Array(Vocabulary.FlavourNote.allCases.prefix(3)))
            XCTAssertEqual(shown.buyAgainShare, 0.62)
            XCTAssertEqual(shown.intensities.map(\.dimension), [.body], "only the dimension the server returned")
            XCTAssertEqual(shown.intensities.first?.shares[.medium], 0.5)
            // The method breakdown in the server's order, never re-sorted by the device.
            XCTAssertEqual(shown.methods?.map(\.method), [.v60, .espresso])
        }
    }

    func testAPartTheServerWithheldIsAbsent() throws {
        let body = API.Community(status: .ok, verified: true, overall: 3.7, raters: CommunityState.minimumRaters, criteria: criteria())
        let shown = try XCTUnwrap(numbers(BeanPageState.state(from: body, entitlement: subscribed)))
        XCTAssertEqual(shown.raters, CommunityState.minimumRaters)
        XCTAssertNil(shown.flavourNotes)
        XCTAssertNil(shown.buyAgainShare)
        XCTAssertTrue(shown.intensities.isEmpty)
        XCTAssertNil(shown.methods)
        XCTAssertEqual(shown.criteria.count, Vocabulary.Criterion.allCases.count)
    }

    func testAFreeOrExpiredUserSeesTheOverallOnlyEvenIfTheBodyHeldMore() throws {
        for entitlement in [free, expired, nil] as [Entitlement?] {
            let shown = try XCTUnwrap(numbers(BeanPageState.state(from: fullBody(), entitlement: entitlement)))
            XCTAssertTrue(shown.isOverallOnly)
            XCTAssertEqual(shown.overall, 3.7)
            XCTAssertEqual(shown.raters, 12)
            XCTAssertTrue(shown.criteria.isEmpty)
            XCTAssertNil(shown.flavourNotes)
            XCTAssertNil(shown.buyAgainShare)
            XCTAssertNil(shown.methods)
        }
        let giveToGet = API.Community(status: .overallOnly, verified: true, overall: 3.7, raters: 12)
        XCTAssertEqual(numbers(BeanPageState.state(from: giveToGet, entitlement: free))?.isOverallOnly, true)
    }

    func testBelowTheMinimumOfRatersShowsNoNumberAndTheMinimumDoes() {
        XCTAssertEqual(BeanPageState.state(from: fullBody(raters: CommunityState.minimumRaters - 1), entitlement: subscribed), .notEnoughRatings)
        XCTAssertNotNil(numbers(BeanPageState.state(from: fullBody(raters: CommunityState.minimumRaters), entitlement: subscribed)))
        XCTAssertNotNil(numbers(BeanPageState.state(from: fullBody(raters: CommunityState.minimumRaters + 1), entitlement: subscribed)))
        // Give-to-get overall only: the same threshold.
        XCTAssertEqual(BeanPageState.state(from: API.Community(status: .overallOnly, verified: true, overall: 3.7, raters: CommunityState.minimumRaters - 1), entitlement: free), .notEnoughRatings)
        XCTAssertEqual(numbers(BeanPageState.state(from: API.Community(status: .overallOnly, verified: true, overall: 3.7, raters: CommunityState.minimumRaters), entitlement: free))?.isOverallOnly, true)
        XCTAssertEqual(BeanPageState.state(from: API.Community(status: .notEnoughRatings), entitlement: subscribed), .notEnoughRatings)
        XCTAssertEqual(BeanPageState.state(from: API.Community(status: .notAvailable), entitlement: subscribed), .notAvailable)
    }

    func testABodyOffItsBoundsShowsNothing() {
        let wideSpread = API.Community(status: .ok, verified: true, overall: 3.7, raters: 12, criteria: criteria(spread: 2.5))
        XCTAssertEqual(BeanPageState.state(from: wideSpread, entitlement: subscribed), .failed)
        var offScale = fullBody()
        offScale.overall = 8.4
        XCTAssertEqual(BeanPageState.state(from: offScale, entitlement: subscribed), .failed)
        var badShare = fullBody()
        badShare.buyAgainShare = 1.4
        XCTAssertEqual(BeanPageState.state(from: badShare, entitlement: subscribed), .failed)
        var badMethod = fullBody()
        badMethod.methods = [API.MethodOverall(method: .v60, overall: 9.0)]
        XCTAssertEqual(BeanPageState.state(from: badMethod, entitlement: subscribed), .failed)
    }

    func testTheBeanPageReadsTheCommunityAndTheName() async {
        let reader = FakeReader(community: .success(fullBody()), beans: [firstBean: bean(firstBean, name: "Guji")])
        let model = ExploreBeanModel(beanID: firstBean, reader: reader, names: ExploreNames())
        await model.load(entitlement: subscribed)
        XCTAssertEqual(numbers(model.state)?.raters, 12)
        XCTAssertEqual(model.names.beans[firstBean]?.title, "Guji")
        let communityCalls = await reader.communityCalls
        XCTAssertEqual(communityCalls, [firstBean])
    }

    func testTheBeanPageIsLockedOn403AndFailedOffline() async {
        let locked = ExploreBeanModel(beanID: firstBean, reader: FakeReader(community: .failure(APIError.entitlementRequired)), names: ExploreNames())
        await locked.load(entitlement: free)
        XCTAssertEqual(locked.state, .locked)

        let offline = ExploreBeanModel(beanID: firstBean, reader: FakeReader(community: .failure(APIError.serviceUnavailable)), names: ExploreNames())
        await offline.load(entitlement: subscribed)
        XCTAssertEqual(offline.state, .failed)

        let badID = ExploreBeanModel(beanID: "not an id", reader: FakeReader(community: .success(fullBody())), names: ExploreNames())
        await badID.load(entitlement: subscribed)
        XCTAssertEqual(badID.state, .failed)
    }

    // MARK: - The recipe section (M4-T26)

    /// A reference set with ranges for v60 only: espresso, like cold brew, has none here.
    private func references() -> ReferenceRecipeSet {
        let spread = { (low: Double, high: Double) in ReferenceSpread(p10: low, median: (low + high) / 2, p90: high) }
        let v60 = ReferenceRange(
            recipes: 72, doseG: spread(13, 30), waterG: spread(200, 500), ratioWaterPerDose: spread(15, 16.7),
            waterTempC: spread(88, 96), brewTimeS: nil, grindNormalised: spread(4.5, 7)
        )
        return ReferenceRecipeSet(recipes: [], ranges: [.v60: v60], skippedRecipes: 0)
    }

    func testThePageReadsTheTopRecipesOfTheBestMethodAndShowsBothSourcesApart() async throws {
        let top = API.TopRecipes(status: .ok, ratio: API.RatioRange(low: 150, high: 160), brewTimeS: API.BrewTimeRange(high: 210))
        let reader = FakeReader(community: .success(fullBody()), top: [.v60: .success(top)])
        let model = ExploreBeanModel(beanID: firstBean, reader: reader, names: ExploreNames(), references: references())
        await model.load(entitlement: subscribed)
        XCTAssertEqual(model.recipeMethods, [.v60, .espresso], "the breakdown's methods, in the server's order")
        XCTAssertEqual(model.recipeMethod, .v60, "the best method first")
        let display = try XCTUnwrap(model.recipeDisplay)
        XCTAssertEqual(display.parameters.map(\.parameter), [.ratio, .temperature, .grind, .time])
        let ratio = display.parameters[0]
        XCTAssertEqual(ratio.community, RecipeRange(low: 15, high: 16), "the community's tenths, as sent")
        XCTAssertEqual(ratio.reference, RecipeRange(low: 15, high: 16.7), "the reference's p10 to p90, its own row")
        XCTAssertNil(display.parameters[1].community)
        XCTAssertEqual(display.parameters[3].community, RecipeRange(low: nil, high: 210))
        XCTAssertNil(display.parameters[3].reference, "the reference has no time for this method")
        let calls = await reader.topCalls
        XCTAssertEqual(calls, [.v60], "one read for the picked method")
    }

    func testPickingAMethodReadsItOnceAndAMethodWithoutRangesShowsNothing() async throws {
        let reader = FakeReader(community: .success(fullBody()))
        let model = ExploreBeanModel(beanID: firstBean, reader: reader, names: ExploreNames(), references: references())
        await model.load(entitlement: subscribed)
        model.pickRecipeMethod(.espresso)
        await model.loadRecipes()
        await model.loadRecipes()
        XCTAssertEqual(model.recipeMethod, .espresso)
        let display = try XCTUnwrap(model.recipeDisplay)
        XCTAssertTrue(display.isEmpty, "no community number and no reference: no range")
        model.pickRecipeMethod(.coldBrew)
        XCTAssertEqual(model.recipeMethod, .espresso, "a method the breakdown does not offer is not picked")
        let calls = await reader.topCalls
        XCTAssertEqual(calls, [.v60, .espresso])
    }

    func testAFailedReadKeepsTheReferenceAndIsReadAgain() async throws {
        let reader = FakeReader(community: .success(fullBody()), top: [.v60: .failure(APIError.serviceUnavailable)])
        let model = ExploreBeanModel(beanID: firstBean, reader: reader, names: ExploreNames(), references: references())
        await model.load(entitlement: subscribed)
        XCTAssertEqual(model.recipeRead, .failed)
        let display = try XCTUnwrap(model.recipeDisplay)
        XCTAssertNil(display.parameters.first?.community)
        XCTAssertEqual(display.parameters.first?.reference, RecipeRange(low: 15, high: 16.7))
        await model.loadRecipes()
        let calls = await reader.topCalls
        XCTAssertEqual(calls, [.v60, .v60])
    }

    func testAFailedReadSaysItCouldNotLoadAndTryAgainReadsAgain() async throws {
        let reader = FakeReader(community: .success(fullBody()), top: [.v60: .failure(APIError.serviceUnavailable)])
        let model = ExploreBeanModel(beanID: firstBean, reader: reader, names: ExploreNames(), references: references())
        await model.load(entitlement: subscribed)
        XCTAssertTrue(model.recipeReadFailed, "a failed read is said, not shown as too few ratings")
        let before = model.recipeReadKey
        model.retryRecipes()
        XCTAssertNotEqual(model.recipeReadKey, before, "Try Again starts a new read task")
        XCTAssertEqual(model.recipeReadKey.method, .v60, "for the same method")
        let top = API.TopRecipes(status: .ok, ratio: API.RatioRange(low: 150, high: 160))
        await reader.answerTop(.success(top), for: .v60)
        await model.loadRecipes()
        XCTAssertFalse(model.recipeReadFailed)
        XCTAssertEqual(try XCTUnwrap(model.recipeDisplay).parameters.first?.community, RecipeRange(low: 15, high: 16))
        let after = model.recipeReadKey
        model.retryRecipes()
        XCTAssertEqual(model.recipeReadKey, after, "no Try Again after a good answer")
        let calls = await reader.topCalls
        XCTAssertEqual(calls, [.v60, .v60])
    }

    func testTooFewRatingsIsNotAFailedRead() async {
        let reader = FakeReader(community: .success(fullBody()))
        let model = ExploreBeanModel(beanID: firstBean, reader: reader, names: ExploreNames(), references: references())
        await model.load(entitlement: subscribed)
        XCTAssertFalse(model.recipeReadFailed, "a 200 with not enough ratings is an answer")
    }

    func testAForbiddenTopRecipesReadShowsNoRangeAtAll() async {
        let reader = FakeReader(community: .success(fullBody()), top: [.v60: .failure(APIError.entitlementRequired)])
        let model = ExploreBeanModel(beanID: firstBean, reader: reader, names: ExploreNames(), references: references())
        await model.load(entitlement: subscribed)
        XCTAssertEqual(model.recipeRead, .locked)
        XCTAssertNil(model.recipeDisplay, "no reference either: the server says there is no paid access")
    }

    func testAFreeOrExpiredUserGetsNoRecipeSectionAndNoRead() async {
        for entitlement in [free, expired, nil] as [Entitlement?] {
            let reader = FakeReader(community: .success(fullBody()))
            let model = ExploreBeanModel(beanID: firstBean, reader: reader, names: ExploreNames(), references: references())
            await model.load(entitlement: entitlement)
            XCTAssertTrue(model.recipeMethods.isEmpty)
            XCTAssertNil(model.recipeMethod)
            XCTAssertNil(model.recipeDisplay, "a free user sees no reference range here")
            let calls = await reader.topCalls
            XCTAssertTrue(calls.isEmpty, "no request without paid access")
        }
    }

    // MARK: - The coffees of the shelf and the texts

    func testTheCoffeesComeFromTheShelfOncePerBeanAndExploreWritesNothing() throws {
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        let vocabulary = try VocabularyStore.load(from: Bundle(for: AppBundleToken.self))
        let coffees = ExploreCoffee.list(from: store, vocabulary: vocabulary, language: .en)
        XCTAssertEqual(coffees.map(\.beanID), [StoreFixtures.beanID])
        XCTAssertEqual(coffees.first?.title, "Bohne")
        XCTAssertEqual(entry.bean?.serverID, StoreFixtures.beanID)
        XCTAssertFalse(store.context.hasChanges)
    }

    func testTheOriginPickListIsSplitAToZ() throws {
        let vocabulary = try VocabularyStore.load(from: Bundle(for: AppBundleToken.self))
        let sections = PickListSections.alphabetical(RankingFacetValues.origins, locale: Locale(identifier: "en")) { origin in
            VocabularyLabels.label(for: origin, in: vocabulary, language: .en)
        }
        let items = sections.flatMap { section in section.rows.map(\.item) }
        XCTAssertEqual(Set(items), Set(RankingFacetValues.origins))
        XCTAssertEqual(items.count, RankingFacetValues.origins.count)
    }

    func testTheRankRowIsSpokenWithTheScale() {
        let english = Bundle(for: AppBundleToken.self).path(forResource: "en", ofType: "lproj").flatMap(Bundle.init(path:)) ?? .main
        let overall = AccessibilityValue.ofScale("4.2", maximum: Vocabulary.Ranges.scale.maximum, locale: Locale(identifier: "en"), bundle: english)
        XCTAssertEqual(L10n.exploreRankSpoken("1", "Ethiopia Guji", overall, bundle: english), "Rank 1, Ethiopia Guji, overall 4.2 of 5")
    }
}
