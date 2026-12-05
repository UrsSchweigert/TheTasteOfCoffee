import SwiftData
import XCTest
@testable import Cupmark

/// The bag's own bean characteristics (M2-T104, ADR 0052): the bag screen edits them with brews or
/// without, while only the bean change and the removal stay locked (D14, ADR 0012); the attributes
/// in use are the bag's own value, then the operator's, then the picked one, and the taste reference
/// reads them; the shelf entry's body carries the stored override on every create and PUT (a PUT is
/// a full replace) and none for a bag without one; the server's answer and a pull store it back.
/// Against `FakeSyncServer`, which stores a body as sent and returns it as stored, as the backend
/// does (M2-T103).
@MainActor
final class ShelfAttributeOverrideTests: XCTestCase {
    private struct PullDidNotComplete: Error {}

    private let otherBeanID = "01JD00000000000000000BEAN2"

    private struct Harness {
        let store: AccountStore
        let server: FakeSyncServer
        let engine: SyncEngine
    }

    private func makeHarness() throws -> Harness {
        let store = try AccountStore.inMemory()
        let server = try FakeSyncServer()
        let clock = TestClock()
        let engine = SyncEngine(
            store: store,
            client: server.client(),
            now: { clock.now },
            jitter: { 1 },
            sleep: { _ in },
            isCurrentAccount: { true }
        )
        return Harness(store: store, server: server, engine: engine)
    }

    private func editor(_ mode: ShelfEntryEditorModel.Mode, _ store: AccountStore) throws -> ShelfEntryEditorModel {
        let now = try XCTUnwrap(ISO8601DateFormatter().date(from: "2026-11-25T10:00:00Z"))
        return ShelfEntryEditorModel(mode: mode, store: store, now: { now }, calendar: try StoreFixtures.calendar("Europe/Berlin"))
    }

    private func queue(_ store: AccountStore) throws -> [String] {
        try store.outboxOperations().map { operation in "\(operation.actionRaw) \(operation.resourceRaw)" }
    }

    @discardableResult
    private func addBrew(to entry: StoredShelfEntry, in store: AccountStore) throws -> StoredBrew {
        let brew = try StoredBrew(try StoreFixtures.brewInput(), serverID: StoreFixtures.brewID)
        try store.addBrew(brew, shelfEntry: entry, syncState: .synced)
        return brew
    }

    /// A catalogue bean with no species at all (so the reference assumes arabica) and a picked process.
    private func beanWithoutSpecies(_ beanID: String) throws -> API.Bean {
        API.Bean(
            beanId: beanID,
            vocabularyVersion: Vocabulary.version,
            verified: false,
            barcode: nil,
            openFoodFactsMatch: false,
            openFoodFacts: nil,
            pickedAttributes: API.BeanAttributes(process: try StoreFixtures.first(Vocabulary.Process.self)),
            operatorAttributes: API.BeanAttributes()
        )
    }

    /// The JSON object of a request's body.
    private func body(_ request: RecordedRequest) throws -> [String: Any] {
        try XCTUnwrap(JSONSerialization.jsonObject(with: XCTUnwrap(request.body)) as? [String: Any])
    }

    private func pull(_ harness: Harness) async throws -> PullReport {
        let result = await Puller(store: harness.store, client: harness.server.client()).pull()
        guard case .completed(let report) = result else {
            XCTFail("pull did not complete: \(result)")
            throw PullDidNotComplete()
        }
        return report
    }

    // MARK: - The editor: editable with brews, the bean change and the removal still locked

