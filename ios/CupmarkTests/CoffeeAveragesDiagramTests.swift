import Foundation
import XCTest
@testable import Cupmark

/// When the bag screen offers the criteria diagram, where it stands (M2-T198) and what it draws (M2-T182): the diagram needs a rated brew and at
/// least three criteria with a value, it follows the method choice, and the community's shape is there only with
/// the numbers the server returned. Vocabulary values come from the generated enums.
final class CoffeeAveragesDiagramTests: XCTestCase {
    private let bag = UUID()

    /// The first `count` criteria of the vocabulary scored `score`.
    private func rating(_ score: Double, criteria count: Int) -> RatingValues {
        var scores: [String: Double] = [:]
        for criterion in Vocabulary.Criterion.allCases.prefix(count) {
            scores[criterion.rawValue] = score
        }
        return RatingValues(scores: scores)
    }

    private func brew(method: Vocabulary.Method?, rating: RatingValues?) -> StatisticsBrew {
        StatisticsBrew(
            brewedAt: Date(timeIntervalSince1970: 1_795_000_000),
            method: method,
            bean: nil,
            rating: rating,
            isRemoved: false,
            shelfEntryID: bag,
            id: nil
        )
    }

    private func averages(_ brews: [StatisticsBrew], community: [Vocabulary.Criterion: CommunityValue] = [:]) -> CoffeeAverages {
        StatisticsRules.coffeeAverages(of: brews, shelfEntry: bag).withCommunity(community)
    }

    private func axes(_ shown: CoffeeAveragesShown, references: (Vocabulary.Criterion) -> ReferenceSpread? = { _ in nil }) -> [CriteriaRadarAxis]? {
        shown.radarAxes(labels: { criterion in criterion.rawValue }, references: references)
    }

    private var allCriteria: Int { Vocabulary.Criterion.allCases.count }

    // MARK: - When the diagram is offered

    func testNoRatedBrewOffersNoDiagram() {
        let shown = averages([brew(method: nil, rating: nil)]).shown(for: .all)
        XCTAssertFalse(shown.offersDiagram)
        XCTAssertNil(axes(shown))
    }

    func testFewerThanThreeCriteriaOfferNoDiagramAndThreeDo() throws {
        try XCTSkipIf(allCriteria < 4, "the vocabulary has too few criteria for this test")
        for count in 0...2 {
            let shown = averages([brew(method: nil, rating: rating(3, criteria: count))]).shown(for: .all)
            XCTAssertFalse(shown.offersDiagram, "\(count) criteria with a value: no diagram")
            XCTAssertNil(axes(shown), "\(count) criteria with a value: no axes")
            // The bars still have every value: nothing is lost.
            XCTAssertEqual(shown.rows.count, count)
        }
        for count in [3, 4, allCriteria] {
            let shown = averages([brew(method: nil, rating: rating(3, criteria: count))]).shown(for: .all)
            XCTAssertTrue(shown.offersDiagram, "\(count) criteria with a value: a diagram")
            let made = try XCTUnwrap(axes(shown))
            // One axis per vocabulary criterion, in vocabulary order; a criterion with no value has no point.
            XCTAssertEqual(made.map(\.criterion), Vocabulary.Criterion.allCases)
            XCTAssertEqual(made.compactMap(\.value).count, count)
        }
    }

    func testOneRatedBrewOffersTheDiagramOfItsOwnValues() throws {
        let shown = averages([brew(method: nil, rating: rating(4, criteria: allCriteria))]).shown(for: .all)
        XCTAssertEqual(shown.ratedBrews, 1)
        let made = try XCTUnwrap(axes(shown))
        XCTAssertEqual(made.compactMap(\.value), Array(repeating: 4, count: allCriteria))
    }

    func testTheAxesHoldTheNumbersOfTheBars() throws {
        let brews = [
            brew(method: nil, rating: rating(2, criteria: allCriteria)),
            brew(method: nil, rating: rating(4, criteria: allCriteria))
        ]
        let shown = averages(brews).shown(for: .all)
        let made = try XCTUnwrap(axes(shown))
        for row in shown.rows {
            XCTAssertEqual(made.first { $0.criterion == row.criterion }?.value, row.mean)
        }
    }

    // MARK: - Where the diagram stands (M2-T198)

