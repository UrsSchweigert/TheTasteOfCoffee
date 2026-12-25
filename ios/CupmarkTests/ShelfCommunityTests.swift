import XCTest
@testable import Cupmark

/// The community tags under the shelf's bags: which tag each server status gives, what is read and when, and the panel's
/// full read. The numbers are the server's; the app never counts or decides a threshold.
@MainActor
final class ShelfCommunityTests: XCTestCase {
    private let first = "01JD00000000000000000000B1"
    private let second = "01JD00000000000000000000B2"
    private let third = "01JD00000000000000000000B3"

    private func item(_ bean: String, _ status: API.ShelfCommunityStatus, overall: Double? = nil, raters: Int? = nil, share: Double? = nil, notes: [Vocabulary.FlavourNote]? = nil) -> API.ShelfCommunityItem {
        API.ShelfCommunityItem(beanId: bean, status: status, verified: overall == nil ? nil : true, overall: overall, raters: raters, buyAgainShare: share, flavourNotes: notes)
    }

    private actor FakeShelfReader: ShelfCommunityReading {
        private(set) var calls = 0
        private var answers: [Result<API.ShelfCommunity, Error>]

        init(_ answers: [Result<API.ShelfCommunity, Error>]) {
            self.answers = answers
        }

        func getShelfCommunity() async throws -> API.ShelfCommunity {
            calls += 1
            guard !answers.isEmpty else {
                throw APIError.serviceUnavailable
            }
            return try answers.count == 1 ? answers[0].get() : answers.removeFirst().get()
        }
    }

    // MARK: - The tag of each status

    func testEachStatusGivesItsTag() {
        let ok = ShelfCommunityTag.tag(from: item(first, .ok, overall: 4.2, raters: 23, share: 0.64, notes: Array(Vocabulary.FlavourNote.allCases.prefix(2))), paid: true)
        guard case .numbers(let numbers)? = ok else {
            return XCTFail("ok gives numbers")
        }
        XCTAssertEqual(numbers.overall, 4.2)
        XCTAssertEqual(numbers.raters, 23)
        XCTAssertTrue(numbers.isFull)
        XCTAssertEqual(numbers.buyAgainShare, 0.64)
        XCTAssertEqual(numbers.flavourNotes, Array(Vocabulary.FlavourNote.allCases.prefix(2)))

        let overallOnly = ShelfCommunityTag.tag(from: item(first, .overallOnly, overall: 3.8, raters: CommunityState.minimumRaters), paid: false)
        guard case .numbers(let narrow)? = overallOnly else {
            return XCTFail("overall_only gives numbers")
        }
        XCTAssertFalse(narrow.isFull)
        XCTAssertNil(narrow.buyAgainShare)
        XCTAssertTrue(narrow.flavourNotes.isEmpty)

        XCTAssertEqual(ShelfCommunityTag.tag(from: item(first, .locked), paid: false), .locked)
        XCTAssertNil(ShelfCommunityTag.tag(from: item(first, .notEnoughRatings), paid: true), "not enough raters shows no tag")
        XCTAssertNil(ShelfCommunityTag.tag(from: item(first, .notAvailable), paid: true), "numbers too old are an empty slot")
    }

    func testRatersBelowTheMinimumShowNoTag() {
        for raters in [0, 1, CommunityState.minimumRaters - 1] {
            for status in [API.ShelfCommunityStatus.ok, .overallOnly] {
                XCTAssertNil(ShelfCommunityTag.tag(from: item(first, status, overall: 4.0, raters: raters), paid: true), "\(raters) raters, \(status): an empty slot, nothing to show or speak")
            }
        }
        guard case .numbers(let numbers)? = ShelfCommunityTag.tag(from: item(first, .ok, overall: 4.0, raters: CommunityState.minimumRaters), paid: true) else {
            return XCTFail("the minimum of raters shows the numbers")
        }
        XCTAssertEqual(numbers.raters, CommunityState.minimumRaters)
    }

    func testABodyThatBreaksTheContractShowsNothing() {
        XCTAssertNil(ShelfCommunityTag.tag(from: item(first, .ok, overall: 7.5, raters: 9), paid: true), "a mean off the scale")
        XCTAssertNil(ShelfCommunityTag.tag(from: item(first, .ok, overall: nil, raters: 9), paid: true), "no overall")
        XCTAssertNil(ShelfCommunityTag.tag(from: item(first, .overallOnly, overall: 4, raters: nil), paid: false), "no raters")
    }

