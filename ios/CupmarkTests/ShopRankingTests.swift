import XCTest
@testable import Cupmark

/// The ranking rules of "Help me choose" and the request built from their result (ADR 0078 addendum of 2026-12-19).
final class ShopRankingTests: XCTestCase {
    private let scale = VocabularyRange(minimum: 1, maximum: 5, multipleOf: 0.5)

    private func brew(_ overall: Double, process: Vocabulary.Process? = nil, origin: Vocabulary.Origin? = nil, roast: Vocabulary.RoastLevel? = nil, flavours: [Vocabulary.FlavourCategory] = []) -> ShopRatedBrew {
        ShopRatedBrew(overall: overall, attributes: ShopAttributes(roastLevel: roast, process: process, origin: origin, flavourCategories: flavours))
    }

    private func candidate(_ position: Int, process: Vocabulary.Process? = nil, origin: Vocabulary.Origin? = nil, roast: Vocabulary.RoastLevel? = nil) -> ShopCandidate {
        ShopCandidate(position: position, attributes: ShopAttributes(roastLevel: roast, process: process, origin: origin))
    }

    private var history: [ShopRatedBrew] {
        [
            brew(5, process: .washed, origin: .ethiopia, roast: .light),
            brew(4.5, process: .washed, origin: .ethiopia, roast: .light),
            brew(1.5, process: .natural, origin: .kenya, roast: .dark),
        ]
    }

    // MARK: - Too few

    func testTooFewRatedBrewsRanksNothing() {
        let result = ShopRanking.rank([candidate(1, process: .washed), candidate(2, process: .natural)], brews: Array(history.prefix(2)), scale: scale)
        XCTAssertEqual(result, .tooFewRatings(rated: 2))
    }

    func testNoWellRatedBrewRanksNothing() {
        let lowBrews = [brew(2, process: .washed), brew(2.5, process: .washed), brew(3, process: .natural)]
        let result = ShopRanking.rank([candidate(1, process: .washed), candidate(2, process: .natural)], brews: lowBrews, scale: scale)
        XCTAssertEqual(result, .tooFewRatings(rated: 3))
    }

    func testNoBrewsAtAllRanksNothing() {
        XCTAssertEqual(ShopRanking.rank([candidate(1, process: .washed)], brews: [], scale: scale), .tooFewRatings(rated: 0))
    }

    // MARK: - The order

    func testTheBagThatMatchesTheBestRatedCoffeesComesFirst() throws {
        let result = ShopRanking.rank(
            [candidate(1, process: .natural, origin: .kenya, roast: .dark), candidate(2, process: .washed, origin: .ethiopia, roast: .light)],
            brews: history,
            scale: scale
        )
        guard case .ranked(let bags, let withoutDetails, _) = result else {
            return XCTFail("expected a ranking")
        }
        XCTAssertEqual(bags.map(\.position), [2, 1])
        XCTAssertEqual(bags.map(\.rank), [1, 2])
        XCTAssertTrue(withoutDetails.isEmpty)
        XCTAssertGreaterThan(bags[0].fitPercent, bags[1].fitPercent)
        XCTAssertEqual(bags[0].fitPercent, 94, "mean 4.75 on a 1 to 5 scale is 0.9375")
        XCTAssertEqual(bags[1].fitPercent, 13, "mean 1.5 on a 1 to 5 scale is 0.125")
    }

    func testAnAttributeNeverTriedCountsHalf() throws {
        let result = ShopRanking.rank([candidate(1, process: .anaerobic), candidate(2, process: .washed)], brews: history, scale: scale)
        guard case .ranked(let bags, _, _) = result else {
            return XCTFail("expected a ranking")
        }
        XCTAssertEqual(bags.first { $0.position == 1 }?.fitPercent, 50)
    }

    func testEqualFitsKeepTheScanOrder() throws {
        let result = ShopRanking.rank([candidate(1, process: .honey), candidate(2, process: .anaerobic), candidate(3, process: .washed)], brews: history, scale: scale)
        guard case .ranked(let bags, _, _) = result else {
            return XCTFail("expected a ranking")
        }
        XCTAssertEqual(bags.map(\.position), [3, 1, 2])
    }

    func testOriginCountsAtItsCountry() throws {
        let region = try XCTUnwrap(Vocabulary.Origin.allCases.first { $0.country != nil })
        let country = try XCTUnwrap(region.country)
        let other = try XCTUnwrap(Vocabulary.Origin.allCases.first { $0.country == nil && $0 != country && RankingFacetValues.origins.contains($0) })
        let loved = [brew(5, origin: country), brew(5, origin: country), brew(1, origin: other)]
        let result = ShopRanking.rank([candidate(1, origin: other), candidate(2, origin: region)], brews: loved, scale: scale)
        guard case .ranked(let bags, _, _) = result else {
            return XCTFail("expected a ranking")
        }
        XCTAssertEqual(bags.first?.position, 2, "a region matches the brews of its country")
    }

    func testABagWithNothingToCompareIsNotRanked() throws {
        let result = ShopRanking.rank([candidate(1), candidate(2, process: .other), candidate(3, process: .washed)], brews: history, scale: scale)
        guard case .ranked(let bags, let withoutDetails, _) = result else {
            return XCTFail("expected a ranking")
        }
        XCTAssertEqual(bags.map(\.position), [3])
        XCTAssertEqual(withoutDetails, [1, 2])
    }

