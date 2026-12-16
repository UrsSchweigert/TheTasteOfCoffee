import SwiftData
import XCTest
@testable import Cupmark

/// A stored bag saves every change at once (M2-T168, ADR 0068), through `ShelfEntryEditorModel`, the store, the outbox,
/// the engine and the pull, against `FakeSyncServer`.
/// - Opening the screen and leaving it without a change writes and queues nothing.
/// - Each change is one local write with one queued update; changes in a row stay one operation and reach the server
///   with the last values; one made while a `PUT` is on its way goes out after it, in order.
/// - A change is made on the bag as it is in the store, never on an older copy the screen holds: a pull or another
///   write meanwhile is not undone.
/// - A failed write says so and the screen shows the stored value; a parked operation keeps the change on the device.
/// - An id of a newer vocabulary is kept until the person picks another value of that list.
@MainActor
final class BagAutosaveTests: XCTestCase {
    private struct Harness {
        let store: AccountStore
        let server: FakeSyncServer
        let engine: SyncEngine
        let clock: TestClock
    }

    private struct WriteFailed: Error {}

    private func makeHarness() throws -> Harness {
        let store = try AccountStore.inMemory()
        let server = try FakeSyncServer()
        let clock = TestClock()
        let engine = SyncEngine(
            store: store,
            client: server.client(),
            now: { clock.now },
            jitter: { 1 },
            sleep: { _ in }
        )
        return Harness(store: store, server: server, engine: engine, clock: clock)
    }

    /// The fixture bag, on the server and synced on the device.
    private func syncedBag(_ harness: Harness) throws -> StoredShelfEntry {
        harness.server.backend.seed(bean: try StoreFixtures.bean())
        harness.server.backend.seed(shelfEntry: StoreFixtures.shelfEntryID, try StoreFixtures.shelfEntryInput())
        return try StoreFixtures.syncedShelfEntry(in: harness.store)
    }

    private func editor(_ entry: StoredShelfEntry, _ store: AccountStore) throws -> ShelfEntryEditorModel {
        let now = try XCTUnwrap(ISO8601DateFormatter().date(from: "2026-11-25T10:00:00Z"))
        return ShelfEntryEditorModel(mode: .edit(entry.localID), store: store, now: { now }, calendar: try calendar())
    }

    private func calendar() throws -> Calendar {
        try StoreFixtures.calendar("Europe/Berlin")
    }

    private func date(_ day: String) throws -> Date {
        try XCTUnwrap(ShelfDates.date(of: try StoreFixtures.day(day), calendar: try calendar()))
    }

    private func queue(_ store: AccountStore) throws -> [String] {
        try store.outboxOperations().map { operation in
            "\(operation.actionRaw) \(operation.resourceRaw)\(operation.parked ? " parked" : "")"
        }
    }

    private func sentShelfBodies(_ server: FakeSyncServer) throws -> [API.ShelfEntryInput] {
        try server.requests.filter { request in request.method == "PUT" }.map { request in
            try JSONDecoder().decode(API.ShelfEntryInput.self, from: XCTUnwrap(request.body))
        }
    }

    /// Counts the store's saves while it lives. Saves are posted on the main thread, where the tests read it.
    /// Counts the store's saves. The observer's closure holds only the count (`Locked`), not the counter.
    private final class SaveCounter {
        private let saves = Locked(0)
        private var token: NSObjectProtocol?

        var count: Int { saves.value }

        init(_ store: AccountStore) {
            let saves = saves
            token = NotificationCenter.default.addObserver(forName: AccountStore.didSaveNotification, object: store, queue: nil) { _ in
                saves.change { count in count += 1 }
            }
        }

        deinit {
            if let token {
                NotificationCenter.default.removeObserver(token)
            }
        }
    }

    // MARK: - No change, no write

