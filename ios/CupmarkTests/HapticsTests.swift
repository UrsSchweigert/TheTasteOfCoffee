import XCTest
@testable import Cupmark

/// Haptics on the moments that matter (M14-T7): a light tick when a rating bean is set, success when a brew or a
/// rating is saved, a tick when the brew timer starts and stops, the carousel's tick when a bag is made primary; and
/// nothing on a failed or empty save. The models play through `Haptics`; here the spy records.
@MainActor
final class HapticsTests: XCTestCase {
    private struct WriteFailed: Error {}

    private final class ManualClock {
        private let origin = ContinuousClock.now
        private var offset = Duration.zero

        var now: ContinuousClock.Instant {
            origin.advanced(by: offset)
        }

        func advance(by duration: Duration) {
            offset += duration
        }
    }

    private func now() throws -> Date {
        try StoreFixtures.timestamp("2026-11-26T07:15:00.250Z").date
    }

    private func form(
        _ entry: StoredShelfEntry,
        _ store: AccountStore,
        haptics: HapticsSpy,
        clock: ManualClock = ManualClock(),
        failing: Bool = false
    ) throws -> BrewFormModel {
        let now = try now()
        return BrewFormModel(
            shelfEntry: entry.localID,
            store: store,
            now: { now },
            calendar: try StoreFixtures.calendar("Europe/Berlin"),
            timer: BrewTimerModel(now: { clock.now }, announce: { _ in }),
            haptics: haptics,
            addBrew: { store, brew, entry, stageMore in
                if failing {
                    throw WriteFailed()
                }
                try store.addBrew(shelfEntry: entry, { brew }, then: stageMore)
            }
        )
    }

    private func unratedBrew(in store: AccountStore) throws -> StoredBrew {
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        var brew = try StoredBrew(try StoreFixtures.brewInput(rated: false))
        try store.addBrew(&brew, shelfEntry: entry)
        return brew
    }

    // MARK: - The helper

    func testTheSpyRecordsInOrderAndTheSystemHapticsPlayWithoutAStore() {
        let spy = HapticsSpy()
        XCTAssertEqual(spy.played, [])
        spy.play(.timerStarted)
        spy.play(.brewSaved)
        XCTAssertEqual(spy.played, [.timerStarted, .brewSaved])
        // The real implementation only calls the system's feedback generators: nothing to assert but that every
        // moment is handled (the simulator has no Taptic Engine and stays silent).
        let system: any Haptics = SystemHaptics()
        for moment in [HapticMoment.ratingBeanSet, .brewSaved, .ratingSaved, .timerStarted, .timerStopped, .bagMadePrimary] {
            system.play(moment)
        }
    }

    // MARK: - Saving a brew

    func testASavedBrewPlaysSuccessOnce() throws {
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        let spy = HapticsSpy()
        let model = try form(entry, store, haptics: spy)
        model.draft.method = try StoreFixtures.first(Vocabulary.Method.self)
        XCTAssertNotNil(model.save())
        XCTAssertEqual(spy.played, [.brewSaved])
        // A second Save writes nothing more and plays nothing more.
        XCTAssertNil(model.save())
        XCTAssertEqual(spy.played, [.brewSaved])
    }

    func testAnEmptyOrFailedBrewSavePlaysNothing() throws {
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)

        // Empty: no method picked, nothing can be saved.
        let empty = HapticsSpy()
        let blank = try form(entry, store, haptics: empty)
        XCTAssertNil(blank.save())
        XCTAssertEqual(empty.played, [])

        // Failed: the store's write throws.
        let failed = HapticsSpy()
        let failing = try form(entry, store, haptics: failed, failing: true)
        failing.draft.method = try StoreFixtures.first(Vocabulary.Method.self)
        XCTAssertNil(failing.save())
        XCTAssertEqual(failing.failure, .saveFailed)
        XCTAssertEqual(failed.played, [])