    func testWithABrewTheCharacteristicsAreEditableOnlyTheRemovalStaysLockedAndAnotherCoffeeKeepsThem() throws {
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        try addBrew(to: entry, in: store)
        let other = StoredBean(try beanWithoutSpecies(otherBeanID))
        try store.addBean(other, syncState: .synced)
        let bean = try XCTUnwrap(entry.bean)
        let darkest = try StoreFixtures.last(Vocabulary.RoastLevel.self)

        let model = try editor(.edit(entry.localID), store)

        XCTAssertEqual(model.brewCount, 1)
        XCTAssertEqual(model.lockReason, .hasBrews)
        XCTAssertTrue(model.canChangeBean, "ADR 0064")
        XCTAssertFalse(model.canDelete)
        XCTAssertTrue(model.canEditAttributes, "the characteristics are not locked by brews")
        XCTAssertEqual(model.attributeID(for: .roastLevel), try StoreFixtures.first(Vocabulary.RoastLevel.self).rawValue, "the bean's value in use")
        XCTAssertFalse(model.isOwnAttribute(.roastLevel))

        model.setAttribute(darkest.rawValue, for: .roastLevel)
        XCTAssertTrue(model.isOwnAttribute(.roastLevel))
        XCTAssertEqual(model.attributeID(for: .roastLevel), darkest.rawValue)
        XCTAssertTrue(model.canSave)
        XCTAssertNotNil(model.save())
        XCTAssertNil(model.failure)

        XCTAssertEqual(entry.attributeOverrideIDs, BeanAttributeIDs(roastLevel: darkest.rawValue))
        XCTAssertEqual(entry.syncState, .pendingUpdate)
        XCTAssertEqual(try queue(store), ["update shelf_entry"], "the existing update, no new operation")
        // The shared bean and the brews stay as they are.
        XCTAssertEqual(bean.pickedRoastLevelID, try StoreFixtures.first(Vocabulary.RoastLevel.self).rawValue)
        XCTAssertEqual(bean.syncState, .synced)
        XCTAssertEqual(entry.liveBrewCount, 1)

        // The removal is still refused.
        XCTAssertFalse(model.delete())
        XCTAssertEqual(try store.shelfEntries().map(\.localID), [entry.localID])

        // Another coffee (ADR 0064 point 11): the bag keeps its own characteristics, and the update not sent yet
        // becomes the change of coffee, still one operation.
        model.chooseBean(ShelfBeanChoice(id: other.localID, summary: ShelfBeanSummary(other)))
        XCTAssertNotNil(model.save())
        XCTAssertEqual(entry.bean?.localID, other.localID)
        XCTAssertEqual(entry.attributeOverrideIDs, BeanAttributeIDs(roastLevel: darkest.rawValue))
        XCTAssertEqual(try entry.apiInput().attributeOverrides?.roastLevel, darkest)
        XCTAssertEqual(entry.liveBrewCount, 1)
        XCTAssertEqual(try queue(store), ["change_bean shelf_entry"])
    }

    func testWithoutBrewsTheCharacteristicsAreEditableToo() throws {
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        let model = try editor(.edit(entry.localID), store)
        XCTAssertNil(model.lockReason)
        XCTAssertTrue(model.canEditAttributes)
        let washed = try StoreFixtures.last(Vocabulary.Process.self)

        model.setAttribute(washed.rawValue, for: .process)
        XCTAssertNotNil(model.save())

        XCTAssertEqual(entry.attributeOverrideIDs.process, washed.rawValue)
        XCTAssertEqual(try entry.apiInput().attributeOverrides, API.BeanAttributes(process: washed))
    }

    func testTheBeansValueNotSetAndUseTheBeansValueRemoveTheOwnValue() throws {
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        let model = try editor(.edit(entry.localID), store)
        let beanSpecies = try StoreFixtures.first(Vocabulary.Species.self)
        let otherSpecies = try StoreFixtures.last(Vocabulary.Species.self)

        model.setAttribute(otherSpecies.rawValue, for: .species)
        XCTAssertTrue(model.isOwnAttribute(.species))
        // Picking the bean's own value is no own value.
        model.setAttribute(beanSpecies.rawValue, for: .species)
        XCTAssertFalse(model.isOwnAttribute(.species))
        XCTAssertEqual(model.attributeID(for: .species), beanSpecies.rawValue)
        XCTAssertFalse(model.canSave, "back where it was: nothing to save")

        // "Not set" cannot unset the bean's value (ADR 0052): the bean's is used again.
        model.setAttribute(otherSpecies.rawValue, for: .species)
        model.setAttribute(nil, for: .species)
        XCTAssertFalse(model.isOwnAttribute(.species))
        XCTAssertEqual(model.attributeID(for: .species), beanSpecies.rawValue)

        // "Use the bean's value" removes it too.
        model.setAttribute(otherSpecies.rawValue, for: .species)
        model.useBeanValue(for: .species)
        XCTAssertTrue(model.draft.attributeOverrides.isEmpty)
    }