    /// What the screen's controls hand back when the person opens a group and leaves it as it is: every value as it
    /// is, the coffee as it is.
    func testOpeningAndLeavingWithoutAChangeWritesAndQueuesNothing() throws {
        let harness = try makeHarness()
        let entry = try syncedBag(harness)
        let counter = SaveCounter(harness.store)
        let model = try editor(entry, harness.store)

        model.setPurchaseDate(model.purchaseDateValue)
        model.setHasRoastDate(model.hasRoastDate)
        model.setRoastDate(model.roastDateValue)
        model.setBagSize(model.draft.bagSize)
        model.setPriceBand(model.draft.priceBand)
        for field in BeanAttributeField.allCases {
            model.setAttribute(model.attributeID(for: field), for: field)
        }
        let current = try XCTUnwrap(entry.bean)
        XCTAssertFalse(try harness.store.changeCoffee(of: entry, to: current), "the same coffee writes nothing")
        model.refresh()

        XCTAssertEqual(counter.count, 0, "no save at all")
        XCTAssertEqual(try queue(harness.store), [])
        XCTAssertEqual(entry.syncState, .synced)
        XCTAssertNil(model.failure)
        XCTAssertFalse(model.canSave, "a stored bag has no Save")
        XCTAssertNil(model.save())
    }

    /// The purchase date and the roast date are shown once, in "Information" (M2-T179): each one set there writes once
    /// and queues one update.
    func testTheDatesSetFromInformationWriteOnceAndQueueOneUpdate() throws {
        let harness = try makeHarness()
        let entry = try syncedBag(harness)
        let counter = SaveCounter(harness.store)
        let model = try editor(entry, harness.store)

        model.setPurchaseDate(try date("2026-11-22"))
        XCTAssertEqual(counter.count, 1, "one save")
        XCTAssertEqual(entry.purchaseDate, try StoreFixtures.day("2026-11-22"))
        XCTAssertEqual(try queue(harness.store), ["update shelf_entry"])

        model.setHasRoastDate(true)
        XCTAssertTrue(model.hasRoastDate)
        model.setRoastDate(try date("2026-11-15"))
        XCTAssertEqual(entry.roastDate, try StoreFixtures.day("2026-11-15"))
        model.setHasRoastDate(false)
        XCTAssertNil(entry.roastDate)
        XCTAssertEqual(try queue(harness.store), ["update shelf_entry"], "the changes stay one operation")
    }

    // MARK: - Each change at once

    func testEveryChangeIsWrittenAsItIsMadeOfflineToo() throws {
        let harness = try makeHarness()
        let entry = try syncedBag(harness)
        var other = StoredBean(API.Bean(
            beanId: FakeSyncBackend.id(903), vocabularyVersion: Vocabulary.version, verified: true, barcode: nil,
            openFoodFactsMatch: false, openFoodFacts: nil,
            pickedAttributes: API.BeanAttributes(), operatorAttributes: API.BeanAttributes()
        ))
        try harness.store.addBean(&other, syncState: .synced)
        let model = try editor(entry, harness.store)
        let size = try StoreFixtures.last(Vocabulary.BagSize.self)
        let band = try StoreFixtures.first(Vocabulary.PriceBand.self)
        let process = try StoreFixtures.last(Vocabulary.Process.self)

        model.setPurchaseDate(try date("2026-11-22"))
        XCTAssertEqual(entry.purchaseDate, try StoreFixtures.day("2026-11-22"))
        XCTAssertEqual(entry.syncState, .pendingUpdate)
        XCTAssertEqual(try queue(harness.store), ["update shelf_entry"])
        model.setRoastDate(try date("2026-11-15"))
        XCTAssertEqual(entry.roastDate, try StoreFixtures.day("2026-11-15"))
        model.setBagSize(size)
        XCTAssertEqual(entry.bagSize, size)
        model.setPriceBand(band)
        XCTAssertEqual(entry.priceBand, band)
        model.setAttribute(process.rawValue, for: .process)
        XCTAssertEqual(entry.attributeOverrideIDs.process, process.rawValue)
        XCTAssertEqual(try queue(harness.store), ["update shelf_entry"], "changes in a row stay one operation")
        // The coffee change is the store's (the bag screen has no control for it since M2-T189).
        XCTAssertTrue(try harness.store.changeCoffee(of: entry, to: other))
        model.refresh()
        XCTAssertEqual(entry.bean?.localID, other.localID)
        XCTAssertEqual(try queue(harness.store), ["change_bean shelf_entry"], "the unsent update becomes the change")
        model.setHasRoastDate(false)
        XCTAssertNil(entry.roastDate)
        XCTAssertEqual(try queue(harness.store), ["change_bean shelf_entry"])

        // The screen shows what is stored, and nothing waits for a Save.
        XCTAssertEqual(model.draft, ShelfEntryDraft(entry))
        XCTAssertEqual(model.beanLocalID, other.localID)
        XCTAssertFalse(model.canSave)
        XCTAssertNil(model.failure)
    }

