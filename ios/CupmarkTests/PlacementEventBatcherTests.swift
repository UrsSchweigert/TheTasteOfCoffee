import XCTest
@testable import Cupmark

/// The placement event batcher (M4-T28, ADR 0043) with a fake client and a fake clock: id-only events, one per
/// placement, event and day, one batch of at most 20 at most once a day, failures kept for the next day, the 7-day and
/// hold limits, the consent, and the defaults key that "Remove local data" and account deletion forget.
@MainActor
final class PlacementEventBatcherTests: XCTestCase {
    private var suiteName = ""
    private var defaults = UserDefaults()
    private var clock = FakeClock()
    private var client = FakePlacementClient()
    private var consent = PlacementCountingConsent.accepted

    override func setUp() async throws {
        suiteName = "PlacementEventBatcherTests-\(UUID().uuidString)"
        defaults = try XCTUnwrap(UserDefaults(suiteName: suiteName))
        clock = FakeClock()
        client = FakePlacementClient()
        consent = .accepted
    }

    override func tearDown() async throws {
        defaults.removePersistentDomain(forName: suiteName)
    }

    private func makeBatcher() -> PlacementEventBatcher {
        let clock = clock
        return PlacementEventBatcher(
            client: client,
            defaults: defaults,
            now: { clock.now },
            consent: { [unowned self] in self.consent }
        )
    }

    private func id(_ n: Int) -> String {
        "placement_\(n)"
    }

    func testAnEventIsAPlacementAndAnEventIdAndNothingElse() async throws {
        let batcher = makeBatcher()
        batcher.record(.shown, placement: "roaster_spotlight")
        batcher.record(.tapped, placement: "roaster_spotlight")
        let sent1 = await batcher.sendIfDue()
        XCTAssertTrue(sent1)

        let request = try XCTUnwrap(client.requests.first)
        XCTAssertEqual(request.vocabularyVersion, Vocabulary.version)
        XCTAssertEqual(request.items, [
            API.PlacementEventItem(placementId: "roaster_spotlight", event: .shown),
            API.PlacementEventItem(placementId: "roaster_spotlight", event: .tapped),
        ])
        // The body: the version and the items' two ids; no user, device, time or count.
        let body = try JSONSerialization.jsonObject(with: JSONEncoder().encode(request)) as? [String: Any]
        XCTAssertEqual(Set((body ?? [:]).keys), ["vocabulary_version", "items"])
        let items = try XCTUnwrap(body?["items"] as? [[String: Any]])
        for item in items {
            XCTAssertEqual(Set(item.keys), ["placement_id", "event"])
        }
        XCTAssertTrue(batcher.held.events.isEmpty, "sent and accepted")
    }

    func testTheSamePlacementAndEventIsKeptOncePerDay() async {
        let batcher = makeBatcher()
        for _ in 0..<5 {
            batcher.record(.shown, placement: id(1))
        }
        batcher.record(.openedInStore, placement: id(1))
        batcher.record(.shown, placement: id(2))
        XCTAssertEqual(batcher.held.events.count, 3)

        clock.advance(days: 1)
        batcher.record(.shown, placement: id(1))
        XCTAssertEqual(batcher.held.events.count, 4, "a new day counts again")
    }

    /// Sent and accepted today, the same placement and event is not held again until the UTC day changes.
    func testAnEventSentTodayIsNotCountedAgainTheSameDay() async {
        let batcher = makeBatcher()
        batcher.record(.shown, placement: id(1))
        let sent = await batcher.sendIfDue()
        XCTAssertTrue(sent)
        batcher.record(.shown, placement: id(1))
        XCTAssertTrue(batcher.held.events.isEmpty, "already counted today")
        XCTAssertTrue(makeBatcher().held.events.isEmpty)
        makeBatcher().record(.shown, placement: id(1))
        XCTAssertTrue(makeBatcher().held.events.isEmpty, "also after a restart the same day")
        batcher.record(.tapped, placement: id(1))
        XCTAssertEqual(batcher.held.events.count, 1, "another event of the same placement counts")

        clock.advance(days: 1)
        let next = makeBatcher()
        next.record(.shown, placement: id(1))
        XCTAssertEqual(next.held.events.map(\.event), [.tapped, .shown], "a new day counts again")
        XCTAssertTrue(next.held.sentToday.isEmpty, "yesterday's sent keys are dropped")
        let sentNextDay = await next.sendIfDue()
        XCTAssertTrue(sentNextDay)
        XCTAssertEqual(client.requests.map(\.items.count), [1, 2])
    }

