import SQLite3
import SwiftData
import XCTest
@testable import Cupmark

/// The one baseline schema (M19-T83, ADR 0025 addendum 2026-12-15): store files written by the old code open with it.
///
/// `Fixtures/schema13-build.store` and `Fixtures/schema12-build.store` were written by the app at commit 54574f53 (the
/// last commit with the chain of schemas 1 to 13), in one test run on the simulator, through the frozen schema models of
/// version 13 and version 12 with no migration plan, the WAL folded into the file. Each holds one item of every model of
/// its version, with the ids below: a synced bean and bag, a brew and a recipe waiting for their creates (outbox 1 and
/// 2), the profile, a queued label photo of the bean, a brew photo, a private note on the brew, the bag's own name and
/// maker, and the local-only mark of the bean; version 13 also the create's idempotency key and the shelf's cursor.
///
/// - A store of version 13 (the baseline) opens as it is: nothing lost.
/// - A store of version 12 is migrated by SwiftData from the model the file keeps: nothing lost.
/// - A store the baseline cannot read (here: version 12 without the model it keeps) is reset: an empty store, and the
///   next pull fetches the server's data again; nothing is sent to the server, nothing is deleted there.
/// - A store of the baseline that cannot be opened for another reason is never reset.
@MainActor
final class StoreBaselineTests: XCTestCase {
    private let beanID = "00000000-0000-4000-8000-00000000b001"
    private let entryID = "00000000-0000-4000-8000-00000000e001"
    private let brewID = "00000000-0000-4000-8000-00000000b201"
    private let recipeID = "00000000-0000-4000-8000-00000000c001"
    private let noteID = "00000000-0000-4000-8000-00000000a001"
    private let bagTextID = "00000000-0000-4000-8000-00000000a002"
    private let photoID = "00000000-0000-4000-8000-00000000a003"
    private let labelID = "00000000-0000-4000-8000-00000000a004"

    private func id(_ text: String) throws -> UUID {
        try XCTUnwrap(UUID(uuidString: text))
    }

    private let account = AccountID(subject: AuthFixtures.subject)
    private var folders: [URL] = []

    override func tearDown() async throws {
        for folder in folders {
            try? FileManager.default.setAttributes([.posixPermissions: 0o755], ofItemAtPath: folder.path(percentEncoded: false))
            try? FileManager.default.removeItem(at: folder)
        }
        folders = []
        // No super call: XCTest\'s own async tearDown only reports success (it does nothing else), and calling it
        // from the main actor would send `self` off it, which Swift 6.1 rejects.
    }

    private func fixture(_ name: String) -> URL {
        URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()
            .appending(path: "Fixtures/\(name)", directoryHint: .notDirectory)
    }

    /// A new folder holding a copy of the fixture as the account's store file.
    private func copyFixture(_ name: String) throws -> (folder: URL, file: URL) {
        let folder = FileManager.default.temporaryDirectory.appending(path: "StoreBaselineTests-\(UUID().uuidString)", directoryHint: .isDirectory)
        folders.append(folder)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let file = try StoreLocation.fileURL(for: account, in: folder)
        try FileManager.default.copyItem(at: fixture(name), to: file)
        return (folder, file)
    }

    private func count<Model: PersistentModel>(_ type: Model.Type, in store: AccountStore) throws -> Int {
        try store.context.fetchCount(FetchDescriptor<Model>())
    }

    /// The number of records of every model of the baseline.
    private func counts(_ store: AccountStore) throws -> [String: Int] {
        [
            "StoredBean": try count(StoredBean.self, in: store),
            "StoredShelfEntry": try count(StoredShelfEntry.self, in: store),
            "StoredBrew": try count(StoredBrew.self, in: store),
            "StoredRecipe": try count(StoredRecipe.self, in: store),
            "StoredProfile": try count(StoredProfile.self, in: store),
            "OutboxOperation": try count(OutboxOperation.self, in: store),
            "QueuedLabelPhoto": try count(QueuedLabelPhoto.self, in: store),
            "StoredBrewPhoto": try count(StoredBrewPhoto.self, in: store),
            "PrivateNote": try count(PrivateNote.self, in: store),
            "OwnBagText": try count(OwnBagText.self, in: store),
            "LocalOnlyMark": try count(LocalOnlyMark.self, in: store),
            "StoredSyncCursor": try count(StoredSyncCursor.self, in: store),
        ]
    }

