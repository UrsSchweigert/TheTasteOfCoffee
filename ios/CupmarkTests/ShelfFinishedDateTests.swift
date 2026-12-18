import SwiftData
import XCTest
@testable import Cupmark

/// The day a bag was finished (ADR 0086 point 3), kept in the local store as `StoredShelfEntry.finishedDateRaw`.
///
/// Switching a bag to finished (the switch on the bag screen or the swipe on the shelf) records the person's own
/// calendar day; putting it back clears it; an edit of another value, a change of coffee and a pull without a server day
/// keep it. A store of version 14 migrates with every bag on no date (no backfill). The sync of the day is in
/// `ShelfFinishedDateSyncTests`.
@MainActor
final class ShelfFinishedDateTests: XCTestCase {
    private struct WriteFailed: Error {}

    private let account = AccountID(subject: AuthFixtures.subject)
    private var folders: [URL] = []

    override func tearDown() async throws {
        for folder in folders {
            try? FileManager.default.removeItem(at: folder)
        }
        folders = []
        // No super call: XCTest's own async tearDown only reports success, and calling it from the main actor would
        // send `self` off it, which Swift 6.1 rejects.
    }

    /// 2026-12-17 20:30 UTC: still the 17th in Berlin, already the 18th in Auckland.
    private let evening = Date(timeIntervalSince1970: 1_797_539_400)

    private func berlin() throws -> Calendar {
        try StoreFixtures.calendar("Europe/Berlin")
    }

    private func auckland() throws -> Calendar {
        try StoreFixtures.calendar("Pacific/Auckland")
    }

    private func queue(_ store: AccountStore) throws -> [String] {
        try store.outboxOperations().map { operation in "\(operation.actionRaw) \(operation.resourceRaw)" }
    }

    // MARK: - The migration

    private func newFolder() throws -> URL {
        let folder = FileManager.default.temporaryDirectory
            .appending(path: "ShelfFinishedDateTests-\(UUID().uuidString)", directoryHint: .isDirectory)
        folders.append(folder)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        return folder
    }

    /// Writes a store with the previous schema (version 14, no plan): a synced bean with one finished bag and one bag on
    /// the shelf. Returns the local ids of the finished bag and the current one.
    private func writeVersion14Store(in folder: URL) throws -> (finished: UUID, current: UUID) {
        let schema = Schema(versionedSchema: CupmarkSchemaV14.self)
        let configuration = ModelConfiguration(
            try StoreLocation.fileStem(for: account),
            schema: schema,
            url: try StoreLocation.fileURL(for: account, in: folder),
            allowsSave: true,
            cloudKitDatabase: .none
        )
        let container = try ModelContainer(for: schema, configurations: configuration)
        let context = ModelContext(container)
        let bean = CupmarkSchemaV13.StoredBean(serverID: StoreFixtures.beanID)
        bean.syncStateRaw = SyncState.synced.rawValue
        context.insert(bean)
        let finished = CupmarkSchemaV13.StoredShelfEntry(serverID: "01JD00000000000000000SHEF7", purchaseDate: try StoreFixtures.day("2026-11-20"))
        finished.syncStateRaw = SyncState.synced.rawValue
        finished.roastDateRaw = "2026-11-18"
        finished.finished = true
        context.insert(finished)
        finished.bean = bean
        let current = CupmarkSchemaV13.StoredShelfEntry(serverID: "01JD00000000000000000SHEF8", purchaseDate: try StoreFixtures.day("2026-11-21"))
        current.syncStateRaw = SyncState.synced.rawValue
        current.position = 0
        context.insert(current)
        current.bean = bean
        try context.save()
        return (finished.localID, current.localID)
    }

    func testAVersion14StoreMigratesWithNoFinishedDateAndEveryOtherValueKept() throws {
        let folder = try newFolder()
        let ids = try writeVersion14Store(in: folder)
        let file = try StoreLocation.fileURL(for: account, in: folder)
        XCTAssertFalse(StoreOpening.isOfAnotherSchema(file), "version 14 is a known schema, never reset")

        let store = try AccountStore.open(for: account, in: folder)

        XCTAssertEqual(store.openOutcome, .opened)
        let finished = try XCTUnwrap(try store.shelfEntry(localID: ids.finished))
        XCTAssertTrue(finished.finished)
        XCTAssertNil(finished.finishedDateRaw, "no backfill: the day is not known")
        XCTAssertNil(finished.finishedDate)
        XCTAssertEqual(finished.purchaseDateRaw, "2026-11-20")
        XCTAssertEqual(finished.roastDateRaw, "2026-11-18")
        XCTAssertEqual(finished.syncState, .synced)
        XCTAssertEqual(finished.bean?.serverID, StoreFixtures.beanID)
        let current = try XCTUnwrap(try store.shelfEntry(localID: ids.current))
        XCTAssertFalse(current.finished)
        XCTAssertNil(current.finishedDateRaw)
        XCTAssertEqual(current.position, 0)
        XCTAssertTrue(try store.outboxOperations().isEmpty, "the migration queues nothing")
    }