    func testOneBatchOfAtMostTwentyAtMostOnceADay() async {
        let batcher = makeBatcher()
        for n in 0..<25 {
            batcher.record(.shown, placement: id(n))
        }
        let sent2 = await batcher.sendIfDue()
        XCTAssertTrue(sent2)
        XCTAssertEqual(client.requests.count, 1)
        XCTAssertEqual(client.requests.first?.items.count, 20)
        XCTAssertEqual(client.requests.first?.items.first?.placementId, id(0), "oldest first")
        XCTAssertEqual(batcher.held.events.count, 5)

        // Another foreground the same day sends nothing.
        let sent3 = await batcher.sendIfDue()
        XCTAssertFalse(sent3)
        XCTAssertEqual(client.requests.count, 1)

        clock.advance(days: 1)
        let sent4 = await batcher.sendIfDue()
        XCTAssertTrue(sent4)
        XCTAssertEqual(client.requests.count, 2)
        XCTAssertEqual(client.requests.last?.items.count, 5)
        XCTAssertTrue(batcher.held.events.isEmpty)

        clock.advance(days: 1)
        let sent5 = await batcher.sendIfDue()
        XCTAssertFalse(sent5, "nothing held, nothing sent")
        XCTAssertEqual(client.requests.count, 2)
    }

    func testAFailureKeepsTheEventsForTheNextDay() async {
        let batcher = makeBatcher()
        batcher.record(.tapped, placement: id(1))
        client.fails = true
        let sent6 = await batcher.sendIfDue()
        XCTAssertFalse(sent6)
        XCTAssertEqual(client.requests.count, 1)
        XCTAssertEqual(batcher.held.events.count, 1, "kept")
        let sent7 = await batcher.sendIfDue()
        XCTAssertFalse(sent7, "one try a day")
        XCTAssertEqual(client.requests.count, 1)

        client.fails = false
        clock.advance(days: 1)
        let sent8 = await batcher.sendIfDue()
        XCTAssertTrue(sent8)
        XCTAssertEqual(client.requests.last?.items, [API.PlacementEventItem(placementId: id(1), event: .tapped)])
        XCTAssertTrue(batcher.held.events.isEmpty)
    }

    func testEventsOlderThanSevenDaysAreDroppedAndTheHoldIsCapped() async {
        let batcher = makeBatcher()
        client.fails = true
        batcher.record(.shown, placement: id(1))
        clock.advance(days: 7)
        batcher.record(.shown, placement: id(2))
        XCTAssertEqual(batcher.held.events.map(\.placementID), [id(1), id(2)], "seven days old is kept")
        clock.advance(days: 1)
        _ = await batcher.sendIfDue()
        XCTAssertEqual(batcher.held.events.map(\.placementID), [id(2)], "older than seven days is dropped")

        // At most a week of full batches: the oldest go.
        for n in 0..<(PlacementEventBatcher.holdLimit + 10) {
            batcher.record(.tapped, placement: id(n + 100))
        }
        XCTAssertEqual(batcher.held.events.count, PlacementEventBatcher.holdLimit)
        XCTAssertEqual(batcher.held.events.last?.placementID, id(PlacementEventBatcher.holdLimit + 109))
        XCTAssertFalse(batcher.held.events.contains { $0.placementID == id(2) })
    }

    func testNothingIsRecordedOrSentUntilTheConsentIsAccepted() async {
        for state in [PlacementCountingConsent.notAsked, .declined] {
            consent = state
            let batcher = makeBatcher()
            batcher.record(.shown, placement: id(1))
            XCTAssertTrue(batcher.held.events.isEmpty, "\(state): nothing held")
            let sent9 = await batcher.sendIfDue()
            XCTAssertFalse(sent9)
            XCTAssertEqual(client.requests.count, 0, "\(state): nothing sent")
            XCTAssertNil(defaults.object(forKey: PlacementEventBatcher.key), "\(state): nothing stored")
        }

        // Accepted, then withdrawn: what was held is dropped and nothing goes out.
        consent = .accepted
        let batcher = makeBatcher()
        batcher.record(.shown, placement: id(1))
        XCTAssertEqual(batcher.held.events.count, 1)
        consent = .declined
        let sent10 = await batcher.sendIfDue()
        XCTAssertFalse(sent10)
        XCTAssertEqual(client.requests.count, 0)
        XCTAssertTrue(batcher.held.events.isEmpty)
        XCTAssertNil(defaults.object(forKey: PlacementEventBatcher.key))
    }

