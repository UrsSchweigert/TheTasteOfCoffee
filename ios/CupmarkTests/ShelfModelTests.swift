import SwiftData
import XCTest
@testable import Cupmark

/// The shelf list and the shelf entry editor (M2-T18) on an in-memory store: adding after a
/// found bean, the rows, editing, removal, the disabled removal while brews reference the
/// entry (ADR 0012) and the change of coffee with brews (ADR 0064). No network: everything is local and queued.
@MainActor
final class ShelfModelTests: XCTestCase {
    private let otherBeanID = "01JD00000000000000000BEAN2"

    private func today() throws -> Date {
        try XCTUnwrap(ISO8601DateFormatter().date(from: "2026-11-25T10:00:00Z"))
    }

    private func calendar() throws -> Calendar {
        try StoreFixtures.calendar("Europe/Berlin")
    }

    private func editor(_ mode: ShelfEntryEditorModel.Mode, _ store: AccountStore) throws -> ShelfEntryEditorModel {
        let now = try today()
        return ShelfEntryEditorModel(mode: mode, store: store, now: { now }, calendar: try calendar())
    }

    private func queue(_ store: AccountStore) throws -> [String] {
        try store.outboxOperations().map { operation in "\(operation.actionRaw) \(operation.resourceRaw)" }
    }

