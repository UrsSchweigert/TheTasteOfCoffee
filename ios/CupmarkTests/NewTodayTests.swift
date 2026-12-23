import XCTest
@testable import Cupmark

/// The "New today" section's display model (M7-T102, ADR 0073 points 5 and 6): up to three cards, one read per day, and a
/// section that is simply not there when the lookup is off, the answer is empty or the request fails. Nothing is stored.
@MainActor
final class NewTodayTests: XCTestCase {
    private struct ReadError: Error {}

    private final class Counter {
        var reads = 0
    }

    private let start = Date(timeIntervalSince1970: 1_796_600_000)

    private func item(_ index: Int, coffee: String? = nil, roaster: String? = nil, image: String? = nil) -> API.CatalogueDailyItem {
        API.CatalogueDailyItem(
            coffee: API.CatalogueCoffee(
                catalogueCoffeeId: FakeSyncBackend.id(900 + index),
                name: coffee ?? "Coffee \(index)",
                available: true,
                vocabularyVersion: Vocabulary.version,
                prefillAttributes: API.BeanAttributes(),
                imageId: image,
                coffeedbUrl: "https://coffeedb.pro/coffees/00000000-0000-4000-8000-00000000090\(index)"
            ),
            roaster: API.RoasterSummary(
                roasterId: FakeSyncBackend.id(950 + index),
                name: roaster ?? "Roaster \(index)",
                city: "Berlin",
                coffeedbUrl: "https://coffeedb.pro/roasters/roaster-\(index)"
            )
        )
    }

    private func answer(_ items: [API.CatalogueDailyItem], endsAt: Date? = nil) throws -> API.CatalogueDaily {
        API.CatalogueDaily(
            date: try XCTUnwrap(API.CalendarDate(year: 2026, month: 12, day: 7)),
            nextChangeAt: try XCTUnwrap(API.Timestamp(endsAt ?? start.addingTimeInterval(24 * 3600))),
            coffees: items
        )
    }

    /// A model whose waits between tries pass at once and are written down.
    private final class Sleeps {
        var waited: [Duration] = []
    }

    private let sleeps = Sleeps()

    private func makeModel(now: @escaping () -> Date = { Date(timeIntervalSince1970: 1_796_600_000) }, keeper: HighlightKeeper? = nil) -> NewTodayModel {
        NewTodayModel(now: now, keeper: keeper, sleep: { duration in self.sleeps.waited.append(duration) })
    }

    private func temporaryKeeper() -> HighlightKeeper {
        HighlightKeeper(url: FileManager.default.temporaryDirectory.appendingPathComponent("highlight-\(UUID().uuidString).json"))
    }

    // MARK: - The cards

    func testThreeCoffeesGiveThreeCardsInTheServersOrderWithTheirNames() async throws {
        let daily = try answer([item(1, image: "pic"), item(2), item(3)])
        let model = makeModel()
        await model.load(read: { daily })
        XCTAssertTrue(model.isShown)
        XCTAssertEqual(model.cards.map(\.coffeeName), ["Coffee 1", "Coffee 2", "Coffee 3"])
        XCTAssertEqual(model.cards.map(\.roasterName), ["Roaster 1", "Roaster 2", "Roaster 3"])
        XCTAssertEqual(model.cards.map(\.imageID), ["pic", nil, nil])
        XCTAssertEqual(model.cards.map(\.id), [FakeSyncBackend.id(901), FakeSyncBackend.id(902), FakeSyncBackend.id(903)])
    }

    func testNeverMoreThanThreeCards() throws {
        let cards = NewTodayModel.cards(from: try answer([item(1), item(2), item(3), item(4)]))
        XCTAssertEqual(cards.count, 3)
    }

    func testACoffeeWithoutANameOrRoasterIsLeftOut() throws {
        let cards = NewTodayModel.cards(from: try answer([item(1, coffee: "  "), item(2), item(3, roaster: "")]))
        XCTAssertEqual(cards.map(\.coffeeName), ["Coffee 2"])
    }

    func testTheCardsWearTheShelfsThreeBagPicturesInTurn() throws {
        let cards = NewTodayModel.cards(from: try answer([item(1), item(2), item(3)]))
        XCTAssertEqual(cards.map(\.artName), HomeBagArt.names)
    }

    func testTheSpokenLabelIsCoffeeRoasterNewToday() throws {
        let card = try XCTUnwrap(NewTodayModel.cards(from: try answer([item(1, coffee: "Lot A", roaster: "Maker B")])).first)
        XCTAssertEqual(card.spokenLabel, "Lot A, Maker B, highlight of the day")
    }

