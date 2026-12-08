import SwiftUI
import UIKit

// The bean rating control (M2-T139, ADR 0057, docs/design/bean-rating-proposal.md "Proposed input" and
// "Indicators"): five beans per criterion, in half-bean steps, for vocabulary v6. The rating screen uses it for every
// criterion (M2-T140, `RatingBeanRow`). Nothing is typed (invariant 1): a tap, a drag across the row or a VoiceOver
// swipe.

/// The rules of the control, pure so they are tested without a view. The scale is passed in from the vocabulary
/// (`Vocabulary.scoreScales`), never typed: one bean per whole number up to the maximum.
struct BeanRatingRules: Equatable, Sendable {
    let scale: VocabularyRange

    init(scale: VocabularyRange) {
        self.scale = scale
    }

    /// The number of beans: one per whole value up to the maximum (five on the 1 to 5 scale).
    var beanCount: Int {
        max(1, Int(scale.maximum.rounded(.down)))
    }

    /// The value after a tap on bean `bean` (1 is the first). The first tap gives the bean's whole value, a second tap
    /// on the same bean the half below it, a third the whole value again. On the first bean a second tap keeps the
    /// minimum (a half bean there would be below the scale: 1.5 is two taps on the second bean). Always on the scale.
    func tapped(bean: Int, current: Double?) -> Double {
        let index = min(max(bean, 1), beanCount)
        let whole = Double(index)
        let half = whole - scale.multipleOf
        if let current, abs(current - whole) < 1e-9, half >= scale.minimum {
            return clamped(half)
        }
        return clamped(whole)
    }

    /// The bean under `fraction` of the row's width (0 is the leading edge), 1 to `beanCount`.
    func bean(atFraction fraction: Double) -> Int {
        let position = min(max(fraction, 0), 1) * Double(beanCount)
        return min(beanCount, Int(position.rounded(.down)) + 1)
    }

    /// Whether a touch at `x`, `y` lies on a row `width` by `height` points (edges included). In a Form the cell passes
    /// a tap anywhere in it (beside the beans, on the title or the question) to the row's gesture, so a touch off the
    /// row must set nothing (M2-T140 review: a tap right of the beans set 5 and Save rewrote an older rating).
    func isOnRow(x: Double, y: Double, width: Double, height: Double) -> Bool {
        width > 0 && height > 0 && x >= 0 && x <= width && y >= 0 && y <= height
    }

    /// The bean under a tap at `x`, `y` on a row `width` by `height` points, or nil when the tap is off the row.
    func bean(atX x: Double, y: Double, width: Double, height: Double) -> Int? {
        guard isOnRow(x: x, y: y, width: width, height: height) else {
            return nil
        }
        return bean(atFraction: x / width)
    }

    /// The value under `fraction` of the row's width while dragging: the leading half of a bean gives its half, the
    /// trailing half its whole value, in the scale's steps and never outside it.
    func value(atFraction fraction: Double) -> Double {
        let position = min(max(fraction, 0), 1) * Double(beanCount)
        let steps = (position / scale.multipleOf).rounded(.up)
        return clamped(steps * scale.multipleOf)
    }

    /// A VoiceOver swipe up (`up`) or down by one step. An unset row starts from the middle of the scale, so the first
    /// swipe gives the middle plus or minus one step (as the rating's sliders did before M2-T140).
    func adjusted(_ current: Double?, up: Bool) -> Double {
        let start = current ?? scale.middle
        let next = start + (up ? scale.multipleOf : -scale.multipleOf)
        return clamped(next)
    }

    /// How much of bean `bean` is filled for `value`: 0, a half, or all of it (1).
    func fill(of bean: Int, value: Double?) -> Double {
        guard let value else {
            return 0
        }
        return min(1, max(0, value - Double(bean - 1)))
    }

