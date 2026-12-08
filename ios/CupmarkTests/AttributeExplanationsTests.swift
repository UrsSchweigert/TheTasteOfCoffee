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
            keys.insert(AttributeExplanations.key(for: item))
        }
        for item in Vocabulary.Variety.allCases where !AttributeExplanations.unexplained.contains(item.rawValue) {
            keys.insert(AttributeExplanations.key(for: item))
        }
        for item in Vocabulary.Process.allCases where !AttributeExplanations.unexplained.contains(item.rawValue) {
            keys.insert(AttributeExplanations.key(for: item))
        }
        return keys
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
                let text = AttributeExplanations.text(for: item, language: language, bundle: appBundle)
                if AttributeExplanations.unexplained.contains(item.rawValue) {
                    XCTAssertNil(text, "\(AttributeExplanations.key(for: item)) says nothing about a coffee and has no text", file: file, line: line)
                    continue
                }
                guard let text else {
                    XCTFail("\(AttributeExplanations.key(for: item)) has no \(language.rawValue) explanation", file: file, line: line)
                    continue
                }
                XCTAssertFalse(text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty, file: file, line: line)
                XCTAssertLessThanOrEqual(text.count, AttributeExplanations.maximumLength, "\(AttributeExplanations.key(for: item)) in \(language.rawValue) is too long", file: file, line: line)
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
            let facts = CatalogueBrowse.facts(attributes, vocabulary: vocabulary, language: language, bundle: appBundle)
            XCTAssertEqual(facts.map(\.field), [.origin, .variety, .process, .roastLevel])
            XCTAssertEqual(facts.map(\.explanation), [
                AttributeExplanations.text(for: origin, language: language, bundle: appBundle),
                AttributeExplanations.text(for: variety, language: language, bundle: appBundle),
                AttributeExplanations.text(for: process, language: language, bundle: appBundle),
                nil
            ])
            XCTAssertNotNil(facts.first?.explanation)
        }
        let unexplained = try XCTUnwrap(Vocabulary.Process(rawValue: "unknown"))
        let plain = CatalogueBrowse.facts(API.BeanAttributes(process: unexplained), vocabulary: vocabulary, language: .en, bundle: appBundle)
        XCTAssertEqual(plain.map(\.explanation), [nil], "an id without a text has the row as before")
    }
}
