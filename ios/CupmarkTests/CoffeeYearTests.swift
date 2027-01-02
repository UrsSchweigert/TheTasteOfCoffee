import Foundation
import XCTest
@testable import Cupmark

/// "Your coffee year" (M12-T24, ADR 0083 point g) on fixed brews: the months, the average per criterion per month, the best
/// bag per method, cups per month, the cost per cup only where a price and a dose were entered, an empty year, the years of
/// the picker, and the VoiceOver summaries of the charts. Vocabulary values come from the generated enums.
final class CoffeeYearTests: XCTestCase {
    // MARK: - Fixtures

    private func date(_ text: String) throws -> Date {
        try XCTUnwrap(ISO8601DateFormatter().date(from: text), "not a date: \(text)")
    }

    private func calendar() throws -> Calendar {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = try XCTUnwrap(TimeZone(identifier: "Europe/Berlin"))
        return calendar
    }

    private func method(_ index: Int) throws -> Vocabulary.Method {
        let methods = Vocabulary.Method.allCases
        return try XCTUnwrap(methods.indices.contains(index) ? methods[index] : nil)
    }

    private func bag() -> CoffeeYearBag {
        CoffeeYearBag(id: UUID(), summary: ShelfBeanSummary(name: nil, brand: nil, attributes: []))
    }

    /// Every criterion scored `score`, `overall` scored `overall` if given.
    private func rating(_ score: Double, overall: Double? = nil) -> RatingValues {
        var scores: [String: Double] = [:]
        for criterion in Vocabulary.Criterion.allCases {
            scores[criterion.rawValue] = score
        }
        if let overall {
            scores[Vocabulary.Criterion.overall.rawValue] = overall
        }
        return RatingValues(scores: scores)
    }

    private func band(_ index: Int) throws -> Vocabulary.PriceBand {
        let bands = Vocabulary.PriceBand.allCases
        return try XCTUnwrap(bands.indices.contains(index) ? bands[index] : nil)
    }

    // MARK: - Months

    func testTheMonthsCountCupsAndAverageEachCriterion() throws {
        let espresso = try method(0)
        let brews = [
            CoffeeYearBrew(brewedAt: try date("2026-01-10T08:00:00Z"), method: espresso, rating: rating(3)),
            CoffeeYearBrew(brewedAt: try date("2026-01-20T08:00:00Z"), method: espresso, rating: rating(5)),
            CoffeeYearBrew(brewedAt: try date("2026-01-21T08:00:00Z"), method: espresso),
            CoffeeYearBrew(brewedAt: try date("2026-03-01T08:00:00Z"), method: espresso, rating: rating(2)),
            // Another year, and a removed brew: left out.
            CoffeeYearBrew(brewedAt: try date("2025-03-01T08:00:00Z"), method: espresso, rating: rating(1)),
            CoffeeYearBrew(brewedAt: try date("2026-03-02T08:00:00Z"), method: espresso, rating: rating(1), isRemoved: true),
        ]
        let year = CoffeeYear.compute(brews, year: 2026, calendar: try calendar())
        XCTAssertEqual(year.months.map(\.month), Array(1...12))
        XCTAssertEqual(year.months.map(\.cups), [3, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0])
        XCTAssertEqual(year.cups, 4)
        XCTAssertEqual(year.months[0].mean(of: .overall), 4)
        XCTAssertEqual(year.months[0].means.count, Vocabulary.Criterion.allCases.count)
        XCTAssertNil(year.months[1].mean(of: .overall), "a month without ratings has no average")
        XCTAssertEqual(year.months[2].mean(of: .overall), 2)
        XCTAssertTrue(year.hasRatings)
        XCTAssertFalse(year.isEmpty)
    }

    func testAMonthIsTheMonthOfTheCalendarsTimeZone() throws {
        // 31 January 23:30 UTC is 1 February in Berlin.
        let brews = [CoffeeYearBrew(brewedAt: try date("2026-01-31T23:30:00Z"), method: try method(0))]
        let year = CoffeeYear.compute(brews, year: 2026, calendar: try calendar())
        XCTAssertEqual(year.months[0].cups, 0)
        XCTAssertEqual(year.months[1].cups, 1)
    }

    func testAnEmptyYearHasTwelveEmptyMonthsAndNothingElse() throws {
        let brews = [CoffeeYearBrew(brewedAt: try date("2025-06-01T08:00:00Z"), method: try method(0), rating: rating(4))]
        let year = CoffeeYear.compute(brews, year: 2026, calendar: try calendar())
        XCTAssertTrue(year.isEmpty)
        XCTAssertEqual(year.months.count, 12)
        XCTAssertTrue(year.months.allSatisfy { $0.cups == 0 && $0.means.isEmpty && $0.costPerCup == nil })
        XCTAssertTrue(year.bestBags.isEmpty)
        XCTAssertNil(year.costPerCup)
        XCTAssertFalse(year.hasRatings)
    }

