import SwiftData
import XCTest
@testable import Cupmark

/// The machine wheels in the local store and the sync (M9-T4, ADR 0071): store schema 11, the
/// migration of a real store of schema 10, what the outbox sends and the pull reads, and that
/// the sync stays idempotent and survives the end of the app.
///
/// `Fixtures/schema10-build.store` is real old data: it was written by the app at commit 22c5f11
/// (bundling vocabulary 6, store schema 10, the last one before this task) through `AccountStore`
/// itself, in one test run on the simulator, with the WAL folded into the file. It holds, for the
/// account `schema10-build-store`, one synced bean and bag, four brews of vocabulary 6 brewed one
/// minute apart, and two recipes:
/// 1. synced, a machine brew in grams (9 g, 120 g, 92 °C, coarseness 3, 35 s, milk), rated;
/// 2. synced, then given a grinder and its setting on the device: a pending update;
/// 3. made on the device and not sent: a machine brew in grams (8.5 g, 110 g), not rated;
/// 4. synced, a method and nothing else;
/// a synced recipe with the values of brew 1, and a recipe with the values of brew 2 that was
/// not sent. The queue is the update of 2, the create of 3, the create of the second recipe.
@MainActor
final class MachineSettingsStoreTests: XCTestCase {
    private var folders: [URL] = []

    override func tearDownWithError() throws {
        for folder in folders {
            try? FileManager.default.removeItem(at: folder)
        }
        folders = []
        try super.tearDownWithError()
    }

    private let fixtureAccount = StoreAccountID(stableID: "schema10-build-store")

    private var fixture: URL {
        URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()
            .appending(path: "Fixtures/schema10-build.store", directoryHint: .notDirectory)
    }

    private func id(_ n: Int) -> String {
        FakeSyncBackend.id(n)
    }

    private func newFolder() throws -> URL {
        let folder = FileManager.default.temporaryDirectory.appending(path: "MachineSettingsStoreTests-\(UUID().uuidString)", directoryHint: .isDirectory)
        folders.append(folder)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        return folder
    }

    /// A copy of the fixture under its account's file name in a new folder, opened.
    private func openFixture() throws -> (store: AccountStore, folder: URL) {
        let folder = try newFolder()
        try FileManager.default.copyItem(at: fixture, to: try StoreLocation.fileURL(for: fixtureAccount, in: folder))
        return (try AccountStore.open(for: fixtureAccount, in: folder), folder)
    }

    private func queue(_ store: AccountStore) throws -> [String] {
        try store.outboxOperations().map { operation in "\(operation.actionRaw) \(operation.resourceRaw)" }
    }

    private func engine(_ store: AccountStore, _ server: FakeSyncServer) -> (engine: SyncEngine, clock: TestClock) {
        let clock = TestClock()
        let engine = SyncEngine(
            store: store,
            client: server.client(tokens: FakeTokenProvider()),
            now: { clock.now },
            jitter: { 1 },
            sleep: { _ in },
            isCurrentAccount: { true }
        )
        return (engine, clock)
    }

    private struct PullDidNotComplete: Error {}

    private func pull(_ store: AccountStore, _ server: FakeSyncServer, file: StaticString = #filePath, line: UInt = #line) async throws -> PullReport {
        let result = await Puller(store: store, client: server.client(tokens: FakeTokenProvider())).pull()
        guard case .completed(let report) = result else {
            XCTFail("pull did not complete: \(result)", file: file, line: line)
            throw PullDidNotComplete()
        }
        return report
    }

    /// A bean and a bag on the server and, synced, on the device.
    private func syncedShelfEntry(_ store: AccountStore, _ server: FakeSyncServer) throws -> StoredShelfEntry {
        var bean = try StoreFixtures.bean()
        bean.beanId = id(901)
        var values = try StoreFixtures.shelfEntryInput()
        values.beanId = id(901)
        server.backend.seed(bean: bean)
        server.backend.seed(shelfEntry: id(902), values)
        var local = StoredBean(bean)
        try store.addBean(&local, syncState: .synced)
        var entry = StoredShelfEntry(values, serverID: id(902))
        try store.addShelfEntry(&entry, bean: local, syncState: .synced)
        return entry
    }

