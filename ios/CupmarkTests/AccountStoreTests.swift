import SwiftData
import XCTest
@testable import Cupmark

/// The local store on an in-memory container: schema version, create, update, delete,
/// order and sync state (M2-T15).
final class AccountStoreTests: XCTestCase {
    // MARK: - Schema

    func testTheSchemaIsAtVersion13WithLightweightStagesFromVersions1To12() {
        XCTAssertEqual(CupmarkSchemaV1.versionIdentifier, Schema.Version(1, 0, 0))
        XCTAssertEqual(CupmarkSchemaV2.versionIdentifier, Schema.Version(2, 0, 0))
        XCTAssertEqual(CupmarkSchemaV3.versionIdentifier, Schema.Version(3, 0, 0))
        XCTAssertEqual(CupmarkSchemaV4.versionIdentifier, Schema.Version(4, 0, 0))
        XCTAssertEqual(CupmarkSchemaV5.versionIdentifier, Schema.Version(5, 0, 0))
        XCTAssertEqual(CupmarkSchemaV6.versionIdentifier, Schema.Version(6, 0, 0))
        XCTAssertEqual(CupmarkSchemaV7.versionIdentifier, Schema.Version(7, 0, 0))
        XCTAssertEqual(CupmarkSchemaV8.versionIdentifier, Schema.Version(8, 0, 0))
        XCTAssertEqual(CupmarkSchemaV9.versionIdentifier, Schema.Version(9, 0, 0))
        XCTAssertEqual(CupmarkSchemaV10.versionIdentifier, Schema.Version(10, 0, 0))
        XCTAssertEqual(CupmarkSchemaV11.versionIdentifier, Schema.Version(11, 0, 0))
        XCTAssertEqual(CupmarkSchemaV12.versionIdentifier, Schema.Version(12, 0, 0))
        XCTAssertEqual(CupmarkSchemaV13.versionIdentifier, Schema.Version(13, 0, 0))
        XCTAssertEqual(CupmarkMigrationPlan.schemas.count, 13)
        XCTAssertTrue(CupmarkMigrationPlan.schemas.first == CupmarkSchemaV1.self)
        XCTAssertTrue(CupmarkMigrationPlan.schemas.last == CupmarkSchemaV13.self)
        XCTAssertEqual(CupmarkMigrationPlan.stages.count, 12)
        // The app opens stores with the newest version's entities.
        XCTAssertEqual(
            Set(AccountStore.schema.entities.map(\.name)),
            Set(CupmarkSchemaV13.models.map { model in String(describing: model) })
        )
        let names = Set(CupmarkSchemaV1.models.map { model in String(describing: model) })
        // `OutboxOperation` joined version 1 before any release (M2-T16, ADR 0025).
        XCTAssertEqual(names, ["StoredBean", "StoredShelfEntry", "StoredBrew", "StoredRecipe", "StoredProfile", "OutboxOperation"])
        // Version 2 (M2-T25) keeps every model of version 1 and adds the label photo queue.
        let second = Set(CupmarkSchemaV2.models.map { model in String(describing: model) })
        XCTAssertEqual(second, names.union(["QueuedLabelPhoto"]))
        // Version 3 (M2-T26) has the same entities; brews and recipes gain the grinder columns.
        let third = Set(CupmarkSchemaV3.models.map { model in String(describing: model) })
        XCTAssertEqual(third, second)
        // Version 4 (M2-T42) keeps every model of version 3 and adds the brew photo.
        let fourth = Set(CupmarkSchemaV4.models.map { model in String(describing: model) })
        XCTAssertEqual(fourth, third.union(["StoredBrewPhoto"]))
        XCTAssertEqual(CupmarkSchemaV4.models.count, CupmarkSchemaV3.models.count + 1)
        // Version 5 (M2-T67, ADR 0038) has the same entities; shelf entries gain `finished`.
        let fifth = Set(CupmarkSchemaV5.models.map { model in String(describing: model) })
        XCTAssertEqual(fifth, fourth)
        XCTAssertEqual(CupmarkSchemaV5.models.count, CupmarkSchemaV4.models.count)
        // Version 6 (M2-T78, ADR 0041) has the same entities; shelf entries gain `position`.
        let sixth = Set(CupmarkSchemaV6.models.map { model in String(describing: model) })
        XCTAssertEqual(sixth, fifth)
        XCTAssertEqual(CupmarkSchemaV6.models.count, CupmarkSchemaV5.models.count)
        // Version 7 (M2-T104, ADR 0052) has the same entities; shelf entries gain the bag's own
        // bean characteristics.
        let seventh = Set(CupmarkSchemaV7.models.map { model in String(describing: model) })
        XCTAssertEqual(seventh, sixth)
        XCTAssertEqual(CupmarkSchemaV7.models.count, CupmarkSchemaV6.models.count)
        // Version 8 (M4-T19, ADR 0044) keeps every model of version 7 and adds the private note.
        let eighth = Set(CupmarkSchemaV8.models.map { model in String(describing: model) })
        XCTAssertEqual(eighth, seventh.union(["PrivateNote"]))
        // Version 9 (M2-T128, ADR 0058) keeps every model of version 8 and adds the bag texts.
        let ninth = Set(CupmarkSchemaV9.models.map { model in String(describing: model) })
        XCTAssertEqual(ninth, eighth.union(["OwnBagText"]))
        XCTAssertEqual(CupmarkSchemaV9.models.count, CupmarkSchemaV8.models.count + 1)
        // Version 10 (M7-T26, ADR 0067) has the same entities; beans gain their catalogue coffee.
        let tenth = Set(CupmarkSchemaV10.models.map { model in String(describing: model) })
        XCTAssertEqual(tenth, ninth)
        XCTAssertEqual(CupmarkSchemaV10.models.count, CupmarkSchemaV9.models.count)
        // Version 11 (M9-T4, ADR 0071) has the same entities; brews and recipes gain the machine
        // wheels (`MachineSettingsStoreTests` checks the columns).
        let eleventh = Set(CupmarkSchemaV11.models.map { model in String(describing: model) })
        XCTAssertEqual(eleventh, tenth)
        XCTAssertEqual(CupmarkSchemaV11.models.count, CupmarkSchemaV10.models.count)
        // Version 12 (M7-T144, ADR 0091) keeps every model of version 11 and adds the local-only mark.
        let twelfth = Set(CupmarkSchemaV12.models.map { model in String(describing: model) })
        XCTAssertEqual(twelfth, eleventh.union(["LocalOnlyMark"]))
        XCTAssertEqual(CupmarkSchemaV12.models.count, CupmarkSchemaV11.models.count + 1)
        // Version 13 (M19-T61, M19-T64, ADR 0101) keeps every model of version 12 and adds the sync cursor; the outbox
        // gains its idempotency key.
        let current = Set(CupmarkSchemaV13.models.map { model in String(describing: model) })
        XCTAssertEqual(current, twelfth.union(["StoredSyncCursor"]))
        XCTAssertEqual(CupmarkSchemaV13.models.count, CupmarkSchemaV12.models.count + 1)
        let outbox = AccountStore.schema.entities.first { entity in entity.name == "OutboxOperation" }
        XCTAssertTrue(outbox?.attributes.contains { attribute in attribute.name == "idempotencyKey" } ?? false)
        let bean = AccountStore.schema.entities.first { entity in entity.name == "StoredBean" }
        let beanAttributes = Set(bean?.attributes.map(\.name) ?? [])
        XCTAssertTrue(beanAttributes.isSuperset(of: ["catalogueCoffeeID", "catalogueCoffeeName", "catalogueCoffeeURL"]))
        // Nothing of the roaster is a column (it is held for the session only).
        XCTAssertFalse(beanAttributes.contains { name in name.lowercased().contains("roaster") })
        XCTAssertEqual(CupmarkSchemaV8.models.count, CupmarkSchemaV7.models.count + 1)
        let shelfEntry = AccountStore.schema.entities.first { entity in entity.name == "StoredShelfEntry" }
        XCTAssertTrue(shelfEntry?.attributes.contains { attribute in attribute.name == "finished" } ?? false)
        XCTAssertTrue(shelfEntry?.attributes.contains { attribute in attribute.name == "position" } ?? false)
        XCTAssertTrue(shelfEntry?.attributes.contains { attribute in attribute.name == "attributeOverridesData" } ?? false)
    }