    func testTheDeviceNeverWidensWhatTheServerSent() {
        // A body that says ok for a device that does not know it is paid shows the overall only.
        guard case .numbers(let numbers)? = ShelfCommunityTag.tag(from: item(first, .ok, overall: 4.2, raters: 10, share: 0.5, notes: Array(Vocabulary.FlavourNote.allCases.prefix(1))), paid: false) else {
            return XCTFail("numbers")
        }
        XCTAssertFalse(numbers.isFull)
        XCTAssertNil(numbers.buyAgainShare)
    }

    func testOnlyNumbersUnfold() {
        XCTAssertTrue(ShelfCommunityTag.numbers(.init(overall: 4, raters: 3, verified: true, isFull: true, buyAgainShare: nil, flavourNotes: [])).unfolds)
        XCTAssertFalse(ShelfCommunityTag.locked.unfolds)
    }

    // MARK: - What is read, and when

    func testOneReadForTheWholeShelfAndNoneForTheSameBeans() async {
        let reader = FakeShelfReader([.success(API.ShelfCommunity(items: [
            item(first, .ok, overall: 4.2, raters: 23), item(second, .notEnoughRatings),
        ]))])
        let model = ShelfCommunityModel()
        model.setPaid(true)
        await model.load(beanIDs: [first, second], reader: reader)
        await model.load(beanIDs: [second, first], reader: reader)
        await model.load(beanIDs: [first, second, first], reader: reader)
        let calls = await reader.calls
        XCTAssertEqual(calls, 1, "one request for the shelf, not one per bag, and none for the same beans")
        XCTAssertNil(model.tag(forBean: second), "too few raters is an empty slot (owner, 2026-12-18)")
        XCTAssertNotNil(model.tag(forBean: first))
        XCTAssertNil(model.tag(forBean: third))
        XCTAssertNil(model.tag(forBean: nil))
    }

    func testANewBeanOrAChangedPaidFlagReadsAgain() async {
        let answer = API.ShelfCommunity(items: [item(first, .overallOnly, overall: 4.2, raters: 23)])
        let reader = FakeShelfReader([.success(answer)])
        let model = ShelfCommunityModel()
        await model.load(beanIDs: [first], reader: reader)
        await model.load(beanIDs: [first, second], reader: reader)
        model.setPaid(true)
        await model.load(beanIDs: [first, second], reader: reader)
        let calls = await reader.calls
        XCTAssertEqual(calls, 3)
    }

    func testAFailedReadShowsNoTagsAndIsRepeatedAtMostOncePerMinute() async {
        let reader = FakeShelfReader([.failure(APIError.unauthorized)])
        let model = ShelfCommunityModel(sleep: { _ in XCTFail("a failure that will not pass by itself is not tried again soon") })
        let start = Date(timeIntervalSince1970: 1_800_000_000)
        await model.load(beanIDs: [first], reader: reader, now: start)
        XCTAssertNil(model.tag(forBean: first), "an empty slot, no error")
        await model.load(beanIDs: [first], reader: reader, now: start.addingTimeInterval(30))
        var calls = await reader.calls
        XCTAssertEqual(calls, 1, "not within a minute")
        await model.load(beanIDs: [first], reader: reader, now: start.addingTimeInterval(61))
        calls = await reader.calls
        XCTAssertEqual(calls, 2)
    }

    /// Records the pauses of the quick tries; returns at once.
    private actor PauseLog {
        private(set) var pauses: [Duration] = []
        func add(_ pause: Duration) {
            pauses.append(pause)
        }
    }

