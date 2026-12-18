import SwiftUI

/// How the outline's box sits in a view: scaled to fit and centred. Pure, so a test maps a tap to the outline's coordinates.
struct CountryMapTransform: Equatable {
    let scale: CGFloat
    let offset: CGPoint

    init(outline: CGSize, in canvas: CGSize) {
        guard outline.width > 0, outline.height > 0 else {
            scale = 1
            offset = .zero
            return
        }
        scale = min(canvas.width / outline.width, canvas.height / outline.height)
        offset = CGPoint(x: (canvas.width - outline.width * scale) / 2, y: (canvas.height - outline.height * scale) / 2)
    }

    /// The point of the outline under `location` in the view.
    func outlinePoint(for location: CGPoint) -> CGPoint {
        guard scale > 0 else {
            return location
        }
        return CGPoint(x: (location.x - offset.x) / scale, y: (location.y - offset.y) / scale)
    }
}

/// The world map above the country list: an espresso plate with the land drawn in one `Canvas`, in three passes. Land without
/// roasters is a muted brown, land of the listed countries the accent colour, and the countries on the screen in the list now
/// amber with a thin cream outline (so the difference does not rest on colour alone). A tap on a listed country opens it,
/// like a row. The plate is dark in both appearances, as the marble is, so the map draws in the dark colours.
/// Decorative: hidden from VoiceOver, the list is the way for it.
struct CountryMapView: View {
    let shapes: CountryMapShapes
    let listed: Set<String>
    let onScreen: Set<String>
    let onSelect: (String) -> Void

    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    /// The tallest the map grows: the outline's own shape at the width of the screen is about 140 pt, so this only bites on a
    /// wide screen. It shrinks at the accessibility sizes, where the list needs the room.
    private var tallest: CGFloat {
        dynamicTypeSize.isAccessibilitySize ? 140 : 200
    }

    private var aspect: CGFloat {
        shapes.size.height > 0 ? shapes.size.width / shapes.size.height : 2
    }

    var body: some View {
        GeometryReader { proxy in
            Canvas { context, size in
                draw(into: context, size: size)
            }
            .contentShape(Rectangle())
            .onTapGesture(count: 1, coordinateSpace: .local) { location in
                tap(at: location, canvas: proxy.size)
            }
        }
        .aspectRatio(aspect, contentMode: .fit)
        .frame(maxHeight: tallest)
        .padding(10)
        .frame(maxWidth: .infinity)
        .background(Theme.espresso, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
        .environment(\.colorScheme, .dark)
        .accessibilityHidden(true)
        .countryMapMarker("catalogue-country-map")
    }

    private func tap(at location: CGPoint, canvas: CGSize) {
        let transform = CountryMapTransform(outline: shapes.size, in: canvas)
        guard transform.scale > 0 else {
            return
        }
        let code = CountryMapHit.country(
            at: transform.outlinePoint(for: location),
            in: shapes,
            listed: listed,
            radius: CountryMapHit.minimumRadius / transform.scale
        )
        if let code {
            onSelect(code)
        }
    }

    private func draw(into context: GraphicsContext, size: CGSize) {
        let transform = CountryMapTransform(outline: shapes.size, in: size)
        guard transform.scale > 0 else {
            return
        }
        var scaled = context
        scaled.translateBy(x: transform.offset.x, y: transform.offset.y)
        scaled.scaleBy(x: transform.scale, y: transform.scale)
        let evenOdd = FillStyle(eoFill: true)
        let hairline = 1 / transform.scale
        let muted = Theme.textSecondary.opacity(0.25)
        // Pass 1: land without roasters.
        for (code, path) in shapes.paths where !listed.contains(code) {
            scaled.fill(path, with: .color(muted), style: evenOdd)
        }
        // Pass 2: the listed countries.
        for code in listed where !onScreen.contains(code) {
            if let path = shapes.paths[code] {
                scaled.fill(path, with: .color(Theme.accent), style: evenOdd)
            }
        }
        // Pass 3: the ones on the screen, amber with a cream outline.
        for code in onScreen where listed.contains(code) {
            if let path = shapes.paths[code] {
                scaled.fill(path, with: .color(Theme.amber), style: evenOdd)
                scaled.stroke(path, with: .color(Theme.cream), lineWidth: 1.2 * hairline)
            }
        }
        // Small countries stand out as dots over the land.
        for code in listed {
            guard let centre = shapes.dots[code] else {
                continue
            }
            let radius = 3.5 * hairline
            let dot = Path(ellipseIn: CGRect(x: centre.x - radius, y: centre.y - radius, width: radius * 2, height: radius * 2))
            if onScreen.contains(code) {
                scaled.fill(dot, with: .color(Theme.amber))
                scaled.stroke(dot, with: .color(Theme.cream), lineWidth: 1.2 * hairline)
            } else {
                scaled.fill(dot, with: .color(Theme.accent))
            }
        }
    }
}

extension View {
    /// UI tests only (a Debug build's UI-test launch): an element named `identifier` with this view's frame. The map and the flags
    /// are hidden from VoiceOver and so from the tests; the marker takes no touches and does not exist in a Release build.
    @ViewBuilder
    func countryMapMarker(_ identifier: String) -> some View {
        #if DEBUG
        if ProcessInfo.processInfo.arguments.contains(UITestLaunch.argument) {
            overlay {
                Color.clear
                    .allowsHitTesting(false)
                    .accessibilityElement()
                    .accessibilityIdentifier(identifier)
            }
        } else {
            self
        }
        #else
        self
        #endif
    }
}