    /// A catalogue bean with only picked attributes and no Open Food Facts product.
    private func pickedBean(_ beanID: String) throws -> API.Bean {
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

    @discardableResult
    private func addBrew(to entry: StoredShelfEntry, in store: AccountStore) throws -> StoredBrew {
        let brew = try StoredBrew(try StoreFixtures.brewInput(), serverID: StoreFixtures.brewID)
        try store.addBrew(brew, shelfEntry: entry, syncState: .synced)
        return brew
    }

    // MARK: - Adding (F1 step 5)

    func testAddingAfterAFoundBeanSavesTheEntryLocallyAndQueuesOnlyItsCreate() throws {
        let store = try AccountStore.inMemory()
        let bean = try StoreFixtures.bean()
        let model = try editor(.add(bean), store)
        XCTAssertTrue(model.isAdding)
        XCTAssertEqual(model.draft.purchaseDate, try StoreFixtures.day("2026-11-25"), "purchased today by default")
        XCTAssertEqual(model.bean.name, bean.openFoodFacts?.name)
        XCTAssertTrue(model.canSave)
        model.setHasRoastDate(true)
        model.setRoastDate(try XCTUnwrap(ShelfDates.date(of: try StoreFixtures.day("2026-11-10"), calendar: try calendar())))
        model.setBagSize(try StoreFixtures.first(Vocabulary.BagSize.self))
        model.setPriceBand(try StoreFixtures.last(Vocabulary.PriceBand.self))
        XCTAssertEqual(model.daysSinceRoast, 15)

        let localID = try XCTUnwrap(model.save())

        let entries = try store.shelfEntries()
        XCTAssertEqual(entries.map(\.localID), [localID])
        let entry = try XCTUnwrap(entries.first)
        XCTAssertEqual(entry.syncState, .pendingCreate)
        XCTAssertEqual(entry.bean?.serverID, bean.beanId)
        XCTAssertEqual(entry.bean?.syncState, .synced, "the catalogue bean is a cached copy, never created again")
        // The draft's values, and the place at the front of the shelf (M2-T78: the only bag, 0).
        var expected = try XCTUnwrap(model.draft.input(beanID: bean.beanId))
        expected.position = 0
        XCTAssertEqual(try entry.apiInput(), expected)
        XCTAssertEqual(try queue(store), ["create shelf_entry"])
        XCTAssertNil(model.failure)
    }

    func testAddingReusesTheCachedBeanInsteadOfASecondCopy() throws {
        let store = try AccountStore.inMemory()
        let existing = try StoreFixtures.syncedShelfEntry(in: store)
        let model = try editor(.add(try StoreFixtures.bean()), store)

        XCTAssertNotNil(model.save())

        let cached = try XCTUnwrap(existing.bean)
        XCTAssertEqual(try store.beans().map(\.localID), [cached.localID])
        let entries = try store.shelfEntries()
        XCTAssertEqual(entries.count, 2)
        XCTAssertTrue(entries.allSatisfy { entry in entry.bean?.localID == cached.localID })
    }

    func testANewEntryHasNoBeanChangeAndNoRemoval() throws {
        let store = try AccountStore.inMemory()
        let model = try editor(.add(try pickedBean(otherBeanID)), store)
        XCTAssertFalse(model.canChangeBean)
        XCTAssertFalse(model.canDelete)
        XCTAssertFalse(model.delete())
        XCTAssertNil(model.bean.name)
        XCTAssertEqual(model.bean.attributes.map(\.field), [.process])
    }

    // MARK: - With brews: the removal is off, the coffee can change (ADR 0012, ADR 0064)

    func testWithABrewTheRemovalIsDisabledWithAReasonAndTheCoffeeCanChange() throws {
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        try addBrew(to: entry, in: store)

        let model = try editor(.edit(entry.localID), store)

        XCTAssertEqual(model.brewCount, 1)
        XCTAssertEqual(model.lockReason, .hasBrews)
        XCTAssertTrue(model.canChangeBean, "ADR 0064: another coffee with brews")
        XCTAssertFalse(model.canDelete)
        XCTAssertFalse(model.delete())
        XCTAssertEqual(try store.shelfEntries().map(\.localID), [entry.localID])
        XCTAssertEqual(try queue(store), [])

        // The dates, the bag and the price change as before: a plain update, written at once (M2-T168).
        model.setBagSize(try StoreFixtures.last(Vocabulary.BagSize.self))
        XCTAssertFalse(model.canSave, "a stored bag has no Save")
        XCTAssertEqual(entry.bagSize, try StoreFixtures.last(Vocabulary.BagSize.self))
        XCTAssertEqual(entry.bean?.serverID, StoreFixtures.beanID)
        XCTAssertEqual(try queue(store), ["update shelf_entry"])
    }

    // MARK: - A wrong scan can be removed or put on another coffee (M2-T110, M2-T152)

    func testABagWithoutBrewsOffersBothWaysOutAndABagWithBrewsOnlyTheCoffeeChange() throws {
        let store = try AccountStore.inMemory()
        let free = try StoreFixtures.syncedShelfEntry(in: store)
        let freeModel = try editor(.edit(free.localID), store)
        XCTAssertTrue(freeModel.canChangeBean, "Choose a different coffee")
        XCTAssertTrue(freeModel.canDelete, "Remove this bag")
        XCTAssertNil(freeModel.lockReason)
        XCTAssertEqual(freeModel.coffeeChangeMoves(), CoffeeChangeMoves(brews: 0, ratings: 0), "nothing moves: no confirmation")

        try addBrew(to: free, in: store)
        let lockedModel = try editor(.edit(free.localID), store)
        XCTAssertTrue(lockedModel.canChangeBean)
        XCTAssertFalse(lockedModel.canDelete)
        XCTAssertEqual(lockedModel.lockReason, .hasBrews, "the screen explains why")
    }

    /// The confirmation counts what this device knows (ADR 0064 point 16): live brews, and of them the rated ones.
    func testTheConfirmationCountsTheLiveBrewsAndTheRatedOnes() throws {
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        try addBrew(to: entry, in: store)
        let unrated = try StoredBrew(try StoreFixtures.brewInput(brewedAt: "2026-11-25T09:00:00.000Z", rated: false), serverID: "01JD00000000000000000BREW2")
        try store.addBrew(unrated, shelfEntry: entry, syncState: .synced)
        let removed = try StoredBrew(try StoreFixtures.brewInput(brewedAt: "2026-11-25T10:00:00.000Z"), serverID: "01JD00000000000000000BREW3")
        try store.addBrew(removed, shelfEntry: entry, syncState: .synced)
        try store.markDeleted(removed)
        let model = try editor(.edit(entry.localID), store)

        XCTAssertEqual(model.coffeeChangeMoves(), CoffeeChangeMoves(brews: 2, ratings: 1))

        // A brew logged while the screen is open is counted at the tap.
        let later = try StoredBrew(try StoreFixtures.brewInput(brewedAt: "2026-11-25T11:00:00.000Z"), serverID: "01JD00000000000000000BREW4")
        try store.addBrew(later, shelfEntry: entry, syncState: .synced)
        XCTAssertEqual(model.coffeeChangeMoves(), CoffeeChangeMoves(brews: 3, ratings: 2))
        XCTAssertNil(try editor(.add(try StoreFixtures.bean()), store).coffeeChangeMoves(), "a bag being added has none")
    }

    /// The confirmation's message names both numbers, in English and German (M2-T152).
    func testTheConfirmationMessageNamesBothNumbersInBothLanguages() throws {
        let appBundle = Bundle(for: AppBundleToken.self)
        for (language, words) in [("en", ["Brews: 3", "Ratings: 2"]), ("de", ["Brews: 3", "Bewertungen: 2"])] {
            let path = try XCTUnwrap(appBundle.path(forResource: language, ofType: "lproj"))
            let bundle = try XCTUnwrap(Bundle(path: path))
            let message = L10n.shelfEntryChangeCoffeeConfirmMessage(brews: "3", ratings: "2", bundle: bundle)
            for word in words {
                XCTAssertTrue(message.contains(word), "\(language): \(message)")
            }
        }
    }

    /// The change with brews (ADR 0064): one local write of the same bag and one queued `change_bean`; the brews do
    /// not change and queue nothing; the bag keeps its other values.
    func testABagWithBrewsMovesToAnotherCoffeeWithItsBrewsInOneUpdate() throws {
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        let brew = try addBrew(to: entry, in: store)
        let other = StoredBean(try pickedBean(otherBeanID))
        try store.addBean(other, syncState: .synced)
        let purchase = entry.purchaseDate
        let model = try editor(.edit(entry.localID), store)

        model.chooseBean(ShelfBeanChoice(id: other.localID, summary: ShelfBeanSummary(other)))
        XCTAssertFalse(model.canSave, "written as it is chosen (M2-T168)")

        XCTAssertNil(model.failure)
        XCTAssertEqual(entry.bean?.localID, other.localID)
        XCTAssertEqual(entry.purchaseDate, purchase)
        XCTAssertEqual(entry.syncState, .pendingUpdate)
        XCTAssertEqual(brew.shelfEntry?.localID, entry.localID, "the brew stays on the bag")
        XCTAssertEqual(brew.syncState, .synced, "the brew itself does not change")
        XCTAssertEqual(try store.shelfEntries().map(\.localID), [entry.localID], "the same bag, no second one")
        XCTAssertEqual(try queue(store), ["change_bean shelf_entry"])
        XCTAssertEqual(try entry.apiInput().beanId, otherBeanID)
        // The personal statistics follow: the brew's coffee is the bag's.
        XCTAssertEqual(StatisticsBrew.values(of: [brew]).first?.bean?.id, other.localID)
    }

    /// "Scan or describe another coffee" (M2-T152, ADR 0064 point 11): the flow's Save puts the same bag on the new
    /// coffee with its own dates, and adds no bag; the old way (add a bag, remove the old one) is gone.
    func testTheScanFlowPutsTheSameBagOnTheNewCoffee() throws {
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        try addBrew(to: entry, in: store)
        let purchase = entry.purchaseDate
        let roast = entry.roastDate
        let now = try today()
        let flow = ShelfEntryEditorModel(mode: .add(try pickedBean(otherBeanID)), store: store, replacing: entry.localID, now: { now }, calendar: try calendar())
        XCTAssertEqual(flow.draft.purchaseDate, purchase, "the bag's own dates, not today")
        XCTAssertEqual(flow.draft.roastDate, roast)
        XCTAssertFalse(flow.needsName, "a bag put on another coffee is not asked for a name")
        XCTAssertTrue(flow.canSave)

        XCTAssertEqual(flow.save(), entry.localID)

        XCTAssertEqual(try store.shelfEntries().map(\.localID), [entry.localID])
        XCTAssertEqual(entry.bean?.serverID, otherBeanID)
        XCTAssertEqual(entry.purchaseDate, purchase)
        XCTAssertEqual(entry.liveBrewCount, 1)
        XCTAssertEqual(try queue(store), ["change_bean shelf_entry"])
        XCTAssertFalse(flow.canSave, "saved once")
    }

    func testTheScanFlowForABagThatIsGoneSavesNothing() throws {
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        let flow = ShelfEntryEditorModel(mode: .add(try pickedBean(otherBeanID)), store: store, replacing: entry.localID)
        try store.markDeleted(entry)

        XCTAssertNil(flow.save())

        XCTAssertEqual(flow.failure, .notFound)
        XCTAssertNil(try store.bean(serverID: otherBeanID), "the catalogue bean it would have cached is not kept")
        XCTAssertEqual(try queue(store), ["delete shelf_entry"])
        XCTAssertNil(ShelfEntryEditorModel(mode: .add(try pickedBean(otherBeanID)), store: store, replacing: UUID()).save(), "an unknown bag")
    }

    func testARemovalIsRefusedIfABrewWasAddedMeanwhile() throws {
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        let model = try editor(.edit(entry.localID), store)
        XCTAssertTrue(model.canDelete)

        try addBrew(to: entry, in: store)

        XCTAssertFalse(model.delete())
        XCTAssertEqual(model.failure, .hasBrews)
        XCTAssertEqual(model.brewCount, 1)
        XCTAssertEqual(try store.shelfEntries().map(\.localID), [entry.localID])
    }

    func testABrewRemovedOnTheDeviceDoesNotCount() throws {
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        let brew = try addBrew(to: entry, in: store)
        try store.markDeleted(brew)
        XCTAssertEqual(brew.syncState, .pendingDelete)

        let model = try editor(.edit(entry.localID), store)

        XCTAssertEqual(model.brewCount, 0)
        XCTAssertNil(model.lockReason)
        XCTAssertTrue(model.canChangeBean)
        XCTAssertTrue(model.canDelete)
    }

    func testRefreshReadsANewBrewCount() throws {
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        let model = try editor(.edit(entry.localID), store)
        XCTAssertTrue(model.canDelete)
        try addBrew(to: entry, in: store)
        model.refresh()
        XCTAssertEqual(model.brewCount, 1)
        XCTAssertFalse(model.canDelete)
        XCTAssertTrue(model.canChangeBean)
    }

    func testTheAveragesCoverOnlyTheRatedBrewsOfThisEntryAndFollowARefresh() throws {
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        let sameBean = try XCTUnwrap(entry.bean)
        let otherEntry = StoredShelfEntry(try StoreFixtures.shelfEntryInput(), serverID: "01JD00000000000000000SHEF2")
        try store.addShelfEntry(otherEntry, bean: sameBean, syncState: .synced)
        let model = try editor(.edit(entry.localID), store)
        XCTAssertTrue(model.averages.isEmpty, "no brews: the empty state")

        try addBrew(to: entry, in: store)
        let unrated = try StoredBrew(try StoreFixtures.brewInput(rated: false), serverID: "01JD00000000000000000BREW2")
        try store.addBrew(unrated, shelfEntry: entry, syncState: .synced)
        let elsewhere = try StoredBrew(try StoreFixtures.brewInput(), serverID: "01JD00000000000000000BREW3")
        try store.addBrew(elsewhere, shelfEntry: otherEntry, syncState: .synced)
        model.refresh()

        XCTAssertEqual(model.averages.ratedBrews, 1, "the unrated brew and the other bag's brew do not count")
        XCTAssertTrue(model.averages.isSingleBrew)
        XCTAssertEqual(model.averages.rows.map(\.criterion), Vocabulary.Criterion.allCases)
        let firstScore = RatingValues(try StoreFixtures.rating()).score(for: try StoreFixtures.first(Vocabulary.Criterion.self))
        XCTAssertEqual(model.averages.rows.first?.mean, firstScore, "the one rated brew's own score")
    }

    // MARK: - Editing and removing without brews

    func testChangingTheBeanAndTheValuesQueuesOneUpdate() throws {
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        let other = StoredBean(try pickedBean(otherBeanID))
        try store.addBean(other, syncState: .synced)
        let model = try editor(.edit(entry.localID), store)
        XCTAssertFalse(model.canSave, "a stored bag has no Save")
        XCTAssertEqual(Set(model.beanChoices().map(\.id)), Set([entry.bean?.localID, other.localID].compactMap { $0 }))

        // Each change is written as it is made (M2-T168); the second rides on the first's queued operation.
        model.chooseBean(ShelfBeanChoice(id: other.localID, summary: ShelfBeanSummary(other)))
        XCTAssertEqual(entry.bean?.localID, other.localID)
        model.setHasRoastDate(false)
        XCTAssertNil(model.save(), "nothing to save")

        XCTAssertEqual(entry.bean?.localID, other.localID)
        XCTAssertNil(entry.roastDate)
        XCTAssertEqual(entry.syncState, .pendingUpdate)
        XCTAssertEqual(try entry.apiInput(), model.draft.input(beanID: otherBeanID))
        XCTAssertEqual(try queue(store), ["change_bean shelf_entry"])
    }

    func testRemovingAnEntryWithoutBrewsHidesItAndQueuesTheDelete() throws {
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        let model = try editor(.edit(entry.localID), store)

        XCTAssertTrue(model.delete())

        XCTAssertEqual(entry.syncState, .pendingDelete)
        XCTAssertTrue(try store.shelfEntries().isEmpty)
        XCTAssertEqual(try queue(store), ["delete shelf_entry"])
    }

    func testAnEntryThatIsGoneCannotBeEdited() throws {
        let store = try AccountStore.inMemory()
        let model = try editor(.edit(UUID()), store)
        XCTAssertEqual(model.failure, .notFound)
        XCTAssertFalse(model.canSave)
        XCTAssertFalse(model.canChangeBean)
        XCTAssertFalse(model.canDelete)
        XCTAssertNil(model.save())
    }

    // MARK: - A removed bag animates (M2-T112)

    func testTheListAnimatesARemovedBagAndNothingElse() throws {
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        let model = ShelfModel(store: store)
        model.reload()
        XCTAssertFalse(model.removals.removedLast, "the first load is not a removal")
        model.reload()
        XCTAssertFalse(model.removals.removedLast, "a reload with nothing new does not animate")

        let editor = try editor(.edit(entry.localID), store)
        XCTAssertTrue(editor.delete())
        model.reload()
        XCTAssertTrue(model.removals.removedLast, "a removed bag animates the cards below moving up")
        XCTAssertTrue(model.rows.isEmpty)
        model.reload()
        XCTAssertFalse(model.removals.removedLast)
    }

    // MARK: - The list

    func testRowsShowTheBeanTheRoastDateDaysSinceRoastAndTheBrewCount() throws {
        let store = try AccountStore.inMemory()
        let named = try StoreFixtures.syncedShelfEntry(in: store, roastDate: "2026-11-18")
        try addBrew(to: named, in: store)
        let picked = StoredBean(try pickedBean(otherBeanID))
        try store.addBean(picked, syncState: .synced)
        let unroasted = StoredShelfEntry(API.ShelfEntryInput(
            vocabularyVersion: Vocabulary.version,
            beanId: otherBeanID,
            purchaseDate: try StoreFixtures.day("2026-11-24")
        ))
        try store.addShelfEntry(unroasted, bean: picked)
        let now = try today()
        let model = ShelfModel(store: store, now: { now }, calendar: try calendar())

        model.reload()

        XCTAssertFalse(model.loadFailed)
        // Latest purchase first.
        XCTAssertEqual(model.rows.map(\.id), [unroasted.localID, named.localID])
        let first = try XCTUnwrap(model.rows.first)
        XCTAssertNil(first.bean.name)
        XCTAssertNil(first.bean.brand)
        XCTAssertFalse(first.bean.hasOpenFoodFactsText)
        XCTAssertEqual(first.bean.attributes.map(\.field), [.process])
        XCTAssertNil(first.roastDate)
        XCTAssertNil(first.daysSinceRoast)
        XCTAssertEqual(first.brewCount, 0)
        let second = try XCTUnwrap(model.rows.last)
        XCTAssertEqual(second.bean.name, "Bohne")
        XCTAssertEqual(second.bean.brand, "Röster")
        XCTAssertEqual(second.roastDate, try StoreFixtures.day("2026-11-18"))
        XCTAssertEqual(second.daysSinceRoast, 7)
        XCTAssertEqual(second.brewCount, 1)
        XCTAssertEqual(model.issueCount, 0)
    }

    func testRemovedEntriesAreHiddenAndFlaggedOnesCounted() throws {
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        let model = ShelfModel(store: store)
        model.reload()
        XCTAssertEqual(model.rows.count, 1)

        entry.syncIssue = .deleteRestored
        try store.save()
        model.reload()
        XCTAssertEqual(model.rows.first?.issue, .deleteRestored)
        XCTAssertEqual(model.issueCount, 1)

        try store.markDeleted(entry)
        model.reload()
        XCTAssertEqual(model.rows, [])
    }

    func testOpenFoodFactsTextThatIsOnlyWhiteSpaceFallsBackToTheAttributes() {
        let summary = ShelfBeanSummary(name: "  ", brand: "\n", attributes: [])
        XCTAssertNil(summary.name)
        XCTAssertNil(summary.brand)
        XCTAssertFalse(summary.hasOpenFoodFactsText)
    }

    func testEverySaveOfTheStorePostsItsNotification() throws {
        let store = try AccountStore.inMemory()
        let saved = expectation(forNotification: AccountStore.didSaveNotification, object: store)
        // One save for the bean, one for the entry.
        saved.expectedFulfillmentCount = 2
        saved.assertForOverFulfill = true
        _ = try StoreFixtures.syncedShelfEntry(in: store)
        wait(for: [saved], timeout: 1)
    }

    // MARK: - Review fixes

    private struct WriteFailed: Error {}

    func testAFailedAddRollsBackTheCachedBeanInsert() throws {
        let store = try AccountStore.inMemory()
        let now = try today()
        let failing = ShelfEntryEditorModel(
            mode: .add(try StoreFixtures.bean()),
            store: store,
            now: { now },
            calendar: try calendar(),
            addEntry: { _, _, _ in throw WriteFailed() }
        )

        XCTAssertNil(failing.save())

        XCTAssertEqual(failing.failure, .saveFailed)
        XCTAssertFalse(store.context.hasChanges, "the bean inserted for the entry was rolled back")
        XCTAssertTrue(try store.beans().isEmpty)
        XCTAssertTrue(try store.shelfEntries().isEmpty)
        XCTAssertEqual(try queue(store), [])

        // A later save of anything does not carry the half-made bean with it.
        let working = try editor(.add(try StoreFixtures.bean()), store)
        XCTAssertNotNil(working.save())
        XCTAssertEqual(try store.beans().count, 1)
        XCTAssertEqual(try queue(store), ["create shelf_entry"])
    }

    func testTodayStaysPickableAllDay() throws {
        let store = try AccountStore.inMemory()
        let calendar = try calendar()
        // 07:00 in Berlin: noon of today, which the picker holds, lies after now.
        let morning = try XCTUnwrap(ISO8601DateFormatter().date(from: "2026-11-25T06:00:00Z"))
        let model = ShelfEntryEditorModel(mode: .add(try StoreFixtures.bean()), store: store, now: { morning }, calendar: calendar)

        XCTAssertGreaterThanOrEqual(model.latestDate, model.purchaseDateValue)
        XCTAssertEqual(ShelfDates.day(of: model.latestDate, calendar: calendar), try StoreFixtures.day("2026-11-25"))
        let tomorrow = try XCTUnwrap(ShelfDates.date(of: try StoreFixtures.day("2026-11-26"), calendar: calendar))
        XCTAssertLessThan(model.latestDate, tomorrow)
        model.setHasRoastDate(true)
        XCTAssertGreaterThanOrEqual(model.latestDate, model.roastDateValue)
    }

    func testAfterItsOwnRemovalTheEditorDoesNotReportTheEntryAsGone() throws {
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        let model = try editor(.edit(entry.localID), store)

        XCTAssertTrue(model.delete())
        // The screen reads again on the store's save notification while it closes.
        model.refresh()

        XCTAssertTrue(model.didDelete)
        XCTAssertNil(model.failure)
    }

    // MARK: - Why a button is off (M2-T147)

    /// What VoiceOver reads as the value of a greyed-out button: that it is off, and the reason (put together
    /// by `L10n.buttonOffValue`; `BagScreenUITests` reads the value on the screen).
    func testTheTextsOfAnOffButtonSayThatItIsOffAndWhy() throws {
        let app = Bundle(for: AccountStore.self)
        for (language, off, word) in [("en", "Not available. %@", "Brews are logged"), ("de", "Nicht verfügbar. %@", "Brews")] {
            let path = try XCTUnwrap(app.path(forResource: language, ofType: "lproj"))
            let bundle = try XCTUnwrap(Bundle(path: path))
            XCTAssertEqual(bundle.localizedString(forKey: "button.off.value %@", value: "?", table: nil), off, language)
            let reason = bundle.localizedString(forKey: "shelf.entry.locked_reason", value: "?", table: nil)
            XCTAssertTrue(reason.contains(word), "\(language): \(reason)")
        }
    }
}
