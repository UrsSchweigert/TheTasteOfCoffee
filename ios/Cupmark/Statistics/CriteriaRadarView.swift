import SwiftUI

// The criteria diagram (M2-T181): a spider diagram of the user's own means, one axis per vocabulary criterion, with
// an optional light band of the cupping reference and an optional second shape of the community's means. The
// numbers are the ones of the bars in "My brews"; nothing is typed, counted or sent here. It draws nothing
// when fewer than `CriteriaRadarGeometry.minimumAxes` axes have an own value (the caller shows the bars).
//
// Own shape: accent fill, solid edge, round points. Community shape: no fill, dotted edge, square points, so
// the two differ in more than colour; the legend shows both. Reference band: light fill, dashed edge. There is
// no animation, so Reduce Motion needs nothing. The diagram is one VoiceOver element whose value lists the numbers.

struct CriteriaRadarView: View {
    let axes: [CriteriaRadarAxis]
    /// The top of the scale: the shown scale of the vocabulary.
    var top: Double = RatingScale.shownScale.maximum
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @Environment(\.locale) private var locale
    @Environment(\.accessibilityReduceTransparency) private var reduceTransparency
    @Environment(\.colorSchemeContrast) private var contrast
    @ScaledMetric(relativeTo: .caption2) private var labelWidth: CGFloat = 76
    @ScaledMetric(relativeTo: .caption2) private var labelHeight: CGFloat = 30

    private var showsCommunity: Bool { CriteriaRadarSpeech.showsCommunity(axes) }
    private var isStrong: Bool { reduceTransparency || contrast == .increased }

    /// At the accessibility sizes the labels do not fit around the shape: the axes carry numbers and the
    /// labels stack below, so none is cut.
    private var stacksLabels: Bool { dynamicTypeSize.isAccessibilitySize }

