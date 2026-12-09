import SwiftUI
import UIKit

// The see-through cards of the bag and confirm screens (M7-T130, owner 2026-12-08, mock-up "B"). Instead of the solid
// `Surface` a card is a darker shade of what lies behind it (black at `Theme.seeThroughCardOpacity`), with a thin light
// edge. The cards are dark whatever the appearance, so the rows take the dark appearance's text colours; the pairings are
// recomputed by `scripts/check-ios-colours.mjs`. With Reduce Transparency or Increase Contrast nothing changes.

private struct CardsAreSeeThroughKey: EnvironmentKey {
    static let defaultValue = false
}

extension EnvironmentValues {
    /// Set by `seeThroughCards()`; read by the card rows (`surfaceRow()`).
    var cardsAreSeeThrough: Bool {
        get { self[CardsAreSeeThroughKey.self] }
        set { self[CardsAreSeeThroughKey.self] = newValue }
    }
}

private struct SeeThroughCards: ViewModifier {
    @Environment(\.accessibilityReduceTransparency) private var reduceTransparency
    @Environment(\.colorSchemeContrast) private var contrast

    func body(content: Content) -> some View {
        let isOn = BagBackdropRule.isShown(reduceTransparency: reduceTransparency, increasedContrast: contrast == .increased)
        content
            .environment(\.cardsAreSeeThrough, isOn)
            .transformEnvironment(\.colorScheme) { scheme in
                if isOn {
                    scheme = .dark
                }
            }
    }
}

extension View {
    /// The cards of this form are see-through. Put it directly on the `Form`, before the backdrop, the alerts and the
    /// sheets, which keep their own look.
    func seeThroughCards() -> some View {
        modifier(SeeThroughCards())
    }
}

/// What lies behind one row of a card.
struct CardRowBackground: View {
    @Environment(\.cardsAreSeeThrough) private var isSeeThrough

    var body: some View {
        if isSeeThrough {
            Theme.seeThroughCard
                .overlay {
                    CardEdge(colour: Theme.seeThroughCardEdge)
                        .allowsHitTesting(false)
                        .accessibilityHidden(true)
                }
        } else {
            Theme.surface
        }
    }
}

/// Which parts of a card's outline one row draws: the sides always, the top and the bottom only where the system rounds
/// the row, which is at the first and the last row of the card.
struct CardEdgeShape: Equatable {
    var radius: CGFloat
    var roundsTop: Bool
    var roundsBottom: Bool

    /// The open and closed pieces of the outline in `rect`, inset by half a line of `width`.
    func path(in rect: CGRect, width: CGFloat) -> CGPath {
        let box = rect.insetBy(dx: width / 2, dy: width / 2)
        let path = CGMutablePath()
        guard box.width > 0, box.height > 0 else {
            return path
        }
        let corner = max(0, min(radius - width / 2, box.width / 2, box.height / (roundsTop && roundsBottom ? 2 : 1)))
        let top = roundsTop ? box.minY + corner : rect.minY
        let bottom = roundsBottom ? box.maxY - corner : rect.maxY
        for x in [box.minX, box.maxX] {
            path.move(to: CGPoint(x: x, y: top))
            path.addLine(to: CGPoint(x: x, y: bottom))
        }
        if roundsTop {
            path.move(to: CGPoint(x: box.minX, y: top))
            path.addArc(tangent1End: CGPoint(x: box.minX, y: box.minY), tangent2End: CGPoint(x: box.maxX, y: box.minY), radius: corner)
            path.addArc(tangent1End: CGPoint(x: box.maxX, y: box.minY), tangent2End: CGPoint(x: box.maxX, y: top), radius: corner)
        }
        if roundsBottom {
            path.move(to: CGPoint(x: box.minX, y: bottom))
            path.addArc(tangent1End: CGPoint(x: box.minX, y: box.maxY), tangent2End: CGPoint(x: box.maxX, y: box.maxY), radius: corner)
            path.addArc(tangent1End: CGPoint(x: box.maxX, y: box.maxY), tangent2End: CGPoint(x: box.maxX, y: bottom), radius: corner)
        }
        return path
    }
}

/// Draws the light edge of a card, row by row. SwiftUI does not tell a row where it stands in its section, so the view
/// reads how the system rounded the row it sits in; where it finds no rounding it draws the sides only.
private struct CardEdge: UIViewRepresentable {
    let colour: Color

    func makeUIView(context: Context) -> CardEdgeView {
        CardEdgeView()
    }

    func updateUIView(_ view: CardEdgeView, context: Context) {
        view.colour = UIColor(colour)
        view.setNeedsLayout()
    }
}

final class CardEdgeView: UIView {
    var colour = UIColor.clear
    private let line = CAShapeLayer()
    static let width: CGFloat = 1

    override init(frame: CGRect) {
        super.init(frame: frame)
        isUserInteractionEnabled = false
        backgroundColor = .clear
        line.fillColor = nil
        line.lineWidth = CardEdgeView.width
        layer.addSublayer(line)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        nil
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        draw()
        // The system rounds the row after this layout pass.
        DispatchQueue.main.async { [weak self] in
            self?.draw()
        }
    }

    private func draw() {
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        line.frame = bounds
        line.strokeColor = colour.cgColor
        line.path = CardEdgeShape.read(from: self).path(in: bounds, width: CardEdgeView.width)
        CATransaction.commit()
    }
}

extension CardEdgeShape {
    /// The rounding of the list cell around `view`. The system names the rounded corners in the cell's
    /// `maskedCorners`: the top ones on the first row of a card, the bottom ones on the last, none in between.
    @MainActor
    static func read(from view: UIView) -> CardEdgeShape {
        var current = view.superview
        while let candidate = current, !(candidate is UICollectionViewCell) {
            current = candidate.superview
        }
        guard let cell = current else {
            return CardEdgeShape(radius: 0, roundsTop: false, roundsBottom: false)
        }
        let corners = cell.layer.maskedCorners
        let roundsTop = corners.contains(.layerMinXMinYCorner)
        let roundsBottom = corners.contains(.layerMinXMaxYCorner)
        return CardEdgeShape(radius: radius(of: cell, top: roundsTop), roundsTop: roundsTop, roundsBottom: roundsBottom)
    }

    @MainActor
    private static func radius(of cell: UIView, top: Bool) -> CGFloat {
        if cell.layer.cornerRadius > 0 {
            return cell.layer.cornerRadius
        }
        #if compiler(>=6.2)
        if #available(iOS 26.0, *) {
            let radius = cell.effectiveRadius(corner: top ? .topLeft : .bottomLeft)
            if radius > 0 {
                return radius
            }
        }
        #endif
        // The inset grouped list's rounding before iOS 26.
        return 10
    }
}
