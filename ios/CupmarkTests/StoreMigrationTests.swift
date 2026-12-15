import SwiftData
import XCTest
@testable import Cupmark

/// Schema versions 2 (M2-T25), 3 (M2-T26), 4 (M2-T42), 5 (M2-T67), 6 (M2-T78) and 7 (M2-T104): a
/// store written with version 1, 2, 3, 4, 5 or 6 opens with the current schema, keeps its items and
/// its outbox, and takes the new label photo queue, the grinder columns, the brew photos, the
/// finished flag, the bag order and the bag's own bean characteristics.
final class StoreMigrationTests: XCTestCase {
    private let directory = FileManager.default.temporaryDirectory.appending(
        path: "StoreMigrationTests-\(UUID().uuidString)",
        directoryHint: .isDirectory
    )

    override func setUpWithError() throws {
        try super.setUpWithError()
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    }

    override func tearDownWithError() throws {
        try? FileManager.default.removeItem(at: directory)
        try super.tearDownWithError()
    }

    /// A store file as an older build wrote it: the given schema only, no migration plan, models
    /// of that schema, named by their version (the current aliases may belong to a later one).
    private func writeOldStore(
        _ schema: Schema,
        account: AccountID,
        write: (ModelContext) throws -> Void
    ) throws {
        let configuration = ModelConfiguration(
            try StoreLocation.fileStem(for: account),
            schema: schema,
            url: try StoreLocation.fileURL(for: account, in: directory),
            allowsSave: true,
            cloudKitDatabase: .none
        )
        let container = try ModelContainer(for: schema, configurations: configuration)
        let context = ModelContext(container)
        context.autosaveEnabled = false
        try write(context)
        try context.save()
    }

    func testAVersion1StoreOpensWithTheCurrentSchemaAndKeepsItsItemsAndOutbox() throws {
        let folder = directory
        let account = AccountID(subject: AuthFixtures.subject)
        let beanID = UUID()
        let brewID = UUID()
        try writeOldStore(Schema(versionedSchema: CupmarkSchemaV1.self), account: account) { context in
            let bean = CupmarkSchemaV1.StoredBean(localID: beanID, barcode: "4006381333931")
            let entry = CupmarkSchemaV1.StoredShelfEntry(purchaseDate: try StoreFixtures.day("2026-11-01"))
            entry.bean = bean
            let brew = CupmarkSchemaV1.StoredBrew(localID: brewID, brewedAtMilliseconds: 1_000, methodID: try StoreFixtures.first(Vocabulary.Method.self).rawValue)
            brew.shelfEntry = entry
            brew.grindNormalised = 4.5
            context.insert(bean)
            context.insert(entry)
            context.insert(brew)
            context.insert(CupmarkSchemaV1.OutboxOperation(sequence: 1, resourceRaw: "bean", actionRaw: "create", localID: beanID))
            context.insert(CupmarkSchemaV1.OutboxOperation(sequence: 2, resourceRaw: "shelf_entry", actionRaw: "create", localID: entry.localID))
        }

        let store = try AccountStore.open(for: account, in: folder)

        XCTAssertEqual(try store.beans().map(\.localID), [beanID])
        XCTAssertEqual(try store.shelfEntries().first?.bean?.localID, beanID)
        XCTAssertEqual(try store.outboxOperations().map { operation in "\(operation.actionRaw) \(operation.resourceRaw)" }, [
            "create bean", "create shelf_entry",
        ])
        // The brew keeps its values, and has no grinder (the columns are new, M2-T26).
        let brew = try XCTUnwrap(try store.brew(localID: brewID))
        XCTAssertEqual(brew.grindNormalised, 4.5)
        XCTAssertNil(brew.grinder)
        XCTAssertNil(brew.grindSetting)
        // The new models and columns work in the migrated store.
        try store.writeAndSave {
            store.queueLabelPhoto(fileName: "label.jpg", beanLocalID: beanID)
        }
        XCTAssertEqual(try store.queuedLabelPhotoFileNames(), ["label.jpg"])
        try store.writeAndSave {
            let same = try store.sameItem(brew)
            same.grinder = try XCTUnwrap(Vocabulary.Grinder.allCases.first { grinder in grinder.scale != nil })
            same.grindSetting = try XCTUnwrap(same.grinder?.scale?.minimum)
        }
        XCTAssertNotNil(try store.brew(localID: brewID)?.grinder)
    }

    func testAVersion2StoreOpensWithVersion3AndKeepsItsBrewsRecipesAndPhotos() throws {
        let folder = directory
        let account = AccountID(subject: AuthFixtures.subject)
        let brewID = UUID()
        let recipeID = UUID()
        let methodID = try StoreFixtures.first(Vocabulary.Method.self).rawValue
        try writeOldStore(Schema(versionedSchema: CupmarkSchemaV2.self), account: account) { context in
            let brew = CupmarkSchemaV1.StoredBrew(localID: brewID, brewedAtMilliseconds: 2_000, methodID: methodID)
            brew.doseDg = 180
            let recipe = CupmarkSchemaV1.StoredRecipe(localID: recipeID, methodID: methodID)
            recipe.waterG = 300
            context.insert(brew)
            context.insert(recipe)
            context.insert(CupmarkSchemaV2.QueuedLabelPhoto(beanLocalID: UUID(), fileName: "old.jpg"))
        }

        let store = try AccountStore.open(for: account, in: folder)

        let brew = try XCTUnwrap(try store.brew(localID: brewID))
        XCTAssertEqual(brew.doseDg, 180)
        XCTAssertNil(brew.grinder)
        XCTAssertNil(brew.grindSetting)
        let recipe = try XCTUnwrap(try store.recipe(localID: recipeID))
        XCTAssertEqual(recipe.waterG, 300)
        XCTAssertNil(recipe.grinderID)
        XCTAssertEqual(try store.queuedLabelPhotoFileNames(), ["old.jpg"])
    }

