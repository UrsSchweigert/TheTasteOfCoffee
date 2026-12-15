import XCTest
@testable import Cupmark

/// The rating screen's save, moved out of `RatingScreen` unchanged (M19-T71): what each recorded input saves and which
/// card follows.
@MainActor
final class RatingSaveOutcomeTests: XCTestCase {
    private var scale: VocabularyRange { RatingDraft.scale }

    private let card = RatingResult(overall: 4, comparison: .none, brewNumber: 1)

    func testTheOutcomeTable() {
        // saved, had changes, a card exists: the outcome
        let rows: [(Bool, Bool, Bool, RatingSaveOutcome)] = [
            (false, true, true, .stay),
            (false, false, false, .stay),
            (true, true, true, .show(card)),
            (true, true, false, .leave),
            (true, false, true, .leave),
            (true, false, false, .leave),
        ]
        for (saved, changed, hasCard, expected) in rows {
            let outcome = RatingSaveOutcome.after(saved: saved, hadChanges: changed, result: { hasCard ? card : nil })
            XCTAssertEqual(outcome, expected, "saved \(saved), changed \(changed), card \(hasCard)")
        }
    }

    func testTheCardIsOnlyAskedForAfterAWrittenRating() {
        var asked = 0
        _ = RatingSaveOutcome.after(saved: false, hadChanges: true, result: { asked += 1; return card })
        _ = RatingSaveOutcome.after(saved: true, hadChanges: false, result: { asked += 1; return card })
        XCTAssertEqual(asked, 0)
        _ = RatingSaveOutcome.after(saved: true, hadChanges: true, result: { asked += 1; return card })
        XCTAssertEqual(asked, 1)
    }

    /// Recorded inputs: the overall score of each brew of one bag, in the order they were rated. The result of the
    /// brew just saved: its score, its number among the bag's brews and how it compares with the bag's other brews.
    func testRatingResultsForARecordedSequenceOfBrews() throws {
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        let recorded: [(brewedAt: String, overall: Double, brewNumber: Int, comparison: RatingResult.Comparison)] = [
            ("2026-11-25T08:00:00.000Z", 4, 1, .none),
            ("2026-11-26T08:00:00.000Z", 3, 2, .below(1)),
            ("2026-11-27T08:00:00.000Z", 4.5, 3, .above(1)),
            ("2026-11-28T08:00:00.000Z", 3.5, 4, .below(0.3)),
        ]
        for input in recorded {
            var brew = try StoredBrew(try StoreFixtures.brewInput(brewedAt: input.brewedAt, rated: false))
            try store.addBrew(&brew, shelfEntry: entry)
            let model = RatingFormModel(brew: brew.localID, store: store)
            for criterion in Vocabulary.Criterion.allCases {
                model.setScore(criterion == .overall ? input.overall : scale.minimum, for: criterion)
            }
            let hadChanges = !model.wasRated || model.hasChanges
            XCTAssertTrue(hadChanges)
            let saved = model.save()
            let outcome = RatingSaveOutcome.after(saved: saved, hadChanges: hadChanges, result: { RatingResult.of(brew: brew.localID, store: store) })
            guard case .show(let result) = outcome else {
                return XCTFail("a written rating shows its card: \(input.brewedAt)")
            }
            XCTAssertEqual(result.overall, input.overall, input.brewedAt)
            XCTAssertEqual(result.brewNumber, input.brewNumber, input.brewedAt)
            XCTAssertEqual(result.comparison, input.comparison, input.brewedAt)
        }
    }

    func testSavingAnUnchangedRatingLeavesAtOnce() throws {
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        var brew = try StoredBrew(try StoreFixtures.brewInput(rated: true))
        try store.addBrew(&brew, shelfEntry: entry)
        let model = RatingFormModel(brew: brew.localID, store: store)
        let hadChanges = !model.wasRated || model.hasChanges
        XCTAssertFalse(hadChanges)
        let saved = model.save()
        XCTAssertEqual(RatingSaveOutcome.after(saved: saved, hadChanges: hadChanges, result: { RatingResult.of(brew: brew.localID, store: store) }), .leave)
    }
}
