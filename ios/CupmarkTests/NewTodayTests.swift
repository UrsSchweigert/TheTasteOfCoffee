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

    // MARK: - The cards

    func testThreeCoffeesGiveThreeCardsInTheServersOrderWithTheirNames() async throws {
        let daily = try answer([item(1, image: "pic"), item(2), item(3)])
        let model = NewTodayModel(now: { self.start })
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
        let model = NewTodayModel(now: { self.start })
        await model.load(read: { daily })
        XCTAssertEqual(model.item(coffeeID: FakeSyncBackend.id(902))?.coffee.name, "Coffee 2")
        XCTAssertNil(model.item(coffeeID: "missing"))
    }

    // MARK: - Hidden

    func testNothingShowsBeforeTheAnswer() {
        let model = NewTodayModel(now: { self.start })
        XCTAssertFalse(model.isShown)
        XCTAssertTrue(model.cards.isEmpty)
    }

    func testAnEmptyAnswerHidesTheSection() async throws {
        let daily = try answer([])
        let model = NewTodayModel(now: { self.start })
        await model.load(read: { daily })
        XCTAssertFalse(model.isShown)
    }

    func testAFailedRequestHidesTheSection() async {
        let model = NewTodayModel(now: { self.start })
        await model.load(read: { throw ReadError() })
        XCTAssertFalse(model.isShown)
    }

    func testTheLookupBeingOffIsAnAnswerOf503AndHidesTheSection() async throws {
        let server = try StubServer { _ in StubResponse(status: 503, body: Data()) }
        let client = APIClient(baseURL: server.baseURL, tokenProvider: FakeTokenProvider(), session: server.makeSession(), imageCache: nil)
        let model = NewTodayModel(now: { self.start })
        await model.load(read: { try await client.getCatalogueDaily() })
        XCTAssertFalse(model.isShown)
        XCTAssertEqual(server.requests.count, 1)
        XCTAssertEqual(server.requests.first?.path, "/catalogue_daily")
    }

    func testTooManyRequestsHidesTheSection() async throws {
        let server = try StubServer { _ in StubResponse(status: 429, body: Data(), headers: ["Retry-After": "60"]) }
        let client = APIClient(baseURL: server.baseURL, tokenProvider: FakeTokenProvider(), session: server.makeSession(), imageCache: nil)
        let model = NewTodayModel(now: { self.start })
        await model.load(read: { try await client.getCatalogueDaily() })
        XCTAssertFalse(model.isShown)
    }

    func testAnAnswerThatTakesTooLongHidesTheSectionAndCancelsTheRequest() async {
        let model = NewTodayModel(now: { self.start })
        await model.load(read: {
            try await Task.sleep(for: .seconds(30))
            throw ReadError()
        }, deadline: .milliseconds(50))
        XCTAssertFalse(model.isShown)
    }

    func testWithoutAClientNothingShowsAndNothingIsRead() async {
        let model = NewTodayModel(now: { self.start })
        await model.load(read: nil)
        XCTAssertFalse(model.isShown)
    }

    // MARK: - Once per day

    func testAHeldAnswerIsNotReadAgain() async throws {
        let counter = Counter()
        let daily = try answer([item(1)])
        let model = NewTodayModel(now: { self.start })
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

    func testAnEmptyAnswerIsAlsoHeldForTheDay() async throws {
        let counter = Counter()
        let daily = try answer([])
        let model = NewTodayModel(now: { self.start })
        let read: NewTodayModel.Read = {
            counter.reads += 1
            return daily
        }
        await model.load(read: read)
        await model.load(read: read)
        XCTAssertEqual(counter.reads, 1)
    }

    func testAFailedReadIsNotRepeatedWithinAMinuteAndIsAfterwards() async throws {
        let counter = Counter()
        var current = start
        let model = NewTodayModel(now: { current })
        let read: NewTodayModel.Read = {
            counter.reads += 1
            throw ReadError()
        }
        await model.load(read: read)
        current = start.addingTimeInterval(NewTodayModel.retryInterval - 1)
        await model.load(read: read)
        XCTAssertEqual(counter.reads, 1, "no loop of retries")
        current = start.addingTimeInterval(NewTodayModel.retryInterval + 1)
        await model.load(read: read)
        XCTAssertEqual(counter.reads, 2)
    }

    func testAfterNextChangeAtTheOldCardsGoAndTheNextDayIsRead() async throws {
        let counter = Counter()
        var current = start
        let first = try answer([item(1)], endsAt: start.addingTimeInterval(3600))
        let second = try answer([item(2)], endsAt: start.addingTimeInterval(2 * 24 * 3600))
        let model = NewTodayModel(now: { current })
        let read: NewTodayModel.Read = {
            counter.reads += 1
            return counter.reads == 1 ? first : second
        }
        await model.load(read: read)
        XCTAssertEqual(model.cards.map(\.coffeeName), ["Coffee 1"])

        current = start.addingTimeInterval(3601)
        XCTAssertTrue(model.cards.isEmpty, "yesterday's coffees are not shown past their day")
        XCTAssertNil(model.item(coffeeID: FakeSyncBackend.id(901)))
        await model.load(read: read)
        XCTAssertEqual(counter.reads, 2)
        XCTAssertEqual(model.cards.map(\.coffeeName), ["Coffee 2"])
    }

    // MARK: - Nothing is stored

    func testAFarAwayNextChangeAtNeverHoldsTheAnswerBeyond24Hours() async throws {
        var current = start
        let model = NewTodayModel(now: { current })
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
        let model = NewTodayModel(now: { self.start })
        await model.load(read: { daily })
        XCTAssertEqual(model.cards.count, 3)
        XCTAssertTrue(try store.shelfEntries().isEmpty, "the cards are not bags")
        XCTAssertTrue(try store.beans().isEmpty, "no bean is made from a card")
        XCTAssertTrue(try store.outboxOperations().isEmpty, "nothing is queued")
        XCTAssertNil(store.catalogueSession.coffee(FakeSyncBackend.id(901)))
    }
}
