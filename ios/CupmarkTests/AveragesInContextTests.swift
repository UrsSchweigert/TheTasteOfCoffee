import XCTest
@testable import Cupmark

/// Averages in context (M2-T48): the marker state of a rating's bean row (hidden until its score is
/// set, shown when editing a rating, the brew being rated left out, the community slot), the
/// rows of the brew list (own overall, the coffee's average from two rated brews on) and the
/// summary of a coffee. The numbers come from `StatisticsRules.coffeeAverages`, tested in
/// `CoffeeAveragesTests`; criteria and the scale come from the generated vocabulary.
@MainActor
final class AveragesInContextTests: XCTestCase {
    /// Every criterion scored `score`.
    private func values(_ score: Double) -> RatingValues {
        var scores: [String: Double] = [:]
        for criterion in Vocabulary.Criterion.allCases {
            scores[criterion.rawValue] = score
        }
        return RatingValues(scores: scores)
    }

    @discardableResult
    private func addBrew(
        _ store: AccountStore,
        to entry: StoredShelfEntry,
        at brewedAt: String,
        rating: RatingValues?
    ) throws -> StoredBrew {
        var brew = try StoredBrew(try StoreFixtures.brewInput(brewedAt: brewedAt, rated: false))
        try brew.setRating(rating)
        try store.addBrew(&brew, shelfEntry: entry)
        return brew
    }

    private func firstCriterion() throws -> Vocabulary.Criterion {
        try StoreFixtures.first(Vocabulary.Criterion.self)
    }

    // MARK: - Markers on the bean rows

    func testTheMarkerIsHiddenUntilTheScoreIsSetThenShowsTheOthersMean() throws {
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        try addBrew(store, to: entry, at: "2026-11-23T08:00:00.000Z", rating: values(3))
        try addBrew(store, to: entry, at: "2026-11-24T08:00:00.000Z", rating: values(4))
        let current = try addBrew(store, to: entry, at: "2026-11-25T08:00:00.000Z", rating: nil)
        let model = RatingFormModel(brew: current.localID, store: store)
        let criterion = try firstCriterion()

        XCTAssertNil(model.markers(for: criterion), "no marker before the score was set, so it cannot anchor")
        model.setScore(3, for: criterion)
        let markers = try XCTUnwrap(model.markers(for: criterion))
        XCTAssertEqual(try XCTUnwrap(markers.own), 3.5, accuracy: 0.0001)
        XCTAssertNil(markers.community, "no community value until M4")

        for other in Vocabulary.Criterion.allCases where other != criterion {
            XCTAssertNil(model.markers(for: other), "only the row that was set shows its marker")
        }
    }

    func testTheMarkerIsAFixedAverageThatDoesNotFollowTheScore() throws {
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        try addBrew(store, to: entry, at: "2026-11-24T08:00:00.000Z", rating: values(3))
        let current = try addBrew(store, to: entry, at: "2026-11-25T08:00:00.000Z", rating: nil)
        let model = RatingFormModel(brew: current.localID, store: store)
        let criterion = try firstCriterion()

        model.setScore(Vocabulary.Ranges.scale.minimum, for: criterion)
        let before = model.markers(for: criterion)
        model.setScore(Vocabulary.Ranges.scale.maximum, for: criterion)
        XCTAssertEqual(model.markers(for: criterion), before, "changing the score does not move the marker")
        XCTAssertEqual(model.draft.score(for: criterion), Vocabulary.Ranges.scale.maximum, "the marker does not change the score")
    }

    func testEditingAnExistingRatingShowsTheMarkersAtOnceAndLeavesTheBrewOut() throws {
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        try addBrew(store, to: entry, at: "2026-11-24T08:00:00.000Z", rating: values(3))
        let rated = try addBrew(store, to: entry, at: "2026-11-25T08:00:00.000Z", rating: values(5))
        let model = RatingFormModel(brew: rated.localID, store: store)

        for criterion in Vocabulary.Criterion.allCases {
            let markers = try XCTUnwrap(model.markers(for: criterion), "a rated brew opens with its markers")
            XCTAssertEqual(try XCTUnwrap(markers.own), 3, accuracy: 0.0001, "the brew being rated (5) is left out of the mean")
        }
    }

    func testNoMarkerWithoutAnotherRatedBrewEvenOnceTheScoreIsSet() throws {
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        let current = try addBrew(store, to: entry, at: "2026-11-25T08:00:00.000Z", rating: nil)
        let model = RatingFormModel(brew: current.localID, store: store)
        let criterion = try firstCriterion()
        model.setScore(3, for: criterion)
        XCTAssertNil(model.markers(for: criterion), "no other rated brew: nothing to show, no zero")

        // The only rated brew is the one being edited.
        try store.writeAndSave {
            try store.sameItem(current).setRating(values(4.5))
        }
        let editing = RatingFormModel(brew: current.localID, store: store)
        XCTAssertNil(editing.markers(for: criterion), "the brew's own rating is not its average")
    }

    func testRemovedAndUnratedBrewsDoNotCount() throws {
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        try addBrew(store, to: entry, at: "2026-11-22T08:00:00.000Z", rating: values(3))
        let removed = try addBrew(store, to: entry, at: "2026-11-23T08:00:00.000Z", rating: values(1))
        try addBrew(store, to: entry, at: "2026-11-24T08:00:00.000Z", rating: nil)
        let current = try addBrew(store, to: entry, at: "2026-11-25T08:00:00.000Z", rating: nil)
        try store.markDeleted(removed)
        let model = RatingFormModel(brew: current.localID, store: store)
        let criterion = try firstCriterion()
        model.setScore(3, for: criterion)
        XCTAssertEqual(try XCTUnwrap(model.markers(for: criterion)?.own), 3, accuracy: 0.0001)
    }