    /// Where a value sits on the row, 0 to 1: the end of its filled part. Used for the markers.
    func fraction(of value: Double) -> Double {
        min(1, max(0, value / Double(beanCount)))
    }

    /// `value` on the scale: snapped to its steps and within its bounds.
    func clamped(_ value: Double) -> Double {
        scale.snapped(value) ?? scale.minimum
    }
}

/// One criterion's row of beans. `value` nil is unset: no bean is filled and the row says "Not rated". The own average
/// (a thin upright marker) and the community mean (a ring) are drawn at their exact place on the row and never change
/// the value; they differ in shape as well as in colour. With Reduce Motion nothing animates.
///
/// Every bean is a 44 by 44 point target, also on the iPhone SE, and the row keeps that width at every text size (only
/// the title above it wraps), so it never clips. VoiceOver: one adjustable element, labelled by the criterion, valued
/// "3.5 of 5" or "Not rated", with the question as its hint; swipe up and down move by one half step. A VoiceOver
/// double tap sets nothing (M2-T140): the row's default action is its own empty one, so it never reaches the tap
/// gesture, which would read the activation point in the middle of the row as a tap on the third bean.
struct BeanRatingControl: View {
    let title: String
    let rules: BeanRatingRules
    @Binding var value: Double?
    /// The person's own average for the coffee, drawn as a thin marker; nil draws none.
    var ownAverage: Double? = nil
    /// The community's mean, drawn as a ring; nil draws none.
    var communityMean: Double? = nil
    var identifier = "bean-rating"
    /// The criterion's question, under the title and as VoiceOver's hint; nil shows none.
    var question: String? = nil

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.locale) private var locale
    @ScaledMetric(relativeTo: .body) private var scaledBean: CGFloat = 28

    /// The touch target of one bean, in points.
    static let beanTarget: CGFloat = 44
    /// The largest a bean is drawn, so it stays inside its target at every text size.
    static let largestBean: CGFloat = 40
    /// A drag must move this far before it counts, and mostly sideways, so a vertical drag scrolls the screen.
    static let dragStart: CGFloat = 10

    private var beanSide: CGFloat {
        min(scaledBean, Self.largestBean)
    }

    private var rowWidth: CGFloat {
        Self.beanTarget * CGFloat(rules.beanCount)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Text(verbatim: title)
                    .font(.headline)
                    .fixedSize(horizontal: false, vertical: true)
                Spacer(minLength: 0)
                // The value keeps the width of "Not rated" (M14-T35): the title beside it wraps the same before and
                // after the first tap, so the row keeps its height and nothing below it moves.
                ZStack(alignment: .trailing) {
                    Text(verbatim: L10n.beanRatingNotRated())
                        .font(.headline)
                        .hidden()
                    Text(verbatim: valueText)
                        .font(.headline)
                        .monospacedDigit()
                        .foregroundStyle(value == nil ? Theme.textSecondary : Theme.accent)
                }
            }
            .accessibilityHidden(true)
            if let question {
                Text(verbatim: question)
                    .font(.subheadline)
                    .foregroundStyle(Theme.textSecondary)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityHidden(true)
            }
            beans
        }
    }

    private var beans: some View {
        HStack(spacing: 0) {
            ForEach(1...rules.beanCount, id: \.self) { bean in
                BeanGlyph(fill: rules.fill(of: bean, value: value), side: beanSide)
                    .frame(width: Self.beanTarget, height: Self.beanTarget)
            }
        }
        .frame(width: rowWidth, height: Self.beanTarget)
        .overlay(alignment: .topLeading) {
            markers
                .allowsHitTesting(false)
        }
        .contentShape(Rectangle())
        // A tap off the row sets nothing: in a Form the cell passes a tap anywhere in it to this gesture.
        .onTapGesture(coordinateSpace: .local) { location in
            guard let bean = rules.bean(atX: Double(location.x), y: Double(location.y), width: Double(rowWidth), height: Double(Self.beanTarget)) else {
                return
            }
            set(rules.tapped(bean: bean, current: value))
        }
        // Sideways only: a drag that is mostly vertical is left to the scroll view around the row. A drag that starts
        // off the row sets nothing.
        .modifier(BeanRowDrag(dragStart: Self.dragStart, startsOnRow: startsOnRow) { x in
            set(rules.value(atFraction: Double(x / rowWidth)))
        })
        .animation(reduceMotion ? nil : .easeOut(duration: 0.12), value: value)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(verbatim: title))
        .accessibilityValue(Text(verbatim: spokenValue))
        .accessibilityHint(hint)
        // A VoiceOver double tap does nothing: without this default action SwiftUI activates the row through its tap
        // gesture at the activation point, the middle of the row, which set the third bean. The value is set with the
        // adjustable action below (BeanRatingControlTests activates the row through UIKit's accessibility to check it).
        .accessibilityAction {}
        // The default action adds the button trait; the row is read as adjustable only, as before.
        .accessibilityRemoveTraits(.isButton)
        .accessibilityAdjustableAction { direction in
            switch direction {
            case .increment:
                set(rules.adjusted(value, up: true))
            case .decrement:
                set(rules.adjusted(value, up: false))
            @unknown default:
                break
            }
        }
        .accessibilityIdentifier(identifier)
    }

    @ViewBuilder
    private var markers: some View {
        ZStack(alignment: .topLeading) {
            if let ownAverage {
                Capsule()
                    .fill(Theme.averageMarker)
                    .frame(width: 3, height: Self.beanTarget - 8)
                    .position(x: rowWidth * CGFloat(rules.fraction(of: ownAverage)), y: Self.beanTarget / 2)
            }
            if let communityMean {
                Circle()
                    .stroke(Theme.textPrimary, lineWidth: 2)
                    .frame(width: 12, height: 12)
                    .position(x: rowWidth * CGFloat(rules.fraction(of: communityMean)), y: Self.beanTarget - 6)
            }
        }
        .frame(width: rowWidth, height: Self.beanTarget, alignment: .topLeading)
        .accessibilityHidden(true)
    }

    private func set(_ newValue: Double) {
        if value != newValue {
            value = newValue
        }
    }

    /// "3.5", or "Not rated".
    private var valueText: String {
        guard let value else {
            return L10n.beanRatingNotRated()
        }
        return BeanRatingText.number(value, rules: rules, locale: locale)
    }

    /// VoiceOver's hint: the criterion's question, or none.
    private var hint: Text {
        Text(verbatim: question ?? String())
    }

    /// Whether a drag that starts at `point` (in the row's own space) starts on the row.
    private func startsOnRow(_ point: CGPoint) -> Bool {
        rules.isOnRow(x: Double(point.x), y: Double(point.y), width: Double(rowWidth), height: Double(Self.beanTarget))
    }

    /// "3.5 of 5", or "Not rated".
    private var spokenValue: String {
        BeanRatingText.spoken(value, rules: rules, locale: locale)
    }
}