    /// Version 4 (M2-T42, ADR 0033): a store file written with version 3's schema opens with the
    /// current one through the lightweight stage, keeps every brew, recipe, outbox operation and
    /// queued label photo, has an empty photo list, and takes brew photos.
    func testAVersion3StoreOpensWithVersion4AndKeepsEveryBrewWithAnEmptyPhotoList() throws {
        let folder = directory
        let account = AccountID(subject: AuthFixtures.subject)
        let brewIDs = [UUID(), UUID(), UUID()]
        let recipeID = UUID()
        let methodID = try StoreFixtures.first(Vocabulary.Method.self).rawValue
        let grinder = try XCTUnwrap(Vocabulary.Grinder.allCases.first { grinder in grinder.scale != nil })
        try writeOldStore(Schema(versionedSchema: CupmarkSchemaV3.self), account: account) { context in
            let bean = CupmarkSchemaV3.StoredBean(barcode: "4006381333931")
            let entry = CupmarkSchemaV3.StoredShelfEntry(purchaseDate: try StoreFixtures.day("2026-11-01"))
            context.insert(bean)
            context.insert(entry)
            entry.bean = bean
            for (index, brewID) in brewIDs.enumerated() {
                let brew = CupmarkSchemaV3.StoredBrew(localID: brewID, brewedAtMilliseconds: Int64(3_000 + index), methodID: methodID)
                brew.doseDg = 180 + index
                brew.grinderID = grinder.rawValue
                context.insert(brew)
                brew.shelfEntry = entry
            }
            let recipe = CupmarkSchemaV3.StoredRecipe(localID: recipeID, methodID: methodID)
            recipe.waterG = 250
            context.insert(recipe)
            context.insert(CupmarkSchemaV1.OutboxOperation(sequence: 1, resourceRaw: "brew", actionRaw: "create", localID: brewIDs[0]))
            context.insert(CupmarkSchemaV2.QueuedLabelPhoto(beanLocalID: bean.localID, fileName: "label.jpg"))
        }
        let photos = BrewPhotoFolders(root: folder.appending(path: "BrewPhotos", directoryHint: .isDirectory))

        let store = try AccountStore.open(for: account, in: folder, brewPhotos: photos)

        XCTAssertEqual(Set(try store.brewsNewestFirst().map(\.localID)), Set(brewIDs))
        for (index, brewID) in brewIDs.enumerated() {
            let brew = try XCTUnwrap(try store.brew(localID: brewID))
            XCTAssertEqual(brew.doseDg, 180 + index)
            XCTAssertEqual(brew.grinder, grinder)
            XCTAssertEqual(brew.shelfEntry?.bean?.barcode, "4006381333931")
            XCTAssertEqual(try store.brewPhotos(of: brew).count, 0)
        }
        XCTAssertEqual(try store.recipe(localID: recipeID)?.waterG, 250)
        XCTAssertEqual(try store.outboxOperations().map(\.localID), [brewIDs[0]])
        XCTAssertEqual(try store.queuedLabelPhotoFileNames(), ["label.jpg"])
        XCTAssertTrue(try store.allBrewPhotos().isEmpty)
        // The new model works in the migrated store, and opens again.
        let brew = try XCTUnwrap(try store.brew(localID: brewIDs[1]))
        let added = try store.addBrewPhoto(to: brew, jpeg: try BrewPhotoFixtures.photo(), createdAt: BrewPhotoFixtures.start)
        XCTAssertEqual(try store.brewPhotos(of: brew).map(\.localID), [added.localID])
    }