    func testTheDiagramStandsUnderTheActionBarFromThreeCriteriaOn() throws {
        try XCTSkipIf(allCriteria < 4, "the vocabulary has too few criteria for this test")
        for count in [3, 4, allCriteria] {
            let result = averages([brew(method: nil, rating: rating(3, criteria: count))])
            XCTAssertEqual(CriteriaDiagramPlacement.place(result, choice: .all, isStoredBag: true), .underActions, "\(count) criteria with a value")
        }
    }

    func testNoDiagramWithoutARatedBrewWithFewerThanThreeCriteriaOrWithOnlyAnOverallScore() throws {
        let unrated = averages([brew(method: nil, rating: nil)])
        XCTAssertEqual(CriteriaDiagramPlacement.place(unrated, choice: .all, isStoredBag: true), CriteriaDiagramPlacement.none)
        for count in 0...2 {
            let result = averages([brew(method: nil, rating: rating(3, criteria: count))])
            XCTAssertEqual(CriteriaDiagramPlacement.place(result, choice: .all, isStoredBag: true), CriteriaDiagramPlacement.none, "\(count) criteria with a value")
        }
        let overallOnly = averages([brew(method: nil, rating: RatingValues(scores: [Vocabulary.Criterion.overall.rawValue: 4]))])
        XCTAssertEqual(overallOnly.ratedBrews, 1)
        XCTAssertEqual(CriteriaDiagramPlacement.place(overallOnly, choice: .all, isStoredBag: true), CriteriaDiagramPlacement.none)
    }

    func testABagBeingAddedHasNoDiagram() {
        let result = averages([brew(method: nil, rating: rating(3, criteria: allCriteria))])
        XCTAssertEqual(CriteriaDiagramPlacement.place(result, choice: .all, isStoredBag: false), CriteriaDiagramPlacement.none)
    }

    func testThePlaceFollowsTheMethodChoice() throws {
        let method = try XCTUnwrap(Vocabulary.Method.allCases.first)
        var brews: [StatisticsBrew] = []
        for _ in 0..<StatisticsRules.minimumRatedBrews {
            brews.append(brew(method: method, rating: rating(3, criteria: 2)))
        }
        brews.append(brew(method: nil, rating: rating(3, criteria: allCriteria)))
        let result = averages(brews)
        XCTAssertEqual(CriteriaDiagramPlacement.place(result, choice: .all, isStoredBag: true), .underActions)
        // The chosen method has two criteria with a value: no diagram, and the group shows its bars directly.
        XCTAssertEqual(CriteriaDiagramPlacement.place(result, choice: .method(method), isStoredBag: true), CriteriaDiagramPlacement.none)
    }

    // MARK: - The method choice

    func testAMethodChoiceDrawsThatMethodsNumbers() throws {
        let methods = Vocabulary.Method.allCases
        try XCTSkipIf(methods.count < 2, "the vocabulary has too few methods for this test")
        let first = methods[0]
        let second = methods[1]
        var brews: [StatisticsBrew] = []
        for _ in 0..<StatisticsRules.minimumRatedBrews {
            brews.append(brew(method: first, rating: rating(2, criteria: allCriteria)))
        }
        brews.append(brew(method: second, rating: rating(5, criteria: allCriteria)))
        let result = averages(brews)

        let all = try XCTUnwrap(axes(result.shown(for: .all)))
        let chosen = try XCTUnwrap(axes(result.shown(for: .method(first))))
        XCTAssertEqual(chosen.compactMap(\.value), Array(repeating: 2, count: allCriteria))
        XCTAssertNotEqual(all.compactMap(\.value), chosen.compactMap(\.value), "the chips switch the diagram")
        // A method without enough rated brews is not a choice: the diagram is that of all methods.
        XCTAssertEqual(axes(result.shown(for: .method(second))), all)
    }

    func testAMethodChoiceWithTooFewCriteriaShowsNoDiagram() throws {
        let method = try XCTUnwrap(Vocabulary.Method.allCases.first)
        var brews: [StatisticsBrew] = []
        for _ in 0..<StatisticsRules.minimumRatedBrews {
            brews.append(brew(method: method, rating: rating(3, criteria: 2)))
        }
        brews.append(brew(method: nil, rating: rating(3, criteria: allCriteria)))
        let result = averages(brews)
        XCTAssertNotNil(axes(result.shown(for: .all)))
        XCTAssertNil(axes(result.shown(for: .method(method))))
    }

    // MARK: - The community's shape