    func testTheOneConfirmScreenOfANewBeanHasNoOwnCharacteristics() throws {
        let store = try AccountStore.inMemory()
        let model = try editor(.addConfirming, store)
        XCTAssertFalse(model.canEditAttributes, "the confirm screen edits the bean's own picks")
        model.setAttribute(try StoreFixtures.first(Vocabulary.Process.self).rawValue, for: .process)
        XCTAssertTrue(model.draft.attributeOverrides.isEmpty)
    }

    func testABagAddedForACatalogueBeanCanStartWithItsOwnValue() throws {
        let store = try AccountStore.inMemory()
        let model = try editor(.add(try StoreFixtures.bean()), store)
        XCTAssertTrue(model.canEditAttributes)
        let dark = try StoreFixtures.last(Vocabulary.RoastLevel.self)
        model.setAttribute(dark.rawValue, for: .roastLevel)

        let localID = try XCTUnwrap(model.save())

        let entry = try XCTUnwrap(try store.shelfEntry(localID: localID))
        XCTAssertEqual(entry.attributeOverrideIDs, BeanAttributeIDs(roastLevel: dark.rawValue))
        XCTAssertEqual(try entry.apiInput().attributeOverrides, API.BeanAttributes(roastLevel: dark))
        XCTAssertEqual(try queue(store), ["create shelf_entry"])
    }

    // MARK: - The attributes in use and the reference

    func testTheAttributesInUseAreTheOwnValueThenTheOperatorsThenThePickedOne() throws {
        let processes = Vocabulary.Process.allCases
        let roasts = Vocabulary.RoastLevel.allCases
        let species = Vocabulary.Species.allCases
        XCTAssertGreaterThan(processes.count, 1)
        XCTAssertGreaterThan(roasts.count, 1)
        XCTAssertGreaterThan(species.count, 1)
        let bean = API.Bean(
            beanId: StoreFixtures.beanID,
            vocabularyVersion: Vocabulary.version,
            verified: true,
            openFoodFactsMatch: false,
            pickedAttributes: API.BeanAttributes(process: processes[0], roastLevel: roasts[0], species: species[0]),
            operatorAttributes: API.BeanAttributes(process: processes[1], species: species[0])
        )
        let override = BeanAttributeIDs(roastLevel: roasts[1].rawValue, species: species[1].rawValue)

        let rows = BeanAttributeRow.effective(override: override, beanRows: bean.attributeRows)

        func row(_ field: BeanAttributeField) -> BeanAttributeRow? {
            rows.first { row in row.field == field }
        }
        // The bag's own value beats the operator's and the picked one.
        XCTAssertEqual(row(.species), BeanAttributeRow(field: .species, valueID: species[1].rawValue, source: .own))
        XCTAssertEqual(row(.roastLevel), BeanAttributeRow(field: .roastLevel, valueID: roasts[1].rawValue, source: .own))
        // Without one, the operator's beats the picked one.
        XCTAssertEqual(row(.process), BeanAttributeRow(field: .process, valueID: processes[1].rawValue, source: .operatorSet))
        // Nobody set the origin or the variety: no row.
        XCTAssertNil(row(.origin))
        XCTAssertNil(row(.variety))
        XCTAssertEqual(rows.map(\.field), BeanAttributeField.allCases.filter { field in row(field) != nil }, "in the screen's field order")
        // No override: exactly the bean's rows.
        XCTAssertEqual(BeanAttributeRow.effective(override: BeanAttributeIDs(), beanRows: bean.attributeRows), bean.attributeRows)
        // A picked-only value is used when neither the bag nor the operator has one.
        let pickedOnly = BeanAttributeRow.effective(override: BeanAttributeIDs(), beanRows: bean.attributeRows)
        XCTAssertEqual(pickedOnly.first { row in row.field == .roastLevel }?.source, .picked)
    }

