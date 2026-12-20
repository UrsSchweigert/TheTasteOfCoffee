import SwiftData
import XCTest
@testable import Cupmark

/// The incremental pull with the change cursor (M19-T61, ADR 0101) against `FakeSyncServer`: the cursor per list, the
/// same local result as a full pull (differential), one small request per list for an unchanged account, deletes, a
/// change that arrives twice, `full_resync`, a lost or refused cursor, the daily full pull, an older server, a list that
/// left an item out, and the cursors leaving with the account.
@MainActor
final class IncrementalPullTests: XCTestCase {
    private let labelPhotoRoot = LabelPhotoFixtures.temporaryDirectory()

    override func tearDown() {
        try? FileManager.default.removeItem(at: labelPhotoRoot)
        super.tearDown()
    }

    // MARK: - Fixtures

    private func id(_ n: Int) -> String {
        FakeSyncBackend.id(n)
    }

    private func serverBean(_ beanID: String) -> API.Bean {
        API.Bean(
            beanId: beanID,
            vocabularyVersion: Vocabulary.version,
            verified: true,
            barcode: nil,
            openFoodFactsMatch: false,
            openFoodFacts: nil,
            pickedAttributes: API.BeanAttributes(),
            operatorAttributes: API.BeanAttributes()
        )
    }

    private func shelfValues(beanID: String, finished: Bool = false) throws -> API.ShelfEntryInput {
        var values = try StoreFixtures.shelfEntryInput()
        values.beanId = beanID
        values.finished = finished
        return values
    }

    private func brewValues(shelfEntryID: String, minute: Int = 0, dose: Int = 180) throws -> API.BrewInput {
        var values = try StoreFixtures.brewInput()
        values.shelfEntryId = shelfEntryID
        let base = values.brewedAt.millisecondsSince1970
        values.brewedAt = try XCTUnwrap(API.Timestamp(millisecondsSince1970: base + Int64(minute) * 60_000))
        values.parameters.doseDg = dose
        return values
    }

    private func recipeValues(dose: Int = 180) throws -> API.RecipeInput {
        var parameters = try StoreFixtures.parameters()
        parameters.doseDg = dose
        return API.RecipeInput(vocabularyVersion: Vocabulary.version, parameters: parameters)
    }

    /// A server of contract 0.41.0 with a bean, two shelf entries, three brews and two recipes.
    private func seededServer() throws -> FakeSyncServer {
        let server = try FakeSyncServer()
        server.backend.setServesChangeCursor(true)
        server.backend.seed(bean: serverBean(id(901)))
        server.backend.seed(bean: serverBean(id(905)))
        server.backend.seed(shelfEntry: id(902), try shelfValues(beanID: id(901)))
        server.backend.seed(shelfEntry: id(903), try shelfValues(beanID: id(901)))
        for n in 0..<3 {
            server.backend.seed(brew: id(1000 + n), try brewValues(shelfEntryID: id(902), minute: n))
        }
        server.backend.seed(recipe: id(950), try recipeValues(dose: 150))
        server.backend.seed(recipe: id(951), try recipeValues(dose: 160))
        server.backend.seed(profile: API.Profile(locale: VocabularyLanguage.fallback, consent: API.Consent(contributeToAggregates: true)))
        return server
    }

    private struct PullDidNotComplete: Error {}

    private func completed(_ result: Puller.Result, file: StaticString = #filePath, line: UInt = #line) throws -> PullReport {
        guard case .completed(let report) = result else {
            XCTFail("pull did not complete: \(result)", file: file, line: line)
            throw PullDidNotComplete()
        }
        return report
    }

    private func puller(_ store: AccountStore, _ server: FakeSyncServer, clock: TestClock = TestClock()) -> Puller {
        Puller(store: store, client: server.client(), now: { clock.now })
    }

    /// The list requests since `start`, as `path` and the `updated_since` sent (nil for a full read).
    private func listReads(_ server: FakeSyncServer, from start: Int = 0) -> [String] {
        server.requests.dropFirst(start)
            .filter { request in request.method == "GET" && ["/shelf", "/brews", "/recipes"].contains(request.path) }
            .map { request in
                let since = request.queryItems.first { item in item.name == "updated_since" }?.value
                return since.map { value in "\(request.path) since \(value)" } ?? "\(request.path) full"
            }
    }