/// The drag across the row, sideways only. From iOS 18 a SwiftUI drag inside a scroll view keeps the scroll view from
/// scrolling even when it is simultaneous (found by the UI test), so there a UIKit pan is used that begins only when
/// the finger moves more sideways than up or down; a vertical drag is then the scroll view's. iOS 17 keeps the SwiftUI
/// drag, which leaves the scroll view alone there.
private struct BeanRowDrag: ViewModifier {
    let dragStart: CGFloat
    let startsOnRow: @MainActor (CGPoint) -> Bool
    let onMove: @MainActor (CGFloat) -> Void

    func body(content: Content) -> some View {
        if #available(iOS 18.0, *) {
            content.gesture(SidewaysPan(startsOnRow: startsOnRow, onMove: onMove))
        } else {
            content.simultaneousGesture(
                DragGesture(minimumDistance: dragStart, coordinateSpace: .local)
                    .onChanged { drag in
                        guard startsOnRow(drag.startLocation) else {
                            return
                        }
                        guard abs(drag.translation.width) > abs(drag.translation.height) else {
                            return
                        }
                        onMove(drag.location.x)
                    }
            )
        }
    }
}

/// A pan that begins only when it moves more sideways than vertically, and reports the finger's place on the row.
@available(iOS 18.0, *)
private struct SidewaysPan: UIGestureRecognizerRepresentable {
    let startsOnRow: @MainActor (CGPoint) -> Bool
    let onMove: @MainActor (CGFloat) -> Void