    /// The roast date switch writes at once, so a roast date switched off by mistake comes back when it is switched on.
    func testARoastDateSwitchedOffAndOnAgainComesBack() throws {
        let harness = try makeHarness()
        let entry = try syncedBag(harness)
        let roast = entry.roastDate
        let model = try editor(entry, harness.store)

        model.setHasRoastDate(false)
        XCTAssertNil(entry.roastDate)
        model.setHasRoastDate(true)

        XCTAssertEqual(entry.roastDate, roast, "not the purchase date")
        XCTAssertEqual(try queue(harness.store), ["update shelf_entry"])
    }

    func testSeveralChangesOfflineReachTheServerOnceWithTheLastValues() async throws {
        let harness = try makeHarness()
        let entry = try syncedBag(harness)
        harness.server.backend.setOverride { _ in throw URLError(.notConnectedToInternet) }
        let model = try editor(entry, harness.store)
        let sizes = Vocabulary.BagSize.allCases
        let last = try XCTUnwrap(sizes.last)

        for size in sizes {
            model.setBagSize(size)
        }
        model.setRoastDate(try date("2026-11-12"))
        model.setRoastDate(try date("2026-11-14"))
        let offline = await harness.engine.drain()
        XCTAssertNotEqual(offline, .idle)
        XCTAssertEqual(try queue(harness.store), ["update shelf_entry"], "nothing lost, nothing twice")

        harness.server.backend.setOverride(nil)
        harness.clock.advance(60)
        let online = await harness.engine.drain()

        XCTAssertEqual(online, .idle)
        let puts = try sentShelfBodies(harness.server)
        XCTAssertEqual(puts.count, 1, "one PUT for all the changes")
        XCTAssertEqual(puts.first?.bagSize, last)
        XCTAssertEqual(puts.first?.roastDate, try StoreFixtures.day("2026-11-14"))
        XCTAssertEqual(harness.server.backend.shelfEntries[StoreFixtures.shelfEntryID]?.bagSize, last)
        XCTAssertEqual(entry.bagSize, last)
        XCTAssertEqual(entry.syncState, .synced)
        XCTAssertTrue(try harness.store.outboxOperations().isEmpty)
    }

    /// A change made while the `PUT` of the one before is on its way: the answer to the first does not overwrite it,
    /// and it goes out after the first, so the server ends with the last value.
    func testAChangeMadeWhileAPutIsOnItsWayGoesOutAfterIt() async throws {
        let harness = try makeHarness()
        let entry = try syncedBag(harness)
        let model = try editor(entry, harness.store)
        let sizes = Vocabulary.BagSize.allCases
        let first = try XCTUnwrap(sizes.last)
        let second = try XCTUnwrap(sizes.first { size in size != first && size != entry.bagSize })
        let hook = WhileOnItsWay {
            model.setBagSize(second)
        }
        harness.server.backend.setOverride { request in
            if request.method == "PUT" {
                hook.runOnce()
            }
            return nil
        }
        model.setBagSize(first)

        let result = await harness.engine.drain()

        XCTAssertEqual(result, .idle)
        XCTAssertEqual(try sentShelfBodies(harness.server).map(\.bagSize), [first, second], "in the order they were made")
        XCTAssertEqual(harness.server.backend.shelfEntries[StoreFixtures.shelfEntryID]?.bagSize, second)
        XCTAssertEqual(entry.bagSize, second, "the first answer did not put the older value back")
        XCTAssertEqual(entry.syncState, .synced)
        XCTAssertTrue(try harness.store.outboxOperations().isEmpty)
    }

    // MARK: - Never a stale value of the screen