    private func communityValues(_ criteria: [Vocabulary.Criterion], mean: Double = 3.5) -> [Vocabulary.Criterion: CommunityValue] {
        var values: [Vocabulary.Criterion: CommunityValue] = [:]
        for criterion in criteria {
            values[criterion] = CommunityValue(mean: mean, raters: CommunityState.minimumRaters)
        }
        return values
    }

    func testABeanAboveTheThresholdDrawsTheCommunityShape() throws {
        let brews = [brew(method: nil, rating: rating(4, criteria: allCriteria))]
        let result = averages(brews, community: communityValues(Vocabulary.Criterion.allCases))
        let made = try XCTUnwrap(axes(result.shown(for: .all)))
        XCTAssertTrue(CriteriaRadarSpeech.showsCommunity(made))
        XCTAssertEqual(made.compactMap(\.community), Array(repeating: 3.5, count: allCriteria))
        // The spoken value names the community's numbers.
        let spoken = CriteriaRadarSpeech.value(axes: made, locale: Locale(identifier: "en_US"))
        XCTAssertTrue(spoken.contains("Community"), spoken)
    }

    func testABeanBelowTheThresholdDrawsTheOwnShapeOnly() throws {
        let brews = [brew(method: nil, rating: rating(4, criteria: allCriteria))]
        // What the screen passes below the threshold: the state has no values.
        let result = averages(brews, community: CommunityState.notEnoughRatings.values)
        let made = try XCTUnwrap(axes(result.shown(for: .all)))
        XCTAssertFalse(CriteriaRadarSpeech.showsCommunity(made))
        XCTAssertTrue(made.allSatisfy { $0.community == nil }, "no empty second shape")
        let spoken = CriteriaRadarSpeech.value(axes: made, locale: Locale(identifier: "en_US"))
        XCTAssertFalse(spoken.contains("Community"), spoken)
    }

    func testAnOverallOnlyReadDrawsNoCommunityShapeAndKeepsEveryReferenceRange() throws {
        let brews = [brew(method: nil, rating: rating(4, criteria: allCriteria))]
        let result = averages(brews, community: communityValues([.overall]))
        let spread = ReferenceSpread(p10: 3, median: 3.5, p90: 4)
        let made = try XCTUnwrap(axes(result.shown(for: .all)) { _ in spread })
        XCTAssertFalse(CriteriaRadarSpeech.showsCommunity(made))
        XCTAssertTrue(made.allSatisfy { $0.community == nil })
        XCTAssertTrue(made.allSatisfy { $0.reference == spread })
    }

    func testACriterionTheServerLeftOutHasNoCommunityPointAndKeepsItsRange() throws {
        try XCTSkipIf(allCriteria < 4, "the vocabulary has too few criteria for this test")
        let brews = [brew(method: nil, rating: rating(4, criteria: allCriteria))]
        let withNumbers = Array(Vocabulary.Criterion.allCases.dropLast())
        let leftOut = try XCTUnwrap(Vocabulary.Criterion.allCases.last)
        let result = averages(brews, community: communityValues(withNumbers))
        let spread = ReferenceSpread(p10: 3, median: 3.5, p90: 4)
        let made = try XCTUnwrap(axes(result.shown(for: .all)) { _ in spread })
        XCTAssertTrue(CriteriaRadarSpeech.showsCommunity(made))
        for axis in made {
            if axis.criterion == leftOut {
                XCTAssertNil(axis.community)
                XCTAssertEqual(axis.reference, spread)
            } else {
                // Community replaces reference per criterion, as on the bars.
                XCTAssertNotNil(axis.community)
                XCTAssertNil(axis.reference)
            }
        }
    }

    func testTheMethodChoiceHasNoCommunityShape() throws {
        let method = try XCTUnwrap(Vocabulary.Method.allCases.first)
        var brews: [StatisticsBrew] = []
        for _ in 0..<StatisticsRules.minimumRatedBrews {
            brews.append(brew(method: method, rating: rating(3, criteria: allCriteria)))
        }
        let result = averages(brews, community: communityValues(Vocabulary.Criterion.allCases))
        // The community numbers are the bean's, not a method's: the bars of a method have none, so the diagram has none.
        let chosen = try XCTUnwrap(axes(result.shown(for: .method(method))))
        XCTAssertFalse(CriteriaRadarSpeech.showsCommunity(chosen))
        XCTAssertTrue(CriteriaRadarSpeech.showsCommunity(try XCTUnwrap(axes(result.shown(for: .all)))))
    }
}