    /// The app's answer until M4-T29 adds the consent line: nobody has accepted it.
    func testTheAppHasNoAcceptedConsentYet() {
        XCTAssertEqual(PlacementCountingConsent.app, .notAsked)
    }

    func testHeldEventsSurviveARestartInOneDefaultsKeyAndAreForgotten() async {
        let first = makeBatcher()
        first.record(.shown, placement: id(1))
        first.record(.tapped, placement: id(1))
        XCTAssertEqual(defaults.dictionaryRepresentation().keys.filter { $0.hasPrefix("placement") }, [PlacementEventBatcher.key])

        let next = makeBatcher()
        XCTAssertEqual(next.held.events.count, 2, "kept for the next launch")
        // Each held event keeps its day on the device only; it never goes into the request.
        XCTAssertEqual(next.held.events.first?.day, PlacementEventBatcher.utcDay(of: clock.now))

        PlacementEventBatcher.forget(in: defaults)
        XCTAssertNil(defaults.object(forKey: PlacementEventBatcher.key))
        XCTAssertTrue(makeBatcher().held.events.isEmpty)
    }

    func testRemoveLocalDataAndAccountDeletionForgetTheEvents() throws {
        let root = FileManager.default.temporaryDirectory.appending(path: "PlacementEventBatcherTests-\(UUID().uuidString)")
        defer { try? FileManager.default.removeItem(at: root) }
        let forgotten = Recorder()
        let remover = LocalDataRemover(
            storesDirectory: root.appending(path: "Stores"),
            labelPhotos: LabelPhotoFolders(root: root.appending(path: "LabelPhotos")),
            brewPhotos: BrewPhotoFolders(root: root.appending(path: "BrewPhotos")),
            forgetPlacementEvents: { forgotten.add() }
        )
        try remover.removeOtherAccounts(keeping: AccountID(subject: "placement-test"))
        XCTAssertEqual(forgotten.count, 1, "Remove local data")

        let local = AccountLocalData(
            storesDirectory: root.appending(path: "Stores"),
            labelPhotos: LabelPhotoFolders(root: root.appending(path: "LabelPhotos")),
            brewPhotos: BrewPhotoFolders(root: root.appending(path: "BrewPhotos")),
            catalogueImages: nil,
            forgetEntitlement: {},
            forgetPlacementEvents: { forgotten.add() }
        )
        local.removeCaches()
        XCTAssertEqual(forgotten.count, 2, "account deletion")
    }

    func testOnlyContractPlacementIdsAreKept() {
        let batcher = makeBatcher()
        batcher.record(.shown, placement: "Not An Id")
        batcher.record(.shown, placement: "ab")
        batcher.record(.shown, placement: "ok_id")
        XCTAssertEqual(batcher.held.events.map(\.placementID), ["ok_id"])
    }

    func testTheUTCDay() throws {
        XCTAssertEqual(PlacementEventBatcher.utcDay(of: Date(timeIntervalSince1970: 0)), "1970-01-01")
        XCTAssertEqual(PlacementEventBatcher.utcDay(of: Date(timeIntervalSince1970: 86_399)), "1970-01-01")
        XCTAssertEqual(PlacementEventBatcher.utcDay(of: Date(timeIntervalSince1970: 86_400)), "1970-01-02")
        XCTAssertEqual(PlacementEventBatcher.days(from: "2026-12-01", to: "2026-12-08"), 7)
        XCTAssertNil(PlacementEventBatcher.days(from: "nonsense", to: "2026-12-08"))
    }
}

/// A clock the test moves.
private final class FakeClock: Sendable {
    private let current = Locked(Date(timeIntervalSince1970: 1_796_000_000))

    var now: Date { current.value }

    func advance(days: Int) {
        current.change { now in now = now.addingTimeInterval(Double(days) * 86_400) }
    }
}

/// Records the batches; fails while `fails` is set.
private final class FakePlacementClient: PlacementEventSending, Sendable {
    private let sent = Locked<[API.PlacementEventsRequest]>([])
    private let failing = Locked(false)

    var requests: [API.PlacementEventsRequest] { sent.value }

    var fails: Bool {
        get { failing.value }
        set { failing.value = newValue }
    }

    func postPlacementEvents(_ request: API.PlacementEventsRequest) async throws {
        sent.change { requests in requests.append(request) }
        if fails {
            throw APIError.notFound
        }
    }
}

private final class Recorder: @unchecked Sendable {
    private let lock = NSLock()
    private var value = 0

    func add() {
        lock.lock()
        value += 1
        lock.unlock()
    }

    var count: Int {
        lock.lock()
        defer { lock.unlock() }
        return value
    }
}
