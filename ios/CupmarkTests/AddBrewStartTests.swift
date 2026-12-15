import SwiftData
import XCTest
@testable import Cupmark

/// What the home screen's Add Brew starts from (M14-T2, ADR 0074 a): the last brew of the target bag when it has a
/// brew of its own, else the blank form. "Repeat Last Brew" keeps its own rule (ADR 0028: the bag's newest brew, else
/// the newest brew on the device). Vocabulary values come from the generated enums and the fixtures.
@MainActor
final class AddBrewStartTests: XCTestCase {
    private static let otherShelfEntryID = "01JD00000000000000000SHEF2"

    private func now() throws -> Date {
        try StoreFixtures.timestamp("2026-11-26T07:15:00.250Z").date
    }

    /// A second synced bag of the same bean.
    private func otherEntry(like entry: StoredShelfEntry, in store: AccountStore) throws -> StoredShelfEntry {
        let bean = try XCTUnwrap(entry.bean)
        var other = StoredShelfEntry(try StoreFixtures.shelfEntryInput(), serverID: AddBrewStartTests.otherShelfEntryID)
        try store.addShelfEntry(&other, bean: bean, syncState: .synced)
        return other
    }

    @discardableResult
    private func brew(on entry: StoredShelfEntry, at brewedAt: String, doseDg: Int, in store: AccountStore) throws -> StoredBrew {
        var values = try StoreFixtures.brewInput(brewedAt: brewedAt, rated: true)
        values.parameters.doseDg = doseDg
        var brew = try StoredBrew(values)
        try store.addBrew(&brew, shelfEntry: entry)
        return brew
    }

    private func flow(_ entry: StoredShelfEntry, _ store: AccountStore, haptics: any Haptics = HapticsSpy()) throws -> BrewFlowModel {
        let now = try now()
        return BrewFlowModel(
            route: BrewRoute(shelfEntryLocalID: entry.localID, start: store.addBrewStart(forBag: entry.localID)),
            store: store,
            now: { now },
            calendar: try StoreFixtures.calendar("Europe/Berlin"),
            haptics: haptics
        )
    }

    // MARK: - The choice, pure

    func testTheChoiceIsTheLastBrewOnlyForACurrentBagWithABrewOfItsOwn() {
        XCTAssertEqual(BrewStart.forAddBrew(bagHasOwnBrew: true, bagIsFinished: false), .ownLastBrew)
        XCTAssertEqual(BrewStart.forAddBrew(bagHasOwnBrew: false, bagIsFinished: false), .blank)
        XCTAssertEqual(BrewStart.forAddBrew(bagHasOwnBrew: true, bagIsFinished: true), .blank)
        XCTAssertEqual(BrewStart.forAddBrew(bagHasOwnBrew: false, bagIsFinished: true), .blank)
    }

    // MARK: - The choice, from the store

    func testABagWithoutABrewStartsBlank() throws {
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        XCTAssertEqual(store.addBrewStart(forBag: entry.localID), .blank)

        let flow = try flow(entry, store)
        XCTAssertEqual(flow.form.startedFrom, .blank)
        XCTAssertNil(flow.form.copiedBrewID)
        XCTAssertNil(flow.form.failure)
        XCTAssertNil(flow.form.draft.method, "nothing is preselected on the first brew of a bag")
        XCTAssertNil(flow.form.draft.value(of: .dose))
    }

    func testABagWithOneBrewStartsFromIt() throws {
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        let earlier = try brew(on: entry, at: "2026-11-25T08:30:00.123Z", doseDg: 185, in: store)
        XCTAssertEqual(store.addBrewStart(forBag: entry.localID), .ownLastBrew)

        let flow = try flow(entry, store)
        XCTAssertEqual(flow.form.startedFrom, .lastBrew, "the form says what it was copied from")
        XCTAssertEqual(flow.form.copiedBrewID, earlier.localID)
        XCTAssertEqual(flow.form.draft, BrewDraft(earlier), "every parameter the repeat copies, the brew time included")
        XCTAssertEqual(flow.form.draft.value(of: .dose), 18.5)
        XCTAssertTrue(flow.form.canSave, "Save needs no further input")
        XCTAssertFalse(flow.form.timer.isRunning, "the timer is ready, not running")
    }

    func testTheNewestBrewOfTheBagIsTheOneCopied() throws {
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        try brew(on: entry, at: "2026-11-24T08:30:00.123Z", doseDg: 150, in: store)
        let newest = try brew(on: entry, at: "2026-11-25T08:30:00.123Z", doseDg: 190, in: store)
        let flow = try flow(entry, store)
        XCTAssertEqual(flow.form.copiedBrewID, newest.localID)
        XCTAssertEqual(flow.form.draft.value(of: .dose), 19)
    }