    /// A machine brew with the two wheels, of the wheel version, made on the device.
    private func wheelBrew(brewedAt: Int64 = 1_796_000_000_000) throws -> StoredBrew {
        let parameters = try MachineFixtures.wheelParameters()
        let brew = StoredBrew(
            vocabularyVersion: try MachineFixtures.wheelVersion(),
            brewedAtMilliseconds: brewedAt,
            methodID: parameters.method.rawValue
        )
        brew.setParameters(parameters)
        return brew
    }

    private func wheelBrewValues(minute: Int = 0) throws -> API.BrewInput {
        API.BrewInput(
            vocabularyVersion: try MachineFixtures.wheelVersion(),
            shelfEntryId: id(902),
            brewedAt: try XCTUnwrap(API.Timestamp(millisecondsSince1970: 1_796_000_000_000 + Int64(minute) * 60_000)),
            parameters: try MachineFixtures.wheelParameters(),
            rating: nil
        )
    }

    // MARK: - The schema

    func testTheSchemaIsAtVersion11AndBrewsAndRecipesHaveTheTwoWheelColumns() throws {
        XCTAssertEqual(CupmarkSchemaV11.versionIdentifier, Schema.Version(11, 0, 0))
        XCTAssertTrue(CupmarkMigrationPlan.schemas.contains { schema in schema == CupmarkSchemaV11.self })
        XCTAssertEqual(CupmarkMigrationPlan.stages.count, CupmarkMigrationPlan.schemas.count - 1)
        // The same entities as version 10: only columns are new.
        XCTAssertEqual(
            Set(CupmarkSchemaV11.models.map { model in String(describing: model) }),
            Set(CupmarkSchemaV10.models.map { model in String(describing: model) })
        )
        XCTAssertEqual(CupmarkSchemaV11.models.count, CupmarkSchemaV10.models.count)
        let wheelColumns: Set<String> = ["machineStrengthID", "machineAmountID"]
        for name in ["StoredBrew", "StoredRecipe"] {
            let current = AccountStore.schema.entities.first { entity in entity.name == name }
            XCTAssertTrue(Set(current?.attributes.map(\.name) ?? []).isSuperset(of: wheelColumns), name)
            let before = Schema(versionedSchema: CupmarkSchemaV10.self).entities.first { entity in entity.name == name }
            XCTAssertTrue(Set(before?.attributes.map(\.name) ?? []).isDisjoint(with: wheelColumns), "\(name) of version 10")
            // Nothing else changed in the two entities: the stage is two added optional columns.
            XCTAssertEqual(
                Set(current?.attributes.map(\.name) ?? []).subtracting(wheelColumns),
                Set(before?.attributes.map(\.name) ?? []),
                name
            )
        }
    }

    // MARK: - A real store of schema 10