    // MARK: - Outbox sequences

    /// Operations queued before one save each get their own, increasing sequence, before and
    /// after the save (the engine finds an operation again by its sequence).
    func testOperationsQueuedBeforeOneSaveGetDistinctSequences() throws {
        let store = try AccountStore.inMemory()
        try store.writeAndSave {
            let first = try store.enqueue(.create, .bean, localID: UUID())
            let second = try store.enqueue(.create, .shelfEntry, localID: UUID())
            let third = try store.enqueue(.create, .brew, localID: UUID())
            XCTAssertEqual([first.sequence, second.sequence, third.sequence], [1, 2, 3])
        }

        try store.writeAndSave {
            let fourth = try store.enqueue(.create, .recipe, localID: UUID())
            let fifth = try store.enqueue(.create, .brew, localID: UUID())
            XCTAssertEqual([fourth.sequence, fifth.sequence], [4, 5])
        }
        XCTAssertEqual(try store.outboxOperations().map(\.sequence), [1, 2, 3, 4, 5])
    }

    // MARK: - Create

    func testCreatingABeanAShelfEntryAndABrewLinksThemAndMarksThemPending() throws {
        let store = try AccountStore.inMemory()
        var bean = StoredBean(API.BeanCreate(
            vocabularyVersion: Vocabulary.version,
            barcode: "4006381333931",
            attributes: API.BeanAttributes(process: try StoreFixtures.first(Vocabulary.Process.self))
        ))
        try store.addBean(&bean)
        var entry = StoredShelfEntry(try StoreFixtures.shelfEntryInput())
        try store.addShelfEntry(&entry, bean: bean)
        var brew = try StoredBrew(try StoreFixtures.brewInput())
        try store.addBrew(&brew, shelfEntry: entry)

        let brews = try store.brewsNewestFirst()
        XCTAssertEqual(brews.map(\.localID), [brew.localID])
        let stored = try XCTUnwrap(brews.first)
        XCTAssertEqual(stored.syncState, .pendingCreate)
        XCTAssertEqual(stored.syncStateRaw, "pending_create")
        XCTAssertNil(stored.serverID)
        XCTAssertEqual(stored.vocabularyVersion, Vocabulary.version)
        XCTAssertEqual(stored.shelfEntry?.localID, entry.localID)
        XCTAssertEqual(stored.shelfEntry?.bean?.localID, bean.localID)
        XCTAssertEqual(entry.brews.map(\.localID), [brew.localID])
        XCTAssertEqual(bean.shelfEntries.map(\.localID), [entry.localID])
        XCTAssertEqual(try store.shelfEntries().map(\.localID), [entry.localID])
        XCTAssertEqual(try store.bean(barcode: "4006381333931")?.localID, bean.localID)
        XCTAssertNil(try store.bean(barcode: "0000000000000"))
    }