    func testTheReferenceAndTheAssumedArabicaFallbackReadTheAttributesInUse() throws {
        XCTAssertFalse(TasteReferenceSet.bundled.groups.isEmpty, "the bundled reference loads")
        let store = try AccountStore.inMemory()
        let bean = StoredBean(try beanWithoutSpecies(otherBeanID))
        try store.addBean(bean, syncState: .synced)
        let entry = StoredShelfEntry(try StoreFixtures.shelfEntryInput(), serverID: StoreFixtures.shelfEntryID)
        try store.addShelfEntry(entry, bean: bean, syncState: .synced)
        try addBrew(to: entry, in: store)
        let model = try editor(.edit(entry.localID), store)

        // No species anywhere: the arabica reference, assumed.
        XCTAssertEqual(model.tasteReference?.assumedArabica, true)

        // The bag's own species: no longer assumed; the roast level follows the own value too.
        model.setAttribute(Vocabulary.Species.arabica.rawValue, for: .species)
        model.setAttribute(Vocabulary.RoastLevel.dark.rawValue, for: .roastLevel)
        XCTAssertEqual(model.tasteReference?.assumedArabica, false)
        XCTAssertEqual(model.tasteReference?.roastLevel, .dark)
        XCTAssertEqual(model.tasteReferenceQuery.species, .arabica)

        // A species without a reference: no card, the one-line note instead.
        model.setAttribute(Vocabulary.Species.liberica.rawValue, for: .species)
        XCTAssertNil(model.tasteReference)
        XCTAssertEqual(model.tasteReferenceUnavailableSpecies, .liberica)

        // Back to the bean's (none): assumed again.
        model.useBeanValue(for: .species)
        XCTAssertEqual(model.tasteReference?.assumedArabica, true)
    }

    // MARK: - Stored values

    func testTheStoredOverrideRoundTripsAndAnEmptyOneIsStoredAsNothing() throws {
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        XCTAssertNil(entry.attributeOverridesData)
        XCTAssertTrue(entry.attributeOverrideIDs.isEmpty)
        XCTAssertNil(try entry.apiInput().attributeOverrides, "no override: none is sent")

        let ids = BeanAttributeIDs(
            process: try StoreFixtures.first(Vocabulary.Process.self).rawValue,
            roastLevel: try StoreFixtures.last(Vocabulary.RoastLevel.self).rawValue,
            origin: try StoreFixtures.first(Vocabulary.Origin.self).rawValue,
            species: try StoreFixtures.last(Vocabulary.Species.self).rawValue,
            variety: try StoreFixtures.last(Vocabulary.Variety.self).rawValue
        )
        entry.attributeOverrideIDs = ids
        XCTAssertNotNil(entry.attributeOverridesData)
        XCTAssertEqual(entry.attributeOverrideIDs, ids)
        XCTAssertEqual(try entry.apiInput().attributeOverrides, try ids.apiAttributes())

        entry.attributeOverrideIDs = BeanAttributeIDs()
        XCTAssertNil(entry.attributeOverridesData, "an empty override is no override")

        // Bytes that do not decode read as no override, never a crash.
        entry.attributeOverridesData = Data("not json".utf8)
        XCTAssertTrue(entry.attributeOverrideIDs.isEmpty)
    }

    func testAnIdFromANewerVocabularyIsKeptAndNeverSent() throws {
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        entry.attributeOverrideIDs = BeanAttributeIDs(roastLevel: "a_roast_from_a_newer_vocabulary")

        XCTAssertThrowsError(try entry.apiInput())
        var draft = ShelfEntryDraft(entry)
        XCTAssertTrue(draft.keepsUnknownIDs)
        XCTAssertNil(draft.input(beanID: StoreFixtures.beanID)?.attributeOverrides, "the draft's body names only known ids")
        draft.bagSize = try StoreFixtures.last(Vocabulary.BagSize.self)
        draft.apply(to: entry)
        XCTAssertEqual(entry.attributeOverrideIDs.roastLevel, "a_roast_from_a_newer_vocabulary", "kept as it is")
    }