    func testTheStoreOfSchema10OpensWithEveryBrewAndRecipeAsItWasStored() throws {
        let (store, _) = try openFixture()
        let machine = try MachineFixtures.machineMethod()
        let grams = try MachineFixtures.gramVersion()

        let brews = Array(try store.brewsNewestFirst().reversed())
        XCTAssertEqual(brews.count, 4)
        XCTAssertEqual(brews.map(\.vocabularyVersion), [grams, grams, grams, grams], "the stored versions")
        XCTAssertEqual(brews.map(\.syncState), [.synced, .pendingUpdate, .pendingCreate, .synced])
        XCTAssertEqual(brews.map(\.serverID), [id(1), id(2), nil, id(3)])
        XCTAssertEqual(brews.map(\.method), [machine, brews[1].method, machine, brews[3].method])
        XCTAssertNotEqual(brews[1].method, machine)
        // The machine brews keep their grams.
        XCTAssertEqual(brews.map(\.doseDg), [90, 180, 85, nil])
        XCTAssertEqual(brews.map(\.waterG), [120, 36, 110, nil])
        XCTAssertEqual(brews.map(\.waterTempC), [92, 93, nil, nil])
        XCTAssertEqual(brews.map(\.grindNormalised), [3, nil, nil, nil])
        XCTAssertEqual(brews.map(\.brewTimeS), [35, nil, nil, nil])
        XCTAssertEqual(brews[0].milk, try StoreFixtures.first(Vocabulary.MilkType.self))
        XCTAssertEqual(brews[2].waterType, try StoreFixtures.first(Vocabulary.WaterType.self))
        XCTAssertNotNil(brews[1].grinder)
        XCTAssertEqual(brews[1].grindSetting, brews[1].grinder?.scale?.middle)
        // No old brew has a wheel.
        XCTAssertEqual(brews.map(\.machineStrengthID), [nil, nil, nil, nil])
        XCTAssertEqual(brews.map(\.machineAmountID), [nil, nil, nil, nil])
        // The rating is as it was stored: 4 everywhere, 4.5 for the last criterion.
        let rating = try XCTUnwrap(brews[0].rating)
        let last = try XCTUnwrap(Vocabulary.Criterion.allCases.last)
        for criterion in Vocabulary.Criterion.allCases {
            XCTAssertEqual(rating.score(for: criterion), criterion == last ? 4.5 : 4, "\(criterion)")
        }
        XCTAssertEqual(rating.buyAgain, true)
        XCTAssertEqual(brews.map { brew in brew.rating != nil }, [true, false, false, false])
        XCTAssertNoThrow(try brews[0].checkRatingScale())

        let recipes = try store.recipes().sorted { lhs, rhs in lhs.createdAt < rhs.createdAt }
        XCTAssertEqual(recipes.count, 2)
        XCTAssertEqual(recipes.map(\.serverID), [id(4), nil])
        XCTAssertEqual(recipes.map(\.syncState), [.synced, .pendingCreate])
        XCTAssertEqual(recipes.map(\.vocabularyVersion), [grams, grams])
        XCTAssertEqual(try recipes[0].apiParameters(), try brews[0].apiParameters())
        XCTAssertEqual(try recipes[1].apiParameters(), try brews[1].apiParameters())
        XCTAssertEqual(recipes.map(\.machineStrengthID), [nil, nil])
        XCTAssertEqual(recipes.map(\.machineAmountID), [nil, nil])

        let entry = try XCTUnwrap(brews.first?.shelfEntry)
        XCTAssertEqual(entry.serverID, id(902))
        XCTAssertEqual(entry.bean?.serverID, id(901))
        XCTAssertEqual(Set(brews.compactMap { brew in brew.shelfEntry?.localID }), [entry.localID])
        XCTAssertEqual(try queue(store), ["update brew", "create brew", "create recipe"])
        XCTAssertFalse(store.context.hasChanges, "opening rewrites nothing")
    }

    func testOldBrewsAreShownAndRepeatedAsBefore() throws {
        let (store, _) = try openFixture()
        let brews = Array(try store.brewsNewestFirst().reversed())
        let entry = try XCTUnwrap(brews.first?.shelfEntry)

        // Shown: the machine brew in grams still has its numbers.
        let shown = BrewDraft(brews[0])
        XCTAssertEqual(shown.value(of: .dose), 9)
        XCTAssertEqual(shown.value(of: .water), 120)
        XCTAssertEqual(shown.value(of: .temperature), 92)
        XCTAssertEqual(shown.value(of: .grind), 3)
        XCTAssertEqual(shown.parameters, try brews[0].apiParameters())

        // Repeated: the bag's newest brew is the fourth; the copy of the first keeps every value.
        let form = BrewFormModel(shelfEntry: entry.localID, store: store, start: .ownLastBrew)
        XCTAssertEqual(form.draft.method, brews[3].method)
        XCTAssertEqual(BrewDraft(brews[2]).parameters, try brews[2].apiParameters())
        XCTAssertEqual(BrewDraft(brews[2]).vocabularyVersion, brews[2].vocabularyVersion)
        XCTAssertEqual(try queue(store), ["update brew", "create brew", "create recipe"], "reading queues nothing")
        XCTAssertFalse(store.context.hasChanges)
    }