    /// A pull brings a new roast date from another device while the screen is open, and the screen has not read it
    /// yet. A change of another field keeps the pulled value.
    func testAPulledValueIsNotOverwrittenByTheScreen() async throws {
        let harness = try makeHarness()
        let entry = try syncedBag(harness)
        let model = try editor(entry, harness.store)
        var elsewhere = try StoreFixtures.shelfEntryInput()
        elsewhere.roastDate = try StoreFixtures.day("2026-11-01")
        elsewhere.finished = true
        harness.server.backend.seed(shelfEntry: StoreFixtures.shelfEntryID, elsewhere)
        _ = await Puller(store: harness.store, client: harness.server.client()).pull()
        XCTAssertEqual(entry.roastDate, try StoreFixtures.day("2026-11-01"))
        XCTAssertNotEqual(model.draft.roastDate, entry.roastDate, "the screen has not read it yet")

        model.setBagSize(try StoreFixtures.last(Vocabulary.BagSize.self))

        XCTAssertEqual(entry.roastDate, try StoreFixtures.day("2026-11-01"), "the pulled value stays")
        XCTAssertTrue(entry.finished, "and so does the pulled flag")
        XCTAssertEqual(entry.bagSize, try StoreFixtures.last(Vocabulary.BagSize.self))
        XCTAssertEqual(model.draft, ShelfEntryDraft(entry), "the screen shows the stored values")
        XCTAssertTrue(model.isFinished)

        let result = await harness.engine.drain()
        XCTAssertEqual(result, .idle)
        let stored = try XCTUnwrap(harness.server.backend.shelfEntries[StoreFixtures.shelfEntryID])
        XCTAssertEqual(stored.roastDate, try StoreFixtures.day("2026-11-01"))
        XCTAssertEqual(stored.finished, true)
        XCTAssertEqual(stored.bagSize, try StoreFixtures.last(Vocabulary.BagSize.self))
    }

    /// The screen's own refresh after a pull shows the new value.
    func testTheScreenShowsAPulledValueAfterItsRefresh() async throws {
        let harness = try makeHarness()
        let entry = try syncedBag(harness)
        let model = try editor(entry, harness.store)
        var elsewhere = try StoreFixtures.shelfEntryInput()
        elsewhere.priceBand = try StoreFixtures.first(Vocabulary.PriceBand.self)
        harness.server.backend.seed(shelfEntry: StoreFixtures.shelfEntryID, elsewhere)

        _ = await Puller(store: harness.store, client: harness.server.client()).pull()
        model.refresh()

        XCTAssertEqual(model.draft.priceBand, try StoreFixtures.first(Vocabulary.PriceBand.self))
        XCTAssertEqual(try queue(harness.store), [], "reading a pull writes nothing")
    }

    // MARK: - Failures

    func testAFailedWriteSaysSoAndShowsTheStoredValue() throws {
        let harness = try makeHarness()
        let entry = try syncedBag(harness)
        let before = try entry.apiInput()
        let model = try editor(entry, harness.store)
        harness.store.willSave = { throw WriteFailed() }

        model.setBagSize(try StoreFixtures.last(Vocabulary.BagSize.self))

        harness.store.willSave = nil
        XCTAssertEqual(model.failure, .saveFailed)
        XCTAssertEqual(model.draft.bagSize, entry.bagSize, "the screen shows the stored value")
        XCTAssertEqual(try entry.apiInput(), before)
        XCTAssertEqual(entry.syncState, .synced)
        XCTAssertEqual(try queue(harness.store), [])

        // Picked again, it is written and the message goes.
        model.setBagSize(try StoreFixtures.last(Vocabulary.BagSize.self))
        XCTAssertNil(model.failure)
        XCTAssertEqual(entry.bagSize, try StoreFixtures.last(Vocabulary.BagSize.self))
        XCTAssertEqual(try queue(harness.store), ["update shelf_entry"])
    }

    /// A bag whose earlier write the server refused (parked, shown on the bag and in sync issues) keeps each change on
    /// the device and queues nothing more until the person resolves it (ADR 0025).
    func testAChangeOfABagWithAParkedOperationStaysOnTheDevice() throws {
        let harness = try makeHarness()
        let entry = try syncedBag(harness)
        try harness.store.update(entry) { _ in }
        try harness.store.writeAndSave {
            let operation = try XCTUnwrap(harness.store.outboxOperations().first)
            operation.parked = true
            operation.parkReason = .rejected
            try harness.store.sameItem(entry).syncIssue = .rejected
        }
        let model = try editor(entry, harness.store)
        XCTAssertEqual(model.issue, .rejected)

        model.setBagSize(try StoreFixtures.last(Vocabulary.BagSize.self))

        XCTAssertEqual(entry.bagSize, try StoreFixtures.last(Vocabulary.BagSize.self))
        XCTAssertEqual(try queue(harness.store), ["update shelf_entry parked"])
        XCTAssertEqual(model.issue, .rejected, "still said on the bag")
        XCTAssertNil(model.failure)
    }