    /// The store's synced copy, by server id: the values as JSON with sorted keys, and the sync state.
    private func snapshot(_ store: AccountStore) throws -> [String: String] {
        let encoder = JSONEncoder()
        encoder.outputFormatting = .sortedKeys
        func text<Value: Encodable>(_ value: Value?) throws -> String {
            String(decoding: try encoder.encode(value), as: UTF8.self)
        }
        var result: [String: String] = [:]
        for entry in try store.context.fetch(FetchDescriptor<StoredShelfEntry>()) {
            result["shelf \(entry.serverID ?? "local")"] = try text(try? entry.apiInput()) + " \(entry.syncStateRaw)"
        }
        for brew in try store.context.fetch(FetchDescriptor<StoredBrew>()) {
            result["brew \(brew.serverID ?? "local")"] = try text(try? brew.apiInput(checksScale: false))
                + " \(brew.syncStateRaw) \(brew.shelfEntry?.serverID ?? "none")"
        }
        for recipe in try store.context.fetch(FetchDescriptor<StoredRecipe>()) {
            result["recipe \(recipe.serverID ?? "local")"] = try text(try? recipe.apiInput()) + " \(recipe.syncStateRaw)"
        }
        return result
    }

    // MARK: - The cursor per list

    func testTheFirstPullIsFullAndStoresOneCursorPerList() async throws {
        let server = try seededServer()
        let store = try AccountStore.inMemory()
        let clock = TestClock()

        let report = try completed(await puller(store, server, clock: clock).pull())

        XCTAssertEqual(listReads(server), ["/shelf full", "/brews full", "/recipes full"])
        XCTAssertEqual(report.incrementalLists, [])
        XCTAssertEqual(report.inserted, 2 + 3 + 2 + 1)
        for list in SyncList.allCases {
            let record = try XCTUnwrap(try store.syncCursor(for: list), list.rawValue)
            XCTAssertTrue(record.cursor.hasSuffix("x\(list.rawValue)"))
            XCTAssertEqual(record.fullPullAt, clock.now)
        }
    }

    func testAnUnchangedAccountAsksOnceWithTheCursorPerListAndChangesNothing() async throws {
        let server = try seededServer()
        let store = try AccountStore.inMemory()
        let clock = TestClock()
        _ = try completed(await puller(store, server, clock: clock).pull())
        let before = try snapshot(store)
        let cursors = try SyncList.allCases.map { list in try XCTUnwrap(try store.syncCursor(for: list)).cursor }
        let start = server.requests.count
        clock.advance(60)

        let report = try completed(await puller(store, server, clock: clock).pull())

        XCTAssertEqual(listReads(server, from: start), zip(["/shelf", "/brews", "/recipes"], cursors).map { path, cursor in "\(path) since \(cursor)" })
        // One page each: an empty answer has no next cursor.
        XCTAssertFalse(server.requests.dropFirst(start).contains { request in request.queryItems.contains { item in item.name == "cursor" } })
        XCTAssertEqual(report.incrementalLists, Set(SyncList.allCases))
        XCTAssertEqual([report.inserted, report.updated, report.removed, report.skippedItems], [0, 0, 0, 0])
        XCTAssertEqual(try snapshot(store), before)
        // The full read's time stays: an incremental read is not a full one.
        XCTAssertEqual(try store.syncCursor(for: .brews)?.fullPullAt, clock.now.addingTimeInterval(-60))
    }