    func testThePendingWritesOfASchema10StoreAreSentAsBeforeWithoutAWheel() async throws {
        let (store, _) = try openFixture()
        let server = try FakeSyncServer()
        // The server's own ids start after the fixture's.
        for _ in 0..<10 {
            _ = server.backend.makeID()
        }
        var bean = try StoreFixtures.bean()
        bean.beanId = id(901)
        server.backend.seed(bean: bean)
        var entryValues = try StoreFixtures.shelfEntryInput()
        entryValues.beanId = id(901)
        // The server has the bag as the old build sent it: with the vocabulary version of that build, not the
        // one this build bundles (the fixture's default), so the pull below finds nothing to change (M9-T6).
        entryValues.vocabularyVersion = try XCTUnwrap(try store.shelfEntries().first).vocabularyVersion
        server.backend.seed(shelfEntry: id(902), entryValues)
        let brews = Array(try store.brewsNewestFirst().reversed())
        for brew in brews where brew.serverID != nil {
            var input = try brew.apiInput()
            if brew.syncState == .pendingUpdate {
                // The server still has the brew without the grinder.
                input.parameters.grinder = nil
                input.parameters.grindSetting = nil
            }
            server.backend.seed(brew: try XCTUnwrap(brew.serverID), input)
        }
        let kept = try XCTUnwrap(try store.recipe(serverID: id(4)))
        server.backend.seed(recipe: id(4), try kept.apiInput())
        let expected = [try brews[1].apiInput(), try brews[2].apiInput()]
        let grams = try MachineFixtures.gramVersion()

        let result = await engine(store, server).engine.drain()

        XCTAssertEqual(result, .idle)
        XCTAssertTrue(try store.outboxOperations().isEmpty)
        let writes = server.requests.filter { request in request.method == "POST" || request.method == "PUT" }
        XCTAssertEqual(writes.map { request in "\(request.method) \(request.path)" }, ["PUT /brews/\(id(2))", "POST /brews", "POST /recipes"])
        // The brews go out with their own values and version.
        let sentBrews = try writes.prefix(2).map { request in try JSONDecoder().decode(API.BrewInput.self, from: XCTUnwrap(request.body)) }
        XCTAssertEqual(sentBrews, expected)
        XCTAssertEqual(sentBrews.map(\.vocabularyVersion), [grams, grams])
        XCTAssertEqual(sentBrews[1].parameters.doseDg, 85)
        XCTAssertEqual(sentBrews[1].parameters.waterG, 110)
        // No body names a wheel: an old brew or recipe never takes one.
        for request in writes {
            XCTAssertTrue(try MachineFixtures.keys(of: request.body, at: "parameters").isDisjoint(with: MachineFixtures.wheelKeys), request.path)
        }
        XCTAssertEqual(try store.brewsNewestFirst().map(\.syncState), [.synced, .synced, .synced, .synced])
        XCTAssertEqual(try store.brewsNewestFirst().reversed().map(\.doseDg), [90, 180, 85, nil], "the device keeps the grams")
        XCTAssertEqual(try store.recipes().map(\.syncState), [.synced, .synced])

        // A pull then changes nothing: the device and the server agree.
        let report = try await pull(store, server)
        XCTAssertEqual(report.updated, 0)
        XCTAssertEqual(report.inserted, 0)
        XCTAssertEqual(report.removed, 0)
        withExtendedLifetime(server) {}
    }

