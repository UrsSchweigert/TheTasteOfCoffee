import SwiftData
import XCTest
@testable import Cupmark

/// The local store on an in-memory container: schema version, create, update, delete,
/// order and sync state (M2-T15).
final class AccountStoreTests: XCTestCase {
    // MARK: - Schema

    /// Version 14 (ADR 0102): the twelve models of the app, with the profile's optional `sharingOptOut`.
    func testTheSchemaIsVersion14() {
        XCTAssertEqual(CupmarkSchemaV14.versionIdentifier, Schema.Version(14, 0, 0))
        let profile = AccountStore.schema.entities.first { entity in entity.name == "StoredProfile" }
        let opt = profile?.attributes.first { attribute in attribute.name == "sharingOptOut" }
        XCTAssertTrue(opt?.isOptional ?? false)
        XCTAssertEqual(
            Set(AccountStore.schema.entities.map(\.name)),
            Set(CupmarkSchemaV14.models.map { model in String(describing: model) })
        )
        XCTAssertEqual(
            Set(CupmarkSchemaV14.models.map { model in String(describing: model) }),
            [
                "StoredBean", "StoredShelfEntry", "StoredBrew", "StoredRecipe", "StoredProfile", "OutboxOperation",
                "QueuedLabelPhoto", "StoredBrewPhoto", "PrivateNote", "OwnBagText", "LocalOnlyMark", "StoredSyncCursor",
            ]
        )
        XCTAssertEqual(CupmarkSchemaV14.models.count, 12)
        let outbox = AccountStore.schema.entities.first { entity in entity.name == "OutboxOperation" }
        XCTAssertTrue(outbox?.attributes.contains { attribute in attribute.name == "idempotencyKey" } ?? false)
        let bean = AccountStore.schema.entities.first { entity in entity.name == "StoredBean" }
        let beanAttributes = Set(bean?.attributes.map(\.name) ?? [])
        XCTAssertTrue(beanAttributes.isSuperset(of: ["catalogueCoffeeID", "catalogueCoffeeName", "catalogueCoffeeURL"]))
        // Nothing of the roaster is a column (it is held for the session only).
        XCTAssertFalse(beanAttributes.contains { name in name.lowercased().contains("roaster") })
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
        let deletable = CupmarkSchemaV14.models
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
