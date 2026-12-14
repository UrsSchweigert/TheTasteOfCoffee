import SwiftUI
import XCTest
@testable import Cupmark

/// The share images (M12-T25, ADR 0083 point g, ADR 0058, ADR 0044): the image models hold only vocabulary labels, numbers
/// and the catalogue's own coffee and maker name. A test fails if a model takes an own bag name, an own maker, a note or a
/// photo; the factories with fixed data; a render smoke test of both images.
@MainActor
final class ShareCardsTests: XCTestCase {
    private let coffeeURL = "https://coffeedb.pro/coffees/00000000-0000-4000-8000-000000000901"
    private let ownName = "My Own Morning Name"
    private let ownMaker = "My Own Roaster Name"

    private func catalogueSummary() throws -> ShelfBeanSummary {
        let bean = API.Bean(
            beanId: FakeSyncBackend.id(904),
            vocabularyVersion: Vocabulary.version,
            verified: false,
            openFoodFactsMatch: false,
            pickedAttributes: API.BeanAttributes(process: try StoreFixtures.first(Vocabulary.Process.self)),
            operatorAttributes: API.BeanAttributes(),
            catalogueCoffee: API.BeanCatalogueCoffee(catalogueCoffeeId: FakeSyncBackend.id(901), name: "Made-up Lot", coffeedbUrl: coffeeURL)
        )
        return ShelfBeanSummary(apiBean: bean)
    }

    private func describedSummary() throws -> ShelfBeanSummary {
        ShelfBeanSummary(StoredBean(API.BeanCreate(vocabularyVersion: Vocabulary.version, attributes: API.BeanAttributes())))
    }

    private var labels: ShareCardLabels {
        ShareCardLabels(method: { "M:" + $0.rawValue }, criterion: { "C:" + $0.rawValue }, attribute: { "A:" + $0.valueID })
    }

    private func rating(_ score: Double) -> RatingValues {
        var scores: [String: Double] = [:]
        for criterion in Vocabulary.Criterion.allCases {
            scores[criterion.rawValue] = score
        }
        return RatingValues(scores: scores, flavourNotes: Vocabulary.FlavourNote.allCases.prefix(1).map(\.rawValue))
    }

    private func averages(entry: UUID, scores: [Double]) throws -> CoffeeAverages {
        let method = try XCTUnwrap(Vocabulary.Method.allCases.first)
        let brews = scores.map { score in
            StatisticsBrew(brewedAt: Date(), method: method, bean: nil, rating: rating(score), shelfEntryID: entry, id: UUID())
        }
        return StatisticsRules.coffeeAverages(of: brews, shelfEntry: entry)
    }

    // MARK: - What the models accept

    /// Every stored property of a model, by name, with every nested value; fails on a forbidden name or type.
    private func assertOnlyLabelsAndNumbers(_ value: Any, path: String = "card", file: StaticString = #filePath, line: UInt = #line) {
        let forbidden = ["own", "note", "photo", "picture", "image", "url", "link"]
        for child in Mirror(reflecting: value).children {
            let name = child.label ?? ""
            let lower = name.lowercased()
            for word in forbidden where lower.contains(word) {
                XCTFail("\(path).\(name) looks like a \(word)", file: file, line: line)
            }
            let child = child.value
            switch child {
            case is ShelfBeanSummary, is StoredBean, is UIImage, is Data, is URL, is Image:
                XCTFail("\(path).\(name) holds a \(type(of: child))", file: file, line: line)
            case is String, is Int, is Double, is Bool:
                continue
            default:
                assertOnlyLabelsAndNumbers(child, path: "\(path).\(name)", file: file, line: line)
            }
        }
    }

    func testTheYearReviewCardTakesOnlyLabelsNumbersAndTheCatalogueName() throws {
        let method = try XCTUnwrap(Vocabulary.Method.allCases.first)
        let bag = CoffeeYearBag(id: UUID(), summary: try catalogueSummary().named(ownName, maker: ownMaker).withCatalogueRoaster("Made-up Roasters"))
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = try XCTUnwrap(TimeZone(identifier: "UTC"))
        let date = try XCTUnwrap(ISO8601DateFormatter().date(from: "2026-05-10T08:00:00Z"))
        let brews = [
            CoffeeYearBrew(brewedAt: date, method: method, bag: bag, rating: rating(4), doseDg: 180, priceBand: Vocabulary.PriceBand.allCases.first),
            CoffeeYearBrew(brewedAt: date.addingTimeInterval(3600), method: method, bag: bag, rating: rating(5)),
        ]
        let card = YearReviewCard.make(CoffeeYear.compute(brews, year: 2026, calendar: calendar), labels: labels)
        XCTAssertEqual(card.year, 2026)
        XCTAssertEqual(card.cups, 2)
        XCTAssertEqual(card.monthCups, [0, 0, 0, 0, 2, 0, 0, 0, 0, 0, 0, 0])
        XCTAssertEqual(card.best.count, 1)
        XCTAssertEqual(card.best.first?.methodLabel, "M:" + method.rawValue)
        XCTAssertEqual(card.best.first?.catalogueCoffeeName, "Made-up Lot", "the catalogue's name, not the own name")
        XCTAssertEqual(card.best.first?.overall, 4.5)
        assertOnlyLabelsAndNumbers(card)
        let text = String(describing: card)
        XCTAssertFalse(text.contains(ownName), "the own name reached the image")
        XCTAssertFalse(text.contains(ownMaker), "the own maker reached the image")
    }