    func testAWheelBrewAndRecipeAddedToTheMigratedStoreAreStillThereAfterItOpensAgain() throws {
        let brewID: UUID
        let recipeID: UUID
        let folder: URL
        let parameters = try MachineFixtures.wheelParameters()
        do {
            let (store, opened) = try openFixture()
            folder = opened
            let entry = try XCTUnwrap(try store.shelfEntries().first)
            var brew = try wheelBrew()
            try store.addBrew(&brew, shelfEntry: entry)
            brewID = brew.localID
            var recipe = StoredRecipe(API.RecipeInput(vocabularyVersion: try MachineFixtures.wheelVersion(), parameters: parameters))
            try store.addRecipe(&recipe)
            recipeID = recipe.localID
        }

        let reopened = try AccountStore.open(for: fixtureAccount, in: folder)

        let brew = try XCTUnwrap(try reopened.brew(localID: brewID))
        XCTAssertEqual(brew.machineStrengthID, parameters.machineStrength?.rawValue)
        XCTAssertEqual(brew.machineAmountID, parameters.machineAmount?.rawValue)
        XCTAssertEqual(try brew.apiParameters(), parameters)
        XCTAssertEqual(brew.vocabularyVersion, try MachineFixtures.wheelVersion())
        XCTAssertEqual(try reopened.recipe(localID: recipeID)?.apiParameters(), parameters)
        XCTAssertEqual(try queue(reopened), ["update brew", "create brew", "create recipe", "create brew", "create recipe"])
        XCTAssertEqual(try reopened.brewsNewestFirst().count, 5)
    }

    // MARK: - The store keeps the wheels

    func testTheWheelsSurviveTheStoreAndTheWire() throws {
        let store = try AccountStore.inMemory()
        let server = try FakeSyncServer()
        let entry = try syncedShelfEntry(store, server)
        let input = try wheelBrewValues()
        var brew = try StoredBrew(input, serverID: id(1))
        try store.addBrew(&brew, shelfEntry: entry, syncState: .synced)

        XCTAssertEqual(brew.machineStrengthID, input.parameters.machineStrength?.rawValue)
        XCTAssertEqual(brew.machineAmountID, input.parameters.machineAmount?.rawValue)
        XCTAssertNotNil(brew.machineStrengthID)
        XCTAssertNotNil(brew.machineAmountID)
        XCTAssertNil(brew.doseDg)
        XCTAssertEqual(try brew.apiInput(), input)

        // Other parameters take the wheels away again: `setParameters` replaces every value.
        brew.setParameters(try MachineFixtures.gramParameters())
        XCTAssertNil(brew.machineStrengthID)
        XCTAssertNil(brew.machineAmountID)

        let recipe = StoredRecipe(API.RecipeInput(vocabularyVersion: input.vocabularyVersion, parameters: input.parameters))
        XCTAssertEqual(try recipe.apiInput().parameters, input.parameters)
        withExtendedLifetime(server) {}
    }

    func testAStepThisBuildDoesNotKnowIsKeptReadAsNoParametersAndNeverSent() async throws {
        let store = try AccountStore.inMemory()
        let server = try FakeSyncServer()
        let entry = try syncedShelfEntry(store, server)
        var brew = try wheelBrew()
        brew.machineStrengthID = "a_step_of_a_newer_vocabulary"
        try store.addBrew(&brew, shelfEntry: entry)

        XCTAssertThrowsError(try brew.apiParameters()) { error in
            XCTAssertEqual(error as? LocalStoreError, .unknownMachineStep(field: .machineStrength, id: "a_step_of_a_newer_vocabulary"))
        }
        let knownStrength = try MachineFixtures.wheelParameters().machineStrength?.rawValue
        try store.writeAndSave {
            let same = try store.sameItem(brew)
            same.machineStrengthID = knownStrength
            same.machineAmountID = "another_unknown_step"
        }
        XCTAssertThrowsError(try brew.apiParameters()) { error in
            XCTAssertEqual(error as? LocalStoreError, .unknownMachineStep(field: .machineAmount, id: "another_unknown_step"))
        }

        let result = await engine(store, server).engine.drain()

        XCTAssertEqual(result, .idle)
        XCTAssertTrue(server.log.isEmpty, "nothing unknown is sent")
        let operation = try XCTUnwrap(try store.outboxOperations().first)
        XCTAssertTrue(operation.parked)
        XCTAssertEqual(operation.parkReason, .notSendable)
        XCTAssertEqual(brew.machineAmountID, "another_unknown_step", "the id is kept as it is")
    }