    func testADateWrittenAfterTheMigrationIsThereAfterAReopen() throws {
        let folder = try newFolder()
        let ids = try writeVersion14Store(in: folder)
        do {
            let store = try AccountStore.open(for: account, in: folder)
            let current = try XCTUnwrap(try store.shelfEntry(localID: ids.current))
            XCTAssertTrue(try store.setFinished(true, for: current, now: evening, calendar: try berlin()))
        }

        let reopened = try AccountStore.open(for: account, in: folder)

        XCTAssertEqual(try reopened.shelfEntry(localID: ids.current)?.finishedDateRaw, "2026-12-17")
        XCTAssertNil(try reopened.shelfEntry(localID: ids.finished)?.finishedDateRaw)
    }

    // MARK: - Flip, unflip, flip again

    func testFinishingSetsTheLocalDayPuttingBackClearsItAndFinishingAgainSetsTheNewDay() throws {
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        XCTAssertNil(entry.finishedDateRaw)

        XCTAssertTrue(try store.setFinished(true, for: entry, now: evening, calendar: try auckland()))
        XCTAssertEqual(entry.finishedDateRaw, "2026-12-18", "the person's own calendar day, not the UTC day")
        XCTAssertEqual(entry.finishedDate, try StoreFixtures.day("2026-12-18"))

        XCTAssertTrue(try store.setFinished(false, for: entry, now: evening, calendar: try auckland()))
        XCTAssertFalse(entry.finished)
        XCTAssertNil(entry.finishedDateRaw)

        let later = evening.addingTimeInterval(3 * 86_400)
        XCTAssertTrue(try store.setFinished(true, for: entry, now: later, calendar: try berlin()))
        XCTAssertEqual(entry.finishedDateRaw, "2026-12-20")
        // On disk, and still one queued update.
        let other = ModelContext(store.container)
        XCTAssertEqual(try other.fetch(FetchDescriptor<StoredShelfEntry>()).first?.finishedDateRaw, "2026-12-20")
        XCTAssertEqual(try queue(store), ["update shelf_entry"])
    }

    func testFinishingAgainWithTheSameValueKeepsTheFirstDay() throws {
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        try store.setFinished(true, for: entry, now: evening, calendar: try berlin())

        XCTAssertFalse(try store.setFinished(true, for: entry, now: evening.addingTimeInterval(86_400), calendar: try berlin()))

        XCTAssertEqual(entry.finishedDateRaw, "2026-12-17")
    }

    func testAFailedFinishLeavesNoDate() throws {
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        store.willSave = { throw WriteFailed() }

        XCTAssertThrowsError(try store.setFinished(true, for: entry, now: evening, calendar: try berlin()))

        store.willSave = nil
        XCTAssertFalse(entry.finished)
        XCTAssertNil(entry.finishedDateRaw)
        let other = ModelContext(store.container)
        XCTAssertNil(try other.fetch(FetchDescriptor<StoredShelfEntry>()).first?.finishedDateRaw)
    }

    func testTheSwipeOnTheShelfSetsAndClearsTheDay() throws {
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        let now = evening
        let shelf = ShelfModel(store: store, now: { now }, calendar: try auckland())

        XCTAssertTrue(shelf.setFinished(true, rowID: entry.localID))
        XCTAssertEqual(entry.finishedDateRaw, "2026-12-18")

        XCTAssertTrue(shelf.setFinished(false, rowID: entry.localID))
        XCTAssertNil(entry.finishedDateRaw)
    }

    func testTheSwitchOnTheBagScreenSetsAndClearsTheDay() throws {
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        let now = evening
        let editor = ShelfEntryEditorModel(mode: .edit(entry.localID), store: store, now: { now }, calendar: try berlin())

        editor.setFinished(true)
        XCTAssertEqual(entry.finishedDateRaw, "2026-12-17")

        editor.setFinished(false)
        XCTAssertNil(entry.finishedDateRaw)
    }

