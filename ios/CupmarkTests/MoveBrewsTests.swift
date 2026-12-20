import XCTest
@testable import Cupmark

/// The screens' logic of moving brews (ADR 0104) on an in-memory store: the choice of brews, the list of bags to move
/// to, the confirmation texts, the move itself, and the return from the add flow. The store write and the sync are
/// tested in `AccountStoreTests` and `SyncEngineTests`.
@MainActor
final class MoveBrewsTests: XCTestCase {
    private var appBundle: Bundle { Bundle(for: AppBundleToken.self) }

    private func vocabulary() throws -> VocabularyStore {
        try VocabularyStore.load(from: appBundle)
    }

    private func languageBundle(_ language: VocabularyLanguage) throws -> Bundle {
        let path = try XCTUnwrap(appBundle.path(forResource: language.rawValue, ofType: "lproj"))
        return try XCTUnwrap(Bundle(path: path))
    }

    private func english(_ locale: String = "en") -> Locale {
        Locale(identifier: locale)
    }

    /// A shelf with the bag `source` (three brews: two rated, the newest not), a second bag of the same coffee
    /// (`same`) and a bag of another coffee (`other`), all synced, with the own names "Source", "Same" and "Other".
    private struct World {
        let store: AccountStore
        let source: StoredShelfEntry
        let same: StoredShelfEntry
        let other: StoredShelfEntry
        let brews: [StoredBrew]
    }

    private static let otherBagID = "01JD00000000000000000SHEF3"
    private static let sameBagID = "01JD00000000000000000SHEF2"

    private func world() throws -> World {
        let store = try AccountStore.inMemory()
        let source = try StoreFixtures.syncedShelfEntry(in: store)
        let bean = try XCTUnwrap(source.bean)
        var same = StoredShelfEntry(try StoreFixtures.shelfEntryInput(roastDate: "2026-11-20"), serverID: Self.sameBagID)
        try store.addShelfEntry(&same, bean: bean, syncState: .synced)
        var otherBeanValues = try StoreFixtures.bean()
        otherBeanValues.beanId = "01JD00000000000000000BEAN2"
        otherBeanValues.openFoodFacts = API.OpenFoodFactsProduct(name: "Andere Bohne", brand: "Anderer Röster", imageId: "01JD000000000000000000MAGE")
        var otherBean = StoredBean(otherBeanValues)
        try store.addBean(&otherBean, syncState: .synced)
        var other = StoredShelfEntry(try StoreFixtures.shelfEntryInput(roastDate: "2026-11-22"), serverID: Self.otherBagID)
        try store.addShelfEntry(&other, bean: otherBean, syncState: .synced)
        _ = try store.setOwnTexts(name: "Source", maker: nil, for: source)
        _ = try store.setOwnTexts(name: "Same", maker: nil, for: same)
        _ = try store.setOwnTexts(name: "Other", maker: nil, for: other)
        let brews = [
            try BrewPhotoFixtures.brew(in: store, entry: source, serverID: "01JD00000000000000000BREW1", minute: 0),
            try BrewPhotoFixtures.brew(in: store, entry: source, serverID: "01JD00000000000000000BREW2", minute: 1),
            try unratedBrew(in: store, entry: source, serverID: "01JD00000000000000000BREW3", minute: 2),
        ]
        return World(store: store, source: source, same: same, other: other, brews: brews)
    }

    private func unratedBrew(in store: AccountStore, entry: StoredShelfEntry, serverID: String?, minute: Int) throws -> StoredBrew {
        var values = try StoreFixtures.brewInput(rated: false)
        values.brewedAt = try XCTUnwrap(API.Timestamp(millisecondsSince1970: values.brewedAt.millisecondsSince1970 + Int64(minute) * 60_000))
        var brew = try StoredBrew(values, serverID: serverID)
        try store.addBrew(&brew, shelfEntry: entry, syncState: serverID == nil ? .pendingCreate : .synced)
        return brew
    }