    func testTheYearsAreThoseWithBrewsAndTheCurrentOneNewestFirst() throws {
        let brews = [
            CoffeeYearBrew(brewedAt: try date("2024-06-01T08:00:00Z"), method: try method(0)),
            CoffeeYearBrew(brewedAt: try date("2024-07-01T08:00:00Z"), method: try method(0)),
            CoffeeYearBrew(brewedAt: try date("2023-06-01T08:00:00Z"), method: try method(0), isRemoved: true),
        ]
        let years = CoffeeYear.years(of: brews, now: try date("2026-05-01T08:00:00Z"), calendar: try calendar())
        XCTAssertEqual(years, [2026, 2024])
    }

    // MARK: - Best bag per method

    func testTheScreenOpensOnTheNewestYearWithBrews() throws {
        let method = try method(0)
        let old = CoffeeYearBrew(brewedAt: try date("2024-03-01T08:00:00Z"), method: method)
        let last = CoffeeYearBrew(brewedAt: try date("2025-12-31T08:00:00Z"), method: method)
        let now = try date("2027-01-02T08:00:00Z")
        let calendar = try calendar()
        XCTAssertEqual(CoffeeYear.openingYear(of: [old, last], now: now, calendar: calendar), 2025)
        XCTAssertEqual(CoffeeYear.openingYear(of: [last, CoffeeYearBrew(brewedAt: now, method: method)], now: now, calendar: calendar), 2027)
        XCTAssertEqual(CoffeeYear.openingYear(of: [], now: now, calendar: calendar), 2027)
        XCTAssertTrue(CoffeeYear.years(of: [last], now: now, calendar: calendar).contains(2027), "the current year stays selectable")
    }

    func testTheBestBagOfEachMethodNeedsTwoRatedBrews() throws {
        let first = try method(0)
        let second = try method(1)
        let good = bag()
        let better = bag()
        let single = bag()
        let brews = [
            CoffeeYearBrew(brewedAt: try date("2026-02-01T08:00:00Z"), method: first, bag: good, rating: rating(3, overall: 4)),
            CoffeeYearBrew(brewedAt: try date("2026-02-02T08:00:00Z"), method: first, bag: good, rating: rating(3, overall: 4)),
            CoffeeYearBrew(brewedAt: try date("2026-02-03T08:00:00Z"), method: first, bag: better, rating: rating(3, overall: 5)),
            CoffeeYearBrew(brewedAt: try date("2026-02-04T08:00:00Z"), method: first, bag: better, rating: rating(3, overall: 4.5)),
            // One cup does not win.
            CoffeeYearBrew(brewedAt: try date("2026-02-05T08:00:00Z"), method: second, bag: single, rating: rating(5, overall: 5)),
        ]
        let year = CoffeeYear.compute(brews, year: 2026, calendar: try calendar())
        XCTAssertEqual(year.bestBags.count, 1)
        XCTAssertEqual(year.bestBags.first?.method, first)
        XCTAssertEqual(year.bestBags.first?.bag.id, better.id)
        XCTAssertEqual(year.bestBags.first?.score.mean, 4.75)
    }

    // MARK: - Cost per cup

    func testTheCostPerCupComesFromTheBandAndTheDose() throws {
        let band = try band(1)
        let brew = CoffeeYearBrew(brewedAt: try date("2026-04-01T08:00:00Z"), method: try method(0), doseDg: 180, priceBand: band)
        let cost = try XCTUnwrap(CoffeeYear.cost(of: brew))
        let grams = 18.0
        let basis = Double(Vocabulary.Constants.priceBandBasisPerGrams)
        XCTAssertEqual(cost.low, Double(band.minimum) * grams / basis, accuracy: 0.0001)
        XCTAssertEqual(try XCTUnwrap(cost.high), Double(try XCTUnwrap(band.maximumExclusive)) * grams / basis, accuracy: 0.0001)
    }

    func testAMissingPriceOrDoseLeavesTheCupOutOfTheCost() throws {
        let band = try band(1)
        let espresso = try method(0)
        let brews = [
            CoffeeYearBrew(brewedAt: try date("2026-04-01T08:00:00Z"), method: espresso, doseDg: 200, priceBand: band),
            // No price, no dose, a dose of 0: no cost, but counted as cups.
            CoffeeYearBrew(brewedAt: try date("2026-04-02T08:00:00Z"), method: espresso, doseDg: 200),
            CoffeeYearBrew(brewedAt: try date("2026-04-03T08:00:00Z"), method: espresso, priceBand: band),
            CoffeeYearBrew(brewedAt: try date("2026-04-04T08:00:00Z"), method: espresso, doseDg: 0, priceBand: band),
            // A month with no price at all.
            CoffeeYearBrew(brewedAt: try date("2026-05-01T08:00:00Z"), method: espresso, doseDg: 200),
        ]
        let year = CoffeeYear.compute(brews, year: 2026, calendar: try calendar())
        XCTAssertEqual(year.months[3].cups, 4)
        let april = try XCTUnwrap(year.months[3].costPerCup)
        XCTAssertEqual(april, CoffeeYear.cost(of: brews[0]))
        XCTAssertNil(year.months[4].costPerCup, "a month without a price shows no cost")
        XCTAssertEqual(year.monthsWithCost.map(\.month), [4])
        XCTAssertEqual(year.costPerCup, april)
    }