    // MARK: - What keeps the date

    func testAnEditOfAnotherValueKeepsTheDate() throws {
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        try store.setFinished(true, for: entry, now: evening, calendar: try berlin())
        let now = evening.addingTimeInterval(5 * 86_400)
        let editor = ShelfEntryEditorModel(mode: .edit(entry.localID), store: store, now: { now }, calendar: try berlin())
        let size = try StoreFixtures.last(Vocabulary.BagSize.self)
        let band = try StoreFixtures.first(Vocabulary.PriceBand.self)

        editor.setBagSize(size)
        editor.setPriceBand(band)

        XCTAssertEqual(entry.bagSize, size)
        XCTAssertEqual(entry.priceBand, band)
        XCTAssertTrue(entry.finished)
        XCTAssertEqual(entry.finishedDateRaw, "2026-12-17", "the day it was finished, not the day of the edit")
    }

    func testAppliedDraftValuesKeepTheDateUnlessFinishedChanges() throws {
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        try store.setFinished(true, for: entry, now: evening, calendar: try berlin())

        var draft = ShelfEntryDraft(entry)
        draft.roastDate = nil
        try store.update(entry) { stored in draft.apply(to: stored) }
        XCTAssertNil(entry.roastDateRaw)
        XCTAssertEqual(entry.finishedDateRaw, "2026-12-17")

        draft.finished = false
        try store.update(entry) { stored in draft.apply(to: stored) }
        XCTAssertFalse(entry.finished)
        XCTAssertNil(entry.finishedDateRaw, "a draft that puts the bag back clears the day as the switch does")
    }

    func testChangingTheCoffeeKeepsTheDate() throws {
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        try store.setFinished(true, for: entry, now: evening, calendar: try berlin())
        var other = StoredBean(serverID: "01JD000000000000000000BEA2")
        try store.addBean(&other, syncState: .synced)

        XCTAssertTrue(try store.changeCoffee(of: entry, to: other))

        XCTAssertEqual(entry.bean?.localID, other.localID)
        XCTAssertTrue(entry.finished)
        XCTAssertEqual(entry.finishedDateRaw, "2026-12-17")
    }

    func testThePullsValuesKeepTheLocalDate() throws {
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        try store.setFinished(true, for: entry, now: evening, calendar: try berlin())

        // The server's values of the bag, edited elsewhere, without a finished date.
        var server = try StoreFixtures.shelfEntryInput()
        server.finished = true
        server.bagSize = try StoreFixtures.last(Vocabulary.BagSize.self)
        entry.apply(server)
        XCTAssertEqual(entry.finishedDateRaw, "2026-12-17")

        // A server value that says the bag is back on the shelf clears it: a bag on the shelf has no day.
        server.finished = false
        entry.apply(server)
        XCTAssertNil(entry.finishedDateRaw)
    }

    func testAPullOfTheSyncedBagKeepsTheLocalDate() async throws {
        let store = try AccountStore.inMemory()
        let server = try FakeSyncServer()
        server.backend.seed(bean: try StoreFixtures.bean())
        // A synced finished bag with its day; the server holds it finished, without a day, and with another bag size
        // (an edit made elsewhere).
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        entry.finished = true
        entry.finishedDateRaw = "2026-12-17"
        try store.context.save()
        var values = try StoreFixtures.shelfEntryInput()
        values.finished = true
        values.bagSize = try StoreFixtures.last(Vocabulary.BagSize.self)
        server.backend.seed(shelfEntry: StoreFixtures.shelfEntryID, values)

        let result = await Puller(store: store, client: server.client()).pull()
        guard case .completed(let report) = result else {
            return XCTFail("pull did not complete: \(result)")
        }

        XCTAssertEqual(report.updated, 1)
        XCTAssertEqual(entry.bagSize, try StoreFixtures.last(Vocabulary.BagSize.self))
        XCTAssertTrue(entry.finished)
        XCTAssertEqual(entry.finishedDateRaw, "2026-12-17")
        XCTAssertEqual(entry.syncState, .synced)
        XCTAssertTrue(try store.outboxOperations().isEmpty)
    }

    // MARK: - Sent

    func testTheBodyOfAFinishedBagCarriesTheDate() throws {
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        try store.setFinished(true, for: entry, now: evening, calendar: try berlin())

        let input = try entry.apiInput()

        XCTAssertEqual(input.finished, true)
        XCTAssertEqual(input.finishedDate, try StoreFixtures.day("2026-12-17"))
    }
}
