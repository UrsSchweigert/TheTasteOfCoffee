import XCTest
@testable import Cupmark

/// The rating in two layers (M14-T18, ADR 0080): with an earlier rating of the same bag the seven criteria besides
/// Overall are prefilled and folded, Overall is first and Save needs only it, all eight scores are stored, and an
/// edited row wins. Without one (the first rating of a bag), or when the offer comes from another bag, nothing is
/// folded or prefilled.
@MainActor
final class RatingFoldTests: XCTestCase {
    /// A store with a rated earlier brew of the bag and an unrated later one; the earlier rating is the fixture's.
    private func bagWithARating() throws -> (store: AccountStore, entry: StoredShelfEntry, brew: StoredBrew) {
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        let earlier = try StoredBrew(try StoreFixtures.brewInput(brewedAt: "2026-11-24T08:00:00.000Z", rated: true), serverID: StoreFixtures.brewID)
        try store.addBrew(earlier, shelfEntry: entry, syncState: .synced)
        let current = try StoredBrew(try StoreFixtures.brewInput(brewedAt: "2026-11-25T08:00:00.000Z", rated: false))
        try store.addBrew(current, shelfEntry: entry)
        return (store, entry, current)
    }

    private var others: [Vocabulary.Criterion] { Vocabulary.Criterion.allCases.filter { $0 != .overall } }

    func testTheSevenOthersAreFoldedAndPrefilledFromTheBagsLastRating() throws {
        let (store, _, brew) = try bagWithARating()
        let model = RatingFormModel(brew: brew.localID, store: store, layers: true)
        let last = try XCTUnwrap(model.lastRating)
        XCTAssertTrue(model.usesFold)
        XCTAssertTrue(model.showsFold)
        XCTAssertFalse(model.showsLastRatingPill, "the fold replaces the pill")
        XCTAssertEqual(model.shownCriteria, [.overall], "Overall first, alone behind the fold")
        for criterion in others {
            XCTAssertEqual(model.draft.score(for: criterion), last.score(for: criterion), "\(criterion)")
        }
        XCTAssertNil(model.draft.score(for: .overall), "Overall is never prefilled")
        XCTAssertEqual(model.draft.missingCriteria, [.overall])
        XCTAssertFalse(model.canSave)
        XCTAssertFalse(model.hasChanges, "the prefill is not a change the person made")
        XCTAssertNil(model.draft.values?.buyAgain)
        XCTAssertTrue(model.draft.flavourNotes.isEmpty, "notes are never prefilled")
    }

    func testOverallAloneEnablesSaveAndAllEightScoresAreStored() throws {
        let (store, _, brew) = try bagWithARating()
        let model = RatingFormModel(brew: brew.localID, store: store, layers: true)
        let last = try XCTUnwrap(model.lastRating)
        model.setScore(4, for: .overall)
        XCTAssertTrue(model.canSave)
        XCTAssertTrue(model.save())
        let stored = try XCTUnwrap(try store.brew(localID: brew.localID)?.rating)
        XCTAssertEqual(stored.scores.count, Vocabulary.Criterion.allCases.count, "all eight scores are stored")
        XCTAssertEqual(stored.score(for: .overall), 4)
        for criterion in others {
            XCTAssertEqual(stored.score(for: criterion), last.score(for: criterion), "\(criterion) equals the prefilled score")
        }
        XCTAssertNil(stored.buyAgain)
        XCTAssertNil(stored.flavourNotes)
        XCTAssertNil(stored.intensities)
    }

    func testAnEditedRowWinsOverThePrefill() throws {
        let (store, _, brew) = try bagWithARating()
        let model = RatingFormModel(brew: brew.localID, store: store, layers: true)
        let before = try XCTUnwrap(model.draft.score(for: .aroma))
        let edited = before == 5 ? 4.5 : 5
        model.openFold()
        XCTAssertFalse(model.showsFold)
        XCTAssertEqual(model.shownCriteria, [.overall] + others, "the usual rows with their values")
        model.setScore(edited, for: .aroma)
        model.setScore(3, for: .overall)
        XCTAssertTrue(model.save())
        let stored = try XCTUnwrap(try store.brew(localID: brew.localID)?.rating)
        XCTAssertEqual(stored.score(for: .aroma), edited)
        XCTAssertEqual(stored.score(for: .overall), 3)
    }