    func testTheCommunitySlotShowsASecondMarkerOnlyWhileItHasAValueAndTheScoreIsSet() throws {
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        try addBrew(store, to: entry, at: "2026-11-24T08:00:00.000Z", rating: values(3))
        let current = try addBrew(store, to: entry, at: "2026-11-25T08:00:00.000Z", rating: nil)
        let model = RatingFormModel(brew: current.localID, store: store)
        let criterion = try firstCriterion()
        let community = CommunityValue(mean: 3.8, raters: 12)

        model.setCommunityValues([criterion: community])
        XCTAssertNil(model.markers(for: criterion), "the community marker does not anchor either")
        model.setScore(3, for: criterion)
        XCTAssertEqual(model.markers(for: criterion)?.community, community)
        XCTAssertEqual(try XCTUnwrap(model.markers(for: criterion)?.own), 3, accuracy: 0.0001)

        model.setCommunityValues([:])
        XCTAssertNil(model.markers(for: criterion)?.community, "hidden while nil")
        XCTAssertNotNil(model.markers(for: criterion)?.own)
    }

    /// A marker sits where its value's beans end (M2-T140): 3.8 of 5 is 0.76 of the row.
    func testAMarkerSitsAtItsValueOnTheBeanRow() throws {
        let scale = Vocabulary.Ranges.scale
        let rules = BeanRatingRules(scale: scale)
        XCTAssertEqual(rules.fraction(of: scale.maximum), 1, accuracy: 0.0001)
        XCTAssertEqual(rules.fraction(of: scale.minimum), scale.minimum / scale.maximum, accuracy: 0.0001, "one bean of five")
        XCTAssertEqual(rules.fraction(of: 3.8), 0.76, accuracy: 0.0001)
        XCTAssertEqual(rules.fraction(of: scale.maximum + 5), 1, accuracy: 0.0001, "outside the scale stays on the row")
    }

    // MARK: - Brew list

    func testBrewListRowsShowTheirOverallAndTheCoffeesAverageFromTwoRatedBrewsOn() throws {
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        let low = try addBrew(store, to: entry, at: "2026-11-23T08:00:00.000Z", rating: values(3))
        let high = try addBrew(store, to: entry, at: "2026-11-24T08:00:00.000Z", rating: values(4))
        let unrated = try addBrew(store, to: entry, at: "2026-11-25T08:00:00.000Z", rating: nil)
        let list = BrewListModel(shelfEntry: entry.localID, store: store)
        list.reload()

        let byID = Dictionary(uniqueKeysWithValues: list.rows.map { row in (row.id, row) })
        XCTAssertEqual(byID[low.localID]?.overall, 3)
        XCTAssertEqual(byID[high.localID]?.overall, 4)
        XCTAssertEqual(try XCTUnwrap(byID[low.localID]?.coffeeAverageOverall), 3.5, accuracy: 0.0001)
        XCTAssertEqual(try XCTUnwrap(byID[high.localID]?.coffeeAverageOverall), 3.5, accuracy: 0.0001)
        XCTAssertNil(byID[unrated.localID]?.overall, "an unrated row shows neither number")
        XCTAssertNil(byID[unrated.localID]?.coffeeAverageOverall)
    }

    func testOneRatedBrewShowsItsOverallButNoAverage() throws {
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        let only = try addBrew(store, to: entry, at: "2026-11-24T08:00:00.000Z", rating: values(4))
        try addBrew(store, to: entry, at: "2026-11-25T08:00:00.000Z", rating: nil)
        let list = BrewListModel(shelfEntry: entry.localID, store: store)
        list.reload()
        let row = try XCTUnwrap(list.rows.first { row in row.id == only.localID })
        XCTAssertEqual(row.overall, 4)
        XCTAssertNil(row.coffeeAverageOverall, "one rated brew is not an average")
    }

    func testARemovedBrewIsNotInTheListsAverage() throws {
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        try addBrew(store, to: entry, at: "2026-11-22T08:00:00.000Z", rating: values(3))
        try addBrew(store, to: entry, at: "2026-11-23T08:00:00.000Z", rating: values(4))
        let removed = try addBrew(store, to: entry, at: "2026-11-24T08:00:00.000Z", rating: values(1))
        try store.markDeleted(removed)
        let list = BrewListModel(shelfEntry: entry.localID, store: store)
        list.reload()
        XCTAssertEqual(list.rows.count, 2)
        XCTAssertTrue(list.rows.allSatisfy { row in abs((row.coffeeAverageOverall ?? 0) - 3.5) < 0.0001 })
    }

    // MARK: - Summary of a coffee

    func testTheSummaryNeedsARatedBrewAndShowsNoZeros() throws {
        let empty = CoffeeAverages(ratedBrews: 0, rows: [], methods: [])
        XCTAssertNil(empty.summaryOverall)

        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        try addBrew(store, to: entry, at: "2026-11-24T08:00:00.000Z", rating: values(3))
        try addBrew(store, to: entry, at: "2026-11-25T08:00:00.000Z", rating: values(4))
        let model = ShelfEntryEditorModel(mode: .edit(entry.localID), store: store)
        XCTAssertEqual(model.averages.ratedBrews, 2)
        XCTAssertEqual(try XCTUnwrap(model.averages.summaryOverall), 3.5, accuracy: 0.0001)

        // Rated, but only on a criterion this build does not know: no overall, no summary.
        let unknown = RatingValues(scores: ["future_criterion": 9])
        let others = StatisticsRules.coffeeAverages(
            of: [StatisticsBrew(brewedAt: Date(), method: nil, bean: nil, rating: unknown, shelfEntryID: entry.localID)],
            shelfEntry: entry.localID
        )
        XCTAssertNil(others.summaryOverall)
    }
}