    /// The differential: a device that follows the changes with its cursor ends with the same copy as a device that
    /// pulls everything once.
    func testAnIncrementalPullEndsWithTheSameCopyAsAFullPull() async throws {
        let server = try seededServer()
        let following = try AccountStore.inMemory()
        let clock = TestClock()
        _ = try completed(await puller(following, server, clock: clock).pull())

        // Changes on another device: a brew edited, one deleted, one added, a bag added on a new bean, the empty bag
        // deleted, a recipe edited and one deleted.
        server.backend.seed(brew: id(1000), try brewValues(shelfEntryID: id(902), minute: 0, dose: 210))
        server.backend.remove(brew: id(1001))
        server.backend.seed(brew: id(1003), try brewValues(shelfEntryID: id(902), minute: 9))
        server.backend.seed(shelfEntry: id(904), try shelfValues(beanID: id(905)))
        server.backend.seed(brew: id(1004), try brewValues(shelfEntryID: id(904), minute: 12))
        server.backend.remove(shelfEntry: id(903))
        server.backend.seed(recipe: id(950), try recipeValues(dose: 175))
        server.backend.remove(recipe: id(951))
        clock.advance(60)
        let start = server.requests.count

        let report = try completed(await puller(following, server, clock: clock).pull())

        XCTAssertEqual(report.incrementalLists, Set(SyncList.allCases))
        XCTAssertEqual(listReads(server, from: start).map { line in line.hasSuffix("full") }, [false, false, false])
        XCTAssertEqual(report.inserted, 3, "the brews 1003 and 1004 and the bag 904")
        XCTAssertEqual(report.updated, 2, "the brew 1000 and the recipe 950")
        XCTAssertEqual(report.removed, 3, "the brew 1001, the bag 903 and the recipe 951")

        let fresh = try AccountStore.inMemory()
        _ = try completed(await puller(fresh, server, clock: clock).pull())
        XCTAssertEqual(try snapshot(following), try snapshot(fresh))
        XCTAssertNil(try following.brew(serverID: id(1001)))
        XCTAssertNil(try following.shelfEntry(serverID: id(903)))
        XCTAssertEqual(try following.brew(serverID: id(1004))?.shelfEntry?.bean?.serverID, id(905))
    }

    func testAChangeThatArrivesTwiceChangesNothingTheSecondTime() async throws {
        let server = try seededServer()
        server.backend.setCursorOverlap(1)
        let store = try AccountStore.inMemory()
        let clock = TestClock()
        _ = try completed(await puller(store, server, clock: clock).pull())
        server.backend.seed(recipe: id(952), try recipeValues(dose: 190))

        let first = try completed(await puller(store, server, clock: clock).pull())
        XCTAssertEqual(first.inserted, 1)
        // The overlap sends the same recipe again: upserted by id, so no second copy.
        let again = try completed(await puller(store, server, clock: clock).pull())
        XCTAssertEqual([again.inserted, again.updated, again.removed], [0, 0, 0])
        XCTAssertEqual(try store.recipes().filter { recipe in recipe.serverID == id(952) }.count, 1)
    }

    func testADeleteArrivesAndAPendingItemOrAnUnknownIDIsKept() async throws {
        let server = try seededServer()
        let store = try AccountStore.inMemory()
        let clock = TestClock()
        _ = try completed(await puller(store, server, clock: clock).pull())
        // Edited here and not sent: it keeps its values until its operation is answered.
        let edited = try XCTUnwrap(try store.recipe(serverID: id(951)))
        try store.update(edited) { item in
            item.doseDg = 120
        }
        server.backend.remove(recipe: id(951))
        server.backend.remove(brew: id(1002))
        // An id this device never had.
        server.backend.seed(recipe: id(960), try recipeValues())
        server.backend.remove(recipe: id(960))

        let report = try completed(await puller(store, server, clock: clock).pull())

        XCTAssertEqual(report.incrementalLists, Set(SyncList.allCases))
        XCTAssertEqual(report.removed, 1)
        XCTAssertNil(try store.brew(serverID: id(1002)))
        XCTAssertEqual(try store.recipe(serverID: id(951))?.doseDg, 120)
        XCTAssertNil(try store.recipe(serverID: id(960)))
    }

    func testAShelfEntryDeletedThereStaysWhileABrewHereStillNamesIt() async throws {
        let server = try seededServer()
        let store = try AccountStore.inMemory()
        let clock = TestClock()
        _ = try completed(await puller(store, server, clock: clock).pull())
        // A brew made here on the empty bag, not sent yet, while the bag is deleted on another device.
        let entry = try XCTUnwrap(try store.shelfEntry(serverID: id(903)))
        try store.addBrew(shelfEntry: entry) { try StoredBrew(try brewValues(shelfEntryID: id(903), minute: 30)) }
        server.backend.remove(shelfEntry: id(903))

        let report = try completed(await puller(store, server, clock: clock).pull())

        XCTAssertEqual(report.incrementalLists, Set(SyncList.allCases))
        XCTAssertNotNil(try store.shelfEntry(serverID: id(903)), "the brew waiting to be sent keeps its bag")
    }