    private func flow(_ world: World, brews: [StoredBrew]? = nil) throws -> MoveBrewsFlow {
        let flow = MoveBrewsFlow(
            store: world.store,
            brews: (brews ?? world.brews).map(\.localID),
            vocabulary: try vocabulary(),
            language: .en,
            calendar: try StoreFixtures.calendar("Europe/Berlin")
        )
        flow.reload()
        return flow
    }

    // MARK: - The brews of the bag

    func testTheListIsNewestFirstWithNothingChosenAndNextOff() throws {
        let world = try world()
        let model = MoveBrewsModel(bag: world.source.localID, store: world.store)
        model.reload()

        XCTAssertEqual(model.rows.map(\.id), world.brews.reversed().map(\.localID), "newest first")
        XCTAssertEqual(model.rows.map(\.brew.isRated), [false, true, true])
        XCTAssertTrue(model.chosenBrews.isEmpty)
        XCTAssertFalse(model.canContinue, "Next is off until one is chosen")
        XCTAssertFalse(model.isAllChosen)
    }

    func testChoosingOneBrewTurnsNextOnAndChoosingItAgainTurnsItOff() throws {
        let world = try world()
        let model = MoveBrewsModel(bag: world.source.localID, store: world.store)
        model.reload()

        model.toggle(world.brews[1].localID)
        XCTAssertTrue(model.canContinue)
        XCTAssertEqual(model.chosenBrews, [world.brews[1].localID])
        XCTAssertFalse(model.isAllChosen)
        model.toggle(world.brews[1].localID)
        XCTAssertFalse(model.canContinue)
    }

    func testSelectAllChoosesEveryBrewInTheListsOrderAndAgainClearsThem() throws {
        let world = try world()
        let model = MoveBrewsModel(bag: world.source.localID, store: world.store)
        model.reload()

        model.toggleAll()
        XCTAssertTrue(model.isAllChosen)
        XCTAssertEqual(model.chosenBrews, world.brews.reversed().map(\.localID))
        model.toggleAll()
        XCTAssertTrue(model.chosenBrews.isEmpty)
        XCTAssertFalse(model.canContinue)
    }

    func testABrewOfANewerVocabularyIsListedOffAndNeverChosen() throws {
        let world = try world()
        try world.store.writeAndSave {
            try world.store.sameItem(world.brews[0]).vocabularyVersion = Vocabulary.version + 1
        }
        let model = MoveBrewsModel(bag: world.source.localID, store: world.store)
        model.reload()

        let readOnly = try XCTUnwrap(model.rows.first { row in row.id == world.brews[0].localID })
        XCTAssertTrue(readOnly.isReadOnly)
        XCTAssertEqual(model.rows.filter(\.isReadOnly).count, 1)
        model.toggle(readOnly.id)
        XCTAssertFalse(model.isChosen(readOnly.id), "a read-only brew cannot be chosen")
        model.toggleAll()
        XCTAssertEqual(Set(model.chosenBrews), [world.brews[1].localID, world.brews[2].localID], "Select all skips it")
        XCTAssertTrue(model.isAllChosen, "all that can be moved are chosen")
    }

    func testABrewRemovedMeanwhileLeavesTheListAndTheChoice() throws {
        let world = try world()
        let model = MoveBrewsModel(bag: world.source.localID, store: world.store)
        model.reload()
        model.toggleAll()

        try world.store.markDeleted(try world.store.sameItem(world.brews[1]))
        model.reload()

        XCTAssertEqual(model.rows.count, 2)
        XCTAssertEqual(Set(model.chosenBrews), [world.brews[0].localID, world.brews[2].localID])
    }

    // MARK: - The bags to move to

    func testTheListHasTheOtherBagsAndNotTheSourceNorARemovedBag() throws {
        let world = try world()
        let flow = try flow(world)
        XCTAssertEqual(Set(flow.targets.rows.map(\.id)), [world.same.localID, world.other.localID])
        XCTAssertFalse(flow.targets.rows.contains { row in row.id == world.source.localID }, "not the bag the brews are on")
        XCTAssertFalse(flow.targets.hasLeftOut)

        try world.store.markDeleted(try world.store.sameItem(world.other))
        flow.reload()
        XCTAssertEqual(flow.targets.rows.map(\.id), [world.same.localID], "a removed bag is not listed")
    }