    // MARK: - A newer vocabulary

    func testAValueOfANewerVocabularyIsKeptUntilThePersonPicksAnother() throws {
        let harness = try makeHarness()
        let entry = try syncedBag(harness)
        try harness.store.writeAndSave {
            let same = try harness.store.sameItem(entry)
            same.bagSizeID = "bag_size_from_the_future"
            same.attributeOverrideIDs = BeanAttributeIDs(origin: "origin_from_the_future")
            same.vocabularyVersion = Vocabulary.version + 1
        }
        let model = try editor(entry, harness.store)
        XCTAssertNil(model.draft.bagSize, "reads as not set")

        // "Not set" on the list that holds it changes nothing.
        model.setBagSize(nil)
        XCTAssertEqual(try queue(harness.store), [])
        // Another field: the unknown ids and their version stay.
        model.setPriceBand(try StoreFixtures.first(Vocabulary.PriceBand.self))
        model.setAttribute(try StoreFixtures.last(Vocabulary.Process.self).rawValue, for: .process)
        XCTAssertEqual(entry.bagSizeID, "bag_size_from_the_future")
        XCTAssertEqual(entry.attributeOverrideIDs.origin, "origin_from_the_future")
        XCTAssertEqual(entry.vocabularyVersion, Vocabulary.version + 1)
        XCTAssertEqual(entry.priceBand, try StoreFixtures.first(Vocabulary.PriceBand.self))

        // A picked size replaces it.
        let size = try StoreFixtures.first(Vocabulary.BagSize.self)
        model.setBagSize(size)
        XCTAssertEqual(entry.bagSizeID, size.rawValue)
        XCTAssertEqual(entry.attributeOverrideIDs.origin, "origin_from_the_future", "the other list keeps its value")
        XCTAssertEqual(entry.vocabularyVersion, Vocabulary.version + 1)
    }

    /// Review of M2-T168: a characteristic of a newer vocabulary shows as "Not set" in every characteristic control
    /// (pick lists, the navigation-link pickers, the roast swatches). A tap on that "Not set" is no choice: it writes
    /// nothing and the value stays, here and on the server. Another value, or "Use the bean's value", replaces it.
    func testANewerCharacteristicIsKeptWhenItsNotSetIsTapped() throws {
        let harness = try makeHarness()
        let entry = try syncedBag(harness)
        let unknown = BeanAttributeIDs(
            process: "process_from_the_future",
            roastLevel: "roast_level_from_the_future",
            origin: "origin_from_the_future",
            species: "species_from_the_future",
            variety: "variety_from_the_future"
        )
        try harness.store.writeAndSave {
            let same = try harness.store.sameItem(entry)
            same.attributeOverrideIDs = unknown
            same.vocabularyVersion = Vocabulary.version + 1
        }
        let counter = SaveCounter(harness.store)
        let model = try editor(entry, harness.store)

        for field in BeanAttributeField.allCases {
            XCTAssertTrue(model.isOwnAttribute(field), "\(field) holds the bag's own value")
            XCTAssertTrue(entry.attributeOverrideIDs.holdsUnknownID(of: field))
            // What the control hands back for the "Not set" it shows.
            model.setAttribute(nil, for: field)
        }

        XCTAssertEqual(counter.count, 0, "nothing written")
        XCTAssertEqual(try queue(harness.store), [])
        XCTAssertEqual(entry.attributeOverrideIDs, unknown)
        XCTAssertEqual(entry.vocabularyVersion, Vocabulary.version + 1)
        XCTAssertNil(model.failure)

        // Another value replaces it, and only that field's.
        let process = try StoreFixtures.last(Vocabulary.Process.self)
        model.setAttribute(process.rawValue, for: .process)
        XCTAssertEqual(entry.attributeOverrideIDs.process, process.rawValue)
        XCTAssertEqual(entry.attributeOverrideIDs.origin, "origin_from_the_future")
        XCTAssertEqual(entry.attributeOverrideIDs.roastLevel, "roast_level_from_the_future")
        XCTAssertEqual(entry.vocabularyVersion, Vocabulary.version + 1, "the version stays while an unknown id stays")
        // "Use the bean's value" removes one on purpose.
        model.useBeanValue(for: .origin)
        XCTAssertNil(entry.attributeOverrideIDs.origin)
        XCTAssertEqual(entry.attributeOverrideIDs.species, "species_from_the_future")
        XCTAssertEqual(try queue(harness.store), ["update shelf_entry"])
    }