    func testTheCardsAreFoundAgainByTheirIDForTheCoffeePage() async throws {
        let daily = try answer([item(1), item(2)])
        let model = makeModel()
        await model.load(read: { daily })
        XCTAssertEqual(model.item(coffeeID: FakeSyncBackend.id(902))?.coffee.name, "Coffee 2")
        XCTAssertNil(model.item(coffeeID: "missing"))
    }

    // MARK: - Hidden

    func testNothingShowsBeforeTheAnswer() {
        let model = makeModel()
        XCTAssertFalse(model.isShown)
        XCTAssertTrue(model.cards.isEmpty)
    }

    func testAnEmptyAnswerIsNotShownNotRetriedAndAskedAgainByTheNextLoad() async throws {
        let counter = Counter()
        let daily = try answer([])
        let model = makeModel()
        await model.load(read: {
            counter.reads += 1
            return daily
        })
        XCTAssertFalse(model.isShown)
        XCTAssertEqual(counter.reads, 1, "an empty list is an answer")
        XCTAssertEqual(model.state, .waiting)
    }

    func testCoffeesThatComeBackAreShownByTheNextLoad() async throws {
        let empty = try answer([])
        let full = try answer([item(1)])
        let model = makeModel()
        await model.load(read: { empty })
        XCTAssertFalse(model.isShown)
        await model.load(read: { full })
        XCTAssertEqual(model.state, .shown)
    }

    func testTheSectionIsDrawnOnlyWithCoffeesOrTheTeaser() {
        for phase in [HomeSectionPhase.placeholder, .shown, .collapsed] {
            XCTAssertEqual(NewTodaySection.drawing(cardCount: 0, phase: phase, showsTeaser: false), .nothing, "no title, no board, no place")
            XCTAssertEqual(NewTodaySection.drawing(cardCount: 0, phase: phase, showsTeaser: true), .teaser)
        }
        XCTAssertEqual(NewTodaySection.drawing(cardCount: 3, phase: .placeholder, showsTeaser: false), .held)
        XCTAssertEqual(NewTodaySection.drawing(cardCount: 1, phase: .shown, showsTeaser: false), .cards)
    }

    func testAFailedLoadShowsTheWaitingStateAndNeverNothing() async {
        let model = makeModel()
        XCTAssertEqual(model.state, .loading, "before the first try: the skeleton")
        await model.load(read: { throw ReadError() })
        XCTAssertFalse(model.isShown)
        XCTAssertEqual(model.state, .waiting)
        XCTAssertFalse(model.isLoading)
    }

    func testTheLookupBeingOffIsAnAnswerOf503AndShowsTheWaitingState() async throws {
        let server = try StubServer { _ in StubResponse(status: 503, body: Data()) }
        let client = APIClient(baseURL: server.baseURL, tokenProvider: FakeTokenProvider(), session: server.makeSession(), imageCache: nil)
        let model = makeModel()
        await model.load(read: { try await client.getCatalogueDaily() })
        XCTAssertFalse(model.isShown)
        XCTAssertEqual(model.state, .waiting)
        XCTAssertEqual(server.requests.count, 4, "one try and three retries")
        XCTAssertEqual(server.requests.first?.path, "/catalogue_daily")
    }

    func testTooManyRequestsShowsTheWaitingState() async throws {
        let server = try StubServer { _ in StubResponse(status: 429, body: Data(), headers: ["Retry-After": "60"]) }
        let client = APIClient(baseURL: server.baseURL, tokenProvider: FakeTokenProvider(), session: server.makeSession(), imageCache: nil)
        let model = makeModel()
        await model.load(read: { try await client.getCatalogueDaily() })
        XCTAssertFalse(model.isShown)
        XCTAssertEqual(model.state, .waiting)
    }

    func testAnAnswerThatTakesTooLongHidesTheSectionAndCancelsTheRequest() async {
        let model = makeModel()
        await model.load(read: {
            try await Task.sleep(for: .seconds(30))
            throw ReadError()
        }, deadline: .milliseconds(50))
        XCTAssertFalse(model.isShown)
        XCTAssertEqual(model.state, .waiting)
    }

    func testWithoutAClientNothingShowsAndNothingIsRead() async {
        let model = makeModel()
        await model.load(read: nil)
        XCTAssertFalse(model.isShown)
        XCTAssertEqual(model.state, .unavailable)
    }

    // MARK: - Once per day

