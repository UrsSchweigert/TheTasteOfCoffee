import SwiftUI
import UIKit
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

    /// The first swipe on an unset row gives a value from the middle of the scale, one step up or down.
    /// A touch off the row sets nothing (M2-T140 review): in a Form the cell passes a tap beside the beans, on the
    /// title or on the question to the row's gesture, and a drag can start there too.
    func testATouchOffTheRowFindsNoBean() throws {
        let rules = try rules
        let width = 220.0
        let height = 44.0
        // On the row, edges included.
        XCTAssertEqual(rules.bean(atX: 0, y: 0, width: width, height: height), 1)
        XCTAssertEqual(rules.bean(atX: 154, y: 22, width: width, height: height), 4)
        XCTAssertEqual(rules.bean(atX: width, y: height, width: width, height: height), 5)
        // Right of the beans (where a tap set 5), left of them, on the title and question above, below the row.
        for (x, y) in [(239.0, 22.0), (width + 0.5, 22.0), (-0.5, 22.0), (-20.0, 22.0), (40.0, -40.0), (40.0, -0.5), (40.0, height + 0.5), (300.0, -60.0)] {
            XCTAssertNil(rules.bean(atX: x, y: y, width: width, height: height), "a tap at \(x), \(y)")
            XCTAssertFalse(rules.isOnRow(x: x, y: y, width: width, height: height), "a drag starting at \(x), \(y)")
        }
        XCTAssertTrue(rules.isOnRow(x: 110, y: 22, width: width, height: height))
        XCTAssertFalse(rules.isOnRow(x: 0, y: 0, width: 0, height: height), "a row without width")
    }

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

    // MARK: - VoiceOver on a real row (M2-T140)

    /// Records what the row sets through its binding. Only the main actor uses it.
    private final class Recorder: Sendable {
        private let state = Locked<(value: Double?, sets: Int)>((nil, 0))

        var value: Double? { state.value.value }
        var sets: Int { state.value.sets }

        /// A set of the control's value: kept, and counted.
        func set(_ value: Double?) {
            state.change { state in
                state.value = value
                state.sets += 1
            }
        }
    }

    /// The accessibility element with `identifier` under `root`, as UIKit gives it to VoiceOver: through each
    /// object's `accessibilityElements` (or its indexed elements) and the subviews of a view.
    @MainActor
    private func element(_ identifier: String, under root: NSObject, depth: Int = 0) -> NSObject? {
        // SwiftUI's elements answer `accessibilityIdentifier` without declaring the protocol to Swift.
        let selector = NSSelectorFromString("accessibilityIdentifier")
        if root.isAccessibilityElement, root.responds(to: selector), root.value(forKey: "accessibilityIdentifier") as? String == identifier {
            return root
        }
        guard depth < 40 else {
            return nil
        }
        var children: [NSObject] = []
        if let elements = root.accessibilityElements {
            children += elements.compactMap { item in item as? NSObject }
        } else {
            let count = root.accessibilityElementCount()
            if count != NSNotFound, count > 0 {
                for index in 0..<count {
                    if let child = root.accessibilityElement(at: index) as? NSObject {
                        children.append(child)
                    }
                }
            }
        }
        if let view = root as? UIView {
            children += view.subviews
        }
        for child in children {
            if let found = element(identifier, under: child, depth: depth + 1) {
                return found
            }
        }
        return nil
    }

    /// SwiftUI builds its accessibility elements only while an assistive technology or UI automation is on. A UI test
    /// turns automation on for the app it drives; a unit test turns it on for its own process, as UI automation does,
    /// through libAccessibility (test code only, never in the app).
    /// Returns false when the switch is not there (another iOS version may not have it).
    @MainActor
    @discardableResult
    private static func setAccessibilityAutomation(_ enabled: Bool) -> Bool {
        guard let library = dlopen("/usr/lib/libAccessibility.dylib", RTLD_NOW),
              let symbol = dlsym(library, "_AXSSetAutomationEnabled") else {
            return false
        }
        typealias SetEnabled = @convention(c) (Int32) -> Void
        unsafeBitCast(symbol, to: SetEnabled.self)(enabled ? 1 : 0)
        return true
    }

    /// Hosts one row in a window and returns its accessibility element.
    @MainActor
    private func hostedRow(_ recorder: Recorder) throws -> (window: UIWindow, row: NSObject) {
        let binding = Binding<Double?>(
            get: { recorder.value },
            set: { value in
                recorder.set(value)
            }
        )
        let control = BeanRatingControl(title: "Aroma", rules: try rules, value: binding, identifier: "bean-row-under-test", question: "How good does it smell?")
        guard Self.setAccessibilityAutomation(true) else {
            throw XCTSkip("libAccessibility has no _AXSSetAutomationEnabled on this iOS, so SwiftUI builds no accessibility tree in a unit test")
        }
        let host = UIHostingController(rootView: control)
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 300))
        window.rootViewController = host
        window.makeKeyAndVisible()
        host.view.layoutIfNeeded()
        var row: NSObject?
        for _ in 0..<20 where row == nil {
            RunLoop.main.run(until: Date().addingTimeInterval(0.05))
            row = element("bean-row-under-test", under: host.view)
        }
        guard let row else {
            throw XCTSkip("SwiftUI built no accessibility element for the row on this iOS (private automation switch), so the double tap cannot be checked here")
        }
        return (window, row)
    }

    /// A VoiceOver double tap on the row sets nothing (M2-T140). VoiceOver activates an element with
    /// `accessibilityActivate()`; when the element does not handle it (returns false), VoiceOver sends a touch at the
    /// element's activation point instead. Without the row's own empty default action SwiftUI did not handle it, and
    /// the touch at the activation point, the middle of the row, was a tap on the third bean (checked by removing the
    /// action: `accessibilityActivate()` then returns false with the point in the middle). With it the activation is
    /// handled and sets nothing. Swipes up and down still set the value, and the row reads its label and hint.
    @MainActor
    func testAVoiceOverDoubleTapOnTheRowSetsNothing() throws {
        let rules = try rules
        let recorder = Recorder()
        defer {
            Self.setAccessibilityAutomation(false)
        }
        let hosted = try hostedRow(recorder)
        let row = hosted.row
        XCTAssertEqual(row.accessibilityLabel, "Aroma")
        XCTAssertEqual(row.accessibilityHint, "How good does it smell?")
        XCTAssertTrue(row.accessibilityTraits.contains(.adjustable))
        XCTAssertFalse(row.accessibilityTraits.contains(.button), "read as adjustable, not as a button: \(row.accessibilityTraits.rawValue)")
        // Where VoiceOver would touch if the activation were not handled: the middle of the row, the third bean.
        let frame = row.accessibilityFrame
        let fraction = Double((row.accessibilityActivationPoint.x - frame.minX) / max(frame.width, 1))
        XCTAssertEqual(rules.tapped(bean: rules.bean(atFraction: fraction), current: nil), 3, "the touch it replaces")

        XCTAssertTrue(row.accessibilityActivate(), "the double tap is handled by the row, so VoiceOver sends no touch")
        RunLoop.main.run(until: Date().addingTimeInterval(0.2))
        XCTAssertEqual(recorder.sets, 0, "a double tap set a value")
        XCTAssertNil(recorder.value)

        row.accessibilityIncrement()
        RunLoop.main.run(until: Date().addingTimeInterval(0.2))
        XCTAssertEqual(recorder.value, rules.adjusted(nil, up: true), "a swipe up still sets the value")
        XCTAssertEqual(recorder.sets, 1)

        XCTAssertTrue(row.accessibilityActivate())
        RunLoop.main.run(until: Date().addingTimeInterval(0.2))
        XCTAssertEqual(recorder.sets, 1, "a double tap on a set row changes nothing either")
        XCTAssertEqual(recorder.value, rules.adjusted(nil, up: true))
        withExtendedLifetime(hosted.window) {}
    }
}
