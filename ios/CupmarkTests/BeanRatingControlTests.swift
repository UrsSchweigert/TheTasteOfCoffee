import XCTest
@testable import Cupmark

/// The rules of the bean rating control (M2-T139): the tap rule for every bean, the drag, the VoiceOver steps, the
/// fill of each bean and the markers' places, and that no input leaves the scale. The scale is the vocabulary's newest
/// one (v6, 1 to 5 in half steps), taken from the generated scales, not typed.
final class BeanRatingControlTests: XCTestCase {
    private var scale: VocabularyRange {
        get throws {
            let newest = try XCTUnwrap(Vocabulary.scoreScales.keys.max())
            return try XCTUnwrap(Vocabulary.scoreScales[newest])
        }
    }

    private var rules: BeanRatingRules {
        get throws {
            BeanRatingRules(scale: try scale)
        }
    }

    func testFiveBeansOnTheBeanScale() throws {
        let rules = try rules
        XCTAssertEqual(rules.beanCount, 5)
        XCTAssertEqual(rules.scale.minimum, 1)
        XCTAssertEqual(rules.scale.multipleOf, 0.5)
    }

    /// First tap: the bean's whole value; second: the half below; third: the whole again. The first bean stays 1.
    func testTheTapRuleForEveryBean() throws {
        let rules = try rules
        for bean in 1...rules.beanCount {
            let whole = Double(bean)
            let first = rules.tapped(bean: bean, current: nil)
            XCTAssertEqual(first, whole, "bean \(bean), first tap")
            let second = rules.tapped(bean: bean, current: first)
            let third = rules.tapped(bean: bean, current: second)
            if bean == 1 {
                XCTAssertEqual(second, 1, "a second tap on the first bean stays 1")
                XCTAssertEqual(third, 1)
            } else {
                XCTAssertEqual(second, whole - 0.5, "bean \(bean), second tap")
                XCTAssertEqual(third, whole, "bean \(bean), third tap")
            }
            // From another value a tap gives the bean's whole value.
            for other in stride(from: 1.0, through: 5.0, by: 0.5) where other != whole && other != whole - 0.5 {
                XCTAssertEqual(rules.tapped(bean: bean, current: other), whole, "bean \(bean) from \(other)")
            }
        }
        // 1.5 is two taps on the second bean.
        XCTAssertEqual(rules.tapped(bean: 2, current: rules.tapped(bean: 2, current: nil)), 1.5)
    }

    func testNoInputGivesLessThanOneOrMoreThanFive() throws {
        let rules = try rules
        let scale = rules.scale
        for bean in -2...8 {
            for current in [nil, 0.0, 1.0, 1.5, 5.0, 7.0] as [Double?] {
                XCTAssertTrue(scale.contains(rules.tapped(bean: bean, current: current)), "tap \(bean) from \(String(describing: current))")
            }
        }
        for fraction in stride(from: -0.5, through: 1.5, by: 0.01) {
            XCTAssertTrue(scale.contains(rules.value(atFraction: fraction)), "drag at \(fraction)")
        }
        var value: Double? = nil
        for _ in 0..<20 {
            value = rules.adjusted(value, up: true)
        }
        XCTAssertEqual(value, scale.maximum)
        for _ in 0..<20 {
            value = rules.adjusted(value, up: false)
        }
        XCTAssertEqual(value, scale.minimum)
    }

    func testADragSetsTheValueInHalfSteps() throws {
        let rules = try rules
        // Each bean is a fifth of the row: its leading half is the half below, its trailing half the whole value.
        XCTAssertEqual(rules.value(atFraction: 0), 1)
        XCTAssertEqual(rules.value(atFraction: 0.05), 1)
        XCTAssertEqual(rules.value(atFraction: 0.15), 1)
        XCTAssertEqual(rules.value(atFraction: 0.25), 1.5)
        XCTAssertEqual(rules.value(atFraction: 0.35), 2)
        XCTAssertEqual(rules.value(atFraction: 0.45), 2.5)
        XCTAssertEqual(rules.value(atFraction: 0.65), 3.5)
        XCTAssertEqual(rules.value(atFraction: 0.95), 5)
        XCTAssertEqual(rules.value(atFraction: 1), 5)
        XCTAssertEqual(rules.bean(atFraction: 0), 1)
        XCTAssertEqual(rules.bean(atFraction: 0.5), 3)
        XCTAssertEqual(rules.bean(atFraction: 1), 5)
    }

    /// The first swipe on an unset row gives a value as the rating slider does: from the middle, one step.
    func testVoiceOverMovesByOneHalfStep() throws {
        let rules = try rules
        XCTAssertEqual(rules.adjusted(nil, up: true), 3.5)
        XCTAssertEqual(rules.adjusted(nil, up: false), 2.5)
        XCTAssertEqual(rules.adjusted(3.5, up: true), 4)
        XCTAssertEqual(rules.adjusted(3.5, up: false), 3)
    }

    func testTheBeansFillToTheValueAndTheMarkersSitAtTheirExactPlace() throws {
        let rules = try rules
        XCTAssertEqual((1...5).map { bean in rules.fill(of: bean, value: 3.5) }, [1, 1, 1, 0.5, 0])
        XCTAssertEqual((1...5).map { bean in rules.fill(of: bean, value: nil) }, [0, 0, 0, 0, 0], "unset shows no value")
        XCTAssertEqual(rules.fraction(of: 3.8), 0.76, accuracy: 0.0001, "an average is not rounded to a half")
        XCTAssertEqual(rules.fraction(of: 5), 1)
    }

    func testTheValueIsReadOnTheScaleInBothLanguages() throws {
        let rules = try rules
        let app = Bundle(for: AppBundleToken.self)
        let english = try XCTUnwrap(app.path(forResource: "en", ofType: "lproj").flatMap(Bundle.init(path:)))
        let german = try XCTUnwrap(app.path(forResource: "de", ofType: "lproj").flatMap(Bundle.init(path:)))
        XCTAssertEqual(BeanRatingText.spoken(3.5, rules: rules, locale: Locale(identifier: "en_US"), bundle: english), "3.5 of 5")
        XCTAssertEqual(BeanRatingText.spoken(3.5, rules: rules, locale: Locale(identifier: "de_DE"), bundle: german), "3,5 von 5")
        XCTAssertEqual(BeanRatingText.spoken(nil, rules: rules, locale: Locale(identifier: "en_US"), bundle: english), "Not rated")
        XCTAssertEqual(BeanRatingText.spoken(nil, rules: rules, locale: Locale(identifier: "de_DE"), bundle: german), "Nicht bewertet")
    }
}