    func testAnEmptyOverrideObjectCountsAsNone() throws {
        let plain = try StoreFixtures.shelfEntryInput()
        var empty = plain
        empty.attributeOverrides = API.BeanAttributes()
        var withOne = plain
        withOne.attributeOverrides = API.BeanAttributes(roastLevel: try StoreFixtures.last(Vocabulary.RoastLevel.self))

        XCTAssertTrue(plain.hasSameValues(as: empty))
        XCTAssertTrue(empty.hasSameValues(as: plain))
        XCTAssertFalse(plain.hasSameValues(as: withOne))
        XCTAssertTrue(withOne.hasSameValues(as: withOne))

        let store = try AccountStore.inMemory()
        let entry = StoredShelfEntry(empty)
        store.context.insert(entry)
        XCTAssertNil(entry.attributeOverridesData, "an empty object from the server is stored as no override")
        entry.apply(withOne)
        XCTAssertEqual(entry.attributeOverrideIDs.roastLevel, try StoreFixtures.last(Vocabulary.RoastLevel.self).rawValue)
        entry.apply(plain)
        XCTAssertNil(entry.attributeOverridesData, "an answer without the field clears it")
    }

    // MARK: - Sync

    /// A synced bag on the server and here, with its bean.
    private func syncedEntry(_ harness: Harness) throws -> StoredShelfEntry {
        let apiBean = try StoreFixtures.bean()
        harness.server.backend.seed(bean: apiBean)
        let bean = StoredBean(apiBean)
        try harness.store.addBean(bean, syncState: .synced)
        let input = try StoreFixtures.shelfEntryInput()
        harness.server.backend.seed(shelfEntry: StoreFixtures.shelfEntryID, input)
        let entry = StoredShelfEntry(input, serverID: StoreFixtures.shelfEntryID)
        try harness.store.addShelfEntry(entry, bean: bean, syncState: .synced)
        return entry
    }

    func testEveryPutCarriesTheCurrentOverrideAndABagWithoutOneSendsNone() async throws {
        let harness = try makeHarness()
        let entry = try syncedEntry(harness)
        try addBrew(to: entry, in: harness.store)
        let dark = try StoreFixtures.last(Vocabulary.RoastLevel.self)

        // An edit of the characteristics with a brew: one PUT with the override.
        let model = try editor(.edit(entry.localID), harness.store)
        model.setAttribute(dark.rawValue, for: .roastLevel)
        XCTAssertNotNil(model.save())
        var result = await harness.engine.drain()
        XCTAssertEqual(result, .idle)
        XCTAssertEqual(harness.server.log.last, "PUT /shelf/\(StoreFixtures.shelfEntryID)")
        var sent = try body(try XCTUnwrap(harness.server.requests.last))
        XCTAssertEqual(sent["attribute_overrides"] as? [String: String], ["roast_level": dark.rawValue])
        XCTAssertEqual(harness.server.backend.shelfEntries[StoreFixtures.shelfEntryID]?.attributeOverrides, API.BeanAttributes(roastLevel: dark))
        // The answer is stored back: synced, with the same override.
        XCTAssertEqual(entry.syncState, .synced)
        XCTAssertEqual(entry.attributeOverrideIDs, BeanAttributeIDs(roastLevel: dark.rawValue))

        // A change of another value (here the finished flag) sends the override again: a PUT without
        // it would clear it on the server.
        try harness.store.setFinished(true, for: entry)
        result = await harness.engine.drain()
        XCTAssertEqual(result, .idle)
        sent = try body(try XCTUnwrap(harness.server.requests.last))
        XCTAssertEqual(sent["attribute_overrides"] as? [String: String], ["roast_level": dark.rawValue])
        XCTAssertEqual(harness.server.backend.shelfEntries[StoreFixtures.shelfEntryID]?.attributeOverrides, API.BeanAttributes(roastLevel: dark))

        // "Use the bean's value": the body has no override, so the server's is cleared.
        let again = try editor(.edit(entry.localID), harness.store)
        again.useBeanValue(for: .roastLevel)
        XCTAssertNotNil(again.save())
        result = await harness.engine.drain()
        XCTAssertEqual(result, .idle)
        sent = try body(try XCTUnwrap(harness.server.requests.last))
        XCTAssertNil(sent["attribute_overrides"], "no override: the key is not sent")
        XCTAssertNil(harness.server.backend.shelfEntries[StoreFixtures.shelfEntryID]?.attributeOverrides)
        XCTAssertNil(entry.attributeOverridesData)
        XCTAssertTrue(try harness.store.outboxOperations().isEmpty)
    }