    func testWhileAddingTheRoastDateSwitchWorksAsBefore() throws {
        let store = try AccountStore.inMemory()
        let model = ShelfEntryEditorModel(mode: .add(try StoreFixtures.bean()), store: store, now: { Date() }, calendar: try calendar())
        model.setHasRoastDate(true)
        XCTAssertEqual(model.draft.roastDate, model.draft.purchaseDate, "the purchase date to start with")
        model.setRoastDate(try date("2026-11-10"))
        model.setHasRoastDate(false)
        model.setHasRoastDate(true)

        XCTAssertEqual(model.draft.roastDate, model.draft.purchaseDate, "no remembered roast date while adding")
        XCTAssertTrue(try store.shelfEntries().isEmpty)
    }

    /// A bag whose stored purchase date cannot be read: a change springs back and the screen says why; once a
    /// purchase date is picked, changes are written.
    func testABagWithoutAReadablePurchaseDateSaysWhyAChangeSpringsBack() throws {
        let harness = try makeHarness()
        let entry = try syncedBag(harness)
        try harness.store.writeAndSave {
            try harness.store.sameItem(entry).purchaseDateRaw = "not a date"
        }
        let model = try editor(entry, harness.store)
        let size = try StoreFixtures.last(Vocabulary.BagSize.self)

        model.setBagSize(size)

        XCTAssertEqual(model.failure, .needsPurchaseDate)
        XCTAssertNotEqual(entry.bagSize, size)
        XCTAssertEqual(model.draft.bagSize, entry.bagSize, "the screen shows the stored value")
        XCTAssertEqual(try queue(harness.store), [])

        model.setPurchaseDate(try date("2026-11-20"))
        XCTAssertNil(model.failure, "the message goes once a change is written")
        model.setBagSize(size)
        XCTAssertEqual(entry.bagSize, size)
        XCTAssertEqual(try queue(harness.store), ["update shelf_entry"])
    }

    // MARK: - The add flow keeps its Save

    func testAddingABagCreatesNothingBeforeSave() throws {
        let store = try AccountStore.inMemory()
        let counter = SaveCounter(store)
        let model = ShelfEntryEditorModel(mode: .add(try StoreFixtures.bean()), store: store)

        model.setBagSize(try StoreFixtures.last(Vocabulary.BagSize.self))
        model.setPriceBand(try StoreFixtures.first(Vocabulary.PriceBand.self))
        model.setHasRoastDate(true)
        model.setAttribute(try StoreFixtures.last(Vocabulary.Process.self).rawValue, for: .process)

        XCTAssertEqual(counter.count, 0)
        XCTAssertTrue(try store.shelfEntries().isEmpty)
        XCTAssertEqual(try queue(store), [])
        XCTAssertTrue(model.canSave)
        let localID = try XCTUnwrap(model.save())
        let entry = try XCTUnwrap(store.shelfEntry(localID: localID))
        XCTAssertEqual(entry.bagSize, try StoreFixtures.last(Vocabulary.BagSize.self))
        XCTAssertEqual(try queue(store), ["create shelf_entry"])
        XCTAssertFalse(model.canSave, "a second tap does not add a second bag")
    }

    // MARK: - Helpers

    /// Runs a main-actor step from inside the fake server's answer, while the engine awaits that request: what the
    /// person does on the phone while a write is on its way.
    private final class WhileOnItsWay: @unchecked Sendable {
        private let lock = NSLock()
        private var step: (@MainActor () -> Void)?

        init(_ step: @escaping @MainActor () -> Void) {
            self.step = step
        }

        func runOnce() {
            guard let step = lock.withLock({ () -> (@MainActor () -> Void)? in
                defer { self.step = nil }
                return self.step
            }) else {
                return
            }
            DispatchQueue.main.sync {
                MainActor.assumeIsolated {
                    step()
                }
            }
        }
    }
}
