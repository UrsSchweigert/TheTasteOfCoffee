import CoreGraphics
import Foundation

// The geometry of the criteria diagram (M2-T181): pure functions over plain numbers, no SwiftUI, so
// they are tested with fixed numbers. Axis 0 is at the top, the others follow clockwise.

/// One axis of the diagram: a vocabulary criterion with the numbers drawn on it. A nil number has no point.
struct CriteriaRadarAxis: Equatable, Sendable, Identifiable {
    let criterion: Vocabulary.Criterion
    /// The vocabulary label in the app's language.
    let label: String
    /// The user's own mean, nil when no rated brew scores the criterion.
    let value: Double?
    /// The cupping range of the criterion for this bag, nil when there is none.
    var reference: ReferenceSpread? = nil
    /// The community's mean, only where the server returned it (the community threshold is met); nil otherwise.
    var community: Double? = nil

    var id: Vocabulary.Criterion { criterion }
}

extension CriteriaRadarAxis {
    /// One axis per vocabulary criterion, in vocabulary order. `labels` and `references` are per criterion;
    /// a criterion without a row has no value.
    static func axes(
        rows: [CoffeeAverageRow],
        labels: (Vocabulary.Criterion) -> String,
        references: (Vocabulary.Criterion) -> ReferenceSpread? = { _ in nil },
        community: [Vocabulary.Criterion: Double] = [:]
    ) -> [CriteriaRadarAxis] {
        Vocabulary.Criterion.allCases.map { criterion in
            CriteriaRadarAxis(
                criterion: criterion,
                label: labels(criterion),
                value: rows.first { $0.criterion == criterion }?.mean,
                reference: references(criterion),
                community: community[criterion]
            )
        }
    }
}

enum CriteriaRadarGeometry {
    /// The smallest number of axes with an own value for which there is a diagram.
    static let minimumAxes = 3

    /// The number of concentric rings behind the shapes (a ring at each fifth of the radius).
    static let ringCount = 5

    /// The angle of axis `index` of `count`, in radians, from straight up, clockwise.
    static func angle(index: Int, count: Int) -> Double {
        guard count > 0 else { return 0 }
        return 2 * Double.pi * Double(index) / Double(count)
    }

    /// A value as a share of the top of the scale, 0 to 1: below 0 is 0, above the top is 1.
    static func share(of value: Double, top: Double) -> Double {
        guard top > 0, value.isFinite else { return 0 }
        return min(1, max(0, value / top))
    }

    /// The point at `share` of `radius` on axis `index` of `count`, around `centre` (y grows downwards).
    static func point(index: Int, count: Int, share: Double, radius: Double, centre: CGPoint) -> CGPoint {
        let angle = angle(index: index, count: count)
        let distance = radius * share
        return CGPoint(x: centre.x + distance * sin(angle), y: centre.y - distance * cos(angle))
    }

    /// The radii of the rings, from the innermost to the outermost (the outermost is the scale's top).
    static func ringRadii(radius: Double) -> [Double] {
        (1...ringCount).map { radius * Double($0) / Double(ringCount) }
    }

    /// Whether `values` (one per axis) give a diagram: at least `minimumAxes` have a value.
    static func hasDiagram(values: [Double?]) -> Bool {
        values.compactMap { $0 }.count >= minimumAxes
    }

    /// The corners of a shape: one point per axis that has a value, in axis order; an axis with no value is skipped.
    static func polygon(values: [Double?], top: Double, radius: Double, centre: CGPoint) -> [CGPoint] {
        values.enumerated().compactMap { index, value in
            guard let value else { return nil }
            return point(index: index, count: values.count, share: share(of: value, top: top), radius: radius, centre: centre)
        }
    }

    /// The reference band as quadrilaterals: for each pair of neighbouring axes (the last with the first) that both
    /// have a range, the area between the p10 and the p90 points. Axes with no range leave a gap, never a guess.
    static func bandQuads(spreads: [ReferenceSpread?], top: Double, radius: Double, centre: CGPoint) -> [[CGPoint]] {
        let count = spreads.count
        guard count >= 3 else { return [] }
        func corner(_ index: Int, _ value: Double) -> CGPoint {
            point(index: index, count: count, share: share(of: value, top: top), radius: radius, centre: centre)
        }
        return (0..<count).compactMap { index in
            let next = (index + 1) % count
            guard let first = spreads[index], let second = spreads[next] else { return nil }
            return [corner(index, first.p10), corner(index, first.p90), corner(next, second.p90), corner(next, second.p10)]
        }
    }
}

/// What VoiceOver reads for the diagram: every criterion with its value on the scale, the reference range where
/// there is one and, where the community shape is shown, the community's value of each criterion.
enum CriteriaRadarSpeech {
    static func value(axes: [CriteriaRadarAxis], locale: Locale = .current, bundle: Bundle = .main) -> String {
        let own = axes.compactMap { axis -> String? in
            guard let value = axis.value else { return nil }
            var text = L10n.radarValueOwn(axis.label, score: RatingFormat.spokenShownScore(value, locale: locale, bundle: bundle), bundle: bundle)
            if let reference = axis.reference {
                text += ", " + ReferenceText.spoken(reference, locale: locale)
            }
            return text
        }
        let community = showsCommunity(axes) ? axes.compactMap { axis -> String? in
            guard let value = axis.community else { return nil }
            return L10n.radarValueCommunity(axis.label, score: RatingFormat.spokenShownScore(value, locale: locale, bundle: bundle), bundle: bundle)
        } : []
        return (own + community).joined(separator: "; ")
    }

    /// The community shape is drawn (and read) with at least `minimumAxes` community points.
    static func showsCommunity(_ axes: [CriteriaRadarAxis]) -> Bool {
        CriteriaRadarGeometry.hasDiagram(values: axes.map(\.community))
    }
}