    /// Version 5 (M2-T67, ADR 0038): a store file written with version 4's schema opens with the
    /// current one through the lightweight stage and keeps every bean, shelf entry, brew, recipe,
    /// profile, outbox operation (with its send state and sent body), queued label photo and brew
    /// photo. Every shelf entry reads as not finished, sends `finished: false`, and can be marked
    /// finished, which queues one update; the flag is still there after the store opens again.
    func testAVersion4StoreOpensWithVersion5AndKeepsEveryItemAndTheOutboxWithEntriesNotFinished() throws {
        let folder = directory
        let account = AccountID(subject: AuthFixtures.subject)
        let beanID = UUID()
        let entryIDs = [UUID(), UUID()]
        let brewIDs = [UUID(), UUID()]
        let recipeID = UUID()
        let photoID = UUID()
        let methodID = try StoreFixtures.first(Vocabulary.Method.self).rawValue
        let bagSize = try StoreFixtures.last(Vocabulary.BagSize.self).rawValue
        let sentBody = Data(#"{"vocabulary_version":1}"#.utf8)
        try writeOldStore(Schema(versionedSchema: CupmarkSchemaV4.self), account: account) { context in
            let bean = CupmarkSchemaV3.StoredBean(localID: beanID, serverID: StoreFixtures.beanID, barcode: "4006381333931")
            bean.syncStateRaw = SyncState.synced.rawValue
            context.insert(bean)
            for (index, entryID) in entryIDs.enumerated() {
                let entry = CupmarkSchemaV3.StoredShelfEntry(localID: entryID, purchaseDate: try StoreFixtures.day("2026-11-0\(index + 1)"))
                entry.bagSizeID = bagSize
                entry.roastDateRaw = "2026-10-30"
                context.insert(entry)
                entry.bean = bean
                if index == 0 {
                    entry.serverID = StoreFixtures.shelfEntryID
                    entry.syncStateRaw = SyncState.synced.rawValue
                }
                let brew = CupmarkSchemaV3.StoredBrew(localID: brewIDs[index], brewedAtMilliseconds: Int64(5_000 + index), methodID: methodID)
                brew.doseDg = 170 + index
                context.insert(brew)
                brew.shelfEntry = entry
            }
            let recipe = CupmarkSchemaV3.StoredRecipe(localID: recipeID, methodID: methodID)
            recipe.waterG = 240
            context.insert(recipe)
            context.insert(CupmarkSchemaV1.StoredProfile(localeID: VocabularyLanguage.fallback.rawValue, contributeToAggregates: true))
            let create = CupmarkSchemaV1.OutboxOperation(sequence: 1, resourceRaw: "shelf_entry", actionRaw: "create", localID: entryIDs[1])
            create.sentWithoutAnswer = true
            create.attemptCount = 2
            create.sentBody = sentBody
            context.insert(create)
            context.insert(CupmarkSchemaV1.OutboxOperation(sequence: 2, resourceRaw: "brew", actionRaw: "create", localID: brewIDs[1]))
            context.insert(CupmarkSchemaV2.QueuedLabelPhoto(beanLocalID: beanID, fileName: "label.jpg"))
            context.insert(CupmarkSchemaV4.StoredBrewPhoto(localID: photoID, brewLocalID: brewIDs[0], fileName: "\(photoID.uuidString).jpg", createdAt: BrewPhotoFixtures.start))
        }
        let photos = BrewPhotoFolders(root: folder.appending(path: "BrewPhotos", directoryHint: .isDirectory))

        do {
            let store = try AccountStore.open(for: account, in: folder, brewPhotos: photos)

            XCTAssertEqual(try store.beans().map(\.localID), [beanID])
            let entries = try store.shelfEntries()
            XCTAssertEqual(Set(entries.map(\.localID)), Set(entryIDs))
            for entry in entries {
                XCTAssertFalse(entry.finished, "an entry of version 4 is on the shelf")
                XCTAssertEqual(entry.bean?.localID, beanID)
                XCTAssertEqual(entry.bagSizeID, bagSize)
                XCTAssertEqual(entry.roastDateRaw, "2026-10-30")
                XCTAssertEqual(entry.liveBrewCount, 1)
            }
            for (index, brewID) in brewIDs.enumerated() {
                let brew = try XCTUnwrap(try store.brew(localID: brewID))
                XCTAssertEqual(brew.doseDg, 170 + index)
                XCTAssertEqual(brew.shelfEntry?.localID, entryIDs[index])
            }
            XCTAssertEqual(try store.recipe(localID: recipeID)?.waterG, 240)
            XCTAssertEqual(try store.profile()?.contributeToAggregates, true)
            let operations = try store.outboxOperations()
            XCTAssertEqual(operations.map { operation in "\(operation.sequence) \(operation.actionRaw) \(operation.resourceRaw)" }, [
                "1 create shelf_entry", "2 create brew",
            ])
            XCTAssertEqual(operations.map(\.localID), [entryIDs[1], brewIDs[1]])
            XCTAssertEqual(operations.first?.sentWithoutAnswer, true)
            XCTAssertEqual(operations.first?.attemptCount, 2)
            XCTAssertEqual(operations.first?.sentBody, sentBody)
            XCTAssertEqual(try store.queuedLabelPhotoFileNames(), ["label.jpg"])
            XCTAssertEqual(try store.allBrewPhotos().map(\.localID), [photoID])

            // The new attribute is sent and can be set in the migrated store.
            let synced = try XCTUnwrap(try store.shelfEntry(localID: entryIDs[0]))
            XCTAssertEqual(try synced.apiInput().finished, false)
            XCTAssertTrue(try store.setFinished(true, for: synced))
            XCTAssertEqual(try store.outboxOperations().map { operation in "\(operation.actionRaw) \(operation.resourceRaw)" }, [
                "create shelf_entry", "create brew", "update shelf_entry",
            ])
            XCTAssertEqual(try store.outboxOperations().last?.localID, entryIDs[0])
        }

        // And it is on disk: a second open, after the first store is gone, reads it.
        let reopened = try AccountStore.open(for: account, in: folder, brewPhotos: photos)
        XCTAssertEqual(try reopened.shelfEntry(localID: entryIDs[0])?.finished, true)
        XCTAssertEqual(try reopened.shelfEntry(localID: entryIDs[1])?.finished, false)
        XCTAssertEqual(try reopened.outboxOperations().count, 3)
    }

    /// Version 6 (M2-T78, ADR 0041): a store file written with version 5's schema opens with the
    /// current one through the lightweight stage and keeps every item and the outbox (with its
    /// send state and sent body), the finished flag included. No bag has a position, so the shelf
    /// scene keeps the shelf's own order; a move then numbers the current bags, queues them, and
    /// is still there after the store opens again.
    func testAVersion5StoreOpensWithVersion6AndKeepsEveryItemAndTheOutboxWithoutPositions() throws {
        let folder = directory
        let account = AccountID(subject: AuthFixtures.subject)
        let beanID = UUID()
        let entryIDs = [UUID(), UUID(), UUID()]
        let brewID = UUID()
        let recipeID = UUID()
        let photoID = UUID()
        let methodID = try StoreFixtures.first(Vocabulary.Method.self).rawValue
        let sentBody = Data(#"{"vocabulary_version":1}"#.utf8)
        let made = Date(timeIntervalSince1970: 1_790_000_000)
        try writeOldStore(Schema(versionedSchema: CupmarkSchemaV5.self), account: account) { context in
            let bean = CupmarkSchemaV5.StoredBean(localID: beanID, serverID: StoreFixtures.beanID, barcode: "4006381333931")
            bean.syncStateRaw = SyncState.synced.rawValue
            context.insert(bean)
            var written: [UUID: CupmarkSchemaV5.StoredShelfEntry] = [:]
            for (index, entryID) in entryIDs.enumerated() {
                // The first made last, so it is first in the shelf's order.
                let entry = CupmarkSchemaV5.StoredShelfEntry(
                    localID: entryID,
                    serverID: FakeSyncBackend.id(400 + index),
                    purchaseDate: try StoreFixtures.day("2026-11-20"),
                    createdAt: made.addingTimeInterval(Double(-60 * index))
                )
                entry.syncStateRaw = SyncState.synced.rawValue
                entry.finished = index == 2
                context.insert(entry)
                entry.bean = bean
                written[entryID] = entry
            }
            let brew = CupmarkSchemaV5.StoredBrew(localID: brewID, brewedAtMilliseconds: 5_000, methodID: methodID)
            brew.doseDg = 170
            context.insert(brew)
            brew.shelfEntry = written[entryIDs[0]]
            let recipe = CupmarkSchemaV3.StoredRecipe(localID: recipeID, methodID: methodID)
            recipe.waterG = 240
            context.insert(recipe)
            context.insert(CupmarkSchemaV1.StoredProfile(localeID: VocabularyLanguage.fallback.rawValue, contributeToAggregates: true))
            let create = CupmarkSchemaV1.OutboxOperation(sequence: 1, resourceRaw: "brew", actionRaw: "create", localID: brewID)
            create.sentWithoutAnswer = true
            create.attemptCount = 2
            create.sentBody = sentBody
            context.insert(create)
            context.insert(CupmarkSchemaV2.QueuedLabelPhoto(beanLocalID: beanID, fileName: "label.jpg"))
            context.insert(CupmarkSchemaV4.StoredBrewPhoto(localID: photoID, brewLocalID: brewID, fileName: "\(photoID.uuidString).jpg", createdAt: BrewPhotoFixtures.start))
        }
        let photos = BrewPhotoFolders(root: folder.appending(path: "BrewPhotos", directoryHint: .isDirectory))

        do {
            let store = try AccountStore.open(for: account, in: folder, brewPhotos: photos)

            XCTAssertEqual(try store.beans().map(\.localID), [beanID])
            let entries = try store.shelfEntries()
            XCTAssertEqual(Set(entries.map(\.localID)), Set(entryIDs))
            for entry in entries {
                XCTAssertNil(entry.position, "an entry of version 5 has no place yet")
                XCTAssertEqual(entry.bean?.localID, beanID)
                XCTAssertEqual(entry.finished, entry.localID == entryIDs[2])
                XCTAssertNil(try entry.apiInput().position)
            }
            XCTAssertEqual(try store.brew(localID: brewID)?.shelfEntry?.localID, entryIDs[0])
            XCTAssertEqual(try store.recipe(localID: recipeID)?.waterG, 240)
            XCTAssertEqual(try store.profile()?.contributeToAggregates, true)
            let operations = try store.outboxOperations()
            XCTAssertEqual(operations.map { operation in "\(operation.sequence) \(operation.actionRaw) \(operation.resourceRaw)" }, ["1 create brew"])
            XCTAssertEqual(operations.first?.sentWithoutAnswer, true)
            XCTAssertEqual(operations.first?.attemptCount, 2)
            XCTAssertEqual(operations.first?.sentBody, sentBody)
            XCTAssertEqual(try store.queuedLabelPhotoFileNames(), ["label.jpg"])
            XCTAssertEqual(try store.allBrewPhotos().map(\.localID), [photoID])

            // The scene keeps the shelf's order, the finished bag left out; a move numbers it.
            XCTAssertEqual(try store.currentShelfEntriesInOrder().map(\.localID), [entryIDs[0], entryIDs[1]])
            XCTAssertTrue(try store.moveShelfEntry(entryIDs[1], to: 0))
            XCTAssertEqual(try store.outboxOperations().map { operation in "\(operation.actionRaw) \(operation.resourceRaw)" }, [
                "create brew", "update shelf_entry", "update shelf_entry",
            ])
        }

        // And it is on disk: a second open, after the first store is gone, reads it.
        let reopened = try AccountStore.open(for: account, in: folder, brewPhotos: photos)
        XCTAssertEqual(try reopened.currentShelfEntriesInOrder().map(\.localID), [entryIDs[1], entryIDs[0]])
        XCTAssertEqual(try reopened.shelfEntry(localID: entryIDs[1])?.position, 0)
        XCTAssertEqual(try reopened.shelfEntry(localID: entryIDs[0])?.position, 1)
        XCTAssertNil(try reopened.shelfEntry(localID: entryIDs[2])?.position)
        XCTAssertEqual(try reopened.outboxOperations().count, 3)
    }

    /// Version 7 (M2-T104, ADR 0052): a store file written with version 6's schema opens with the
    /// current one through the lightweight stage and keeps every item and the outbox (with its send
    /// state and sent body), the finished flag and the positions included. No bag has an override,
    /// so each shows its bean's values and sends none; an edit of a characteristic is then stored,
    /// queued as the existing update, and is still there after the store opens again.
    func testAVersion6StoreOpensWithVersion7AndKeepsEveryItemAndTheOutboxWithoutOverrides() throws {
        let folder = directory
        let account = AccountID(subject: AuthFixtures.subject)
        let beanID = UUID()
        let entryIDs = [UUID(), UUID()]
        let brewID = UUID()
        let recipeID = UUID()
        let photoID = UUID()
        let methodID = try StoreFixtures.first(Vocabulary.Method.self).rawValue
        let pickedRoast = try StoreFixtures.first(Vocabulary.RoastLevel.self).rawValue
        let sentBody = Data(#"{"vocabulary_version":1}"#.utf8)
        let made = Date(timeIntervalSince1970: 1_790_000_000)
        try writeOldStore(Schema(versionedSchema: CupmarkSchemaV6.self), account: account) { context in
            let bean = CupmarkSchemaV6.StoredBean(localID: beanID, serverID: StoreFixtures.beanID, barcode: "4006381333931")
            bean.syncStateRaw = SyncState.synced.rawValue
            bean.pickedRoastLevelID = pickedRoast
            context.insert(bean)
            var written: [UUID: CupmarkSchemaV6.StoredShelfEntry] = [:]
            for (index, entryID) in entryIDs.enumerated() {
                let entry = CupmarkSchemaV6.StoredShelfEntry(
                    localID: entryID,
                    serverID: FakeSyncBackend.id(500 + index),
                    purchaseDate: try StoreFixtures.day("2026-11-20"),
                    createdAt: made.addingTimeInterval(Double(-60 * index))
                )
                entry.syncStateRaw = SyncState.synced.rawValue
                entry.finished = index == 1
                entry.position = index == 0 ? 0 : nil
                context.insert(entry)
                entry.bean = bean
                written[entryID] = entry
            }
            let brew = CupmarkSchemaV6.StoredBrew(localID: brewID, brewedAtMilliseconds: 5_000, methodID: methodID)
            brew.doseDg = 170
            context.insert(brew)
            brew.shelfEntry = written[entryIDs[0]]
            let recipe = CupmarkSchemaV3.StoredRecipe(localID: recipeID, methodID: methodID)
            recipe.waterG = 240
            context.insert(recipe)
            context.insert(CupmarkSchemaV1.StoredProfile(localeID: VocabularyLanguage.fallback.rawValue, contributeToAggregates: true))
            let create = CupmarkSchemaV1.OutboxOperation(sequence: 1, resourceRaw: "brew", actionRaw: "create", localID: brewID)
            create.sentWithoutAnswer = true
            create.attemptCount = 2
            create.sentBody = sentBody
            context.insert(create)
            context.insert(CupmarkSchemaV2.QueuedLabelPhoto(beanLocalID: beanID, fileName: "label.jpg"))
            context.insert(CupmarkSchemaV4.StoredBrewPhoto(localID: photoID, brewLocalID: brewID, fileName: "\(photoID.uuidString).jpg", createdAt: BrewPhotoFixtures.start))
        }
        let photos = BrewPhotoFolders(root: folder.appending(path: "BrewPhotos", directoryHint: .isDirectory))
        let dark = try StoreFixtures.last(Vocabulary.RoastLevel.self)

        do {
            let store = try AccountStore.open(for: account, in: folder, brewPhotos: photos)

            XCTAssertEqual(try store.beans().map(\.localID), [beanID])
            XCTAssertEqual(try store.beans().first?.pickedRoastLevelID, pickedRoast)
            let entries = try store.shelfEntries()
            XCTAssertEqual(Set(entries.map(\.localID)), Set(entryIDs))
            for entry in entries {
                XCTAssertNil(entry.attributeOverridesData, "an entry of version 6 has no override")
                XCTAssertTrue(entry.attributeOverrideIDs.isEmpty)
                XCTAssertNil(try entry.apiInput().attributeOverrides, "and sends none")
                XCTAssertEqual(entry.bean?.localID, beanID)
                XCTAssertEqual(entry.finished, entry.localID == entryIDs[1])
                XCTAssertEqual(entry.position, entry.localID == entryIDs[0] ? 0 : nil)
            }
            XCTAssertEqual(try store.brew(localID: brewID)?.shelfEntry?.localID, entryIDs[0])
            XCTAssertEqual(try store.recipe(localID: recipeID)?.waterG, 240)
            XCTAssertEqual(try store.profile()?.contributeToAggregates, true)
            let operations = try store.outboxOperations()
            XCTAssertEqual(operations.map { operation in "\(operation.sequence) \(operation.actionRaw) \(operation.resourceRaw)" }, ["1 create brew"])
            XCTAssertEqual(operations.first?.sentWithoutAnswer, true)
            XCTAssertEqual(operations.first?.attemptCount, 2)
            XCTAssertEqual(operations.first?.sentBody, sentBody)
            XCTAssertEqual(try store.queuedLabelPhotoFileNames(), ["label.jpg"])
            XCTAssertEqual(try store.allBrewPhotos().map(\.localID), [photoID])

            // The bag with a brew takes its own roast level: one update, the bean unchanged.
            let entry = try XCTUnwrap(try store.shelfEntry(localID: entryIDs[0]))
            try store.update(entry) { same in
                same.attributeOverrideIDs = BeanAttributeIDs(roastLevel: dark.rawValue)
            }
            XCTAssertEqual(try store.outboxOperations().map { operation in "\(operation.actionRaw) \(operation.resourceRaw)" }, [
                "create brew", "update shelf_entry",
            ])
        }

        // And it is on disk: a second open, after the first store is gone, reads it.
        let reopened = try AccountStore.open(for: account, in: folder, brewPhotos: photos)
        XCTAssertEqual(try reopened.shelfEntry(localID: entryIDs[0])?.attributeOverrideIDs, BeanAttributeIDs(roastLevel: dark.rawValue))
        XCTAssertEqual(try reopened.shelfEntry(localID: entryIDs[0])?.apiInput().attributeOverrides, API.BeanAttributes(roastLevel: dark))
        XCTAssertNil(try reopened.shelfEntry(localID: entryIDs[1])?.attributeOverridesData)
        XCTAssertEqual(try reopened.beans().first?.pickedRoastLevelID, pickedRoast, "the shared bean is not changed")
        XCTAssertEqual(try reopened.outboxOperations().count, 2)
    }

    /// Version 8 (M4-T19, ADR 0044): a store file written with version 7's schema opens with the
    /// current one through the lightweight stage and keeps every item and the outbox (with its send
    /// state and sent body), the finished flag, the positions and the overrides included. It has no
    /// note; notes on its recipe, its brew and a place are then stored, change nothing in the
    /// outbox, and are still there after the store opens again.
    func testAVersion7StoreOpensWithVersion8AndKeepsEveryItemAndTheOutboxWithoutNotes() throws {
        let folder = directory
        let account = AccountID(subject: AuthFixtures.subject)
        let beanID = UUID()
        let entryIDs = [UUID(), UUID()]
        let brewID = UUID()
        let recipeID = UUID()
        let photoID = UUID()
        let methodID = try StoreFixtures.first(Vocabulary.Method.self).rawValue
        let roast = try StoreFixtures.last(Vocabulary.RoastLevel.self).rawValue
        let overrides = try JSONEncoder().encode(BeanAttributeIDs(roastLevel: roast))
        let sentBody = Data(#"{"vocabulary_version":1}"#.utf8)
        let made = Date(timeIntervalSince1970: 1_790_000_000)
        try writeOldStore(Schema(versionedSchema: CupmarkSchemaV7.self), account: account) { context in
            let bean = CupmarkSchemaV7.StoredBean(localID: beanID, serverID: StoreFixtures.beanID, barcode: "4006381333931")
            bean.syncStateRaw = SyncState.synced.rawValue
            context.insert(bean)
            var written: [UUID: CupmarkSchemaV7.StoredShelfEntry] = [:]
            for (index, entryID) in entryIDs.enumerated() {
                let entry = CupmarkSchemaV7.StoredShelfEntry(
                    localID: entryID,
                    serverID: FakeSyncBackend.id(600 + index),
                    purchaseDate: try StoreFixtures.day("2026-11-20"),
                    createdAt: made.addingTimeInterval(Double(-60 * index))
                )
                entry.syncStateRaw = SyncState.synced.rawValue
                entry.finished = index == 1
                entry.position = index == 0 ? 0 : nil
                entry.attributeOverridesData = index == 0 ? overrides : nil
                context.insert(entry)
                entry.bean = bean
                written[entryID] = entry
            }
            let brew = CupmarkSchemaV7.StoredBrew(localID: brewID, brewedAtMilliseconds: 5_000, methodID: methodID)
            brew.doseDg = 170
            context.insert(brew)
            brew.shelfEntry = written[entryIDs[0]]
            let recipe = CupmarkSchemaV3.StoredRecipe(localID: recipeID, methodID: methodID)
            recipe.waterG = 240
            context.insert(recipe)
            context.insert(CupmarkSchemaV1.StoredProfile(localeID: VocabularyLanguage.fallback.rawValue, contributeToAggregates: true))
            let create = CupmarkSchemaV1.OutboxOperation(sequence: 1, resourceRaw: "brew", actionRaw: "create", localID: brewID)
            create.sentWithoutAnswer = true
            create.attemptCount = 2
            create.sentBody = sentBody
            context.insert(create)
            context.insert(CupmarkSchemaV1.OutboxOperation(sequence: 2, resourceRaw: "recipe", actionRaw: "create", localID: recipeID))
            context.insert(CupmarkSchemaV2.QueuedLabelPhoto(beanLocalID: beanID, fileName: "label.jpg"))
            context.insert(CupmarkSchemaV4.StoredBrewPhoto(localID: photoID, brewLocalID: brewID, fileName: "\(photoID.uuidString).jpg", createdAt: BrewPhotoFixtures.start))
        }
        let photos = BrewPhotoFolders(root: folder.appending(path: "BrewPhotos", directoryHint: .isDirectory))
        let paid = Entitlement(state: .subscribed)
        let place = try XCTUnwrap(PlaceIdentifier(rawValue: "I6FD7682FD36BB3BE"))

        do {
            let store = try AccountStore.open(for: account, in: folder, brewPhotos: photos)

            XCTAssertEqual(try store.beans().map(\.localID), [beanID])
            let entries = try store.shelfEntries()
            XCTAssertEqual(Set(entries.map(\.localID)), Set(entryIDs))
            for entry in entries {
                XCTAssertEqual(entry.bean?.localID, beanID)
                XCTAssertEqual(entry.finished, entry.localID == entryIDs[1])
                XCTAssertEqual(entry.position, entry.localID == entryIDs[0] ? 0 : nil)
                XCTAssertEqual(entry.attributeOverrideIDs, entry.localID == entryIDs[0] ? BeanAttributeIDs(roastLevel: roast) : BeanAttributeIDs())
            }
            XCTAssertEqual(try store.brew(localID: brewID)?.doseDg, 170)
            XCTAssertEqual(try store.brew(localID: brewID)?.shelfEntry?.localID, entryIDs[0])
            XCTAssertEqual(try store.recipe(localID: recipeID)?.waterG, 240)
            XCTAssertEqual(try store.profile()?.contributeToAggregates, true)
            let operations = try store.outboxOperations()
            XCTAssertEqual(operations.map { operation in "\(operation.sequence) \(operation.actionRaw) \(operation.resourceRaw)" }, [
                "1 create brew", "2 create recipe",
            ])
            XCTAssertEqual(operations.first?.sentWithoutAnswer, true)
            XCTAssertEqual(operations.first?.attemptCount, 2)
            XCTAssertEqual(operations.first?.sentBody, sentBody)
            XCTAssertEqual(try store.queuedLabelPhotoFileNames(), ["label.jpg"])
            XCTAssertEqual(try store.allBrewPhotos().map(\.localID), [photoID])
            XCTAssertTrue(try store.allPrivateNotes(entitlement: paid).isEmpty, "a store of version 7 has no note")

            // The new model works in the migrated store and queues nothing.
            try store.savePrivateNote("Grind finer next time", for: .brew(brewID), entitlement: paid)
            try store.savePrivateNote("Halve the dose for one cup", for: .recipe(recipeID), entitlement: paid)
            try store.savePrivateNote("Ask for the decaf", for: .place(place), entitlement: paid)
            XCTAssertEqual(try store.outboxOperations().count, 2)
        }

        // And it is on disk: a second open, after the first store is gone, reads it.
        let reopened = try AccountStore.open(for: account, in: folder, brewPhotos: photos)
        XCTAssertEqual(try reopened.privateNote(for: .brew(brewID), entitlement: paid)?.text, "Grind finer next time")
        XCTAssertEqual(try reopened.privateNote(for: .recipe(recipeID), entitlement: paid)?.text, "Halve the dose for one cup")
        XCTAssertEqual(try reopened.privateNote(for: .place(place), entitlement: paid)?.text, "Ask for the decaf")
        XCTAssertEqual(try reopened.outboxOperations().count, 2)
        XCTAssertEqual(try reopened.shelfEntry(localID: entryIDs[0])?.attributeOverrideIDs, BeanAttributeIDs(roastLevel: roast))
    }

    /// A store written by version 8 opens with version 9 (M2-T128, ADR 0058) through the
    /// lightweight stage: every item, the note and the outbox stay, no bag has a name or maker of its own,
    /// and one given then queues nothing and is still there after the store opens again.
    func testAVersion8StoreOpensWithVersion9AndKeepsEveryItemWithoutBagTexts() throws {
        let folder = directory
        let account = AccountID(subject: AuthFixtures.subject)
        let beanID = UUID()
        let entryID = UUID()
        let brewID = UUID()
        let methodID = try StoreFixtures.first(Vocabulary.Method.self).rawValue
        let paid = Entitlement(state: .subscribed)
        try writeOldStore(Schema(versionedSchema: CupmarkSchemaV8.self), account: account) { context in
            let bean = CupmarkSchemaV7.StoredBean(localID: beanID, serverID: StoreFixtures.beanID, barcode: "4006381333931")
            bean.syncStateRaw = SyncState.synced.rawValue
            context.insert(bean)
            let entry = CupmarkSchemaV7.StoredShelfEntry(localID: entryID, serverID: StoreFixtures.shelfEntryID, purchaseDate: try StoreFixtures.day("2026-11-20"))
            entry.syncStateRaw = SyncState.synced.rawValue
            entry.position = 0
            context.insert(entry)
            entry.bean = bean
            let brew = CupmarkSchemaV7.StoredBrew(localID: brewID, brewedAtMilliseconds: 5_000, methodID: methodID)
            context.insert(brew)
            brew.shelfEntry = entry
            context.insert(CupmarkSchemaV1.OutboxOperation(sequence: 1, resourceRaw: "brew", actionRaw: "create", localID: brewID))
            context.insert(try PrivateNote.make(subject: .brew(brewID), text: "Grind finer", at: Date(timeIntervalSince1970: 1_790_000_000)))
        }

        do {
            let store = try AccountStore.open(for: account, in: folder)

            let entries = try store.shelfEntries()
            XCTAssertEqual(entries.map(\.localID), [entryID])
            XCTAssertEqual(entries.first?.position, 0)
            XCTAssertEqual(entries.first?.bean?.localID, beanID)
            XCTAssertNil(entries.first?.ownName, "a store of version 8 has no bag name")
            XCTAssertNil(entries.first?.ownMaker)
            XCTAssertEqual(try store.brew(localID: brewID)?.shelfEntry?.localID, entryID)
            XCTAssertEqual(try store.privateNote(for: .brew(brewID), entitlement: paid)?.text, "Grind finer")
            XCTAssertEqual(try store.outboxOperations().count, 1)

            let entry = try XCTUnwrap(entries.first)
            try store.setOwnTexts(name: "Morning", maker: "Corner", for: entry)
            XCTAssertEqual(try store.outboxOperations().count, 1)
        }

        let reopened = try AccountStore.open(for: account, in: folder)
        XCTAssertEqual(try reopened.shelfEntry(localID: entryID)?.ownName, "Morning")
        XCTAssertEqual(try reopened.shelfEntry(localID: entryID)?.ownMaker, "Corner")
        XCTAssertEqual(try reopened.outboxOperations().count, 1)
    }

    /// A store written by version 9 opens with version 10 (M7-T26, ADR 0067) through the
    /// lightweight stage: every item and the outbox stay, no bean has a catalogue coffee, and one
    /// given then is still there after the store opens again.
    func testAVersion9StoreOpensWithVersion10AndNoBeanHasACatalogueCoffee() throws {
        let folder = directory
        let account = AccountID(subject: AuthFixtures.subject)
        let beanID = UUID()
        let pendingBeanID = UUID()
        let entryID = UUID()
        let brewID = UUID()
        let methodID = try StoreFixtures.first(Vocabulary.Method.self).rawValue
        let processID = try StoreFixtures.first(Vocabulary.Process.self).rawValue
        try writeOldStore(Schema(versionedSchema: CupmarkSchemaV9.self), account: account) { context in
            let bean = CupmarkSchemaV7.StoredBean(localID: beanID, serverID: StoreFixtures.beanID, barcode: "4006381333931")
            bean.syncStateRaw = SyncState.synced.rawValue
            bean.openFoodFactsName = "Bohne"
            context.insert(bean)
            // A bean described on the device whose create is still queued.
            let pending = CupmarkSchemaV7.StoredBean(localID: pendingBeanID)
            pending.pickedProcessID = processID
            context.insert(pending)
            let entry = CupmarkSchemaV7.StoredShelfEntry(localID: entryID, serverID: StoreFixtures.shelfEntryID, purchaseDate: try StoreFixtures.day("2026-11-20"))
            entry.syncStateRaw = SyncState.synced.rawValue
            context.insert(entry)
            entry.bean = bean
            let brew = CupmarkSchemaV7.StoredBrew(localID: brewID, brewedAtMilliseconds: 5_000, methodID: methodID)
            context.insert(brew)
            brew.shelfEntry = entry
            context.insert(CupmarkSchemaV1.OutboxOperation(sequence: 1, resourceRaw: "bean", actionRaw: "create", localID: pendingBeanID))
            context.insert(CupmarkSchemaV1.OutboxOperation(sequence: 2, resourceRaw: "brew", actionRaw: "create", localID: brewID))
        }

        let coffee = API.BeanCatalogueCoffee(
            catalogueCoffeeId: FakeSyncBackend.id(801),
            name: "Made-up Washed Lot",
            coffeedbUrl: "https://coffeedb.pro/coffees/00000000-0000-4000-8000-000000000801"
        )
        do {
            let store = try AccountStore.open(for: account, in: folder)

            let bean = try XCTUnwrap(store.bean(localID: beanID))
            XCTAssertEqual(bean.serverID, StoreFixtures.beanID)
            XCTAssertEqual(bean.openFoodFactsName, "Bohne")
            XCTAssertNil(bean.catalogueCoffee)
            XCTAssertNil(bean.catalogueCoffeeID)
            XCTAssertFalse(bean.isFromCatalogueCoffee)
            XCTAssertEqual(bean.shelfEntries.map(\.localID), [entryID])
            let pending = try XCTUnwrap(store.bean(localID: pendingBeanID))
            XCTAssertNil(pending.catalogueCoffeeID)
            XCTAssertEqual(try pending.apiCreate().attributes.process?.rawValue, processID)
            XCTAssertNil(try pending.apiCreate().catalogueCoffeeId, "an old pending bean is created as before")
            XCTAssertEqual(try store.brew(localID: brewID)?.shelfEntry?.localID, entryID)
            XCTAssertEqual(try store.outboxOperations().map(\.sequence), [1, 2])
            XCTAssertTrue(try store.catalogueBeansAwaitingCreate().isEmpty)

            try store.writeAndSave {
                try store.sameItem(bean).catalogueCoffee = coffee
            }
        }

        let reopened = try AccountStore.open(for: account, in: folder)
        XCTAssertEqual(try reopened.bean(localID: beanID)?.catalogueCoffee, coffee)
        XCTAssertEqual(try reopened.bean(catalogueCoffeeID: coffee.catalogueCoffeeId)?.localID, beanID)
        XCTAssertEqual(try reopened.outboxOperations().count, 2)
    }

    /// A store written by version 10 opens with version 11 (M9-T4, ADR 0071) through the
    /// lightweight stage: every item and the outbox stay, no brew or recipe has a machine wheel,
    /// the old machine brew keeps its grams, and wheels given then are still there after the store
    /// opens again. (`MachineSettingsStoreTests` opens a store a real build of version 10 wrote.)
    func testAVersion10StoreOpensWithVersion11AndNoBrewOrRecipeHasAWheel() throws {
        let folder = directory
        let account = AccountID(subject: AuthFixtures.subject)
        let beanID = UUID()
        let entryID = UUID()
        let brewID = UUID()
        let pendingBrewID = UUID()
        let recipeID = UUID()
        let grams = try MachineFixtures.gramParameters()
        let oldVersion = try MachineFixtures.gramVersion()
        try writeOldStore(Schema(versionedSchema: CupmarkSchemaV10.self), account: account) { context in
            let bean = CupmarkSchemaV10.StoredBean(localID: beanID, serverID: StoreFixtures.beanID, barcode: "4006381333931")
            bean.syncStateRaw = SyncState.synced.rawValue
            bean.catalogueCoffeeID = FakeSyncBackend.id(801)
            context.insert(bean)
            let entry = CupmarkSchemaV10.StoredShelfEntry(localID: entryID, serverID: StoreFixtures.shelfEntryID, purchaseDate: try StoreFixtures.day("2026-11-20"))
            entry.syncStateRaw = SyncState.synced.rawValue
            context.insert(entry)
            entry.bean = bean
            // A synced machine brew in grams, and one made on the device whose create is queued.
            for (localID, serverID) in [(brewID, Optional(StoreFixtures.brewID)), (pendingBrewID, nil)] {
                let brew = CupmarkSchemaV10.StoredBrew(localID: localID, serverID: serverID, vocabularyVersion: oldVersion, brewedAtMilliseconds: 5_000, methodID: grams.method.rawValue)
                brew.doseDg = grams.doseDg
                brew.waterG = grams.waterG
                brew.grindNormalised = grams.grindNormalised
                if serverID != nil {
                    brew.syncStateRaw = SyncState.synced.rawValue
                }
                context.insert(brew)
                brew.shelfEntry = entry
            }
            let recipe = CupmarkSchemaV3.StoredRecipe(localID: recipeID, serverID: StoreFixtures.recipeID, vocabularyVersion: oldVersion, methodID: grams.method.rawValue)
            recipe.syncStateRaw = SyncState.synced.rawValue
            recipe.doseDg = grams.doseDg
            recipe.waterG = grams.waterG
            context.insert(recipe)
            context.insert(CupmarkSchemaV1.OutboxOperation(sequence: 1, resourceRaw: "brew", actionRaw: "create", localID: pendingBrewID))
        }

        let wheels = try MachineFixtures.wheelParameters()
        do {
            let store = try AccountStore.open(for: account, in: folder)

            XCTAssertEqual(try store.bean(localID: beanID)?.catalogueCoffeeID, FakeSyncBackend.id(801))
            for localID in [brewID, pendingBrewID] {
                let brew = try XCTUnwrap(try store.brew(localID: localID))
                XCTAssertEqual(brew.shelfEntry?.localID, entryID)
                XCTAssertEqual(brew.vocabularyVersion, oldVersion)
                XCTAssertEqual(brew.doseDg, grams.doseDg)
                XCTAssertEqual(brew.waterG, grams.waterG)
                XCTAssertEqual(brew.grindNormalised, grams.grindNormalised)
                XCTAssertNil(brew.machineStrengthID)
                XCTAssertNil(brew.machineAmountID)
                XCTAssertNil(try brew.apiParameters().machineStrength)
            }
            XCTAssertEqual(try store.brew(localID: brewID)?.syncState, .synced)
            XCTAssertEqual(try store.brew(localID: pendingBrewID)?.syncState, .pendingCreate)
            let recipe = try XCTUnwrap(try store.recipe(localID: recipeID))
            XCTAssertEqual(recipe.serverID, StoreFixtures.recipeID)
            XCTAssertEqual(recipe.doseDg, grams.doseDg)
            XCTAssertNil(recipe.machineStrengthID)
            XCTAssertNil(recipe.machineAmountID)
            XCTAssertEqual(try store.outboxOperations().map(\.sequence), [1])

            try store.update(recipe) { same in
                same.setParameters(wheels)
                same.vocabularyVersion = try MachineFixtures.wheelVersion()
            }
        }

        let reopened = try AccountStore.open(for: account, in: folder)
        XCTAssertEqual(try reopened.recipe(localID: recipeID)?.apiParameters(), wheels)
        XCTAssertEqual(try reopened.brew(localID: brewID)?.doseDg, grams.doseDg, "the brew is untouched")
        XCTAssertEqual(try reopened.outboxOperations().map { operation in "\(operation.actionRaw) \(operation.resourceRaw)" }, ["create brew", "update recipe"])
    }

    /// Version 11 to 12 (M7-T144, ADR 0091) adds the local-only mark and changes no other model: a store written with
    /// version 11 opens with the current schema, keeps its items and its outbox, has no mark, and a mark given then stays.
    func testAVersion11StoreOpensWithVersion12AndNoItemIsLocalOnly() throws {
        let folder = directory
        let account = AccountID(subject: AuthFixtures.subject)
        let beanID = UUID()
        let entryID = UUID()
        try writeOldStore(Schema(versionedSchema: CupmarkSchemaV11.self), account: account) { context in
            let bean = CupmarkSchemaV11.StoredBean(localID: beanID, serverID: StoreFixtures.beanID, barcode: "4006381333931")
            bean.syncStateRaw = SyncState.synced.rawValue
            context.insert(bean)
            let entry = CupmarkSchemaV11.StoredShelfEntry(localID: entryID, purchaseDate: try StoreFixtures.day("2026-11-20"))
            context.insert(entry)
            entry.bean = bean
            context.insert(CupmarkSchemaV1.OutboxOperation(sequence: 1, resourceRaw: "shelf_entry", actionRaw: "create", localID: entryID))
        }

        do {
            let store = try AccountStore.open(for: account, in: folder)

            XCTAssertEqual(try store.bean(localID: beanID)?.serverID, StoreFixtures.beanID)
            XCTAssertEqual(try store.shelfEntry(localID: entryID)?.bean?.localID, beanID)
            XCTAssertEqual(try store.outboxOperations().map(\.sequence), [1])
            XCTAssertNil(try store.localOnlyMark(for: entryID), "nothing that was there is local-only")
            XCTAssertFalse(try store.hasTestData())

            try store.addTestData()
        }

        let reopened = try AccountStore.open(for: account, in: folder)
        XCTAssertTrue(try reopened.hasTestData())
        XCTAssertEqual(try reopened.outboxOperations().map(\.sequence), [1], "the test data queued nothing")
        XCTAssertNil(try reopened.localOnlyMark(for: entryID))
    }

    /// Version 12 to 13 (M19-T61, M19-T64, ADR 0101) adds the outbox's idempotency key and the sync cursor: a store
    /// written with version 12 opens with the current schema, keeps its items and its outbox (no key yet), has no
    /// cursor, and a key and a cursor given then stay.
    func testAVersion12StoreOpensWithVersion13WithoutKeysOrCursors() throws {
        let folder = directory
        let account = AccountID(subject: AuthFixtures.subject)
        let recipeID = UUID()
        let start = Date(timeIntervalSince1970: 1_800_000_000)
        try writeOldStore(Schema(versionedSchema: CupmarkSchemaV12.self), account: account) { context in
            let recipe = CupmarkSchemaV11.StoredRecipe(localID: recipeID, methodID: try StoreFixtures.first(Vocabulary.Method.self).rawValue)
            context.insert(recipe)
            let operation = CupmarkSchemaV1.OutboxOperation(sequence: 1, resourceRaw: "recipe", actionRaw: "create", localID: recipeID)
            operation.sentWithoutAnswer = true
            operation.sentBody = Data("{}".utf8)
            context.insert(operation)
        }

        do {
            let store = try AccountStore.open(for: account, in: folder)

            XCTAssertNotNil(try store.recipe(localID: recipeID))
            let operation = try XCTUnwrap(try store.outboxOperations().first)
            XCTAssertEqual(operation.sequence, 1)
            XCTAssertTrue(operation.sentWithoutAnswer)
            XCTAssertEqual(operation.sentBody, Data("{}".utf8))
            XCTAssertNil(operation.idempotencyKey, "an older build sent no key")
            for list in SyncList.allCases {
                XCTAssertNil(try store.syncCursor(for: list), "the first pull after the update is a full one")
            }

            try store.writeAndSave {
                try XCTUnwrap(try store.outboxOperations().first).idempotencyKey = "00000000-0000-4000-8000-0000000000a2"
                try store.stageSyncCursor("c7xbrews", fullPullAt: start, for: .brews)
            }
        }

        let reopened = try AccountStore.open(for: account, in: folder)
        XCTAssertEqual(try reopened.outboxOperations().first?.idempotencyKey, "00000000-0000-4000-8000-0000000000a2")
        XCTAssertEqual(try reopened.syncCursor(for: .brews)?.cursor, "c7xbrews")
        XCTAssertEqual(try reopened.syncCursor(for: .brews)?.fullPullAt, start)
        XCTAssertNil(try reopened.syncCursor(for: .shelf))
    }

    func testAVersion2StoreOpensAgainWithItsQueuedPhotos() throws {
        let folder = directory
        let account = AccountID(subject: AuthFixtures.subject)
        do {
            let store = try AccountStore.open(for: account, in: folder)
            try store.writeAndSave {
                store.queueLabelPhoto(fileName: "label.jpg", beanLocalID: UUID())
            }
        }

        let reopened = try AccountStore.open(for: account, in: folder)

        XCTAssertEqual(try reopened.queuedLabelPhotoFileNames(), ["label.jpg"])
    }
}