        // The bag is gone.
        let gone = HapticsSpy()
        let missing = BrewFormModel(shelfEntry: UUID(), store: store, haptics: gone)
        XCTAssertNil(missing.save())
        XCTAssertEqual(gone.played, [])
    }

    // MARK: - The brew timer

    func testTheTimerTicksWhenItStartsAndWhenItStops() throws {
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        let spy = HapticsSpy()
        let clock = ManualClock()
        let model = try form(entry, store, haptics: spy, clock: clock)
        model.draft.method = try XCTUnwrap(Vocabulary.Method.allCases.first { method in method.allows(.brewTimeS) })

        model.startTimer()
        XCTAssertEqual(spy.played, [.timerStarted])
        // Already running: no second tick.
        model.startTimer()
        XCTAssertEqual(spy.played, [.timerStarted])

        clock.advance(by: .seconds(30))
        model.stopTimer()
        XCTAssertEqual(spy.played, [.timerStarted, .timerStopped])
        XCTAssertNotNil(model.draft.brewTimeS)
        // Not running: no tick.
        model.stopTimer()
        XCTAssertEqual(spy.played, [.timerStarted, .timerStopped])
        // A reset is not one of the moments.
        model.resetTimer()
        XCTAssertEqual(spy.played, [.timerStarted, .timerStopped])
    }

    func testASaveThatStopsTheRunningTimerPlaysOnlySuccess() throws {
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        let spy = HapticsSpy()
        let clock = ManualClock()
        let model = try form(entry, store, haptics: spy, clock: clock)
        model.draft.method = try XCTUnwrap(Vocabulary.Method.allCases.first { method in method.allows(.brewTimeS) })
        model.startTimer()
        clock.advance(by: .seconds(45))
        let saved = try XCTUnwrap(model.save())
        XCTAssertEqual(spy.played, [.timerStarted, .brewSaved], "one haptic for the save, not a tick and a success")
        XCTAssertNotNil(try store.brew(localID: saved)?.brewTimeS, "the timer's time is kept")
    }

    // MARK: - The rating

    func testSettingABeanTicksOncePerChangeOfTheScore() throws {
        let store = try AccountStore.inMemory()
        let brew = try unratedBrew(in: store)
        let spy = HapticsSpy()
        let model = RatingFormModel(brew: brew.localID, store: store, haptics: spy)
        let criterion = try XCTUnwrap(Vocabulary.Criterion.allCases.first)
        let scale = RatingDraft.scale

        model.setScore(scale.minimum, for: criterion)
        XCTAssertEqual(spy.played, [.ratingBeanSet])
        // A drag that stays on the same bean reports the same value again: no tick.
        model.setScore(scale.minimum, for: criterion)
        XCTAssertEqual(spy.played, [.ratingBeanSet])
        model.setScore(scale.minimum + scale.multipleOf, for: criterion)
        XCTAssertEqual(spy.played, [.ratingBeanSet, .ratingBeanSet])
    }

    func testASavedRatingPlaysSuccessAndAnUnchangedOneNothing() throws {
        let store = try AccountStore.inMemory()
        let brew = try unratedBrew(in: store)
        let spy = HapticsSpy()
        let model = RatingFormModel(brew: brew.localID, store: store, haptics: spy)
        for criterion in Vocabulary.Criterion.allCases {
            model.setScore(RatingDraft.scale.maximum, for: criterion)
        }
        let ticks = Array(repeating: HapticMoment.ratingBeanSet, count: Vocabulary.Criterion.allCases.count)
        XCTAssertEqual(spy.played, ticks)
        XCTAssertTrue(model.save())
        XCTAssertEqual(spy.played, ticks + [.ratingSaved])

        // Save again with nothing changed: no write, so nothing is felt.
        XCTAssertTrue(model.save())
        XCTAssertEqual(spy.played, ticks + [.ratingSaved])

        // The same rating opened again and saved unchanged: nothing was saved, nothing plays.
        let again = HapticsSpy()
        let reopened = RatingFormModel(brew: brew.localID, store: store, haptics: again)
        XCTAssertTrue(reopened.save())
        XCTAssertEqual(again.played, [])
    }

    func testAnIncompleteOrFailedRatingSavePlaysNothing() throws {
        let store = try AccountStore.inMemory()
        let brew = try unratedBrew(in: store)

        // Incomplete: no criterion has a score.
        let incomplete = HapticsSpy()
        let empty = RatingFormModel(brew: brew.localID, store: store, haptics: incomplete)
        XCTAssertFalse(empty.save())
        XCTAssertEqual(empty.failure, .incomplete)
        XCTAssertEqual(incomplete.played, [])

        // Failed: the store's write throws.
        let failed = HapticsSpy()
        let failing = RatingFormModel(brew: brew.localID, store: store, haptics: failed) { _, _, _ in
            throw WriteFailed()
        }
        for criterion in Vocabulary.Criterion.allCases {
            failing.setScore(RatingDraft.scale.maximum, for: criterion)
        }
        XCTAssertFalse(failing.save())
        XCTAssertEqual(failing.failure, .saveFailed)
        XCTAssertFalse(failed.played.contains(.ratingSaved))

        // The brew is gone.
        let gone = HapticsSpy()
        let missing = RatingFormModel(brew: UUID(), store: store, haptics: gone)
        XCTAssertFalse(missing.save())
        XCTAssertEqual(gone.played, [])
    }

    func testStartingFromTheLastRatingIsNoBeanTick() throws {
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        var earlier = try StoredBrew(try StoreFixtures.brewInput(brewedAt: "2026-11-24T08:30:00.123Z", rated: true))
        try store.addBrew(&earlier, shelfEntry: entry)
        var brew = try StoredBrew(try StoreFixtures.brewInput(rated: false))
        try store.addBrew(&brew, shelfEntry: entry)
        let spy = HapticsSpy()
        let model = RatingFormModel(brew: brew.localID, store: store, haptics: spy)
        XCTAssertTrue(model.offersLastRating)
        model.useLastRating()
        XCTAssertEqual(spy.played, [], "a pill was tapped, no bean was set")
        XCTAssertTrue(model.save())
        XCTAssertEqual(spy.played, [.ratingSaved])
    }

    // MARK: - The carousel's haptic uses the same helper

    func testMakingABagPrimaryTicksAndAFailedWriteDoesNot() {
        let ids = [UUID(), UUID(), UUID()]
        let spy = HapticsSpy()
        let model = HomeCarouselModel(bagIDs: ids, haptics: spy)
        XCTAssertFalse(model.makePrimary(ids[2]) { _ in false })
        XCTAssertEqual(spy.played, [], "nothing was written")
        XCTAssertTrue(model.makePrimary(ids[2]) { _ in true })
        XCTAssertEqual(spy.played, [.bagMadePrimary])
    }
}