    func testBrewsOnAnotherBagOnlyStartBlankAndRepeatLastBrewKeepsItsFallback() throws {
        let store = try AccountStore.inMemory()
        let first = try StoreFixtures.syncedShelfEntry(in: store)
        let other = try otherEntry(like: first, in: store)
        let elsewhere = try brew(on: first, at: "2026-11-25T08:30:00.123Z", doseDg: 185, in: store)

        // Add Brew on the bag without a brew: blank, with none of the other bag's numbers.
        XCTAssertEqual(store.addBrewStart(forBag: other.localID), .blank)
        let flow = try flow(other, store)
        XCTAssertEqual(flow.form.startedFrom, .blank)
        XCTAssertNil(flow.form.copiedBrewID)
        XCTAssertNil(flow.form.draft.value(of: .dose), "another bag's dose is not copied")
        // The bag that has the brew still repeats it.
        XCTAssertEqual(store.addBrewStart(forBag: first.localID), .ownLastBrew)

        // "Repeat Last Brew" on the bag screen and the shelf swipe is asked for by name: the newest brew on the
        // device, as before (ADR 0028).
        XCTAssertEqual(try store.lastBrewToRepeat(for: other)?.localID, elsewhere.localID)
        let now = try now()
        let repeatFlow = BrewFlowModel(
            route: BrewRoute(shelfEntryLocalID: other.localID, start: .lastBrew),
            store: store,
            now: { now },
            calendar: try StoreFixtures.calendar("Europe/Berlin"),
            haptics: HapticsSpy()
        )
        XCTAssertEqual(repeatFlow.form.startedFrom, .lastBrew)
        XCTAssertEqual(repeatFlow.form.copiedBrewID, elsewhere.localID)
    }

    /// The race between the choice and the form: the bag's only brew goes (a delete, a sync) after Add Brew decided
    /// to copy it. The form is blank, without a failure note, and never takes another bag's brew.
    func testAnOwnBrewThatIsGoneWhenTheFormOpensGivesABlankFormNotAnotherBagsBrew() throws {
        let store = try AccountStore.inMemory()
        let first = try StoreFixtures.syncedShelfEntry(in: store)
        let other = try otherEntry(like: first, in: store)
        try brew(on: first, at: "2026-11-24T08:30:00.123Z", doseDg: 185, in: store)
        let own = try brew(on: other, at: "2026-11-25T08:30:00.123Z", doseDg: 150, in: store)

        // The choice is made while the bag has its brew.
        let route = BrewRoute(shelfEntryLocalID: other.localID, start: store.addBrewStart(forBag: other.localID))
        XCTAssertEqual(route.start, .ownLastBrew)
        // The brew goes before the form opens.
        try store.markDeleted(own)

        let now = try now()
        let flow = BrewFlowModel(
            route: route,
            store: store,
            now: { now },
            calendar: try StoreFixtures.calendar("Europe/Berlin"),
            haptics: HapticsSpy()
        )
        XCTAssertEqual(flow.form.startedFrom, .blank)
        XCTAssertNil(flow.form.copiedBrewID, "the other bag's brew is not copied")
        XCTAssertNil(flow.form.draft.value(of: .dose), "none of the other bag's numbers")
        XCTAssertNil(flow.form.failure, "a blank form is the answer, not an error")
    }

    func testAFinishedBagStartsBlank() throws {
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        try brew(on: entry, at: "2026-11-25T08:30:00.123Z", doseDg: 185, in: store)
        try store.writeAndSave {
            try store.sameItem(entry).finished = true
        }
        XCTAssertEqual(store.addBrewStart(forBag: entry.localID), .blank)
    }

    func testABagThatIsGoneStartsBlank() throws {
        let store = try AccountStore.inMemory()
        XCTAssertEqual(store.addBrewStart(forBag: UUID()), .blank)
    }

    func testABrewThatIsBeingRemovedDoesNotCount() throws {
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        let only = try brew(on: entry, at: "2026-11-25T08:30:00.123Z", doseDg: 185, in: store)
        try store.markDeleted(only)
        XCTAssertEqual(store.addBrewStart(forBag: entry.localID), .blank)
    }

    // MARK: - The repeat in four taps: Add Brew, Save, last rating, Save

    func testAddBrewThenSaveStoresTheEarlierNumbersAndOffersTheLastRating() throws {
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        let earlier = try brew(on: entry, at: "2026-11-25T08:30:00.123Z", doseDg: 185, in: store)

        // Tap 1: Add Brew. Tap 2: Save.
        let flow = try flow(entry, store)
        let savedID = try XCTUnwrap(flow.save())
        XCTAssertEqual(flow.phase, .rating(brewLocalID: savedID))
        let saved = try XCTUnwrap(try store.brew(localID: savedID))
        XCTAssertNotEqual(saved.localID, earlier.localID)
        XCTAssertEqual(BrewDraft(saved), BrewDraft(earlier), "the stored brew has the earlier numbers")
        XCTAssertEqual(saved.shelfEntry?.localID, entry.localID)
        XCTAssertNil(saved.rating, "the rating is not copied")

        // Tap 3: start from the last rating. Tap 4: Save.
        let rating = RatingFormModel(brew: savedID, store: store, repeatedFrom: flow.form.copiedBrewID, haptics: HapticsSpy())
        XCTAssertTrue(rating.offersLastRating)
        XCTAssertFalse(rating.canSave)
        rating.useLastRating()
        XCTAssertTrue(rating.canSave)
        XCTAssertTrue(rating.save())
        XCTAssertEqual(try store.brew(localID: savedID)?.rating, earlier.rating)
    }
}