    /// Every item of the fixtures is there with its values (both versions).
    private func assertEveryFixtureItem(_ store: AccountStore, file: StaticString = #filePath, line: UInt = #line) throws {
        let beanID = try id(beanID)
        let entryID = try id(entryID)
        let brewID = try id(brewID)
        let recipeID = try id(recipeID)
        let bean = try XCTUnwrap(try store.bean(localID: beanID), file: file, line: line)
        XCTAssertEqual(bean.serverID, StoreFixtures.beanID, file: file, line: line)
        XCTAssertEqual(bean.syncState, .synced, file: file, line: line)
        let entry = try XCTUnwrap(try store.shelfEntry(localID: entryID), file: file, line: line)
        XCTAssertEqual(entry.bean?.localID, beanID, file: file, line: line)
        let brew = try XCTUnwrap(try store.brew(localID: brewID), file: file, line: line)
        XCTAssertEqual(brew.shelfEntry?.localID, entryID, file: file, line: line)
        XCTAssertEqual(brew.syncState, .pendingCreate, file: file, line: line)
        XCTAssertNotNil(try store.recipe(localID: recipeID), file: file, line: line)
        XCTAssertNotNil(try store.profile(), file: file, line: line)
        XCTAssertEqual(try store.outboxOperations().map(\.sequence), [1, 2], file: file, line: line)
        XCTAssertEqual(try store.outboxOperations().map(\.localID), [brewID, recipeID], file: file, line: line)
        XCTAssertEqual(try store.queuedLabelPhotos().map(\.localID), [try id(labelID)], file: file, line: line)
        XCTAssertEqual(try store.brewPhotos(of: brew).map(\.localID), [try id(photoID)], file: file, line: line)
        // What only the device has: the private note (ADR 0044), the bag's own texts (ADR 0058), the mark (ADR 0091).
        let note = try XCTUnwrap(try store.context.fetch(FetchDescriptor<PrivateNote>()).first, file: file, line: line)
        XCTAssertEqual(note.localID, try id(noteID), file: file, line: line)
        XCTAssertEqual(note.text, "fixture note", file: file, line: line)
        XCTAssertEqual(note.subject, .brew(brewID), file: file, line: line)
        let texts = try XCTUnwrap(try store.context.fetch(FetchDescriptor<OwnBagText>()).first, file: file, line: line)
        XCTAssertEqual(texts.localID, try id(bagTextID), file: file, line: line)
        XCTAssertEqual(texts.shelfEntryLocalID, entryID, file: file, line: line)
        XCTAssertEqual(texts.name, "Fixture name", file: file, line: line)
        XCTAssertEqual(texts.maker, "Fixture maker", file: file, line: line)
        XCTAssertEqual(try store.localOnlyMark(for: beanID)?.tag, .testData, file: file, line: line)
    }

    // MARK: - The baseline

    func testAStoreOfVersion13IsMigratedToTheCurrentVersionAndKeepsEveryItem() throws {
        let (folder, file) = try copyFixture("schema13-build.store")
        XCTAssertFalse(StoreOpening.isOfAnotherSchema(file), "version 13 is a known schema: never a reason to reset")

        let store = try AccountStore.open(for: account, in: folder)

        XCTAssertEqual(store.openOutcome, .opened, "taken to the current version by the plan, not reset")
        try assertEveryFixtureItem(store)
        XCTAssertNil(try store.profile()?.sharingOptOut)
        XCTAssertNil(try store.profile()?.contributeShelfStatistics, "the shelf-statistics consent is never pre-set")
        XCTAssertNil(try store.profile()?.aiCoach, "the coach consent is never pre-set")
        XCTAssertNil(try store.profile()?.coachReview, "the session-review consent is never pre-set")
        let profile = try XCTUnwrap(try store.profile())
        XCTAssertNil(profile.contributeRoasterTalks, "sharing answer 3 is never pre-set")
        XCTAssertNil(profile.offers, "the offers answer is never pre-set")
        XCTAssertNil(profile.agreementsVersion)
        XCTAssertNil(profile.aiTermsVersion)
        XCTAssertNil(profile.answeredAt)
        XCTAssertNil(profile.aiTermsAt)
        XCTAssertNil(try store.shelfEntry(localID: try id(entryID))?.finishedDateRaw, "no finished day is made up")
        XCTAssertEqual(try store.outboxOperations().first?.idempotencyKey, "00000000-0000-4000-8000-0000000000a9")
        XCTAssertEqual(try store.syncCursor(for: .shelf)?.cursor, "c7xshelf")
        XCTAssertEqual(try store.syncCursor(for: .shelf)?.fullPullAt, Date(timeIntervalSince1970: 1_800_000_000))
        XCTAssertEqual(try counts(store).values.reduce(0, +), 13, "one of every model, two outbox operations")
    }

