import XCTest
@testable import Cupmark

/// The explanations of origins, varieties and processes (M7-T114, ADR 0076 point 7): one text in each language for
/// every id of the app's vocabulary except the three that say nothing, each within the limit, and no key that
/// names an id the vocabulary does not have. The ids come from the generated vocabulary; no list is kept here.
final class AttributeExplanationsTests: XCTestCase {
    private var appBundle: Bundle { Bundle(for: AppBundleToken.self) }

    /// The catalogue keys every id of the three lists should have.
    private var expectedKeys: Set<String> {
        var keys: Set<String> = []
        for item in Vocabulary.Origin.allCases where !AttributeExplanations.unexplained.contains(item.rawValue) {
            keys.formUnion(wordingKeys(item))
        }
        for item in Vocabulary.Variety.allCases where !AttributeExplanations.unexplained.contains(item.rawValue) {
            keys.formUnion(wordingKeys(item))
        }
        for item in Vocabulary.Process.allCases where !AttributeExplanations.unexplained.contains(item.rawValue) {
            keys.formUnion(wordingKeys(item))
        }
        return keys
    }

    private func wordingKeys<Item: VocabularyItem>(_ item: Item) -> [String] {
        (0..<AttributeExplanations.wordings).map { AttributeExplanations.key(for: item, wording: $0) }
    }

    private func texts<Item: VocabularyItem>(_ item: Item, _ language: VocabularyLanguage) -> [String] {
        (0..<AttributeExplanations.wordings).compactMap { AttributeExplanations.text(for: item, language: language, wording: $0, bundle: appBundle) }
    }

    /// The compiled table of a language, as the app reads it.
    private func table(_ language: VocabularyLanguage) throws -> [String: String] {
        let lproj = try XCTUnwrap(appBundle.path(forResource: language.rawValue, ofType: "lproj"))
        let bundle = try XCTUnwrap(Bundle(path: lproj))
        let url = try XCTUnwrap(bundle.url(forResource: AttributeExplanations.table, withExtension: "strings"), "no \(language.rawValue) table")
        let table = try XCTUnwrap(NSDictionary(contentsOf: url) as? [String: String])
        return table
    }

    private func check<Item: VocabularyItem>(_ type: Item.Type, file: StaticString = #filePath, line: UInt = #line) {
        for item in Item.allCases {
            for language in VocabularyLanguage.allCases {
                let name = "\(AttributeExplanations.key(for: item)) in \(language.rawValue)"
                let texts = texts(item, language)
                if AttributeExplanations.unexplained.contains(item.rawValue) {
                    XCTAssertEqual(texts, [], "\(name) says nothing about a coffee and has no text", file: file, line: line)
                    continue
                }
                XCTAssertEqual(texts.count, AttributeExplanations.wordings, "\(name) lacks a wording", file: file, line: line)
                XCTAssertEqual(Set(texts).count, texts.count, "\(name) has two identical wordings", file: file, line: line)
                for text in texts {
                    XCTAssertFalse(text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty, file: file, line: line)
                    XCTAssertLessThanOrEqual(text.count, AttributeExplanations.maximumLength, "\(name) is too long: \(text)", file: file, line: line)
                }
                // Enough different first words that three blocks of one page can always differ.
                XCTAssertGreaterThanOrEqual(Set(texts.map(AttributeExplanations.opening(of:))).count, 3, "\(name) starts too alike", file: file, line: line)
            }
        }
    }

    func testEveryOriginVarietyAndProcessHasAnExplanationInBothLanguagesWithinTheLimit() {
        check(Vocabulary.Origin.self)
        check(Vocabulary.Variety.self)
        check(Vocabulary.Process.self)
    }

    func testNoExplanationKeyNamesAnUnknownId() throws {
        for language in VocabularyLanguage.allCases {
            let keys = Set(try table(language).keys)
            XCTAssertEqual(keys.subtracting(expectedKeys), [], "\(language.rawValue): keys that name no id of the vocabulary")
            XCTAssertEqual(expectedKeys.subtracting(keys), [], "\(language.rawValue): ids without a text")
        }
    }