    var body: some View {
        if CriteriaRadarGeometry.hasDiagram(values: axes.map(\.value)) {
            VStack(spacing: 12) {
                chart
                    .frame(minWidth: 320)
                    .aspectRatio(1, contentMode: .fit)
                if stacksLabels {
                    labelList
                }
                legend
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(Text(verbatim: L10n.radarLabel))
            .accessibilityValue(Text(verbatim: CriteriaRadarSpeech.value(axes: axes, locale: locale)))
            .accessibilityIdentifier("criteria-radar")
        }
    }

    // MARK: Chart

    private var chart: some View {
        GeometryReader { proxy in
            let side = min(proxy.size.width, proxy.size.height)
            let centre = CGPoint(x: proxy.size.width / 2, y: proxy.size.height / 2)
            // Room for the labels outside the outer ring: a label's width at the sides, its height above and below.
            let inset = stacksLabels ? 24 : max(labelWidth, labelHeight)
            let radius = max(20, Double(side) / 2 - Double(inset))
            ZStack {
                Canvas { context, _ in
                    draw(&context, radius: radius, centre: centre)
                }
                ForEach(Array(axes.enumerated()), id: \.element.id) { index, axis in
                    axisLabel(axis, index: index, radius: radius, centre: centre)
                }
            }
        }
    }

    private func draw(_ context: inout GraphicsContext, radius: Double, centre: CGPoint) {
        let count = axes.count
        // Rings and spokes.
        for ringRadius in CriteriaRadarGeometry.ringRadii(radius: radius) {
            var ring = Path()
            ring.addLines((0..<count).map { CriteriaRadarGeometry.point(index: $0, count: count, share: ringRadius / radius, radius: radius, centre: centre) })
            ring.closeSubpath()
            context.stroke(ring, with: .color(Theme.textSecondary.opacity(isStrong ? 0.8 : 0.4)), lineWidth: 1)
        }
        for index in 0..<count {
            var spoke = Path()
            spoke.move(to: centre)
            spoke.addLine(to: CriteriaRadarGeometry.point(index: index, count: count, share: 1, radius: radius, centre: centre))
            context.stroke(spoke, with: .color(Theme.textSecondary.opacity(isStrong ? 0.8 : 0.4)), lineWidth: 1)
        }
        // The reference band, light with a dashed edge.
        let bandOpacity = isStrong ? Theme.referenceBandStrongOpacity : Theme.referenceBandOpacity
        for quad in CriteriaRadarGeometry.bandQuads(spreads: axes.map(\.reference), top: top, radius: radius, centre: centre) {
            var path = Path()
            path.addLines(quad)
            path.closeSubpath()
            context.fill(path, with: .color(Theme.textSecondary.opacity(bandOpacity)))
            context.stroke(path, with: .color(Theme.textSecondary), style: StrokeStyle(lineWidth: 1, dash: [4, 3]))
        }
        // The community shape: dotted edge, square points.
        if showsCommunity {
            let points = CriteriaRadarGeometry.polygon(values: axes.map(\.community), top: top, radius: radius, centre: centre)
            var path = Path()
            path.addLines(points)
            path.closeSubpath()
            context.stroke(path, with: .color(Theme.textPrimary), style: StrokeStyle(lineWidth: 2, lineCap: .round, dash: [1, 5]))
            for point in points {
                let square = CGRect(x: point.x - 4, y: point.y - 4, width: 8, height: 8)
                context.fill(Path(square), with: .color(Theme.surface))
                context.stroke(Path(square), with: .color(Theme.textPrimary), lineWidth: 2)
            }
        }
        // The own shape: accent fill, solid edge, round points.
        let own = CriteriaRadarGeometry.polygon(values: axes.map(\.value), top: top, radius: radius, centre: centre)
        var ownPath = Path()
        ownPath.addLines(own)
        ownPath.closeSubpath()
        context.fill(ownPath, with: .color(Theme.accent.opacity(0.25)))
        context.stroke(ownPath, with: .color(Theme.accent), style: StrokeStyle(lineWidth: 2.5, lineJoin: .round))
        for point in own {
            context.fill(Path(ellipseIn: CGRect(x: point.x - 4, y: point.y - 4, width: 8, height: 8)), with: .color(Theme.accent))
        }
    }

    /// The label of an axis just outside the outer ring, or its number at the accessibility sizes.
    private func axisLabel(_ axis: CriteriaRadarAxis, index: Int, radius: Double, centre: CGPoint) -> some View {
        let angle = CriteriaRadarGeometry.angle(index: index, count: axes.count)
        let sine = sin(angle)
        let cosine = cos(angle)
        let width = stacksLabels ? 24 : labelWidth
        let height = stacksLabels ? 24 : labelHeight
        let distance = radius + 4
        let position = CGPoint(
            x: centre.x + CGFloat(distance * sine) + width / 2 * CGFloat(sine),
            y: centre.y - CGFloat(distance * cosine) - height / 2 * CGFloat(cosine)
        )
        return Text(verbatim: stacksLabels ? (index + 1).formatted(.number.locale(locale)) : axis.label)
            .font(.caption2)
            .multilineTextAlignment(.center)
            .lineLimit(stacksLabels ? 1 : 2)
            .minimumScaleFactor(0.8)
            .foregroundStyle(Theme.textPrimary)
            .frame(width: width, height: height)
            .position(position)
            .accessibilityHidden(true)
    }

    /// "1 Aroma", one per line, below the chart at the accessibility sizes.
    private var labelList: some View {
        VStack(alignment: .leading, spacing: 4) {
            ForEach(Array(axes.enumerated()), id: \.element.id) { index, axis in
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Text(verbatim: (index + 1).formatted(.number.locale(locale)))
                        .monospacedDigit()
                    Text(verbatim: axis.label)
                }
                .font(.footnote)
                .foregroundStyle(Theme.textPrimary)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
        }
        .accessibilityHidden(true)
    }

    // MARK: Legend

    private var legend: some View {
        HStack(spacing: 16) {
            legendEntry(L10n.radarLegendYou, dash: [], marker: .circle)
            if showsCommunity {
                legendEntry(L10n.radarLegendCommunity, dash: [1, 5], marker: .square)
            }
        }
        .accessibilityHidden(true)
    }

    private enum Marker { case circle, square }

    private func legendEntry(_ title: String, dash: [CGFloat], marker: Marker) -> some View {
        HStack(spacing: 6) {
            Canvas { context, size in
                var line = Path()
                line.move(to: CGPoint(x: 0, y: size.height / 2))
                line.addLine(to: CGPoint(x: size.width, y: size.height / 2))
                let colour = marker == .circle ? Theme.accent : Theme.textPrimary
                context.stroke(line, with: .color(colour), style: StrokeStyle(lineWidth: 2.5, lineCap: dash.isEmpty ? .butt : .round, dash: dash))
                let rect = CGRect(x: size.width / 2 - 4, y: size.height / 2 - 4, width: 8, height: 8)
                switch marker {
                case .circle: context.fill(Path(ellipseIn: rect), with: .color(Theme.accent))
                case .square:
                    context.fill(Path(rect), with: .color(Theme.surface))
                    context.stroke(Path(rect), with: .color(Theme.textPrimary), lineWidth: 2)
                }
            }
            .frame(width: 32, height: 14)
            Text(verbatim: title)
                .font(.footnote)
                .foregroundStyle(Theme.textPrimary)
        }
    }
}
