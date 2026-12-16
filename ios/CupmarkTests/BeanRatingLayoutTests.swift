import SwiftUI
import XCTest
@testable import Cupmark

/// The bean rating row on screen (M19-T54, additional coverage: `BeanRatingUITests.testEveryBeanIsATargetOf44PointsAndTheRowFitsAtALargeTextSize` stays, because it runs on the real harness screen with its navigation bar and German labels; this hosts the control alone in a plain scrolling column, English titles, no navigation bar):
/// every bean is at least 44 by 44 points and, at the largest accessibility text size, the row stays whole inside the
/// window, on the smallest phone as on the phone of the UI-test runs. The rules of the control are in
/// `BeanRatingControlTests`; the gestures stay in `BeanRatingUITests`.
@MainActor
final class BeanRatingLayoutTests: XCTestCase {
    private var rules: BeanRatingRules {
        get throws {
            let newest = try XCTUnwrap(Vocabulary.scoreScales.keys.max())
            return BeanRatingRules(scale: try XCTUnwrap(Vocabulary.scoreScales[newest]))
        }
    }

    /// The screen of the UI test this replaces: an unset row and a row with both markers (an own average of 3.8 and a
    /// community mean of 3.6, the UI test's values), in a scrolling column with the default padding.
    private func screen(_ rules: BeanRatingRules) -> some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 24) {
                BeanRatingControl(title: "Overall", rules: rules, value: .constant(nil), identifier: "bean-rating")
                BeanRatingControl(
                    title: "Aroma",
                    rules: rules,
                    value: .constant(3.0),
                    ownAverage: 3.8,
                    communityMean: 3.6,
                    identifier: "bean-rating-marked"
                )
            }
            .padding()
        }
    }

    /// Every bean is a target of 44 by 44 points and the row is five of them wide.
    func testEveryBeanIsATargetOf44PointsAndTheRowFitsAtTheLargestTextSize() throws {
        let rules = try rules
        for size in [HostedScreen.smallPhone, HostedScreen.standardPhone] {
            let hosted = try HostedScreen(screen(rules), size: size, textSize: HostedScreen.largestText)
            defer { hosted.close() }
            let window = CGRect(origin: .zero, size: size)
            for identifier in ["bean-rating", "bean-rating-marked"] {
                let row = try XCTUnwrap(hosted.element(identifier), "\(identifier) is not on the screen at \(size)")
                XCTAssertGreaterThanOrEqual(row.frame.height, 44, "\(identifier) at \(size): \(row.frame)")
                XCTAssertGreaterThanOrEqual(row.frame.width, 5 * 44, "\(identifier) at \(size): \(row.frame)")
                XCTAssertTrue(window.contains(row.frame), "the row \(identifier) is cut off at \(size): \(row.frame)")
            }
        }
        XCTAssertEqual(BeanRatingControl.beanTarget, 44, "the target of one bean")
        XCTAssertEqual(rules.beanCount, 5)
    }

    /// The unset row reads "Not rated" on its scale, and in German "Nicht bewertet" (the UI test ran in German).
    func testTheUnsetRowReadsNotRatedInBothLanguages() throws {
        let rules = try rules
        let hosted = try HostedScreen(screen(rules), size: HostedScreen.smallPhone, textSize: HostedScreen.largestText)
        defer { hosted.close() }
        let row = try XCTUnwrap(hosted.element("bean-rating"))
        XCTAssertEqual(row.label, "Overall")
        XCTAssertEqual(row.value, BeanRatingText.spoken(nil, rules: rules, locale: Locale(identifier: "en_US"), bundle: .main))

        let app = Bundle(for: AppBundleToken.self)
        let german = try XCTUnwrap(app.path(forResource: "de", ofType: "lproj").flatMap(Bundle.init(path:)))
        XCTAssertEqual(BeanRatingText.spoken(nil, rules: rules, locale: Locale(identifier: "de_DE"), bundle: german), "Nicht bewertet")
    }
}