    func testAFailedWritePutsTheWheelsBack() throws {
        let store = try AccountStore.inMemory()
        let server = try FakeSyncServer()
        let entry = try syncedShelfEntry(store, server)
        var brew = try wheelBrew()
        try store.addBrew(&brew, shelfEntry: entry, syncState: .synced)
        let strength = brew.machineStrengthID
        let amount = brew.machineAmountID
        struct Stop: Error {}

        XCTAssertThrowsError(try store.writeApart { () throws -> Void in
            let same = try store.sameItem(brew)
            same.machineStrengthID = nil
            same.machineAmountID = nil
            throw Stop()
        })

        XCTAssertEqual(brew.machineStrengthID, strength)
        XCTAssertEqual(brew.machineAmountID, amount)
        XCTAssertFalse(store.context.hasChanges)
        withExtendedLifetime(server) {}
    }

    // MARK: - The outbox sends them

    func testTheOutboxSendsTheWheelsOfABrewAndOfARecipe() async throws {
        let store = try AccountStore.inMemory()
        let server = try FakeSyncServer()
        let entry = try syncedShelfEntry(store, server)
        var brew = try wheelBrew()
        try store.addBrew(&brew, shelfEntry: entry)
        let parameters = try MachineFixtures.wheelParameters()
        let wheels = try MachineFixtures.wheelVersion()
        var recipe = StoredRecipe(API.RecipeInput(vocabularyVersion: wheels, parameters: parameters))
        try store.addRecipe(&recipe)

        let result = await engine(store, server).engine.drain()

        XCTAssertEqual(result, .idle)
        XCTAssertEqual(server.log, ["POST /brews", "POST /recipes"])
        for request in server.requests {
            let body = try XCTUnwrap(try JSONSerialization.jsonObject(with: XCTUnwrap(request.body)) as? [String: Any])
            let sent = try XCTUnwrap(body["parameters"] as? [String: Any])
            XCTAssertEqual(sent[Vocabulary.BrewField.machineStrength.rawValue] as? String, parameters.machineStrength?.rawValue, request.path)
            XCTAssertEqual(sent[Vocabulary.BrewField.machineAmount.rawValue] as? String, parameters.machineAmount?.rawValue, request.path)
            XCTAssertEqual(body["vocabulary_version"] as? Int, wheels, request.path)
            // A wheel brew carries no grams.
            XCTAssertNil(sent[Vocabulary.BrewField.doseDg.rawValue], request.path)
            XCTAssertNil(sent[Vocabulary.BrewField.waterG.rawValue], request.path)
        }
        XCTAssertEqual(server.backend.storedBrews.values.map(\.parameters), [parameters])
        XCTAssertEqual(server.backend.storedRecipes.values.map(\.parameters), [parameters])
        XCTAssertEqual(brew.syncState, .synced)
        XCTAssertEqual(recipe.syncState, .synced)
        // The answer changed nothing on the device.
        XCTAssertEqual(try brew.apiParameters(), parameters)
        XCTAssertEqual(try recipe.apiParameters(), parameters)

        // An edit of the wheels goes out as one PUT with the new steps.
        var edited = parameters
        edited.machineStrength = .mild
        try store.update(brew) { item in
            item.setParameters(edited)
        }
        let second = await engine(store, server).engine.drain()
        XCTAssertEqual(second, .idle)
        XCTAssertEqual(server.log.last, "PUT /brews/\(try XCTUnwrap(brew.serverID))")
        XCTAssertEqual(server.backend.storedBrews.values.map(\.parameters), [edited])
    }

    // MARK: - The pull reads them