    func testTheListIsTheShelfsOrderLatestPurchaseFirst() throws {
        let world = try world()
        let shelf = ShelfModel(store: world.store, calendar: try StoreFixtures.calendar("Europe/Berlin"))
        shelf.reload()
        let flow = try flow(world)

        XCTAssertEqual(flow.targets.rows.map(\.id), shelf.rows.map(\.id).filter { id in id != world.source.localID })
    }

    func testABagThatWouldThrowTheLocalOnlyMismatchIsLeftOutAndTheListSaysSo() throws {
        let world = try world()
        try world.store.writeAndSave {
            try world.store.stageLocalOnlyMark(for: world.other.localID, tag: .testData)
        }
        let flow = try flow(world)

        XCTAssertEqual(flow.targets.rows.map(\.id), [world.same.localID], "a test bag takes no brew of a normal bag")
        XCTAssertTrue(flow.targets.hasLeftOut, "the screen explains why a bag is missing")
        // The move to the bag that is listed never reaches the error.
        flow.choose(world.same.localID)
        XCTAssertNotNil(flow.confirm(to: world.same.localID))
        XCTAssertNil(flow.failure)
    }

    func testTheTargetListRuleIsPure() throws {
        let world = try world()
        let shelf = ShelfModel(store: world.store, calendar: try StoreFixtures.calendar("Europe/Berlin"))
        shelf.reload()
        let list = MoveTargetList.make(rows: shelf.rows, excluding: [world.source.localID]) { id in id == world.other.localID }
        XCTAssertEqual(list.rows.map(\.id), [world.same.localID])
        XCTAssertTrue(list.hasLeftOut)
        XCTAssertFalse(MoveTargetList.make(rows: shelf.rows, excluding: [], isMismatch: { _ in false }).hasLeftOut)
    }

    // MARK: - The confirmation

    func testTheQuestionHasOneFormForOneBrewAndFiveForMany() throws {
        let en = try languageBundle(.en)
        let locale = english()
        func title(_ brews: Int, _ rated: Int) -> String {
            MoveBrewsTexts.confirmationTitle(MoveCount(brews: brews, rated: rated), bag: "Bag", locale: locale, bundle: en)
        }
        XCTAssertEqual(title(1, 1), "Move this brew (rated) to Bag?")
        XCTAssertEqual(title(1, 0), "Move this brew to Bag?")
        XCTAssertEqual(title(2, 0), "Move 2 brews to Bag?")
        XCTAssertEqual(title(3, 1), "Move 3 brews (1 rated) to Bag?")
        XCTAssertEqual(title(3, 2), "Move 3 brews (2 rated) to Bag?")
        XCTAssertEqual(title(12, 12), "Move 12 brews (12 rated) to Bag?")
    }

    func testTheGermanQuestionAndLineHaveTheirPluralForms() throws {
        let de = try languageBundle(.de)
        let locale = english("de")
        func title(_ brews: Int, _ rated: Int) -> String {
            MoveBrewsTexts.confirmationTitle(MoveCount(brews: brews, rated: rated), bag: "Tüte", locale: locale, bundle: de)
        }
        XCTAssertEqual(title(1, 1), "Diesen Brew (bewertet) in Tüte verschieben?")
        XCTAssertEqual(title(1, 0), "Diesen Brew in Tüte verschieben?")
        XCTAssertEqual(title(4, 0), "4 Brews in Tüte verschieben?")
        XCTAssertEqual(title(4, 1), "4 Brews (1 bewertet) in Tüte verschieben?")
        XCTAssertEqual(title(4, 3), "4 Brews (3 bewertet) in Tüte verschieben?")
        XCTAssertEqual(MoveBrewsTexts.done(brews: 1, bag: "Tüte", locale: locale, bundle: de), "1 Brew in Tüte verschoben.")
        XCTAssertEqual(MoveBrewsTexts.done(brews: 3, bag: "Tüte", locale: locale, bundle: de), "3 Brews in Tüte verschoben.")
        XCTAssertEqual(MoveBrewsTexts.done(brews: 1, bag: "Bag", locale: english(), bundle: try languageBundle(.en)), "Moved 1 brew to Bag.")
        XCTAssertEqual(MoveBrewsTexts.done(brews: 3, bag: "Bag", locale: english(), bundle: try languageBundle(.en)), "Moved 3 brews to Bag.")
    }