    func testAStartUpFailureThatMayPassIsTriedAgainSoonAndTheNumbersShow() async {
        let answer = API.ShelfCommunity(items: [item(first, .ok, overall: 4.2, raters: 23)])
        let reader = FakeShelfReader([.failure(APIError.tooManyRequests), .failure(APIError.server(status: 500)), .success(answer)])
        let log = PauseLog()
        let model = ShelfCommunityModel(sleep: { pause in await log.add(pause) })
        model.setPaid(true)
        await model.load(beanIDs: [first], reader: reader)
        let calls = await reader.calls
        let pauses = await log.pauses
        XCTAssertEqual(calls, 3, "tried again by itself, not only at the next appearance a minute later")
        XCTAssertEqual(pauses, [.seconds(2), .seconds(4)])
        XCTAssertNotNil(model.tag(forBean: first))
        XCTAssertEqual(model.readCount, 3)
    }

    func testTheQuickTriesEndAfterThreeThenOnceAMinute() async {
        let reader = FakeShelfReader([.failure(APIError.transport(.timedOut))])
        let log = PauseLog()
        let model = ShelfCommunityModel(sleep: { pause in await log.add(pause) })
        let start = Date(timeIntervalSince1970: 1_800_000_000)
        await model.load(beanIDs: [first], reader: reader, now: start)
        var calls = await reader.calls
        let pauses = await log.pauses
        XCTAssertEqual(calls, 4, "the first read and three quick tries")
        XCTAssertEqual(pauses, ShelfCommunityModel.quickRetryPauses)
        XCTAssertNil(model.tag(forBean: first), "an empty slot, no error")
        await model.load(beanIDs: [first], reader: reader, now: start.addingTimeInterval(30))
        calls = await reader.calls
        XCTAssertEqual(calls, 4, "then not within a minute")
        await model.load(beanIDs: [first], reader: reader, now: start.addingTimeInterval(61))
        calls = await reader.calls
        XCTAssertEqual(calls, 8, "after a minute: one read and its quick tries")
    }

    func testAConsentRefusalIsNotTriedAgainSoon() async {
        let reader = FakeShelfReader([.failure(APIError.consentRequired)])
        let model = ShelfCommunityModel(sleep: { _ in XCTFail("no quick try after a refusal") })
        await model.load(beanIDs: [first], reader: reader)
        let calls = await reader.calls
        XCTAssertEqual(calls, 1)
        XCTAssertTrue(model.isRefusedForConsent)
    }

    /// What a screen task does while a quick try's pause runs: it calls `load` again with what is wanted now.
    @MainActor
    private final class DuringPause {
        weak var model: ShelfCommunityModel?
        let beanIDs: [String]
        let mode: SharingMode

        init(beanIDs: [String], mode: SharingMode) {
            self.beanIDs = beanIDs
            self.mode = mode
        }

        func callAgain() async {
            await model?.load(beanIDs: beanIDs, reader: nil, mode: mode)
        }
    }

    func testLocalOnlyDuringAQuickTryPauseEndsTheTries() async {
        let reader = FakeShelfReader([.failure(APIError.serviceUnavailable)])
        let during = DuringPause(beanIDs: [first], mode: .localOnly)
        let model = ShelfCommunityModel(sleep: { _ in await during.callAgain() })
        during.model = model
        await model.load(beanIDs: [first], reader: reader)
        let calls = await reader.calls
        XCTAssertEqual(calls, 1, "no request in local-only mode")
        XCTAssertTrue(model.tags.isEmpty)
    }

    func testOtherBeansDuringAQuickTryPauseAreReadInstead() async {
        let answer = API.ShelfCommunity(items: [item(first, .ok, overall: 4.2, raters: 23), item(second, .ok, overall: 3.9, raters: 7)])
        let reader = FakeShelfReader([.failure(APIError.serviceUnavailable), .success(answer)])
        let during = DuringPause(beanIDs: [first, second], mode: .community)
        let model = ShelfCommunityModel(sleep: { _ in await during.callAgain() })
        during.model = model
        model.setPaid(true)
        await model.load(beanIDs: [first], reader: reader)
        let calls = await reader.calls
        XCTAssertEqual(calls, 2, "the running read goes on with the beans wanted now")
        XCTAssertNotNil(model.tag(forBean: second))
    }

    func testNoBeansAskNothingAndIdsThatAreNotUlidsAreLeftOut() async {
        let reader = FakeShelfReader([.success(API.ShelfCommunity(items: []))])
        let model = ShelfCommunityModel()
        await model.load(beanIDs: [], reader: reader)
        await model.load(beanIDs: ["not-an-id"], reader: reader)
        let calls = await reader.calls
        XCTAssertEqual(calls, 0)
    }

