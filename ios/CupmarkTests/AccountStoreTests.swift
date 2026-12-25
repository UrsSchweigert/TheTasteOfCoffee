import SwiftData
import XCTest
@testable import Cupmark

/// The local store on an in-memory container: schema version, create, update, delete,
/// order and sync state (M2-T15).
final class AccountStoreTests: XCTestCase {
    // MARK: - Schema

    /// Version 19 (ADR 0069): the twelve models of the app, with the profile's optional `sharingOptOut` (ADR 0102),
    /// `contributeShelfStatistics` (ADR 0086), `aiCoach` and `coachReview` (ADR 0078), the six answers, versions and
    /// dates of the lawyer preview (ADR 0112 to 0114), the shelf entry's optional `finishedDateRaw` and the bean's
    /// optional curated group (`CuratedBeanStoreTests`).
    func testTheSchemaIsVersion19() {
        XCTAssertEqual(CupmarkSchemaV19.versionIdentifier, Schema.Version(19, 0, 0))
        XCTAssertEqual(CupmarkSchemaV18.versionIdentifier, Schema.Version(18, 0, 0))
        XCTAssertEqual(CupmarkSchemaV17.versionIdentifier, Schema.Version(17, 0, 0))
        XCTAssertEqual(CupmarkSchemaV16.versionIdentifier, Schema.Version(16, 0, 0))
        XCTAssertEqual(CupmarkSchemaV15.versionIdentifier, Schema.Version(15, 0, 0))
        let profile = AccountStore.schema.entities.first { entity in entity.name == "StoredProfile" }
        let opt = profile?.attributes.first { attribute in attribute.name == "sharingOptOut" }
        XCTAssertTrue(opt?.isOptional ?? false)
        let shelfStatistics = profile?.attributes.first { attribute in attribute.name == "contributeShelfStatistics" }
        XCTAssertTrue(shelfStatistics?.isOptional ?? false)
        for name in [
            "aiCoach", "coachReview", "contributeRoasterTalks", "offers", "agreementsVersion", "aiTermsVersion", "answeredAt",
            "aiTermsAt",
        ] {
            let flag = profile?.attributes.first { attribute in attribute.name == name }
            XCTAssertTrue(flag?.isOptional ?? false, name)
        }
        XCTAssertEqual(
            CupmarkMigrationPlan.schemas.map { schema in schema.versionIdentifier },
            [
                Schema.Version(13, 0, 0), Schema.Version(14, 0, 0), Schema.Version(15, 0, 0), Schema.Version(16, 0, 0),
                Schema.Version(17, 0, 0), Schema.Version(18, 0, 0), Schema.Version(19, 0, 0),
            ]
        )
        XCTAssertEqual(CupmarkMigrationPlan.stages.count, 6)
        let bag = AccountStore.schema.entities.first { entity in entity.name == "StoredShelfEntry" }
        let finishedDate = bag?.attributes.first { attribute in attribute.name == "finishedDateRaw" }
        XCTAssertTrue(finishedDate?.isOptional ?? false)
        XCTAssertEqual(
            Set(AccountStore.schema.entities.map(\.name)),
            Set(CupmarkSchemaV19.models.map { model in String(describing: model) })
        )
        XCTAssertEqual(
            Set(CupmarkSchemaV19.models.map { model in String(describing: model) }),
            [
                "StoredBean", "StoredShelfEntry", "StoredBrew", "StoredRecipe", "StoredProfile", "OutboxOperation",
                "QueuedLabelPhoto", "StoredBrewPhoto", "PrivateNote", "OwnBagText", "LocalOnlyMark", "StoredSyncCursor",
            ]
        )
        XCTAssertEqual(CupmarkSchemaV19.models.count, 12)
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
        let deletable = CupmarkSchemaV19.models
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

// MARK: - Moving brews to another bag (ADR 0104)

/// `AccountStore.moveBrews(_:to:)`: one write and one save, one queued operation per brew, nothing else of a brew
/// changes, and a refusal of any brew leaves every brew where it was.
extension AccountStoreTests {
    private struct MoveWorld {
        let store: AccountStore
        let source: StoredShelfEntry
        let target: StoredShelfEntry
    }

    private static let targetID = "01JD00000000000000000SHEF2"

    /// Two synced bags of one synced bean: `source` (`StoreFixtures.shelfEntryID`) and `target`.
    private func moveWorld() throws -> MoveWorld {
        let store = try AccountStore.inMemory()
        let source = try StoreFixtures.syncedShelfEntry(in: store)
        let bean = try XCTUnwrap(source.bean)
        var target = StoredShelfEntry(try StoreFixtures.shelfEntryInput(roastDate: "2026-11-20"), serverID: Self.targetID)
        try store.addShelfEntry(&target, bean: bean, syncState: .synced)
        return MoveWorld(store: store, source: source, target: target)
    }

    /// A rated brew on `entry`: synced with `serverID`, or made on the device when it is nil.
    private func brew(on entry: StoredShelfEntry, in store: AccountStore, serverID: String?, minute: Int) throws -> StoredBrew {
        try BrewPhotoFixtures.brew(in: store, entry: entry, serverID: serverID, minute: minute)
    }

    private func queue(_ store: AccountStore) throws -> [String] {
        try store.outboxOperations().map { operation in
            "\(operation.actionRaw) \(operation.resourceRaw)\(operation.parked ? " parked" : "")"
        }
    }

    func testMovingBrewsIsOneSaveAndQueuesOneOperationPerBrew() throws {
        let world = try moveWorld()
        let store = world.store
        let synced = try brew(on: world.source, in: store, serverID: "01JD00000000000000000BREW1", minute: 0)
        let made = try brew(on: world.source, in: store, serverID: nil, minute: 1)
        let edited = try brew(on: world.source, in: store, serverID: "01JD00000000000000000BREW3", minute: 2)
        try store.update(edited) { brew in brew.waterG = 260 }
        XCTAssertEqual(try queue(store), ["create brew", "update brew"])
        let ratings = [synced, made, edited].map(\.rating)
        let versions = [synced, made, edited].map(\.vocabularyVersion)
        let saves = Locked(0)
        store.willSave = { saves.change { count in count += 1 } }

        try store.moveBrews([synced, made, edited], to: world.target)

        store.willSave = nil
        XCTAssertEqual(saves.value, 1, "one save for every brew")
        XCTAssertEqual([synced, made, edited].map { brew in brew.shelfEntry?.localID }, Array(repeating: world.target.localID, count: 3))
        XCTAssertEqual([synced, made, edited].map(\.syncState), [.pendingUpdate, .pendingCreate, .pendingUpdate])
        XCTAssertEqual([synced, made, edited].map(\.rating), ratings, "the ratings do not change")
        XCTAssertEqual([synced, made, edited].map(\.vocabularyVersion), versions, "a move never raises the version")
        XCTAssertEqual(edited.waterG, 260)
        // The create carries the new bag; the unsent update became the move; the synced brew got one.
        XCTAssertEqual(try queue(store), ["create brew", "move_brew brew", "move_brew brew"])
        XCTAssertEqual(try store.outboxOperations().map(\.localID), [made.localID, edited.localID, synced.localID])
        XCTAssertEqual(world.source.liveBrewCount, 0)
        XCTAssertEqual(world.target.liveBrewCount, 3)
        XCTAssertEqual(try synced.apiInput().shelfEntryId, Self.targetID, "the body names the target's server id")
    }

    func testAMoveAgainAndAnEditAfterItAddNoSecondOperation() throws {
        let world = try moveWorld()
        let store = world.store
        let synced = try brew(on: world.source, in: store, serverID: StoreFixtures.brewID, minute: 0)

        try store.moveBrews([synced], to: world.target)
        try store.moveBrews([synced], to: world.source)
        try store.update(synced) { brew in brew.waterG = 250 }

        XCTAssertEqual(try queue(store), ["move_brew brew"])
        XCTAssertEqual(synced.shelfEntry?.localID, world.source.localID)
    }

    func testAMoveOfABrewWhoseUpdateIsOnItsWayQueuesTheMoveBehindIt() throws {
        let world = try moveWorld()
        let store = world.store
        let synced = try brew(on: world.source, in: store, serverID: StoreFixtures.brewID, minute: 0)
        try store.update(synced) { brew in brew.waterG = 250 }
        try store.writeAndSave {
            try XCTUnwrap(store.outboxOperations().first).sentWithoutAnswer = true
        }

        try store.moveBrews([synced], to: world.target)

        XCTAssertEqual(try queue(store), ["update brew", "move_brew brew"])
    }

    func testAParkedUpdateOfAMovedBrewBecomesAParkedMove() throws {
        let world = try moveWorld()
        let store = world.store
        let synced = try brew(on: world.source, in: store, serverID: StoreFixtures.brewID, minute: 0)
        try store.update(synced) { brew in brew.waterG = 250 }
        try store.writeAndSave {
            let operation = try XCTUnwrap(store.outboxOperations().first)
            operation.parked = true
            operation.parkReason = .rejected
        }

        try store.moveBrews([synced], to: world.target)

        XCTAssertEqual(try queue(store), ["move_brew brew parked"], "a redo sends the move, not an edit that takes the server's bag")
        XCTAssertEqual(synced.shelfEntry?.localID, world.target.localID)
    }

    func testABrewAlreadyOnTheTargetIsSkippedAndAnEmptyListDoesNothing() throws {
        let world = try moveWorld()
        let store = world.store
        let there = try brew(on: world.target, in: store, serverID: StoreFixtures.brewID, minute: 0)
        let saves = Locked(0)
        store.willSave = { saves.change { count in count += 1 } }

        try store.moveBrews([], to: world.target)
        try store.moveBrews([there], to: world.target)

        store.willSave = nil
        XCTAssertEqual(saves.value, 0)
        XCTAssertEqual(there.syncState, .synced)
        XCTAssertTrue(try store.outboxOperations().isEmpty)
    }

    func testAMoveToARemovedBagThrowsAndChangesNothing() throws {
        let world = try moveWorld()
        let store = world.store
        let synced = try brew(on: world.source, in: store, serverID: StoreFixtures.brewID, minute: 0)
        try store.markDeleted(world.target)
        XCTAssertEqual(world.target.syncState, .pendingDelete)
        let before = try queue(store)

        XCTAssertThrowsError(try store.moveBrews([synced], to: world.target)) { error in
            XCTAssertEqual(error as? BrewMoveError, .targetRemoved)
        }

        XCTAssertEqual(synced.shelfEntry?.localID, world.source.localID)
        XCTAssertEqual(synced.syncState, .synced)
        XCTAssertEqual(try queue(store), before)
    }

    /// One brew of the batch is removed: no brew moves, nothing is queued (the whole write is dropped).
    func testOneRemovedBrewRollsBackTheWholeBatch() throws {
        let world = try moveWorld()
        let store = world.store
        let first = try brew(on: world.source, in: store, serverID: StoreFixtures.brewID, minute: 0)
        let removed = try brew(on: world.source, in: store, serverID: "01JD00000000000000000BREW2", minute: 1)
        try store.markDeleted(removed)
        let before = try queue(store)
        XCTAssertEqual(before, ["delete brew"])

        XCTAssertThrowsError(try store.moveBrews([first, removed], to: world.target)) { error in
            XCTAssertEqual(error as? BrewMoveError, .brewRemoved)
        }

        XCTAssertEqual(first.shelfEntry?.localID, world.source.localID)
        XCTAssertEqual(first.syncState, .synced)
        XCTAssertEqual(try queue(store), before)
    }

    func testABrewOfANewerVocabularyIsReadOnlyAndRollsBackTheWholeBatch() throws {
        let world = try moveWorld()
        let store = world.store
        let older = try brew(on: world.source, in: store, serverID: StoreFixtures.brewID, minute: 0)
        let newer = try brew(on: world.source, in: store, serverID: "01JD00000000000000000BREW2", minute: 1)
        try store.writeAndSave {
            try store.sameItem(older).vocabularyVersion = Vocabulary.version - 1
        }
        XCTAssertEqual(newer.vocabularyVersion, Vocabulary.version)

        // An app that bundles the version before: the newer brew is read-only there.
        XCTAssertThrowsError(try store.moveBrews([older, newer], to: world.target, appVersion: Vocabulary.version - 1)) { error in
            XCTAssertEqual(error as? LocalStoreError, .newerVocabulary(version: Vocabulary.version))
        }

        XCTAssertEqual([older, newer].map { brew in brew.shelfEntry?.localID }, [world.source.localID, world.source.localID])
        XCTAssertTrue(try store.outboxOperations().isEmpty)
    }

    func testAFailedSaveMovesNothing() throws {
        struct Refused: Error {}
        let world = try moveWorld()
        let store = world.store
        let first = try brew(on: world.source, in: store, serverID: StoreFixtures.brewID, minute: 0)
        let second = try brew(on: world.source, in: store, serverID: "01JD00000000000000000BREW2", minute: 1)
        store.willSave = { throw Refused() }

        XCTAssertThrowsError(try store.moveBrews([first, second], to: world.target))

        store.willSave = nil
        XCTAssertEqual([first, second].map { brew in brew.shelfEntry?.localID }, [world.source.localID, world.source.localID])
        XCTAssertEqual([first, second].map(\.syncState), [.synced, .synced])
        XCTAssertTrue(try store.outboxOperations().isEmpty)
        XCTAssertEqual(world.source.liveBrewCount, 2)
    }

    func testABrewCannotMoveBetweenATestBagAndANormalBag() throws {
        let world = try moveWorld()
        let store = world.store
        let synced = try brew(on: world.source, in: store, serverID: StoreFixtures.brewID, minute: 0)
        try store.writeAndSave {
            try store.stageLocalOnlyMark(for: world.target.localID, tag: .testData)
        }

        XCTAssertThrowsError(try store.moveBrews([synced], to: world.target)) { error in
            XCTAssertEqual(error as? BrewMoveError, .localOnlyMismatch)
        }
        XCTAssertEqual(synced.shelfEntry?.localID, world.source.localID)
        XCTAssertTrue(try store.outboxOperations().isEmpty)
    }

    /// The emptied bag can be removed; its delete goes after the moves, so the server's count is 0 when it arrives.
    func testTheEmptiedBagCanBeRemovedAndItsDeleteIsQueuedAfterTheMoves() throws {
        let world = try moveWorld()
        let store = world.store
        let first = try brew(on: world.source, in: store, serverID: StoreFixtures.brewID, minute: 0)
        let second = try brew(on: world.source, in: store, serverID: "01JD00000000000000000BREW2", minute: 1)
        XCTAssertThrowsError(try store.markDeleted(world.source))

        try store.moveBrews([first, second], to: world.target)
        try store.markDeleted(world.source)

        XCTAssertEqual(try queue(store), ["move_brew brew", "move_brew brew", "delete shelf_entry"])
        XCTAssertEqual(world.source.syncState, .pendingDelete)
        XCTAssertEqual(world.target.liveBrewCount, 2)
    }

    /// The brew's photos and private note are the brew's (keyed by its local id): they stay with it on the new bag.
    func testAMovedBrewKeepsItsPhotosAndNote() throws {
        let photos = BrewPhotoFileStore(directory: BrewPhotoFixtures.temporaryDirectory())
        defer { try? FileManager.default.removeItem(at: photos.directory) }
        let store = try AccountStore.inMemory(brewPhotoFiles: photos)
        let source = try StoreFixtures.syncedShelfEntry(in: store)
        var target = StoredShelfEntry(try StoreFixtures.shelfEntryInput(), serverID: Self.targetID)
        try store.addShelfEntry(&target, bean: try XCTUnwrap(source.bean), syncState: .synced)
        let synced = try brew(on: source, in: store, serverID: StoreFixtures.brewID, minute: 0)
        _ = try store.addBrewPhoto(to: synced, jpeg: try BrewPhotoFixtures.photo(), createdAt: BrewPhotoFixtures.start)
        let paid = Entitlement(state: .subscribed)
        _ = try store.savePrivateNote("Brew note", for: .brew(synced.localID), entitlement: paid, at: BrewPhotoFixtures.start)

        try store.moveBrews([synced], to: target)

        XCTAssertEqual(try store.brewPhotos(of: synced).count, 1)
        XCTAssertEqual(try store.privateNote(for: .brew(synced.localID), entitlement: paid)?.text, "Brew note")
        XCTAssertEqual(synced.shelfEntry?.localID, target.localID)
    }
}