    // MARK: - Falling back to a full read

    func testFullResyncReadsTheListAgainInFullInTheSamePull() async throws {
        let server = try seededServer()
        let store = try AccountStore.inMemory()
        let clock = TestClock()
        _ = try completed(await puller(store, server, clock: clock).pull())
        server.backend.expireChangeCursors()
        server.backend.remove(brew: id(1000))
        clock.advance(3600)
        let start = server.requests.count

        let report = try completed(await puller(store, server, clock: clock).pull())

        let reads = listReads(server, from: start)
        XCTAssertEqual(reads.map { line in line.components(separatedBy: " ").first ?? "" }, ["/shelf", "/shelf", "/brews", "/brews", "/recipes", "/recipes"])
        XCTAssertEqual(reads.map { line in line.hasSuffix("full") }, [false, true, false, true, false, true])
        XCTAssertEqual(report.incrementalLists, [])
        XCTAssertEqual(report.removed, 1)
        XCTAssertNil(try store.brew(serverID: id(1000)))
        XCTAssertEqual(try store.syncCursor(for: .brews)?.fullPullAt, clock.now, "the full read starts a new day")
    }

    func testALostCursorRecoversWithAFullRead() async throws {
        let server = try seededServer()
        let store = try AccountStore.inMemory()
        let clock = TestClock()
        _ = try completed(await puller(store, server, clock: clock).pull())
        // Lost: no record. Broken: not the contract's pattern. Refused: the server answers 400 (here another list's).
        try store.writeAndSave {
            try store.stageSyncCursor(nil, fullPullAt: nil, for: .shelf)
            try XCTUnwrap(try store.syncCursor(for: .brews)).cursor = "not a cursor"
            let recipes = try XCTUnwrap(try store.syncCursor(for: .recipes))
            recipes.cursor = "c1xbrews"
        }
        server.backend.seed(recipe: id(952), try recipeValues(dose: 199))
        let start = server.requests.count

        let report = try completed(await puller(store, server, clock: clock).pull())

        XCTAssertEqual(listReads(server, from: start), ["/shelf full", "/brews full", "/recipes since c1xbrews", "/recipes full"])
        XCTAssertEqual(report.incrementalLists, [])
        XCTAssertNotNil(try store.recipe(serverID: id(952)))
        for list in SyncList.allCases {
            XCTAssertTrue(try XCTUnwrap(try store.syncCursor(for: list)).cursor.hasSuffix("x\(list.rawValue)"), list.rawValue)
        }
    }

    func testAListThatLeftAnItemOutKeepsNoCursorAndIsReadInFullNextTime() async throws {
        let server = try seededServer()
        let store = try AccountStore.inMemory()
        let clock = TestClock()
        _ = try completed(await puller(store, server, clock: clock).pull())
        // A brew on a bag the device cannot have: its shelf entry is not on the server.
        server.backend.seed(brew: id(1010), try brewValues(shelfEntryID: id(999), minute: 40))

        let report = try completed(await puller(store, server, clock: clock).pull())

        XCTAssertEqual(report.unresolvedItems, 1)
        XCTAssertNil(try store.syncCursor(for: .brews))
        XCTAssertNotNil(try store.syncCursor(for: .shelf))
        let start = server.requests.count
        _ = try completed(await puller(store, server, clock: clock).pull())
        XCTAssertEqual(listReads(server, from: start).map { line in line.hasSuffix("full") }, [false, true, false])
    }

    func testAnOlderServerWithoutCursorsIsReadInFullEveryTime() async throws {
        let server = try seededServer()
        server.backend.setServesChangeCursor(false)
        let store = try AccountStore.inMemory()
        let clock = TestClock()

        _ = try completed(await puller(store, server, clock: clock).pull())
        server.backend.remove(recipe: id(951))
        let report = try completed(await puller(store, server, clock: clock).pull())

        XCTAssertEqual(listReads(server), Array(repeating: ["/shelf full", "/brews full", "/recipes full"], count: 2).flatMap { $0 })
        XCTAssertEqual(report.removed, 1)
        XCTAssertTrue(try store.context.fetch(FetchDescriptor<StoredSyncCursor>()).isEmpty)
    }