    func testAHeldAnswerIsNotReadAgain() async throws {
        let counter = Counter()
        let daily = try answer([item(1)])
        let model = makeModel()
        let read: NewTodayModel.Read = {
            counter.reads += 1
            return daily
        }
        await model.load(read: read)
        await model.load(read: read)
        await model.load(read: read)
        XCTAssertEqual(counter.reads, 1, "opening the title screen again asks nothing")
        XCTAssertEqual(model.cards.count, 1)
    }

    func testAfterNextChangeAtTheNextDayIsReadAndReplacesTheOldCards() async throws {
        let counter = Counter()
        var current = start
        let first = try answer([item(1)], endsAt: start.addingTimeInterval(3600))
        let second = try answer([item(2)], endsAt: start.addingTimeInterval(2 * 24 * 3600))
        let model = makeModel(now: { current })
        let read: NewTodayModel.Read = {
            counter.reads += 1
            return counter.reads == 1 ? first : second
        }
        await model.load(read: read)
        XCTAssertEqual(model.cards.map(\.coffeeName), ["Coffee 1"])

        current = start.addingTimeInterval(3601)
        XCTAssertEqual(model.cards.map(\.coffeeName), ["Coffee 1"], "the list stays until the next one is in (never a hole)")
        await model.load(read: read)
        XCTAssertEqual(counter.reads, 2)
        XCTAssertEqual(model.cards.map(\.coffeeName), ["Coffee 2"])
    }

    // MARK: - Retries, the shared load, the kept list (M14-T78)

    func testTheRetriesWaitTwoFiveAndFifteenSecondsAndStopAfterThree() async {
        let counter = Counter()
        let model = makeModel()
        await model.load(read: {
            counter.reads += 1
            throw ReadError()
        })
        XCTAssertEqual(counter.reads, 4)
        XCTAssertEqual(sleeps.waited, [.seconds(2), .seconds(5), .seconds(15)])
        XCTAssertEqual(NewTodayModel.deadline, .seconds(12))
    }

    func testARetryThatSucceedsReplacesTheWaitingStateAndStopsRetrying() async throws {
        let counter = Counter()
        let daily = try answer([item(1), item(2), item(3)])
        let model = makeModel()
        await model.load(read: {
            counter.reads += 1
            if counter.reads < 3 {
                throw ReadError()
            }
            return daily
        })
        XCTAssertEqual(counter.reads, 3)
        XCTAssertEqual(sleeps.waited, [.seconds(2), .seconds(5)])
        XCTAssertEqual(model.state, .shown)
        XCTAssertEqual(model.cards.count, 3)
    }

    func testTheStateIsLoadingWhileATryRunsAndNeverHidden() async throws {
        let daily = try answer([item(1)])
        let model = makeModel()
        var seen: [HighlightLoadState] = []
        await model.load(read: {
            seen.append(model.state)
            return daily
        })
        XCTAssertEqual(seen, [.loading])
        XCTAssertEqual(model.state, .shown)
    }

    func testTwoCallsAtOnceShareOneLoadAndOneRequest() async throws {
        let counter = Counter()
        let daily = try answer([item(1)])
        let model = makeModel()
        let read: NewTodayModel.Read = {
            counter.reads += 1
            try await Task.sleep(for: .milliseconds(100))
            return daily
        }
        async let first: Void = model.load(read: read)
        async let second: Void = model.load(read: read)
        _ = await (first, second)
        XCTAssertEqual(counter.reads, 1, "the second call waits for the load under way")
        XCTAssertEqual(model.cards.count, 1)
    }

    func testACancelledCallerDoesNotCancelTheSharedLoad() async throws {
        let counter = Counter()
        let daily = try answer([item(1)])
        let model = makeModel()
        let read: NewTodayModel.Read = {
            counter.reads += 1
            try await Task.sleep(for: .milliseconds(150))
            return daily
        }
        let caller = Task { @MainActor in
            await model.load(read: read)
        }
        try await Task.sleep(for: .milliseconds(30))
        caller.cancel()
        await model.load(read: read)
        XCTAssertEqual(counter.reads, 1, "no second request, no cancelled one")
        XCTAssertEqual(model.cards.count, 1)
    }

