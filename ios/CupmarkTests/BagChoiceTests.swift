import XCTest
@testable import Cupmark

/// A bag can be finished: the screens (M2-T68, ADR 0038) and Add Brew's change of bag (M2-T70), on
/// an in-memory store: the split of the shelf into current and finished bags, the carousel's
/// selection when its bag is finished, the switch on the bag screen (written at once, not through
/// the draft), and the brew form's bag choice.
@MainActor
final class BagChoiceTests: XCTestCase {
    private func now() throws -> Date {
        try StoreFixtures.timestamp("2026-11-25T08:30:00.123Z").date
    }

    private func calendar() throws -> Calendar {
        try StoreFixtures.calendar("Europe/Berlin")
    }

    /// `count` synced bags of one bean in a fresh store.
    private func shelf(_ count: Int) throws -> (store: AccountStore, entries: [StoredShelfEntry]) {
        let store = try AccountStore.inMemory()
        let bean = StoredBean(try StoreFixtures.bean())
        try store.addBean(bean, syncState: .synced)
        var entries: [StoredShelfEntry] = []
        for index in 0..<count {
            let entry = StoredShelfEntry(try StoreFixtures.shelfEntryInput(), serverID: FakeSyncBackend.id(300 + index))
            try store.addShelfEntry(entry, bean: bean, syncState: .synced)
            entries.append(entry)
        }
        return (store, entries)
    }

    private func shelfModel(_ store: AccountStore) throws -> ShelfModel {
        let now = try now()
        let model = ShelfModel(store: store, now: { now }, calendar: try calendar())
        model.reload()
        return model
    }

    private func brewForm(_ store: AccountStore, on entry: StoredShelfEntry) throws -> BrewFormModel {
        let now = try now()
        return BrewFormModel(shelfEntry: entry.localID, store: store, now: { now }, calendar: try calendar())
    }

    // MARK: - The split (M2-T68)

    func testTheShelfSplitsIntoCurrentAndFinishedBagsAndKeepsEveryBag() throws {
        let (store, entries) = try shelf(3)
        var model = try shelfModel(store)
        XCTAssertEqual(Set(model.currentRows.map(\.id)), Set(entries.map(\.localID)), "no bag is finished")
        XCTAssertTrue(model.finishedRows.isEmpty)

        XCTAssertTrue(model.setFinished(true, rowID: entries[1].localID))
        model.reload()
        XCTAssertEqual(model.finishedRows.map(\.id), [entries[1].localID])
        XCTAssertEqual(Set(model.currentRows.map(\.id)), [entries[0].localID, entries[2].localID])
        XCTAssertEqual(model.rows.count, 3, "a finished bag stays in the list")
        XCTAssertEqual(try store.outboxOperations().count, 1, "one queued update")

        // Put back: the group is empty again.
        XCTAssertTrue(model.setFinished(false, rowID: entries[1].localID))
        model = try shelfModel(store)
        XCTAssertTrue(model.finishedRows.isEmpty)
        XCTAssertEqual(model.currentRows.count, 3)
    }

    func testWithEveryBagFinishedThereIsNoCurrentBagAndNoneWithoutBags() throws {
        let (store, entries) = try shelf(2)
        for entry in entries {
            try store.setFinished(true, for: entry)
        }
        let model = try shelfModel(store)
        XCTAssertTrue(model.currentRows.isEmpty)
        XCTAssertEqual(model.finishedRows.count, 2)

        let carousel = HomeCarouselModel(bagIDs: model.currentRows.map(\.id))
        XCTAssertEqual(carousel.items, [.scan], "only the scan tile")
        XCTAssertFalse(carousel.isPaged, "no arrows and no dots")
        XCTAssertTrue(carousel.dots.isEmpty)
        XCTAssertNil(carousel.brewTargetBagID)

        let empty = try shelfModel(try AccountStore.inMemory())
        XCTAssertTrue(empty.currentRows.isEmpty)
        XCTAssertTrue(empty.finishedRows.isEmpty)
    }

