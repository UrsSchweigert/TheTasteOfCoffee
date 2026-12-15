import XCTest
@testable import Cupmark

/// "Your usual notes" on the rating screen (M14-T16): which chips are offered from the person's own ratings (ties,
/// fewer than eight, none before three rated brews), that a chip toggles its note within the limit of five, and that
/// nothing is stored or queued for the chips. The notes are the vocabulary's own, never a list typed here.
@MainActor
final class UsualNotesTests: XCTestCase {
    private let all = Vocabulary.FlavourNote.allCases

    private func rating(_ notes: [Vocabulary.FlavourNote]) -> RatingValues {
        var scores: [String: Double] = [:]
        for criterion in Vocabulary.Criterion.allCases {
            scores[criterion.rawValue] = RatingDraft.scale.maximum
        }
        return RatingValues(scores: scores, flavourNotes: notes.isEmpty ? nil : notes.map(\.rawValue), buyAgain: nil)
    }

    /// A store with one bag and a rated brew for each list of notes, and one unrated brew, which is returned.
    private func store(ratedWith history: [[Vocabulary.FlavourNote]]) throws -> (store: AccountStore, unrated: StoredBrew) {
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        for (index, notes) in history.enumerated() {
            var brew = try StoredBrew(try StoreFixtures.brewInput(brewedAt: "2026-11-\(10 + index)T08:00:00.000Z", rated: false))
            try store.addBrew(&brew, shelfEntry: entry)
            try store.rateBrew(brew, rating: rating(notes))
        }
        var unrated = try StoredBrew(try StoreFixtures.brewInput(brewedAt: "2026-11-29T08:00:00.000Z", rated: false))
        try store.addBrew(&unrated, shelfEntry: entry)
        return (store, unrated)
    }

    func testTheRowIsAbsentBeforeThreeRatedBrews() {
        XCTAssertEqual(UsualNotes.notes(of: []), [])
        XCTAssertEqual(UsualNotes.notes(of: [rating([all[0]]), rating([all[0]])]), [], "two rated brews are not enough")
        XCTAssertEqual(UsualNotes.notes(of: [rating([all[0]]), rating([all[0]]), rating([])]), [all[0]], "three are")
    }

    func testThreeRatedBrewsWithoutANoteGiveNoRow() {
        XCTAssertEqual(UsualNotes.notes(of: [rating([]), rating([]), rating([])]), [])
    }

    func testTheMostPickedNoteIsFirstAndEqualCountsKeepTheVocabularyOrder() {
        let ratings = [
            rating([all[4], all[2], all[0]]),
            rating([all[4], all[2]]),
            rating([all[4], all[0], all[1]]),
        ]
        // Note 4 three times; notes 0 and 2 twice each, in the vocabulary's order; note 1 once.
        XCTAssertEqual(UsualNotes.notes(of: ratings), [all[4], all[0], all[2], all[1]])
    }

    func testFewerThanEightNotesGiveFewerChips() {
        let ratings = [rating([all[3]]), rating([all[3], all[5]]), rating([all[3]])]
        XCTAssertEqual(UsualNotes.notes(of: ratings), [all[3], all[5]])
    }

    func testAtMostEightChipsAreOffered() throws {
        try XCTSkipIf(all.count < 12, "the vocabulary has too few notes for this test")
        let ratings = [
            rating(Array(all[0..<5])),
            rating(Array(all[5..<10])),
            rating(Array(all[10..<12]) + [all[0]]),
        ]
        let notes = UsualNotes.notes(of: ratings)
        XCTAssertEqual(notes.count, UsualNotes.maximum)
        XCTAssertEqual(notes.first, all[0], "picked twice")
        XCTAssertEqual(Array(notes.dropFirst()), Array(all[1..<8]), "the others once each, in the vocabulary's order")
    }

    func testTheStatisticsStillShowTheirFirstFive() throws {
        try XCTSkipIf(all.count < 7, "the vocabulary has too few notes for this test")
        let ratings = [rating(Array(all[0..<5])), rating(Array(all[2..<7])), rating([all[6]])]
        let ranked = PersonalStatistics.rankedFlavourNotes(of: ratings)
        XCTAssertEqual(ranked.count, 7)
        XCTAssertEqual(PersonalStatistics.topFlavourNotes(of: ratings), Array(ranked.prefix(StatisticsRules.topFlavourNoteCount)))
    }

    func testTheRatingScreenOffersTheNotesOfTheOtherRatedBrews() throws {
        let (store, unrated) = try store(ratedWith: [[all[1], all[2]], [all[2]], [all[2], all[3]]])
        let model = RatingFormModel(brew: unrated.localID, store: store)
        XCTAssertEqual(model.usualNotes, [all[2], all[1], all[3]])
        // With two rated brews there is no row.
        let (few, other) = try self.store(ratedWith: [[all[1]], [all[1]]])
        XCTAssertEqual(RatingFormModel(brew: other.localID, store: few).usualNotes, [])
    }

    func testTheBrewBeingRatedDoesNotCount() throws {
        let (store, _) = try store(ratedWith: [[all[1]], [all[1]], [all[2]]])
        let brews = try store.brewsNewestFirst().filter { brew in brew.rating != nil }
        let rated = try XCTUnwrap(brews.first)
        // Rating one of the three again: only two others are rated, so no row.
        XCTAssertEqual(RatingFormModel(brew: rated.localID, store: store).usualNotes, [])
    }

    func testAChipTogglesItsNoteWithinTheLimitOfFive() throws {
        try XCTSkipIf(all.count < 7, "the vocabulary has too few notes for this test")
        let history = [Array(all[0..<5]), Array(all[1..<6]), Array(all[2..<7])]
        let (store, unrated) = try store(ratedWith: history)
        let model = RatingFormModel(brew: unrated.localID, store: store)
        XCTAssertEqual(model.usualNotes.count, 7)
        let before = try store.outboxOperations().count

        for note in model.usualNotes.prefix(RatingDraft.maxFlavourNotes) {
            XCTAssertTrue(model.draft.canToggle(note))
            model.toggle(note)
        }
        XCTAssertEqual(model.draft.flavourNotes, Array(model.usualNotes.prefix(RatingDraft.maxFlavourNotes)), "five taps, five notes, in the order tapped")

        // The limit of five: a sixth chip does nothing and is shown disabled.
        let sixth = model.usualNotes[RatingDraft.maxFlavourNotes]
        XCTAssertFalse(model.draft.canToggle(sixth))
        model.toggle(sixth)
        XCTAssertFalse(model.draft.isPicked(sixth))
        XCTAssertEqual(model.draft.flavourNotes.count, RatingDraft.maxFlavourNotes)

        // A picked chip toggles off, and then another can be picked.
        let first = model.usualNotes[0]
        model.toggle(first)
        XCTAssertFalse(model.draft.isPicked(first))
        XCTAssertTrue(model.draft.canToggle(sixth))
        model.toggle(sixth)
        XCTAssertTrue(model.draft.isPicked(sixth))

        // Nothing is stored or queued by the chips: the notes are in the draft until Save.
        XCTAssertEqual(try store.outboxOperations().count, before)
        XCTAssertNil(unrated.rating)
    }
}