    func testItemsReadFromTheServerAreSynced() throws {
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        XCTAssertEqual(entry.syncState, .synced)
        XCTAssertEqual(entry.serverID, StoreFixtures.shelfEntryID)
        XCTAssertEqual(try store.bean(serverID: StoreFixtures.beanID)?.syncState, .synced)
    }

    // MARK: - Update

    func testEditingASyncedItemMakesItAPendingUpdate() throws {
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        var brew = try StoredBrew(try StoreFixtures.brewInput(), serverID: StoreFixtures.brewID)
        try store.addBrew(&brew, shelfEntry: entry, syncState: .synced)

        try store.update(brew) { item in
            item.waterG = 320
        }

        let stored = try XCTUnwrap(try store.brewsNewestFirst().first)
        XCTAssertEqual(stored.waterG, 320)
        XCTAssertEqual(stored.syncState, .pendingUpdate)
        XCTAssertEqual(stored.serverID, StoreFixtures.brewID)
    }

    func testEditingAnItemTheServerNeverHadKeepsItACreate() throws {
        let store = try AccountStore.inMemory()
        var recipe = StoredRecipe(API.RecipeInput(vocabularyVersion: Vocabulary.version, parameters: try StoreFixtures.parameters()))
        try store.addRecipe(&recipe)

        try store.update(recipe) { item in
            item.doseDg = 200
        }

        XCTAssertEqual(try store.recipes().first?.doseDg, 200)
        XCTAssertEqual(recipe.syncState, .pendingCreate)
    }