    func testTheFirstRatingOfABagKeepsAllEightRowsOpenAndEmpty() throws {
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        let first = try StoredBrew(try StoreFixtures.brewInput(brewedAt: "2026-11-25T08:00:00.000Z", rated: false))
        try store.addBrew(first, shelfEntry: entry)
        let model = RatingFormModel(brew: first.localID, store: store, layers: true)
        XCTAssertFalse(model.usesFold)
        XCTAssertFalse(model.showsFold)
        XCTAssertEqual(model.shownCriteria, Vocabulary.Criterion.allCases)
        XCTAssertEqual(model.draft.missingCriteria.count, Vocabulary.Criterion.allCases.count, "nothing is prefilled")
    }

    func testTheScreenAsksForTheFoldAndTheModelDoesNotByDefault() throws {
        let (store, _, brew) = try bagWithARating()
        let plain = RatingFormModel(brew: brew.localID, store: store)
        XCTAssertFalse(plain.usesFold, "a model made without `layers` behaves as before")
        XCTAssertTrue(plain.showsLastRatingPill)
        XCTAssertEqual(plain.shownCriteria, Vocabulary.Criterion.allCases)
    }

    func testARatedBrewOpensWithItsOwnScoresAndNoFold() throws {
        let (store, _, brew) = try bagWithARating()
        let first = RatingFormModel(brew: brew.localID, store: store, layers: true)
        first.setScore(4, for: .overall)
        XCTAssertTrue(first.save())
        let reopened = RatingFormModel(brew: brew.localID, store: store, layers: true)
        XCTAssertFalse(reopened.usesFold)
        XCTAssertEqual(reopened.shownCriteria, Vocabulary.Criterion.allCases)
        XCTAssertEqual(reopened.draft.score(for: .overall), 4)
    }

    func testAPartialLastRatingGivesNoFold() {
        let partial = RatingValues(scores: [Vocabulary.Criterion.overall.rawValue: 4])
        XCTAssertNil(RatingFormModel.prefilledOthers(from: partial))
    }

    // MARK: - M7-T138: Overall leads the first section while it has no score

    func testOverallLeadsOnARepeatRatingUntilItIsSet() throws {
        let (store, _, brew) = try bagWithARating()
        let model = RatingFormModel(brew: brew.localID, store: store, layers: true)
        XCTAssertTrue(model.overallLeads, "no Overall score yet")
        XCTAssertEqual(model.scoresSectionCriteria, [], "Overall is in the first section, the folded seven are behind the fold")
        model.setScore(4, for: .overall)
        XCTAssertFalse(model.overallLeads, "the layout returns to the one of ADR 0080")
        XCTAssertEqual(model.scoresSectionCriteria, [.overall])
        XCTAssertTrue(model.canSave, "Save still needs Overall and nothing more")
        XCTAssertEqual(model.draft.score(for: .overall), 4, "no stored value changed")
    }

    func testOverallLeadsOnAFirstRatingWithAllEightRowsOpen() throws {
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        let first = try StoredBrew(try StoreFixtures.brewInput(brewedAt: "2026-11-25T08:00:00.000Z", rated: false))
        try store.addBrew(first, shelfEntry: entry)
        let model = RatingFormModel(brew: first.localID, store: store, layers: true)
        XCTAssertTrue(model.overallLeads)
        XCTAssertEqual(model.scoresSectionCriteria, others, "the other seven stay in the scores section, in vocabulary order")
        XCTAssertFalse(model.shownCriteria.isEmpty)
        model.setScore(3, for: .overall)
        XCTAssertFalse(model.overallLeads)
        XCTAssertEqual(model.scoresSectionCriteria, Vocabulary.Criterion.allCases)
    }

    func testARatedBrewDoesNotPutOverallFirst() throws {
        let (store, _, brew) = try bagWithARating()
        let first = RatingFormModel(brew: brew.localID, store: store, layers: true)
        first.setScore(4, for: .overall)
        XCTAssertTrue(first.save())
        let reopened = RatingFormModel(brew: brew.localID, store: store, layers: true)
        XCTAssertFalse(reopened.overallLeads, "an earlier rating has its Overall, the usual layout")
        XCTAssertEqual(reopened.scoresSectionCriteria, Vocabulary.Criterion.allCases)
    }

    func testTheFoldTextsExistInBothLanguages() {
        let bundle = Bundle(for: AppBundleToken.self)
        for key in ["rating.fold", "rating.fold.hint"] {
            XCTAssertNotEqual(String(localized: String.LocalizationValue(key), bundle: bundle), key)
        }
    }
}