    func testTheConfirmationOfAllThreeBrewsCountsTheRatedOnes() throws {
        let world = try world()
        let flow = try flow(world)
        flow.choose(world.same.localID)

        let confirmation = try XCTUnwrap(flow.confirmation(locale: english(), bundle: try languageBundle(.en)))
        XCTAssertEqual(confirmation.title, "Move 3 brews (2 rated) to Same?")
        XCTAssertNil(confirmation.coffeeSentence, "the same coffee: nothing changes for the ratings")
    }

    func testAnotherCoffeeAddsTheSentenceAboutWhereTheRatingsCountAndNoNumber() throws {
        let world = try world()
        let flow = try flow(world)
        flow.choose(world.other.localID)

        let confirmation = try XCTUnwrap(flow.confirmation(locale: english(), bundle: try languageBundle(.en)))
        XCTAssertEqual(confirmation.title, "Move 3 brews (2 rated) to Other?")
        XCTAssertEqual(confirmation.coffeeSentence, "Ratings count for Andere Bohne from then on.")
    }

    func testOneBrewIsAskedAsOneBrew() throws {
        let world = try world()
        let flow = try flow(world, brews: [world.brews[2]])
        flow.choose(world.same.localID)
        XCTAssertEqual(try XCTUnwrap(flow.confirmation(locale: english(), bundle: try languageBundle(.en))).title, "Move this brew to Same?")

        let rated = try self.flow(world, brews: [world.brews[0]])
        rated.choose(world.same.localID)
        XCTAssertEqual(try XCTUnwrap(rated.confirmation(locale: english(), bundle: try languageBundle(.en))).title, "Move this brew (rated) to Same?")
    }

    func testNoBagChosenAsksNothing() throws {
        let world = try world()
        let flow = try flow(world)
        XCTAssertNil(flow.confirmation())
        flow.choose(world.source.localID)
        XCTAssertNil(flow.chosen, "the bag the brews are on is not a target")
        XCTAssertNil(flow.confirmation())
    }

    // MARK: - The move

    func testMovingAllBrewsPutsThemOnTheTargetAndLeavesTheSourceEmptyWithItsRemoveFree() throws {
        let world = try world()
        let flow = try flow(world)
        flow.choose(world.same.localID)

        let result = try XCTUnwrap(flow.confirm(to: world.same.localID, locale: english(), bundle: try languageBundle(.en)))

        XCTAssertEqual(result.targetBagID, world.same.localID)
        XCTAssertEqual(result.text, "Moved 3 brews to Same.")
        XCTAssertEqual(world.same.liveBrewCount, 3)
        XCTAssertEqual(world.source.liveBrewCount, 0)
        XCTAssertNil(flow.chosen)
        XCTAssertEqual(try world.store.outboxOperations().map(\.actionRaw), Array(repeating: OutboxAction.moveBrew.rawValue, count: 3))
        // "Remove" works on the emptied bag now (it was blocked only by brews).
        let editor = ShelfEntryEditorModel(mode: .edit(world.source.localID), store: world.store)
        XCTAssertTrue(editor.canDelete)
        XCTAssertNil(editor.lockReason)
    }