    func testThePullReadsTheWheelsAndASecondPullChangesNothing() async throws {
        let store = try AccountStore.inMemory()
        let server = try FakeSyncServer()
        _ = try syncedShelfEntry(store, server)
        let values = try wheelBrewValues()
        server.backend.seed(brew: id(40), values)
        let recipe = API.RecipeInput(vocabularyVersion: values.vocabularyVersion, parameters: values.parameters)
        server.backend.seed(recipe: id(50), recipe)

        let first = try await pull(store, server)

        XCTAssertEqual(first.inserted, 2)
        XCTAssertEqual(first.undecodableItems, 0)
        let brew = try XCTUnwrap(try store.brew(serverID: id(40)))
        XCTAssertEqual(brew.machineStrengthID, values.parameters.machineStrength?.rawValue)
        XCTAssertEqual(brew.machineAmountID, values.parameters.machineAmount?.rawValue)
        XCTAssertEqual(brew.vocabularyVersion, values.vocabularyVersion)
        XCTAssertEqual(brew.syncState, .synced)
        XCTAssertEqual(try brew.apiInput(), values)
        XCTAssertEqual(try store.recipe(serverID: id(50))?.apiInput(), recipe)

        // Idempotent: the same answer again writes nothing and queues nothing.
        let second = try await pull(store, server)
        XCTAssertEqual(second.inserted, 0)
        XCTAssertEqual(second.updated, 0)
        XCTAssertEqual(second.removed, 0)
        XCTAssertTrue(try store.outboxOperations().isEmpty)
        XCTAssertEqual(try store.brewsNewestFirst().count, 1)
        XCTAssertEqual(try store.recipes().count, 1)

        // A wheel turned on another device is taken; a brew that lost its wheels loses them here.
        var turned = values
        turned.parameters.machineAmount = .ristretto
        server.backend.seed(brew: id(40), turned)
        let third = try await pull(store, server)
        XCTAssertEqual(third.updated, 1)
        XCTAssertEqual(try store.brew(serverID: id(40))?.apiInput(), turned)
        // What a build before this task does when it rewrites the brew (it does not know the
        // fields, and a PUT replaces the whole item): the wheels are gone on the server, and so
        // here after the next pull. This is the release note of M9-T4.
        var erased = turned
        erased.parameters.machineStrength = nil
        erased.parameters.machineAmount = nil
        server.backend.seed(brew: id(40), erased)
        let fourth = try await pull(store, server)
        XCTAssertEqual(fourth.updated, 1)
        XCTAssertNil(try store.brew(serverID: id(40))?.machineStrengthID)
        XCTAssertNil(try store.brew(serverID: id(40))?.machineAmountID)
        withExtendedLifetime(server) {}
    }

    func testAPendingWheelBrewKeepsItsWheelsThroughAPull() async throws {
        let store = try AccountStore.inMemory()
        let server = try FakeSyncServer()
        let entry = try syncedShelfEntry(store, server)
        let values = try wheelBrewValues()
        server.backend.seed(brew: id(40), values)
        var brew = try StoredBrew(values, serverID: id(40))
        try store.addBrew(&brew, shelfEntry: entry, syncState: .synced)
        var edited = values.parameters
        edited.machineStrength = .extraStrong
        try store.update(brew) { item in
            item.setParameters(edited)
        }

        let report = try await pull(store, server)

        XCTAssertEqual(report.keptPending, 1)
        XCTAssertEqual(try brew.apiParameters(), edited, "the local edit is not overwritten")
        XCTAssertEqual(try queue(store), ["update brew"])
        withExtendedLifetime(server) {}
    }

    // MARK: - Idempotent, and it survives the end of the app

