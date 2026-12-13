import SwiftUI
import UIKit
import XCTest
@testable import Cupmark

/// The type hierarchy of the bag screen and the confirm screen (M2-T118, M2-T121): the product name is larger than
/// the section titles, which are larger than the text in the sections, at every Dynamic Type size, the accessibility
/// sizes included.
@MainActor
final class BagTypeScaleTests: XCTestCase {
    func testTheThreeStylesAreTitleTitle3AndSubheadline() {
        XCTAssertEqual(BagTypeScale.nameStyle, .title)
        XCTAssertEqual(BagTypeScale.sectionTitleStyle, .title3)
        XCTAssertEqual(BagTypeScale.textStyle, .subheadline)
    }

    func testAHeaderTakesItsOwnStyleThenTheScreensThenTitle2() {
        XCTAssertEqual(BagTypeScale.headerStyle(own: nil, screen: nil), .title2)
        XCTAssertEqual(BagTypeScale.headerStyle(own: nil, screen: BagTypeScale.sectionTitleStyle), .title3)
        XCTAssertEqual(BagTypeScale.headerStyle(own: .title2, screen: BagTypeScale.sectionTitleStyle), .title2)
    }

    /// Every screen of M2-T155 asks for the hierarchy; a pushed screen does not take it over from the one before.
    func testTheOtherScreensUseTheHierarchy() throws {
        let root = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .appendingPathComponent("Cupmark")
        let screens = [
            "Rating/RatingScreen.swift": 1, "BrewPhoto/BrewPhotoViewerScreen.swift": 1, "Brew/BrewFormScreen.swift": 1,
            "Brew/RecipeViews.swift": 1, "Brew/StartingPointViews.swift": 2, "Shelf/ShelfEntryEditorScreen.swift": 0,
            "Brew/BrewBagChoiceScreen.swift": 1, "BeanEntry/BeanEntryScreen.swift": 1,
        ]
        for (file, count) in screens {
            let source: String
            do {
                source = try String(contentsOf: root.appendingPathComponent(file), encoding: .utf8)
            } catch {
                throw XCTSkip("the sources are not readable from the test: \(error)")
            }
            XCTAssertEqual(source.components(separatedBy: ".bagTypeHierarchy()").count - 1, count, file)
        }
    }

    /// M14-T75: a long bag name takes two lines at most and shrinks to fit them; the floor keeps it readable, and the
    /// name's size still follows Dynamic Type (the floor is a share of it, not a size).
    func testALongNameIsTwoLinesAndShrinksToAFloorBeforeItIsCut() {
        XCTAssertEqual(BagTypeScale.nameLineLimit, 2)
        XCTAssertGreaterThan(BagTypeScale.nameMinimumScale, 0.5)
        XCTAssertLessThan(BagTypeScale.nameMinimumScale, 1)
    }

    /// M14-T75: the bag screen's name and the photo viewer's title both use the two-line rule, in the source.
    func testTheBagNameAndTheViewerTitleUseTheTwoLineRule() throws {
        let root = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .appendingPathComponent("Cupmark")
        for file in ["Shelf/BagHeader.swift", "BrewPhoto/BrewPhotoViewerScreen.swift"] {
            let source: String
            do {
                source = try String(contentsOf: root.appendingPathComponent(file), encoding: .utf8)
            } catch {
                throw XCTSkip("the sources are not readable from the test: \(error)")
            }
            XCTAssertTrue(source.contains(".lineLimit(BagTypeScale.nameLineLimit)"), file)
            XCTAssertTrue(source.contains(".minimumScaleFactor(BagTypeScale.nameMinimumScale)"), file)
        }
    }

    func testTheOrderHoldsAtEveryContentSizeAndTheSizesGrow() {
        let categories: [UIContentSizeCategory] = [
            .extraSmall, .small, .medium, .large, .extraLarge, .extraExtraLarge, .extraExtraExtraLarge,
            .accessibilityMedium, .accessibilityLarge, .accessibilityExtraLarge, .accessibilityExtraExtraLarge, .accessibilityExtraExtraExtraLarge,
        ]
        let styles = BagTypeScale.uiStyles
        var previous: (CGFloat, CGFloat, CGFloat) = (0, 0, 0)
        for category in categories {
            let traits = UITraitCollection(preferredContentSizeCategory: category)
            let name = UIFont.preferredFont(forTextStyle: styles.name, compatibleWith: traits).pointSize
            let title = UIFont.preferredFont(forTextStyle: styles.sectionTitle, compatibleWith: traits).pointSize
            let text = UIFont.preferredFont(forTextStyle: styles.text, compatibleWith: traits).pointSize
            XCTAssertGreaterThan(name, title, "\(category.rawValue): the name is the largest")
            XCTAssertGreaterThan(title, text, "\(category.rawValue): a section title is larger than the text")
            XCTAssertGreaterThanOrEqual(name, previous.0)
            XCTAssertGreaterThanOrEqual(title, previous.1)
            XCTAssertGreaterThanOrEqual(text, previous.2)
            previous = (name, title, text)
        }
    }
}