    // MARK: - An older version

    func testAStoreOfVersion12IsMigratedFromTheModelItKeepsAndKeepsEveryItem() throws {
        let (folder, file) = try copyFixture("schema12-build.store")
        XCTAssertTrue(StoreOpening.isOfAnotherSchema(file), "version 12's outbox has no key and it has no cursor")

        do {
            let store = try AccountStore.open(for: account, in: folder)

            XCTAssertEqual(store.openOutcome, .opened, "migrated, not reset")
            try assertEveryFixtureItem(store)
            XCTAssertNil(try store.outboxOperations().first?.idempotencyKey, "an older build sent no key")
            for list in SyncList.allCases {
                XCTAssertNil(try store.syncCursor(for: list), "the first pull after the update is a full one")
            }
            try store.writeAndSave {
                try XCTUnwrap(try store.outboxOperations().first).idempotencyKey = "00000000-0000-4000-8000-0000000000a2"
                try store.stageSyncCursor("c7xbrews", fullPullAt: Date(timeIntervalSince1970: 1_800_000_000), for: .brews)
            }
        }

        XCTAssertFalse(StoreOpening.isOfAnotherSchema(file), "the file is of the current schema now")
        let reopened = try AccountStore.open(for: account, in: folder)
        XCTAssertEqual(reopened.openOutcome, .opened)
        try assertEveryFixtureItem(reopened)
        XCTAssertEqual(try reopened.outboxOperations().first?.idempotencyKey, "00000000-0000-4000-8000-0000000000a2")
        XCTAssertEqual(try reopened.syncCursor(for: .brews)?.cursor, "c7xbrews")
    }

    // MARK: - The reset

    /// Removes the model a store file keeps (Core Data's model cache), so no migration can be inferred: what a store of an
    /// old version looks like to the baseline when SwiftData cannot migrate it.
    private func dropKeptModel(of file: URL) throws {
        var database: OpaquePointer?
        defer { sqlite3_close(database) }
        XCTAssertEqual(sqlite3_open(file.path(percentEncoded: false), &database), SQLITE_OK)
        XCTAssertEqual(sqlite3_exec(database, "DELETE FROM Z_MODELCACHE", nil, nil, nil), SQLITE_OK)
    }

    func testAStoreTheBaselineCannotReadIsResetToAnEmptyStoreAndPulledAgain() async throws {
        let (folder, file) = try copyFixture("schema12-build.store")
        try dropKeptModel(of: file)
        let server = try FakeSyncServer()
        server.backend.seed(bean: API.Bean(
            beanId: StoreFixtures.beanID,
            vocabularyVersion: Vocabulary.version,
            verified: true,
            barcode: nil,
            openFoodFactsMatch: false,
            openFoodFacts: nil,
            pickedAttributes: API.BeanAttributes(),
            operatorAttributes: API.BeanAttributes()
        ))
        var entry = try StoreFixtures.shelfEntryInput()
        entry.beanId = StoreFixtures.beanID
        server.backend.seed(shelfEntry: FakeSyncBackend.id(902), entry)
        var brew = try StoreFixtures.brewInput(rated: true)
        brew.shelfEntryId = FakeSyncBackend.id(902)
        server.backend.seed(brew: FakeSyncBackend.id(903), brew)

        let store = try AccountStore.open(for: account, in: folder)

        // The local copy only: an empty store, nothing queued, no cursor, so the next pull is a full one.
        XCTAssertEqual(store.openOutcome, .reset)
        let afterReset = try counts(store)
        XCTAssertEqual(afterReset.values.reduce(0, +), 0, "\(afterReset)")
        XCTAssertFalse(StoreOpening.isOfAnotherSchema(file), "the new file is of the current schema")
        XCTAssertTrue(server.requests.isEmpty, "opening the store sends nothing")

        let result = await Puller(store: store, client: server.client()).pull()

        guard case .completed = result else {
            return XCTFail("pull: \(result)")
        }
        XCTAssertNotNil(try store.bean(serverID: StoreFixtures.beanID))
        XCTAssertEqual(try store.shelfEntries().count, 1)
        XCTAssertNotNil(try store.brew(serverID: FakeSyncBackend.id(903)))
        XCTAssertTrue(try store.outboxOperations().isEmpty)
        // The server is only read: no write and no delete reaches it.
        XCTAssertEqual(Set(server.requests.map(\.method)), ["GET"], "\(server.log)")
        // A write made after the reset is kept and queued as usual.
        let reopened = try AccountStore.open(for: account, in: folder)
        XCTAssertEqual(reopened.openOutcome, .opened)
        XCTAssertNotNil(try reopened.bean(serverID: StoreFixtures.beanID))
    }