    private struct SaveRefused: Error {}

    func testAMergeWhoseSaveFailsKeepsTheOldCursorAndItsFullReadTime() async throws {
        let server = try seededServer()
        let store = try AccountStore.inMemory()
        let clock = TestClock()
        _ = try completed(await puller(store, server, clock: clock).pull())
        let before = try SyncList.allCases.map { list in try XCTUnwrap(try store.syncCursor(for: list)) }.map { record in (record.cursor, record.fullPullAt) }
        server.backend.seed(recipe: id(952), try recipeValues(dose: 199))
        clock.advance(Puller.fullPullInterval)
        store.willSave = { throw SaveRefused() }

        let result = await puller(store, server, clock: clock).pull()

        XCTAssertEqual(result, .storeFailed)
        store.willSave = nil
        let after = try SyncList.allCases.map { list in try XCTUnwrap(try store.syncCursor(for: list)) }.map { record in (record.cursor, record.fullPullAt) }
        XCTAssertEqual(after.map(\.0), before.map(\.0))
        XCTAssertEqual(after.map(\.1), before.map(\.1))
        XCTAssertNil(try store.recipe(serverID: id(952)))
        // The next pull still reads in full (the day has passed) and takes the recipe.
        let report = try completed(await puller(store, server, clock: clock).pull())
        XCTAssertEqual(report.incrementalLists, [])
        XCTAssertNotNil(try store.recipe(serverID: id(952)))
    }

    // MARK: - Discarding a refused change (review of M19-T61)

    /// An edit the server refuses (400) is parked; discarding it must give the item the server's values back, although
    /// the item did not change on the server and an incremental read would not carry it.
    func testDiscardingARefusedEditRestoresTheServerValuesOnTheNextPull() async throws {
        let server = try seededServer()
        let store = try AccountStore.inMemory()
        let clock = TestClock()
        _ = try completed(await puller(store, server, clock: clock).pull())
        let recipe = try XCTUnwrap(try store.recipe(serverID: id(950)))
        try store.update(recipe) { item in
            item.doseDg = 120
        }
        server.backend.setOverride { request in request.method == "PUT" ? StubResponse(status: 400) : nil }
        let engine = SyncEngine(store: store, client: server.client(), now: { clock.now }, jitter: { 1 }, sleep: { _ in })
        _ = await engine.drain()
        let issue = try XCTUnwrap(try store.syncIssues().first { item in item.localID == recipe.localID })
        XCTAssertTrue(issue.isParked)

        try store.discard(issue)

        XCTAssertNil(try store.syncCursor(for: .recipes), "the list is read in full next time")
        XCTAssertNotNil(try store.syncCursor(for: .shelf))
        let report = try completed(await puller(store, server, clock: clock).pull())
        XCTAssertFalse(report.incrementalLists.contains(.recipes))
        XCTAssertEqual(try store.recipe(serverID: id(950))?.doseDg, 150)
        XCTAssertNotNil(try store.syncCursor(for: .recipes))
    }

    /// A brew made here on a bag that another device deleted keeps the bag until the brew is gone; when its create is
    /// refused and discarded, the next pull reads the shelf in full and the bag goes too.
    func testDiscardingABrewThatKeptADeletedBagLetsTheNextPullRemoveTheBag() async throws {
        let server = try seededServer()
        let store = try AccountStore.inMemory()
        let clock = TestClock()
        _ = try completed(await puller(store, server, clock: clock).pull())
        let entry = try XCTUnwrap(try store.shelfEntry(serverID: id(903)))
        var brew = try StoredBrew(try brewValues(shelfEntryID: id(903), minute: 30))
        try store.addBrew(&brew, shelfEntry: entry)
        server.backend.remove(shelfEntry: id(903))
        _ = try completed(await puller(store, server, clock: clock).pull())
        XCTAssertNotNil(try store.shelfEntry(serverID: id(903)), "kept for the brew")
        // The brew's create is refused: its bag is gone on the server (404 parks it).
        let engine = SyncEngine(store: store, client: server.client(), now: { clock.now }, jitter: { 1 }, sleep: { _ in })
        _ = await engine.drain()
        let issue = try XCTUnwrap(try store.syncIssues().first { item in item.localID == brew.localID })

        try store.discard(issue)

        XCTAssertNil(try store.syncCursor(for: .brews))
        XCTAssertNil(try store.syncCursor(for: .shelf))
        let report = try completed(await puller(store, server, clock: clock).pull())
        XCTAssertFalse(report.incrementalLists.contains(.shelf))
        XCTAssertNil(try store.shelfEntry(serverID: id(903)))
    }