    func testTheRowShowsForPaidAccessOrARatedBagOnly() {
        let model = ShelfCommunityModel()
        XCTAssertFalse(model.showsRow(hasRatedBag: false))
        XCTAssertTrue(model.showsRow(hasRatedBag: true))
        model.setPaid(true)
        XCTAssertTrue(model.showsRow(hasRatedBag: false))
    }

    // MARK: - The panel

    func testOnePanelAtATimeASecondTapClosesAndOnlyNumbersOpen() async {
        let reader = FakeShelfReader([.success(API.ShelfCommunity(items: [
            item(first, .ok, overall: 4.2, raters: 23), item(second, .overallOnly, overall: 3.9, raters: 5), item(third, .notEnoughRatings),
        ]))])
        let model = ShelfCommunityModel()
        model.setPaid(true)
        await model.load(beanIDs: [first, second, third], reader: reader)
        model.toggle(bean: third)
        XCTAssertNil(model.openBeanID, "a tag with no numbers does not unfold")
        model.toggle(bean: first)
        XCTAssertEqual(model.openBeanID, first)
        model.toggle(bean: second)
        XCTAssertEqual(model.openBeanID, second, "another tag switches")
        model.toggle(bean: second)
        XCTAssertNil(model.openBeanID, "a second tap closes")
        model.toggle(bean: first)
        model.closePanel()
        XCTAssertNil(model.openBeanID, "a page turn closes")
    }

    func testAnAnswerWithoutTheOpenBeansNumbersClosesThePanel() async {
        let reader = FakeShelfReader([
            .success(API.ShelfCommunity(items: [item(first, .ok, overall: 4.2, raters: 23)])),
            .success(API.ShelfCommunity(items: [item(first, .notEnoughRatings), item(second, .ok, overall: 4, raters: CommunityState.minimumRaters)])),
        ])
        let model = ShelfCommunityModel()
        model.setPaid(true)
        await model.load(beanIDs: [first], reader: reader)
        model.toggle(bean: first)
        await model.load(beanIDs: [first, second], reader: reader)
        XCTAssertNil(model.openBeanID)
    }

    private actor FakeDetailReader: ExploreReading {
        private(set) var communityCalls = 0
        func listRankings(filter: APIClient.RankingFilter?, cursor: API.Cursor?, limit: Int?) async throws -> API.RankingPage {
            throw APIError.serviceUnavailable
        }
        func getBean(_ beanID: ResourceID) async throws -> API.Bean {
            throw APIError.serviceUnavailable
        }
        func getBeanTopRecipes(_ beanID: ResourceID, method: Vocabulary.Method) async throws -> API.TopRecipes {
            API.TopRecipes(status: .notEnoughRatings)
        }
        func getBeanCommunity(_ beanID: ResourceID) async throws -> API.Community {
            communityCalls += 1
            return API.Community(status: .overallOnly, verified: true, overall: 4.2, raters: 23)
        }
    }

    func testThePanelReadsTheBeanOnceAndKeepsItForTheSession() async {
        let reader = FakeDetailReader()
        let names = ExploreNames()
        let model = ShelfCommunityModel()
        let entitlement = Entitlement(state: .subscribed)
        await model.loadDetails(forBean: first, reader: reader, names: names, entitlement: entitlement)
        await model.loadDetails(forBean: first, reader: reader, names: names, entitlement: entitlement)
        let kept = model.details(forBean: first, reader: reader, names: names)
        guard case .numbers = kept.state else {
            return XCTFail("the page is kept")
        }
        let calls = await reader.communityCalls
        XCTAssertEqual(calls, 1)
    }

    func testAFreePanelAsksNothingBeyondTheShelfRead() async {
        // The view makes no detail model for the overall only: the panel's read is for a full (paid) tag.
        let tag = ShelfCommunityTag.tag(from: item(first, .overallOnly, overall: 4.2, raters: 23), paid: false)
        guard case .numbers(let numbers)? = tag else {
            return XCTFail("numbers")
        }
        XCTAssertFalse(numbers.isFull)
    }

    // MARK: - Rankings carry the raters, never the person's own score