    func testAWheelBrewCreateWithoutAnAnswerIsAnsweredByItsKeyNotStoredTwice() async throws {
        let store = try AccountStore.inMemory()
        let server = try FakeSyncServer()
        let entry = try syncedShelfEntry(store, server)
        let backend = server.backend
        let posts = PostCounter()
        backend.setOverride { request in
            guard request.method == "POST", posts.next() == 0 else {
                return nil
            }
            // The server stores the brew, then the answer is lost.
            _ = try backend.respond(request)
            throw URLError(.networkConnectionLost)
        }
        var brew = try wheelBrew()
        try store.addBrew(&brew, shelfEntry: entry)
        let parameters = try MachineFixtures.wheelParameters()
        let (engine, clock) = engine(store, server)

        let first = await engine.drain()
        XCTAssertEqual(first, .waiting(until: clock.now.addingTimeInterval(2)))
        clock.advance(2)
        let second = await engine.drain()

        XCTAssertEqual(second, .idle)
        XCTAssertEqual(server.log, ["POST /brews", "POST /brews"], "sent again with its key (M19-T64), answered with the first brew")
        XCTAssertEqual(Set(server.requests.map { request in request.header("Idempotency-Key") }).count, 1)
        XCTAssertEqual(backend.storedBrews.count, 1)
        XCTAssertEqual(backend.storedBrews.values.first?.parameters, parameters)
        XCTAssertNotNil(brew.serverID)
        XCTAssertEqual(brew.syncState, .synced)
        XCTAssertEqual(try brew.apiParameters(), parameters)
        XCTAssertTrue(try store.outboxOperations().isEmpty)

        // Draining again, and pulling, sends and changes nothing more.
        let third = await engine.drain()
        XCTAssertEqual(third, .idle)
        XCTAssertEqual(server.log.filter { line in line.hasPrefix("POST") || line.hasPrefix("PUT") }.count, 2)
        let report = try await pull(store, server)
        XCTAssertEqual(report.updated, 0)
        XCTAssertEqual(report.inserted, 0)
        XCTAssertEqual(try store.brewsNewestFirst().count, 1)
    }

    func testAQueuedWheelBrewSurvivesTheEndOfTheAppAndIsSentOnceAfterIt() async throws {
        let folder = try newFolder()
        let account = StoreAccountID(stableID: "machine-restart-account")
        let server = try FakeSyncServer()
        let parameters = try MachineFixtures.wheelParameters()
        let brewID: UUID
        do {
            let store = try AccountStore.open(for: account, in: folder)
            let entry = try syncedShelfEntry(store, server)
            var brew = try wheelBrew()
            try store.addBrew(&brew, shelfEntry: entry)
            brewID = brew.localID
            var recipe = StoredRecipe(API.RecipeInput(vocabularyVersion: try MachineFixtures.wheelVersion(), parameters: parameters))
            try store.addRecipe(&recipe)
            // Ended while the brew's create was on its way: the server never got it.
            try store.writeAndSave {
                let first = try XCTUnwrap(try store.nextOutboxOperation())
                first.attemptCount = 1
                first.sentWithoutAnswer = true
            }
        }

        let reopened = try AccountStore.open(for: account, in: folder)
        XCTAssertEqual(try queue(reopened), ["create brew", "create recipe"])
        let brew = try XCTUnwrap(try reopened.brew(localID: brewID))
        XCTAssertEqual(try brew.apiParameters(), parameters, "the wheels were saved with the brew")
        XCTAssertEqual(brew.syncState, .pendingCreate)

        let result = await engine(reopened, server).engine.drain()

        XCTAssertEqual(result, .idle)
        XCTAssertEqual(server.log, ["POST /brews", "POST /recipes"], "sent once, with a key (M19-T64)")
        XCTAssertEqual(server.backend.storedBrews.values.map(\.parameters), [parameters])
        XCTAssertEqual(server.backend.storedRecipes.values.map(\.parameters), [parameters])
        XCTAssertTrue(try reopened.outboxOperations().isEmpty)
        XCTAssertEqual(brew.syncState, .synced)

        // The store opened a third time has the synced brew with its wheels and an empty queue.
        let again = try AccountStore.open(for: account, in: folder)
        XCTAssertEqual(try again.brew(localID: brewID)?.apiParameters(), parameters)
        XCTAssertEqual(try again.brew(localID: brewID)?.syncState, .synced)
        XCTAssertTrue(try again.outboxOperations().isEmpty)
    }

    /// Counts calls across threads.
    private final class PostCounter: @unchecked Sendable {
        private let lock = NSLock()
        private var value = 0

        /// The count before this call.
        func next() -> Int {
            lock.withLock {
                defer { value += 1 }
                return value
            }
        }
    }
}