    func testTheTwoLanguagesHaveTheirOwnTexts() throws {
        let english = try table(.en)
        let german = try table(.de)
        for key in expectedKeys {
            XCTAssertNotEqual(english[key], german[key], "\(key) is not translated")
        }
    }

    func testAnIdOfAnotherListHasNoExplanation() throws {
        let roast = try StoreFixtures.first(Vocabulary.RoastLevel.self)
        XCTAssertNil(AttributeExplanations.text(for: roast, language: .en, bundle: appBundle))
    }

    func testTheCoffeePageCarriesTheExplanationOfOriginVarietyAndProcessAndNoneForTheRest() throws {
        let vocabulary = try VocabularyStore.load(from: appBundle)
        let origin = try StoreFixtures.first(Vocabulary.Origin.self)
        let variety = try StoreFixtures.first(Vocabulary.Variety.self)
        let process = try StoreFixtures.first(Vocabulary.Process.self)
        let roast = try StoreFixtures.first(Vocabulary.RoastLevel.self)
        let attributes = API.BeanAttributes(process: process, roastLevel: roast, origin: origin, variety: variety)
        for language in VocabularyLanguage.allCases {
            let facts = CatalogueBrowse.facts(attributes, vocabulary: vocabulary, language: language, coffeeID: "coffee-1", bundle: appBundle)
            XCTAssertEqual(facts.map(\.field), [.origin, .variety, .process, .roastLevel])
            XCTAssertTrue(texts(origin, language).contains(facts[0].explanation ?? ""))
            XCTAssertTrue(texts(variety, language).contains(facts[1].explanation ?? ""))
            XCTAssertTrue(texts(process, language).contains(facts[2].explanation ?? ""))
            XCTAssertNil(facts[3].explanation)
        }
        let unexplained = try XCTUnwrap(Vocabulary.Process(rawValue: "unknown"))
        let plain = CatalogueBrowse.facts(API.BeanAttributes(process: unexplained), vocabulary: vocabulary, language: .en, bundle: appBundle)
        XCTAssertEqual(plain.map(\.explanation), [nil], "an id without a text has the row as before")
    }

    func testACoffeePageReadsTheSameEveryTimeAndCoffeesDiffer() throws {
        let vocabulary = try VocabularyStore.load(from: appBundle)
        let attributes = API.BeanAttributes(origin: try StoreFixtures.first(Vocabulary.Origin.self))
        var seen: Set<String> = []
        var changes = 0
        var last: String?
        for number in 0..<40 {
            let id = "01JD0000000000000000000\(100 + number)"
            let first = CatalogueBrowse.facts(attributes, vocabulary: vocabulary, language: .en, coffeeID: id, bundle: appBundle).first?.explanation
            XCTAssertEqual(first, CatalogueBrowse.facts(attributes, vocabulary: vocabulary, language: .en, coffeeID: id, bundle: appBundle).first?.explanation)
            let text = try XCTUnwrap(first)
            seen.insert(text)
            changes += text == last ? 0 : 1
            last = text
        }
        XCTAssertEqual(seen.count, AttributeExplanations.wordings, "every wording is used")
        XCTAssertGreaterThan(changes, 25, "neighbouring coffees tend to differ")
    }

    func testNoTwoBlocksOfOnePageStartAlike() throws {
        let vocabulary = try VocabularyStore.load(from: appBundle)
        for language in VocabularyLanguage.allCases {
            for (index, origin) in Vocabulary.Origin.allCases.enumerated() {
                let attributes = API.BeanAttributes(
                    process: Vocabulary.Process.allCases[index % Vocabulary.Process.allCases.count],
                    origin: origin,
                    variety: Vocabulary.Variety.allCases[index % Vocabulary.Variety.allCases.count]
                )
                for number in 0..<10 {
                    let openings = CatalogueBrowse.facts(attributes, vocabulary: vocabulary, language: language, coffeeID: "c\(number)", bundle: appBundle)
                        .compactMap(\.explanation)
                        .map(AttributeExplanations.opening(of:))
                    XCTAssertEqual(Set(openings).count, openings.count, "\(language.rawValue) \(origin.rawValue) c\(number): \(openings)")
                }
            }
        }
    }
}