    func testFinishingABagKeepsItsBrewsAndAverages() throws {
        let (store, entries) = try shelf(1)
        let brew = try StoredBrew(try StoreFixtures.brewInput(), serverID: FakeSyncBackend.id(310))
        try store.addBrew(brew, shelfEntry: entries[0], syncState: .synced)
        let before = try shelfModel(store).rows[0]
        try store.setFinished(true, for: entries[0])
        let after = try shelfModel(store).finishedRows[0]
        XCTAssertEqual(after.brewCount, before.brewCount)
        XCTAssertEqual(after.averages, before.averages)
        XCTAssertTrue(after.isFinished)
    }

    // MARK: - The carousel's selection (M2-T68)

    func testTheSelectionMovesToAValidBagWhenItsBagIsFinished() {
        let first = UUID(), second = UUID(), third = UUID()
        let model = HomeCarouselModel(bagIDs: [first, second, third])
        model.select(index: 2)
        XCTAssertEqual(model.selection, .bag(second))

        model.update(bagIDs: [first, third])
        XCTAssertEqual(model.selection, .bag(third), "the bag that now stands at its place")
        XCTAssertEqual(model.brewTargetBagID, third)

        model.update(bagIDs: [first])
        XCTAssertEqual(model.selection, .bag(first), "no bag at its place any more: the last one")

        model.update(bagIDs: [])
        XCTAssertEqual(model.selection, .scan, "no bag left")
        XCTAssertNil(model.brewTargetBagID)
    }

    func testAScanSelectionStaysOnTheScanTile() {
        let model = HomeCarouselModel(bagIDs: [UUID(), UUID()])
        model.update(bagIDs: [UUID()])
        XCTAssertEqual(model.selection, .scan)
    }

    // MARK: - The switch on the bag screen (M2-T68)

    func testTheSwitchWritesAtOnceAndQueuesOneUpdate() throws {
        let (store, entries) = try shelf(1)
        let now = try now()
        let editor = ShelfEntryEditorModel(mode: .edit(entries[0].localID), store: store, now: { now }, calendar: try calendar())
        XCTAssertTrue(editor.canSetFinished)
        XCTAssertFalse(editor.isFinished)

        editor.setFinished(true)

        XCTAssertTrue(editor.isFinished)
        XCTAssertTrue(entries[0].finished, "written to the store, not held in the draft")
        XCTAssertFalse(editor.hasChanges, "the draft is untouched")
        XCTAssertEqual(try store.outboxOperations().map(\.actionRaw), ["update"])
    }

    func testASaveOfAnotherFieldDoesNotWriteAnOldFinishedValueBack() throws {
        let (store, entries) = try shelf(1)
        let now = try now()
        let editor = ShelfEntryEditorModel(mode: .edit(entries[0].localID), store: store, now: { now }, calendar: try calendar())
        // The swipe action (or a pull) finishes the bag while the editor is open.
        try store.setFinished(true, for: entries[0])
        editor.refresh()
        XCTAssertTrue(editor.isFinished, "the editor reads the stored flag again")

        editor.draft.bagSize = try StoreFixtures.last(Vocabulary.BagSize.self)
        XCTAssertNotNil(editor.save())
        XCTAssertTrue(entries[0].finished, "saving another edit keeps the flag")
        // And the other way: put back on the shelf by the switch, then another edit.
        editor.setFinished(false)
        editor.draft.priceBand = try StoreFixtures.first(Vocabulary.PriceBand.self)
        XCTAssertNotNil(editor.save())
        XCTAssertFalse(entries[0].finished)
        // The switch on, then a save of another field: the flag stays on and the draft is not dirty.
        editor.setFinished(true)
        XCTAssertFalse(editor.hasChanges)
        editor.draft.bagSize = try StoreFixtures.first(Vocabulary.BagSize.self)
        XCTAssertNotNil(editor.save())
        XCTAssertTrue(entries[0].finished, "the draft did not write an old false back")
        XCTAssertEqual(try store.outboxOperations().count, 1, "still one queued update")
    }