    // MARK: - The daily full read

    /// A curator's publish is not a change of the person's data, so an incremental read does not carry it (ADR 0101);
    /// the daily full read does. Here a change the fake does not count as one stands for it.
    func testAChangeAnIncrementalReadDoesNotCarryReachesTheDeviceWithinADay() async throws {
        let server = try seededServer()
        let store = try AccountStore.inMemory()
        let clock = TestClock()
        let start = clock.now
        _ = try completed(await puller(store, server, clock: clock).pull())
        server.backend.seedQuietly(shelfEntry: id(902), try shelfValues(beanID: id(901), finished: true))

        clock.advance(Puller.fullPullInterval - 60)
        let sameDay = try completed(await puller(store, server, clock: clock).pull())
        XCTAssertEqual(sameDay.incrementalLists, Set(SyncList.allCases))
        XCTAssertEqual(try store.shelfEntry(serverID: id(902))?.finished, false)

        clock.advance(60)
        let nextDay = try completed(await puller(store, server, clock: clock).pull())
        XCTAssertEqual(nextDay.incrementalLists, [])
        XCTAssertEqual(try store.shelfEntry(serverID: id(902))?.finished, true)
        XCTAssertEqual(try store.syncCursor(for: .shelf)?.fullPullAt, start.addingTimeInterval(Puller.fullPullInterval))
    }

    func testAClockSetBackReadsInFull() async throws {
        let server = try seededServer()
        let store = try AccountStore.inMemory()
        let clock = TestClock()
        _ = try completed(await puller(store, server, clock: clock).pull())
        clock.advance(-60)

        let report = try completed(await puller(store, server, clock: clock).pull())

        XCTAssertEqual(report.incrementalLists, [])
    }

    // MARK: - The cursors leave with the account

    func testLeavingTheAccountRemovesItsCursors() async throws {
        let server = try seededServer()
        let client = server.client()
        let store = try AccountStore.inMemory()
        let host = SyncHost(
            makeStore: { _ in store },
            makeEngine: { _, store in SyncEngine(store: store, client: client) },
            makePuller: { _, store in Puller(store: store, client: client) },
            labelPhotos: LabelPhotoFolders(root: labelPhotoRoot)
        )
        host.switchTo(AccountID(subject: AuthFixtures.subject))
        let deadline = Date().addingTimeInterval(10)
        while host.lastPull == nil, Date() < deadline {
            try await Task.sleep(for: .milliseconds(10))
        }
        XCTAssertNotNil(host.lastPull)
        XCTAssertEqual(try store.context.fetch(FetchDescriptor<StoredSyncCursor>()).count, 3)

        host.switchTo(nil)

        XCTAssertTrue(try store.context.fetch(FetchDescriptor<StoredSyncCursor>()).isEmpty)
        XCTAssertEqual(try store.recipes().count, 2, "the account's data stays with its store")
    }

    func testClearingCursorsSavesAndAnEmptyStoreIsFine() throws {
        let store = try AccountStore.inMemory()
        try store.clearSyncCursors()
        try store.writeAndSave {
            try store.stageSyncCursor("c1xshelf", fullPullAt: Date(timeIntervalSince1970: 1), for: .shelf)
            try store.stageSyncCursor("c2xshelf", fullPullAt: nil, for: .shelf)
        }
        XCTAssertEqual(try store.syncCursor(for: .shelf)?.cursor, "c2xshelf")
        XCTAssertEqual(try store.syncCursor(for: .shelf)?.fullPullAt, Date(timeIntervalSince1970: 1))

        try store.clearSyncCursors()

        XCTAssertFalse(store.context.hasChanges)
        XCTAssertNil(try store.syncCursor(for: .shelf))
    }
}