    func testTheSameInputGivesTheSameOrder() {
        let bags = [candidate(1, process: .washed), candidate(2, process: .natural), candidate(3, roast: .light)]
        XCTAssertEqual(ShopRanking.rank(bags, brews: history, scale: scale), ShopRanking.rank(bags, brews: history, scale: scale))
    }

    // MARK: - The taste summary

    func testTheTasteCountsAndFavoursTheWellRatedBrews() throws {
        let result = ShopRanking.rank([candidate(1, process: .washed)], brews: history + [brew(4, process: .honey, origin: .ethiopia, roast: .light, flavours: [.fruity])], scale: scale)
        guard case .ranked(_, _, let taste) = result else {
            return XCTFail("expected a ranking")
        }
        XCTAssertEqual(taste.ratedBrews, 4)
        XCTAssertEqual(taste.wellRatedBrews, 3)
        XCTAssertEqual(taste.origins, [.ethiopia])
        XCTAssertEqual(taste.roastLevels, [.light])
        XCTAssertEqual(taste.processes, [.washed, .honey], "most often first, then the vocabulary's order")
        XCTAssertEqual(taste.flavourCategories, [.fruity])
    }

    func testTheTasteListsHoldAtMostFiveValues() {
        let many = Vocabulary.Origin.allCases.filter { $0.country == nil }.prefix(8).map { brew(5, origin: $0) }
        guard case .ranked(_, _, let taste) = ShopRanking.rank([candidate(1, process: .washed)], brews: many, scale: scale) else {
            return XCTFail("expected a ranking")
        }
        XCTAssertEqual(taste.origins.count, ShopRanking.favouriteLimit)
    }

    // MARK: - The request

    private func rankedBags() throws -> (bags: [ShopRankedBag], taste: ShopTaste) {
        let result = ShopRanking.rank(
            [candidate(1, process: .natural, origin: .kenya, roast: .dark), candidate(2, process: .washed, origin: .ethiopia, roast: .light)],
            brews: history,
            scale: scale
        )
        guard case .ranked(let bags, _, let taste) = result else {
            throw XCTSkip("no ranking")
        }
        return (bags, taste)
    }

    func testTheRequestHoldsPositionsRanksAndAttributesOnly() throws {
        let ranked = try rankedBags()
        let request = try XCTUnwrap(ShopRequestBuilder.request(bags: ranked.bags, unknownBags: 1, taste: ranked.taste, language: .de))
        XCTAssertEqual(request.language, .de)
        XCTAssertEqual(request.unknownBags, 1)
        XCTAssertEqual(request.candidates.map(\.position), [2, 1])
        XCTAssertEqual(request.candidates.map(\.rank), [1, 2])
        XCTAssertEqual(request.taste.wellRatedBrews, 2)
        let object = try XCTUnwrap(JSONSerialization.jsonObject(with: JSONEncoder().encode(request)) as? [String: Any])
        XCTAssertEqual(Set(object.keys), ["vocabulary_version", "language", "candidates", "unknown_bags", "taste"])
        let candidates = try XCTUnwrap(object["candidates"] as? [[String: Any]])
        let allowed: Set<String> = ["position", "rank", "fit_percent", "roast_level", "process", "origin", "species", "variety", "flavour_categories"]
        for candidate in candidates {
            XCTAssertTrue(Set(candidate.keys).isSubset(of: allowed), "\(candidate.keys)")
        }
    }

    func testNoRequestForFewerThanTwoBags() throws {
        let ranked = try rankedBags()
        XCTAssertNil(ShopRequestBuilder.request(bags: Array(ranked.bags.prefix(1)), unknownBags: 2, taste: ranked.taste))
        XCTAssertNil(ShopRequestBuilder.request(bags: [], unknownBags: 0, taste: ranked.taste))
    }

    func testNoRequestForMoreThanFiveBagsInAll() throws {
        let ranked = try rankedBags()
        XCTAssertNil(ShopRequestBuilder.request(bags: ranked.bags, unknownBags: 4, taste: ranked.taste))
    }

    // MARK: - The scan

    func testTheScanTakesEachValidBarcodeOnceUpToFive() {
        var session = ShopScanSession()
        XCTAssertFalse(session.accept("not a barcode"))
        XCTAssertFalse(session.accept("4006381333930"), "a wrong check digit")
        XCTAssertTrue(session.accept("4006381333931"))
        XCTAssertFalse(session.accept("4006381333931"), "the same bag twice")
        XCTAssertFalse(session.canFinish)
        XCTAssertTrue(session.accept("4006381333948"))
        XCTAssertTrue(session.canFinish)
        XCTAssertTrue(session.accept("4006381333955"))
        XCTAssertTrue(session.accept("4006381333962"))
        XCTAssertTrue(session.accept("4006381333979"))
        XCTAssertTrue(session.isFull)
        XCTAssertFalse(session.accept("4006381333986"), "a sixth is not taken")
        XCTAssertEqual(session.count, 5)
    }

    func testAUpcAReadsAsTheSameBagAsItsEan() {
        var session = ShopScanSession()
        XCTAssertTrue(session.accept("036000291452"))
        XCTAssertFalse(session.accept("0036000291452"))
    }
}