    func testAStoreOfTheBaselineThatCannotBeOpenedIsNeverReset() throws {
        let (folder, file) = try copyFixture("schema13-build.store")
        let size = try XCTUnwrap(try FileManager.default.attributesOfItem(atPath: file.path(percentEncoded: false))[.size] as? Int)
        // The folder cannot be read or written (as on a locked device): the open fails and nothing is removed.
        try FileManager.default.setAttributes([.posixPermissions: 0o000], ofItemAtPath: folder.path(percentEncoded: false))

        XCTAssertThrowsError(try AccountStore.open(for: account, in: folder))
        XCTAssertFalse(StoreOpening.isOfAnotherSchema(file), "an unreadable file is never taken as another schema")

        try FileManager.default.setAttributes([.posixPermissions: 0o755], ofItemAtPath: folder.path(percentEncoded: false))
        XCTAssertEqual(try FileManager.default.attributesOfItem(atPath: file.path(percentEncoded: false))[.size] as? Int, size)
        let store = try AccountStore.open(for: account, in: folder)
        XCTAssertEqual(store.openOutcome, .opened)
        try assertEveryFixtureItem(store)
    }

    func testAVersion13StoreWhoseMigrationFailsIsNeverResetAndTheErrorIsThrown() throws {
        let (folder, file) = try copyFixture("schema13-build.store")
        let size = try XCTUnwrap(try FileManager.default.attributesOfItem(atPath: file.path(percentEncoded: false))[.size] as? Int)
        struct DiskFull: Error {}
        var attempts = 0
        let schema = AccountStore.schema
        let configuration = ModelConfiguration(try StoreLocation.fileStem(for: account), schema: schema, url: file, allowsSave: true, cloudKitDatabase: .none)

        XCTAssertThrowsError(
            try StoreOpening.container(schema: schema, configuration: configuration, url: file, open: { _, _, _ in
                attempts += 1
                throw DiskFull()
            })
        ) { error in
            XCTAssertTrue(error is DiskFull)
        }

        XCTAssertEqual(attempts, 2, "with the plan, then without it, and nothing more")
        XCTAssertEqual(try FileManager.default.attributesOfItem(atPath: file.path(percentEncoded: false))[.size] as? Int, size)
        let store = try AccountStore.open(for: account, in: folder)
        XCTAssertEqual(store.openOutcome, .opened)
        try assertEveryFixtureItem(store)
    }

    func testANewAccountGetsANewStore() throws {
        let folder = FileManager.default.temporaryDirectory.appending(path: "StoreBaselineTests-\(UUID().uuidString)", directoryHint: .isDirectory)
        folders.append(folder)
        let file = try StoreLocation.fileURL(for: account, in: folder)
        XCTAssertFalse(StoreOpening.isOfAnotherSchema(file), "no file")

        let store = try AccountStore.open(for: account, in: folder)

        XCTAssertEqual(store.openOutcome, .opened)
        XCTAssertEqual(try counts(store).values.reduce(0, +), 0)
    }
}