    func testARankingRowKeepsTheServersRatersAndDropsAPlaceBelowTheMinimum() async {
        let reader = FakeRankingReader(page: API.RankingPage(status: .ok, items: [
            API.RankingItem(beanId: first, overall: 4.2, raters: 23),
            API.RankingItem(beanId: second, overall: 3.9, raters: CommunityState.minimumRaters - 1),
            API.RankingItem(beanId: third, overall: 3.5),
        ]))
        let model = ExploreRankingsModel(reader: reader, names: ExploreNames())
        await model.load(entitlement: Entitlement(state: .subscribed))
        XCTAssertEqual(model.rows.map(\.raters), [23, nil])
        XCTAssertEqual(model.rows.map(\.rank), [1, 3], "the place under the minimum of raters is not shown and the others keep their ranks")
    }

    private struct FakeRankingReader: ExploreReading {
        let page: API.RankingPage
        func listRankings(filter: APIClient.RankingFilter?, cursor: API.Cursor?, limit: Int?) async throws -> API.RankingPage { page }
        func getBean(_ beanID: ResourceID) async throws -> API.Bean { throw APIError.serviceUnavailable }
        func getBeanTopRecipes(_ beanID: ResourceID, method: Vocabulary.Method) async throws -> API.TopRecipes {
            API.TopRecipes(status: .notEnoughRatings)
        }
        func getBeanCommunity(_ beanID: ResourceID) async throws -> API.Community { throw APIError.serviceUnavailable }
    }

    func testACardTakesTheMakerAndThePictureOfTheBeanNeverACoffeeDBOne() async throws {
        let vocabulary = try VocabularyStore.load(from: Bundle(for: AppBundleToken.self))
        let bean = API.Bean(
            beanId: first,
            vocabularyVersion: Vocabulary.version,
            verified: true,
            openFoodFactsMatch: true,
            openFoodFacts: API.OpenFoodFactsProduct(name: "Guji", brand: "Test Roastery", imageId: third),
            pickedAttributes: API.BeanAttributes(),
            operatorAttributes: API.BeanAttributes()
        )
        let reader = FakeCardReader(bean: bean)
        let names = ExploreNames()
        await names.read([first], with: reader)
        let card = names.card(of: first, vocabulary: vocabulary, language: .en)
        XCTAssertEqual(card?.title, "Guji")
        XCTAssertEqual(card?.maker, "Test Roastery")
        XCTAssertEqual(card?.imageID, third, "the stored Open Food Facts picture")
        XCTAssertNil(names.card(of: second, vocabulary: vocabulary, language: .en), "a bean that was not read has no card")
    }

    private struct FakeCardReader: ExploreReading {
        let bean: API.Bean
        func listRankings(filter: APIClient.RankingFilter?, cursor: API.Cursor?, limit: Int?) async throws -> API.RankingPage {
            throw APIError.serviceUnavailable
        }
        func getBean(_ beanID: ResourceID) async throws -> API.Bean { bean }
        func getBeanTopRecipes(_ beanID: ResourceID, method: Vocabulary.Method) async throws -> API.TopRecipes {
            API.TopRecipes(status: .notEnoughRatings)
        }
        func getBeanCommunity(_ beanID: ResourceID) async throws -> API.Community { throw APIError.serviceUnavailable }
    }

    func testTheTagTextIsTheScoreAndTheRatersInBrackets() {
        let english = Locale(identifier: "en_US")
        XCTAssertEqual(HomeCommunityTagMetrics.valueText(overall: 4.2, raters: 23, locale: english), "4.2 (23)")
        let german = Locale(identifier: "de_DE")
        XCTAssertEqual(HomeCommunityTagMetrics.valueText(overall: 4.2, raters: 23, locale: german), "4,2 (23)")
    }

    func testTheTagRowGrowsWithTheTextAndHasRoomAtAccessibilitySizes() {
        XCTAssertEqual(HomeCommunityTagMetrics.height(scaledBase: 44, isAccessibilitySize: false), 44)
        XCTAssertGreaterThan(HomeCommunityTagMetrics.height(scaledBase: 44, isAccessibilitySize: true), 44)
        XCTAssertGreaterThanOrEqual(HomeCommunityTagMetrics.baseHeight, 44, "a tappable tag is at least 44 points")
    }
}