    // MARK: - Delete

    func testDeletingAnItemTheServerNeverHadRemovesIt() throws {
        let store = try AccountStore.inMemory()
        var recipe = StoredRecipe(API.RecipeInput(vocabularyVersion: Vocabulary.version, parameters: try StoreFixtures.parameters()))
        try store.addRecipe(&recipe)

        try store.markDeleted(recipe)

        XCTAssertTrue(try store.recipes().isEmpty)
        XCTAssertTrue(try store.context.fetch(FetchDescriptor<StoredRecipe>()).isEmpty)
    }

    func testDeletingASyncedItemKeepsItAsAPendingDeleteAndHidesIt() throws {
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        var brew = try StoredBrew(try StoreFixtures.brewInput(), serverID: StoreFixtures.brewID)
        try store.addBrew(&brew, shelfEntry: entry, syncState: .synced)

        try store.markDeleted(brew)

        XCTAssertTrue(try store.brewsNewestFirst().isEmpty)
        XCTAssertTrue(entry.liveBrewsNewestFirst.isEmpty)
        let all = try store.context.fetch(FetchDescriptor<StoredBrew>())
        XCTAssertEqual(all.map(\.syncState), [.pendingDelete])
        XCTAssertEqual(all.first?.serverID, StoreFixtures.brewID)
    }

    func testAShelfEntryWithBrewsCannotBeDeleted() throws {
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        var brew = try StoredBrew(try StoreFixtures.brewInput(), serverID: StoreFixtures.brewID)
        try store.addBrew(&brew, shelfEntry: entry, syncState: .synced)

        XCTAssertThrowsError(try store.markDeleted(entry)) { error in
            XCTAssertEqual(error as? LocalStoreError, .shelfEntryHasBrews)
        }
        XCTAssertEqual(entry.syncState, .synced)

        try store.markDeleted(brew)
        try store.markDeleted(entry)
        XCTAssertTrue(try store.shelfEntries().isEmpty)
        XCTAssertEqual(entry.syncState, .pendingDelete)
    }

    func testABeanThatAShelfEntryStillNamesCannotBeDeleted() throws {
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        let bean = try XCTUnwrap(entry.bean)

        XCTAssertThrowsError(try store.markDeleted(bean)) { error in
            XCTAssertEqual(error as? LocalStoreError, .beanHasShelfEntries)
        }
        // An entry waiting for its server delete still names the bean.
        try store.markDeleted(entry)
        XCTAssertEqual(entry.syncState, .pendingDelete)
        XCTAssertThrowsError(try store.markDeleted(bean)) { error in
            XCTAssertEqual(error as? LocalStoreError, .beanHasShelfEntries)
        }
        XCTAssertNotNil(try store.bean(serverID: StoreFixtures.beanID))
    }

    func testABeanWithoutShelfEntriesIsRemovedAtOnceEvenWhenSynced() throws {
        let store = try AccountStore.inMemory()
        var bean = StoredBean(try StoreFixtures.bean())
        try store.addBean(&bean, syncState: .synced)

        try store.markDeleted(bean)

        XCTAssertNil(try store.bean(serverID: StoreFixtures.beanID))
        XCTAssertTrue(try store.context.fetch(FetchDescriptor<StoredBean>()).isEmpty)
    }

    func testOnlyBeansShelfEntriesBrewsAndRecipesCanBeDeleted() {
        // `markDeleted` takes `LocalDeletable` models only, so the profile does not compile
        // as an argument. This pins the list of conforming models.
        let deletable = CupmarkSchemaV13.models
            .filter { model in model is any LocalDeletable.Type }
            .map { model in String(describing: model) }
        XCTAssertEqual(Set(deletable), ["StoredBean", "StoredShelfEntry", "StoredBrew", "StoredRecipe"])
    }

    // MARK: - Order

