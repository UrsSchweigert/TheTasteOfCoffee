import UIKit
import XCTest
@testable import Cupmark

/// The brew tutorials (M10-T5, M10-T7, ADR 0082 as amended by ADR 0092): every method has a tutorial, a shipped hero that
/// names an asset, and a text in each language of the catalogue; the card model and the position of the screen.
final class TutorialContentTests: XCTestCase {
    private var appBundle: Bundle { Bundle(for: AppBundleToken.self) }

    private func bundle(_ language: String) throws -> Bundle {
        let path = try XCTUnwrap(appBundle.path(forResource: language, ofType: "lproj"), "no \(language).lproj")
        return try XCTUnwrap(Bundle(path: path))
    }

    /// A test fails when a method of the vocabulary has no tutorial, no hero, or a hero that names no asset (M10-T7).
    @MainActor
    func testEveryMethodOfTheVocabularyHasATutorialAndAHeroThatShips() {
        XCTAssertEqual(Set(TutorialCatalogue.steps.keys), Set(Vocabulary.Method.allCases.map(\.rawValue)), "the tutorials are not the methods of the vocabulary")
        for method in Vocabulary.Method.allCases {
            guard let content = TutorialContent(methodID: method.rawValue) else {
                XCTFail("\(method.rawValue) has no tutorial")
                continue
            }
            XCTAssertTrue((5...8).contains(content.stepCount), "\(method.rawValue) has \(content.stepCount) steps")
            guard let hero = content.heroPicture else {
                XCTFail("\(method.rawValue) has no hero picture")
                continue
            }
            XCTAssertNotNil(UIImage(named: hero), "the hero \(hero) of \(method.rawValue) points to no asset")
        }
    }

    /// Every step has its text in English and German, and every text key belongs to its method (M10-T7).
    func testEveryStepHasItsTextInEnglishAndGerman() throws {
        let english = try bundle("en")
        let german = try bundle("de")
        for (methodID, steps) in TutorialCatalogue.steps {
            for step in steps {
                XCTAssertTrue(step.textKey.hasPrefix("tutorial.\(methodID)."), "\(step.textKey) is not a key of \(methodID)")
                for (language, lookup) in [("en", english), ("de", german)] {
                    let text = lookup.localizedString(forKey: step.textKey, value: step.textKey, table: nil)
                    XCTAssertNotEqual(text, step.textKey, "\(step.textKey) has no \(language) text")
                    XCTAssertFalse(text.trimmingCharacters(in: .whitespaces).isEmpty, "\(step.textKey) is empty in \(language)")
                }
            }
        }
    }

    func testAMethodWithoutATutorialGivesNone() {
        XCTAssertNil(TutorialContent(methodID: "no_such_method"))
        XCTAssertNil(TutorialContent(methodID: "espresso", catalogue: [:]))
    }

    func testTheStepsKeepTheirOrderAndTheHeroShowsOnTheFirstCardOnly() throws {
        let steps = [
            TutorialStepSpec(id: "first", textKey: "tutorial.x.first", picture: "tutorial_x_first", safety: false),
            TutorialStepSpec(id: "second", textKey: "tutorial.x.second", picture: "tutorial_x_second", safety: true),
            TutorialStepSpec(id: "third", textKey: "tutorial.x.third", picture: "tutorial_x_third", safety: false),
        ]
        let content = try XCTUnwrap(TutorialContent(methodID: "x", catalogue: ["x": steps], heroes: ["x": "tutorial_x_second"]))
        XCTAssertEqual(content.steps.map(\.id), ["first", "second", "third"])
        XCTAssertEqual(content.step(at: 1)?.safety, true)
        XCTAssertNil(content.step(at: 3))
        XCTAssertEqual(content.picture(forStepAt: 0), "tutorial_x_second", "the hero is the first card's picture")
        XCTAssertNil(content.picture(forStepAt: 1, exists: { _ in false }), "a step without an asset has no picture")
        XCTAssertNil(content.picture(forStepAt: 2, exists: { _ in false }))
        XCTAssertEqual(content.picture(forStepAt: 1, exists: { _ in true }), "tutorial_x_second", "a later card shows its own step's picture")
        XCTAssertEqual(content.picture(forStepAt: 2, exists: { $0 == "tutorial_x_third" }), "tutorial_x_third")
        XCTAssertNil(content.picture(forStepAt: 9, exists: { _ in true }))
    }

    /// Every step of every shipped tutorial has its picture in the bundle (M10-T82, ADR 0092 addendum).
    func testEveryStepOfEveryTutorialHasAPictureInTheBundle() {
        var count = 0
        for (method, steps) in TutorialCatalogue.steps {
            for step in steps {
                count += 1
                XCTAssertNotNil(UIImage(named: step.picture), "\(method)/\(step.id): no asset \(step.picture)")
            }
        }
        XCTAssertEqual(count, 97)
        for method in Vocabulary.Method.allCases {
            guard let content = TutorialContent(methodID: method.rawValue) else { continue }
            for index in 0..<content.stepCount {
                XCTAssertNotNil(content.picture(forStepAt: index), "\(method.rawValue) card \(index) shows no picture")
            }
        }
    }

    func testAMethodWithoutAHeroHasNoPictureAtAll() throws {
        let steps = [TutorialStepSpec(id: "only", textKey: "tutorial.x.only", picture: "tutorial_x_only", safety: false)]
        let content = try XCTUnwrap(TutorialContent(methodID: "x", catalogue: ["x": steps], heroes: [:]))
        XCTAssertNil(content.heroPicture)
        XCTAssertNil(content.picture(forStepAt: 0, exists: { _ in false }))
        XCTAssertEqual(content.picture(forStepAt: 0, exists: { _ in true }), "tutorial_x_only")
    }

    func testThePositionStartsOnTheFirstCardAndStaysInsideTheSteps() {
        var position = TutorialPosition(count: 3)
        XCTAssertTrue(position.isFirst)
        XCTAssertFalse(position.isLast)
        position.back()
        XCTAssertEqual(position.index, 0, "back from the first card stays")
        position.next()
        position.next()
        XCTAssertEqual(position.index, 2)
        XCTAssertTrue(position.isLast)
        position.next()
        XCTAssertEqual(position.index, 2, "next from the last card stays")
        position.back()
        XCTAssertEqual(position.index, 1)
        XCTAssertFalse(position.isLast)
    }

    func testSelectingACardOutsideTheStepsIsIgnored() {
        var position = TutorialPosition(count: 4)
        position.select(3)
        XCTAssertEqual(position.index, 3)
        position.select(4)
        position.select(-1)
        XCTAssertEqual(position.index, 3)
    }

    func testAnEmptyTutorialHasOneCardThatIsFirstAndLast() {
        var position = TutorialPosition(count: 0)
        XCTAssertTrue(position.isFirst)
        XCTAssertTrue(position.isLast)
        position.next()
        position.select(0)
        XCTAssertEqual(position.index, 0)
    }
}