    func testTheSwitchIsNotOfferedWhileAdding() throws {
        let store = try AccountStore.inMemory()
        let now = try now()
        let editor = ShelfEntryEditorModel(mode: .add(try StoreFixtures.bean()), store: store, now: { now }, calendar: try calendar())
        XCTAssertFalse(editor.canSetFinished)
        editor.setFinished(true)
        XCTAssertFalse(editor.isFinished)
    }

    // MARK: - Add Brew changes the bag (M2-T70)

    func testTheChoiceOffersTheCurrentBagsOnlyAndNothingToChangeWithOne() throws {
        let (store, entries) = try shelf(3)
        let form = try brewForm(store, on: entries[0])
        XCTAssertTrue(form.canChangeBag)
        XCTAssertEqual(Set(form.bagChoices().map(\.id)), Set(entries.map(\.localID)))

        try store.setFinished(true, for: entries[2])
        XCTAssertEqual(Set(form.bagChoices().map(\.id)), [entries[0].localID, entries[1].localID], "a finished bag is not offered")
        XCTAssertFalse(form.chooseBag(entries[2].localID), "and cannot be chosen")
        XCTAssertEqual(form.shelfEntryLocalID, entries[0].localID)

        try store.setFinished(true, for: entries[1])
        let alone = try brewForm(store, on: entries[0])
        XCTAssertFalse(alone.canChangeBag, "no other current bag")
    }

    func testTheBrewIsSavedOnTheChosenBagAndTheFirstBagKeepsNoBrew() throws {
        let (store, entries) = try shelf(2)
        let form = try brewForm(store, on: entries[0])
        form.draft.method = try StoreFixtures.first(Vocabulary.Method.self)

        XCTAssertTrue(form.chooseBag(entries[1].localID))
        XCTAssertEqual(form.shelfEntryLocalID, entries[1].localID)
        XCTAssertEqual(form.draft.method, try StoreFixtures.first(Vocabulary.Method.self), "what the user entered stays")
        XCTAssertFalse(form.chooseBag(entries[1].localID), "the bag already chosen: nothing changes")

        let brewID = try XCTUnwrap(form.save())
        let saved = try XCTUnwrap(try store.brew(localID: brewID))
        XCTAssertEqual(saved.shelfEntry?.localID, entries[1].localID)
        XCTAssertEqual(entries[1].liveBrewCount, 1)
        XCTAssertEqual(entries[0].liveBrewCount, 0, "the first bag is untouched")
        XCTAssertFalse(form.chooseBag(entries[0].localID), "after the save the bag no longer changes")
    }

    func testChoosingBackTheFirstBagIsPossibleAndTheBeanFollowsTheBag() throws {
        let (store, entries) = try shelf(2)
        let form = try brewForm(store, on: entries[0])
        XCTAssertTrue(form.chooseBag(entries[1].localID))
        XCTAssertTrue(form.chooseBag(entries[0].localID), "the previous bag is not lost")
        XCTAssertEqual(form.shelfEntryLocalID, entries[0].localID)
        XCTAssertEqual(form.bean, ShelfBeanSummary(entries[0].bean))
    }

    func testABlankFormTakesTheMethodOfTheNewBagsLatestBrewWhileUntouched() throws {
        let (store, entries) = try shelf(2)
        let brew = try StoredBrew(try StoreFixtures.brewInput(), serverID: FakeSyncBackend.id(320))
        try store.addBrew(brew, shelfEntry: entries[1], syncState: .synced)
        let form = try brewForm(store, on: entries[0])
        XCTAssertNil(form.draft.method, "no brew on the first bag")

        XCTAssertTrue(form.chooseBag(entries[1].localID))
        XCTAssertEqual(form.draft.method, brew.method, "preselected from the new bag, like a form opened on it")
    }
}