    func testBrewsComeNewestFirst() throws {
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        let times = [
            "2026-11-24T07:00:00.000Z",
            "2026-11-25T07:00:00.001Z",
            "2026-11-23T21:00:00.000Z",
            "2026-11-25T07:00:00.000Z",
        ]
        for time in times {
            try store.addBrew(shelfEntry: entry) { try StoredBrew(try StoreFixtures.brewInput(brewedAt: time)) }
        }

        let order = try store.brewsNewestFirst().map(\.brewedAtMilliseconds)
        let expected = try times.map { time in try StoreFixtures.timestamp(time).millisecondsSince1970 }.sorted(by: >)
        XCTAssertEqual(order, expected)
        XCTAssertEqual(entry.liveBrewsNewestFirst.map(\.brewedAtMilliseconds), expected)
    }

    func testShelfEntriesComeLatestPurchaseFirst() throws {
        let store = try AccountStore.inMemory()
        var bean = StoredBean(try StoreFixtures.bean())
        try store.addBean(&bean, syncState: .synced)
        for day in ["2026-10-01", "2026-11-20", "2025-12-31"] {
            var input = try StoreFixtures.shelfEntryInput()
            input.purchaseDate = try StoreFixtures.day(day)
            try store.addShelfEntry(bean: bean) { StoredShelfEntry(input) }
        }
        XCTAssertEqual(try store.shelfEntries().map(\.purchaseDateRaw), ["2026-11-20", "2026-10-01", "2025-12-31"])
    }

    // MARK: - Profile

    func testTheProfileIsOnePerStore() throws {
        let store = try AccountStore.inMemory()
        XCTAssertNil(try store.profile())
        let language = try XCTUnwrap(VocabularyLanguage.allCases.first)

        let created = try store.setProfile(API.Profile(locale: language, consent: API.Consent(contributeToAggregates: false)))
        XCTAssertEqual(created.syncState, .pendingCreate)
        try store.writeAndSave {
            try store.sameItem(created).syncState = .synced
        }

        let edited = try store.setProfile(API.Profile(locale: language, consent: API.Consent(contributeToAggregates: true)))
        XCTAssertEqual(edited.localID, created.localID)
        XCTAssertEqual(edited.syncState, .pendingUpdate)
        XCTAssertTrue(edited.contributeToAggregates)
        XCTAssertEqual(try store.context.fetch(FetchDescriptor<StoredProfile>()).count, 1)
    }

    // MARK: - Isolation

    func testTwoInMemoryStoresShareNothing() throws {
        let first = try AccountStore.inMemory()
        let second = try AccountStore.inMemory()
        try first.addRecipe { StoredRecipe(API.RecipeInput(vocabularyVersion: Vocabulary.version, parameters: try StoreFixtures.parameters())) }
        XCTAssertEqual(try first.recipes().count, 1)
        XCTAssertTrue(try second.recipes().isEmpty)
    }

    // MARK: - Sync state

    func testSyncStateTransitions() {
        XCTAssertEqual(SyncState.synced.afterLocalEdit, .pendingUpdate)
        XCTAssertEqual(SyncState.pendingUpdate.afterLocalEdit, .pendingUpdate)
        XCTAssertEqual(SyncState.pendingCreate.afterLocalEdit, .pendingCreate)
        XCTAssertEqual(SyncState.pendingDelete.afterLocalEdit, .pendingDelete)
        XCTAssertEqual(SyncState.pendingCreate.localDelete, .removeNow)
        XCTAssertEqual(SyncState.synced.localDelete, .markPendingDelete)
        XCTAssertEqual(SyncState.pendingUpdate.localDelete, .markPendingDelete)
        XCTAssertEqual(SyncState.pendingDelete.localDelete, .markPendingDelete)
    }

    func testSyncStateIsStoredAsItsRawValue() {
        let recipe = StoredRecipe(methodID: "anything")
        for state in SyncState.allCases {
            recipe.syncState = state
            XCTAssertEqual(recipe.syncStateRaw, state.rawValue)
            XCTAssertEqual(recipe.syncState, state)
        }
        recipe.syncStateRaw = "garbage"
        XCTAssertEqual(recipe.syncState, .pendingUpdate)
    }
}