    func testMovingOneBrewFromItsOwnScreenMovesOnlyThatBrew() throws {
        let world = try world()
        let flow = try flow(world, brews: [world.brews[0]])
        flow.choose(world.other.localID)

        let result = try XCTUnwrap(flow.confirm(to: world.other.localID, locale: english(), bundle: try languageBundle(.en)))

        XCTAssertEqual(result.text, "Moved 1 brew to Other.")
        XCTAssertEqual(world.brews[0].shelfEntry?.localID, world.other.localID)
        XCTAssertEqual(world.source.liveBrewCount, 2)
        XCTAssertEqual(world.other.liveBrewCount, 1)
        // The brew's own screen shows the new bag.
        let rating = RatingFormModel(brew: world.brews[0].localID, store: world.store)
        XCTAssertEqual(rating.bean.title, "Other")
    }

    func testABrewOfANewerVocabularyIsRefusedAndNothingMoves() throws {
        let world = try world()
        let flow = try flow(world)
        flow.choose(world.same.localID)
        try world.store.writeAndSave {
            try world.store.sameItem(world.brews[0]).vocabularyVersion = Vocabulary.version + 1
        }

        XCTAssertNil(flow.confirm(to: world.same.localID))
        XCTAssertEqual(flow.failure, .readOnly)
        XCTAssertEqual(world.source.liveBrewCount, 3)
        XCTAssertTrue(try world.store.outboxOperations().isEmpty)
    }

    func testABagRemovedWhileTheConfirmationWasOpenIsRefusedAndNothingMoves() throws {
        let world = try world()
        let flow = try flow(world)
        flow.choose(world.same.localID)
        try world.store.markDeleted(try world.store.sameItem(world.same))

        XCTAssertNil(flow.confirm(to: world.same.localID))
        XCTAssertEqual(flow.failure, .gone)
        XCTAssertEqual(world.source.liveBrewCount, 3)
    }

    // MARK: - The add flow

    /// A bag made through the add flow joins the list and is chosen; the confirmation is then asked for it.
    func testANewBagFromTheAddFlowIsChosenAndTheMoveWaitsForItsCreate() throws {
        let world = try world()
        let flow = try flow(world)
        let before = flow.targets.rows.count

        // What the add flow's own save does (`addShelfEntry`, offline, pending create).
        let bean = try XCTUnwrap(world.other.bean)
        let created = try world.store.addShelfEntry(bean: bean, inFront: true) {
            StoredShelfEntry(try StoreFixtures.shelfEntryInput(roastDate: "2026-11-30"), serverID: nil)
        }
        flow.choose(created)

        XCTAssertEqual(flow.targets.rows.count, before + 1)
        XCTAssertEqual(flow.targets.rows.first?.id, created, "a new bag stands in front, as on the shelf")
        XCTAssertEqual(flow.chosen, created)
        XCTAssertNotNil(flow.confirmation())

        XCTAssertNotNil(flow.confirm(to: created))
        let operations = try world.store.outboxOperations().map { operation in "\(operation.actionRaw) \(operation.resourceRaw)" }
        XCTAssertEqual(operations.first, "create shelf_entry", "the bag is created before any brew is sent")
        XCTAssertEqual(operations.filter { operation in operation == "move_brew brew" }.count, 3)
        XCTAssertEqual(try world.store.shelfEntry(localID: created)?.syncState, .pendingCreate)
    }

    func testLeavingTheAddFlowWithoutSavingLeavesNothingBehind() throws {
        let world = try world()
        let flow = try flow(world)
        let bagsBefore = try world.store.shelfEntries().count
        let operationsBefore = try world.store.outboxOperations().count

        // The person opened "New bag" and went back: the flow never saw a saved bag.
        flow.reload()

        XCTAssertEqual(try world.store.shelfEntries().count, bagsBefore, "no bag was made")
        XCTAssertEqual(try world.store.outboxOperations().count, operationsBefore)
        XCTAssertNil(flow.chosen)
        XCTAssertEqual(world.source.liveBrewCount, 3)
    }

    func testCancellingTheConfirmationClearsTheChoiceAndChangesNothing() throws {
        let world = try world()
        let flow = try flow(world)
        flow.choose(world.same.localID)
        flow.clearChoice()

        XCTAssertNil(flow.chosen)
        XCTAssertEqual(world.source.liveBrewCount, 3)
        XCTAssertTrue(try world.store.outboxOperations().isEmpty)
    }
}