    func testTheCreateCarriesTheOverrideAndABagWithoutOneSendsNone() async throws {
        for withOverride in [true, false] {
            let harness = try makeHarness()
            let apiBean = try StoreFixtures.bean()
            harness.server.backend.seed(bean: apiBean)
            let model = try editor(.add(apiBean), harness.store)
            let washed = try StoreFixtures.last(Vocabulary.Process.self)
            if withOverride {
                model.setAttribute(washed.rawValue, for: .process)
            }
            let localID = try XCTUnwrap(model.save())

            let result = await harness.engine.drain()

            XCTAssertEqual(result, .idle)
            let request = try XCTUnwrap(harness.server.requests.last)
            XCTAssertEqual("\(request.method) \(request.path)", "POST /shelf")
            let sent = try body(request)
            let entry = try XCTUnwrap(try harness.store.shelfEntry(localID: localID))
            XCTAssertEqual(entry.syncState, .synced)
            let serverID = try XCTUnwrap(entry.serverID)
            if withOverride {
                XCTAssertEqual(sent["attribute_overrides"] as? [String: String], ["process": washed.rawValue])
                XCTAssertEqual(harness.server.backend.shelfEntries[serverID]?.attributeOverrides, API.BeanAttributes(process: washed))
                XCTAssertEqual(entry.attributeOverrideIDs, BeanAttributeIDs(process: washed.rawValue), "the answer is stored back")
            } else {
                XCTAssertNil(sent["attribute_overrides"])
                XCTAssertNil(harness.server.backend.shelfEntries[serverID]?.attributeOverrides)
                XCTAssertNil(entry.attributeOverridesData)
            }
        }
    }

    func testAPullStoresAnOverrideAndASecondPullChangesNothing() async throws {
        let harness = try makeHarness()
        harness.server.backend.seed(bean: try StoreFixtures.bean())
        let dark = try StoreFixtures.last(Vocabulary.RoastLevel.self)
        var withOverride = try StoreFixtures.shelfEntryInput()
        withOverride.attributeOverrides = API.BeanAttributes(roastLevel: dark)
        harness.server.backend.seed(shelfEntry: FakeSyncBackend.id(920), withOverride)
        var emptyOverride = try StoreFixtures.shelfEntryInput()
        emptyOverride.attributeOverrides = API.BeanAttributes()
        harness.server.backend.seed(shelfEntry: FakeSyncBackend.id(921), emptyOverride)

        let first = try await pull(harness)

        XCTAssertEqual(first.inserted, 2)
        let pulled = try XCTUnwrap(try harness.store.shelfEntry(serverID: FakeSyncBackend.id(920)))
        XCTAssertEqual(pulled.attributeOverrideIDs, BeanAttributeIDs(roastLevel: dark.rawValue))
        XCTAssertNil(try harness.store.shelfEntry(serverID: FakeSyncBackend.id(921))?.attributeOverridesData)
        let second = try await pull(harness)
        XCTAssertEqual(second.updated, 0, "an empty object and no override are the same values")
        XCTAssertTrue(try harness.store.outboxOperations().isEmpty)

        // Changed on another device: taken.
        var lighter = withOverride
        lighter.attributeOverrides = API.BeanAttributes(roastLevel: try StoreFixtures.first(Vocabulary.RoastLevel.self))
        harness.server.backend.seed(shelfEntry: FakeSyncBackend.id(920), lighter)
        let third = try await pull(harness)
        XCTAssertEqual(third.updated, 1)
        XCTAssertEqual(pulled.attributeOverrideIDs.roastLevel, try StoreFixtures.first(Vocabulary.RoastLevel.self).rawValue)
    }
}