    func makeCoordinator(converter: CoordinateSpaceConverter) -> Coordinator {
        Coordinator()
    }

    func makeUIGestureRecognizer(context: Context) -> UIPanGestureRecognizer {
        let pan = UIPanGestureRecognizer()
        pan.delegate = context.coordinator
        return pan
    }

    func handleUIGestureRecognizerAction(_ recognizer: UIPanGestureRecognizer, context: Context) {
        let location = context.converter.localLocation
        switch recognizer.state {
        case .began:
            // Where the finger went down: the pan begins after it has moved, so take the movement back off.
            let moved = recognizer.translation(in: recognizer.view)
            let start = CGPoint(x: location.x - moved.x, y: location.y - moved.y)
            context.coordinator.isOnRow = startsOnRow(start)
            if context.coordinator.isOnRow {
                onMove(location.x)
            }
        case .changed:
            if context.coordinator.isOnRow {
                onMove(location.x)
            }
        default:
            context.coordinator.isOnRow = false
        }
    }

    @MainActor
    final class Coordinator: NSObject, UIGestureRecognizerDelegate {
        /// Whether the current pan started on the row.
        var isOnRow = false

        func gestureRecognizerShouldBegin(_ recognizer: UIGestureRecognizer) -> Bool {
            guard let pan = recognizer as? UIPanGestureRecognizer else {
                return true
            }
            let velocity = pan.velocity(in: pan.view)
            let moved = pan.translation(in: pan.view)
            let sideways = abs(velocity.x) + abs(moved.x)
            let upright = abs(velocity.y) + abs(moved.y)
            return sideways > upright
        }
    }
}

/// The texts of the control, pure so they are tested in both languages.
enum BeanRatingText {
    /// The value with the decimals the scale's step needs ("3.5", German "3,5").
    static func number(_ value: Double, rules: BeanRatingRules, locale: Locale) -> String {
        BrewFormat.number(value, fractionDigits: BrewFormat.fractionDigits(for: rules.scale), locale: locale)
    }

    /// What VoiceOver reads as the value: "3.5 of 5", or "Not rated".
    static func spoken(_ value: Double?, rules: BeanRatingRules, locale: Locale, bundle: Bundle = .main) -> String {
        guard let value else {
            return L10n.beanRatingNotRated(bundle: bundle)
        }
        return AccessibilityValue.ofScale(number(value, rules: rules, locale: locale), maximum: rules.scale.maximum, locale: locale, bundle: bundle)
    }
}

/// One bean, filled from the leading edge by `fill` (0 to 1): an empty bean is the same shape, faint and grey, so a
/// half bean reads as half filled. Decorative: the row is the one accessibility element.
private struct BeanGlyph: View {
    let fill: Double
    let side: CGFloat

    var body: some View {
        ZStack(alignment: .leading) {
            Image(decorative: Theme.Art.iconBeanAmber)
                .resizable()
                .scaledToFit()
                .saturation(0)
                .opacity(0.35)
            Image(decorative: Theme.Art.iconBeanAmber)
                .resizable()
                .scaledToFit()
                .mask(alignment: .leading) {
                    Rectangle()
                        .frame(width: side * CGFloat(fill))
                }
        }
        .frame(width: side, height: side)
    }
}