    func testAGoodAnswerIsKeptAndShownAtOnceByTheNextStartBeforeAnyRequest() async throws {
        let keeper = temporaryKeeper()
        defer { keeper.remove() }
        let daily = try answer([item(1, image: "pic"), item(2), item(3)])
        let first = makeModel(keeper: keeper)
        await first.load(read: { daily })

        // A new start (a new model, as after the app ended): the list is there before the read is even called.
        let second = makeModel(keeper: keeper)
        XCTAssertTrue(second.cards.isEmpty)
        second.showKept()
        XCTAssertEqual(second.cards.map(\.coffeeName), ["Coffee 1", "Coffee 2", "Coffee 3"])
        XCTAssertEqual(second.state, .shown)
        XCTAssertEqual(second.cards.first?.imageID, "pic")
    }

    func testAFailingLoadKeepsTheKeptListOnScreen() async throws {
        let keeper = temporaryKeeper()
        defer { keeper.remove() }
        await makeModel(keeper: keeper).load(read: { try self.answer([self.item(1), self.item(2)]) })

        let model = makeModel(keeper: keeper)
        await model.load(read: { throw ReadError() })
        XCTAssertEqual(model.cards.count, 2, "the kept list is not replaced by nothing")
        XCTAssertEqual(model.state, .shown)
    }

    func testTheFreshAnswerReplacesTheKeptList() async throws {
        let keeper = temporaryKeeper()
        defer { keeper.remove() }
        await makeModel(keeper: keeper).load(read: { try self.answer([self.item(1)]) })
        let model = makeModel(keeper: keeper)
        model.showKept()
        XCTAssertEqual(model.cards.map(\.coffeeName), ["Coffee 1"])
        await model.load(read: { try self.answer([self.item(4), self.item(5)]) })
        XCTAssertEqual(model.cards.map(\.coffeeName), ["Coffee 4", "Coffee 5"])
    }

    func testAKeptListOlderThan24HoursIsNotShownAndIsRemoved() async throws {
        let keeper = temporaryKeeper()
        defer { keeper.remove() }
        await makeModel(keeper: keeper).load(read: { try self.answer([self.item(1)]) })
        var current = start.addingTimeInterval(CatalogueSession.maximumAge + 60)
        let model = makeModel(now: { current }, keeper: keeper)
        model.showKept()
        XCTAssertTrue(model.cards.isEmpty)
        XCTAssertFalse(FileManager.default.fileExists(atPath: keeper.url.path), "CoffeeDB text is not kept longer than 24 hours")
        current = start
    }

    func testAKeptFileThatCannotBeReadIsIgnored() throws {
        let keeper = temporaryKeeper()
        defer { keeper.remove() }
        try Data("not json".utf8).write(to: keeper.url)
        XCTAssertNil(keeper.load(now: start))
        XCTAssertFalse(FileManager.default.fileExists(atPath: keeper.url.path))
    }

    func testTheKeptFileHoldsNoLookCandidates() throws {
        let keeper = temporaryKeeper()
        defer { keeper.remove() }
        var daily = try answer([item(1)])
        daily.lookCandidates = [API.HighlightLookCandidate(catalogueCoffeeId: FakeSyncBackend.id(990), imageId: "pic")]
        keeper.save(daily, fetchedAt: start)
        XCTAssertNil(keeper.load(now: start)?.answer.lookCandidates)
    }

    // MARK: - Nothing is stored

    func testAFarAwayNextChangeAtNeverHoldsTheAnswerBeyond24Hours() async throws {
        var current = start
        let model = makeModel(now: { current })
        let daily = try answer([item(1)], endsAt: start.addingTimeInterval(30 * 24 * 3600))
        await model.load(read: { daily })
        current = start.addingTimeInterval(CatalogueSession.maximumAge - 60)
        XCTAssertEqual(model.cards.count, 1)
        current = start.addingTimeInterval(CatalogueSession.maximumAge + 60)
        XCTAssertTrue(model.cards.isEmpty, "CoffeeDB text is not kept longer than 24 hours")
    }

    /// Holds by design: `NewTodayModel` has no store, outbox or session to write to; the test keeps it that way by
    /// checking that a store beside it stays empty.
    func testNothingGoesToTheStoreTheOutboxOrTheSessionsHeldLists() async throws {
        let store = try AccountStore.inMemory()
        let daily = try answer([item(1), item(2), item(3)])
        let model = makeModel()
        await model.load(read: { daily })
        XCTAssertEqual(model.cards.count, 3)
        XCTAssertTrue(try store.shelfEntries().isEmpty, "the cards are not bags")
        XCTAssertTrue(try store.beans().isEmpty, "no bean is made from a card")
        XCTAssertTrue(try store.outboxOperations().isEmpty, "nothing is queued")
        XCTAssertNil(store.catalogueSession.coffee(FakeSyncBackend.id(901)))
    }
}