    func testABagThePersonDescribedHasNoNameOnTheYearReview() throws {
        let method = try XCTUnwrap(Vocabulary.Method.allCases.first)
        let bag = CoffeeYearBag(id: UUID(), summary: try describedSummary().named(ownName, maker: ownMaker))
        let date = try XCTUnwrap(ISO8601DateFormatter().date(from: "2026-05-10T08:00:00Z"))
        let brews = [
            CoffeeYearBrew(brewedAt: date, method: method, bag: bag, rating: rating(4)),
            CoffeeYearBrew(brewedAt: date, method: method, bag: bag, rating: rating(4)),
        ]
        let card = YearReviewCard.make(CoffeeYear.compute(brews, year: 2026, calendar: Calendar(identifier: .gregorian)), labels: labels)
        XCTAssertEqual(card.best.count, 1)
        XCTAssertNil(card.best.first?.catalogueCoffeeName)
        XCTAssertFalse(String(describing: card).contains(ownName))
    }

    func testTheRatingCardTakesTheCatalogueNameAndMakerAndTheOwnMeans() throws {
        let entry = UUID()
        let summary = try catalogueSummary().named(ownName, maker: ownMaker).withCatalogueRoaster("Made-up Roasters")
        let card = try XCTUnwrap(RatingCard.make(summary: summary, averages: try averages(entry: entry, scores: [4, 5]), labels: labels))
        XCTAssertEqual(card.catalogueCoffeeName, "Made-up Lot")
        XCTAssertEqual(card.catalogueMakerName, "Made-up Roasters", "the catalogue's roaster, never the own maker")
        XCTAssertEqual(card.overall, 4.5)
        XCTAssertEqual(card.ratedBrews, 2)
        XCTAssertEqual(card.scores.count, Vocabulary.Criterion.allCases.count - 1, "overall is the big number, the others are rows")
        XCTAssertFalse(card.scores.contains { $0.label == "C:" + Vocabulary.Criterion.overall.rawValue })
        XCTAssertFalse(card.attributeLabels.isEmpty)
        assertOnlyLabelsAndNumbers(card)
        let text = String(describing: card)
        XCTAssertFalse(text.contains(ownName))
        XCTAssertFalse(text.contains(ownMaker))
        for note in Vocabulary.FlavourNote.allCases.prefix(1) {
            XCTAssertFalse(text.contains(note.rawValue), "a note reached the image")
        }
    }

    func testNoRatingCardWithoutACatalogueCoffeeOrARatedBrew() throws {
        let entry = UUID()
        XCTAssertNil(RatingCard.make(summary: try describedSummary().named(ownName), averages: try averages(entry: entry, scores: [4]), labels: labels))
        XCTAssertNil(RatingCard.make(summary: try catalogueSummary(), averages: try averages(entry: entry, scores: []), labels: labels))
    }

    // MARK: - Rendering

    func testBothImagesRenderAtTheFixedWidth() throws {
        let locale = Locale(identifier: "en_US")
        let year = YearReviewCard(
            year: 2026,
            cups: 42,
            monthCups: [1, 2, 3, 4, 5, 6, 7, 6, 5, 2, 1, 0],
            best: [YearReviewCard.Best(methodLabel: "Espresso", catalogueCoffeeName: "Made-up Lot", attributeLabels: ["Ethiopia", "Washed"], overall: 4.5)],
            scaleMaximum: 5
        )
        let yearImage = try XCTUnwrap(ShareImageRenderer.image(of: YearReviewImageView(card: year, locale: locale), locale: locale))
        XCTAssertEqual(yearImage.size.width, ShareCardLayout.width, accuracy: 1)
        XCTAssertEqual(yearImage.scale, ShareCardLayout.scale)
        XCTAssertGreaterThan(yearImage.size.height, 200)

        let rating = RatingCard(
            catalogueCoffeeName: "Made-up Lot",
            catalogueMakerName: "Made-up Roasters",
            attributeLabels: ["Ethiopia"],
            overall: 4.5,
            scores: [ShareCardScore(label: "Aroma", value: 4)],
            ratedBrews: 2,
            scaleMaximum: 5
        )
        let ratingImage = try XCTUnwrap(ShareImageRenderer.image(of: RatingCardImageView(card: rating, locale: locale), locale: locale))
        XCTAssertEqual(ratingImage.size.width, ShareCardLayout.width, accuracy: 1)
        XCTAssertGreaterThan(ratingImage.size.height, 200)
    }

    func testEveryShareStringHasEnglishAndGermanText() throws {
        for language in ["en", "de"] {
            let path = try XCTUnwrap(Bundle(for: AppBundleToken.self).path(forResource: language, ofType: "lproj"))
            let bundle = try XCTUnwrap(Bundle(path: path))
            for key in ["share.year.title", "share.rating.title", "share.hint", "coffee_year.share", "bag.share_rating", "share.score_of %@ %@"] {
                XCTAssertNotEqual(bundle.localizedString(forKey: key, value: key, table: nil), key, "\(key) has no \(language) text")
            }
        }
    }
}