    func testTheTopBandHasNoUpperEnd() throws {
        let top = try XCTUnwrap(Vocabulary.PriceBand.allCases.first { $0.maximumExclusive == nil })
        let low = try band(0)
        let brews = [
            CoffeeYearBrew(brewedAt: try date("2026-04-01T08:00:00Z"), method: try method(0), doseDg: 100, priceBand: top),
            CoffeeYearBrew(brewedAt: try date("2026-04-02T08:00:00Z"), method: try method(0), doseDg: 100, priceBand: low),
        ]
        let cost = try XCTUnwrap(CoffeeYear.costPerCup(of: brews))
        XCTAssertNil(cost.high, "a mean with an open top band has no upper end")
        XCTAssertEqual(cost.low, (Double(top.minimum) + Double(low.minimum)) * 10 / Double(Vocabulary.Constants.priceBandBasisPerGrams) / 2, accuracy: 0.0001)
    }

    // MARK: - Words

    private func bundle(_ language: String) throws -> Bundle {
        let path = try XCTUnwrap(Bundle(for: AppBundleToken.self).path(forResource: language, ofType: "lproj"))
        return try XCTUnwrap(Bundle(path: path))
    }

    func testTheCostReadsAsARangeOrFromInEnglishAndGerman() throws {
        let en = try bundle("en")
        let de = try bundle("de")
        let us = Locale(identifier: "en_US")
        XCTAssertEqual(CoffeeYearText.cost(CostPerCup(low: 0.27, high: 0.54), locale: us, bundle: en), "€0.27 to €0.54")
        XCTAssertEqual(CoffeeYearText.cost(CostPerCup(low: 1.44, high: nil), locale: us, bundle: en), "from €1.44")
        let german = CoffeeYearText.cost(CostPerCup(low: 0.27, high: 0.54), locale: Locale(identifier: "de_DE"), bundle: de)
        XCTAssertTrue(german.contains(" bis "), german)
        XCTAssertTrue(german.contains("0,27"), german)
    }

    func testTheChartSummariesNameTheMonthsAndValues() throws {
        let en = try bundle("en")
        let espresso = try method(0)
        let brews = [
            CoffeeYearBrew(brewedAt: try date("2026-01-10T08:00:00Z"), method: espresso, rating: rating(3, overall: 3)),
            CoffeeYearBrew(brewedAt: try date("2026-05-10T08:00:00Z"), method: espresso, rating: rating(3, overall: 4.5)),
            CoffeeYearBrew(brewedAt: try date("2026-05-11T08:00:00Z"), method: espresso, rating: rating(3, overall: 4.5)),
        ]
        let calendar = try calendar()
        let year = CoffeeYear.compute(brews, year: 2026, calendar: calendar)
        let us = Locale(identifier: "en_US")
        XCTAssertEqual(CoffeeYearText.cupsSummary(year, locale: us, calendar: calendar, bundle: en), "3 cups this year. Most in May: 2.")
        XCTAssertEqual(
            CoffeeYearText.tasteSummary(year, criterion: .overall, criterionName: "Overall", locale: us, calendar: calendar, bundle: en),
            "Overall: highest in May (4.5), lowest in January (3.0)."
        )
        let empty = CoffeeYear.compute([], year: 2026, calendar: calendar)
        XCTAssertEqual(CoffeeYearText.cupsSummary(empty, locale: us, calendar: calendar, bundle: en), "No cups this year yet.")
        XCTAssertEqual(
            CoffeeYearText.tasteSummary(empty, criterion: .overall, criterionName: "Overall", locale: us, calendar: calendar, bundle: en),
            "Overall: no rating this year."
        )
    }

    func testEveryCoffeeYearStringHasEnglishAndGermanText() throws {
        for language in ["en", "de"] {
            let bundle = try bundle(language)
            for key in ["coffee_year.title", "coffee_year.locked", "coffee_year.empty", "coffee_year.cost.none", "paywall.feature.coffee_year", "paywall.feature.coffee_year.sentence"] {
                XCTAssertNotEqual(bundle.localizedString(forKey: key, value: key, table: nil), key, "\(key) has no \(language) text")
            }
        }
    }

    func testTheCoffeeYearIsNamedOnThePaywall() {
        XCTAssertTrue(PaywallFeature.coffeeYear.isAvailable)
        XCTAssertTrue(PaywallFeatureList.shown(in: .personal).contains(.coffeeYear))
    }
}
