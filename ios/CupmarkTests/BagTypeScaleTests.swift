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
