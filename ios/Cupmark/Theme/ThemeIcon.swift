import SwiftUI

/// The one view that draws an icon (M14-T42, `docs/design/icon-system.md` sections 2 and 5). The source is an art
/// icon (`Theme.Icon`, a template that takes its colour from the family), an SF Symbol, or a brand mark (`Theme.Brand`,
/// never recoloured). The family decides the tint, the size, how it scales and the cap. A call site never sets an
/// icon's colour or frame: the families whose tint is the line's or the control's own (`inline`, `control`) take the
/// `foregroundStyle` of the view around them, the others use their own token.
///
/// Every icon is decorative: hidden from VoiceOver and without touches. The control around it has the label.
struct ThemeIcon: View {
    enum Source: Equatable {
        case art(Theme.Icon)
        case system(String)
        case brand(Theme.Brand)
    }

    /// The sizes of an icon on a plate over the marble or a picture.
    enum PlateSize: CaseIterable, Sendable {
        /// The gear of the title screen: 24 on its 40 circle, fixed (the top row is fixed, M2-T64).
        case gear
        /// The glyph of a form header's disc.
        case disc
        /// The glyph of a bean badge (sign in, onboarding, deletion).
        case badge
        /// The default-bag star on a bag's corner.
        case mini
    }

    /// The sizes of an icon inside a control.
    enum ControlSize: CaseIterable, Sendable {
        /// A title pill (`TitlePillMetrics`).
        case pill
        /// An action tile or a link on a card.
        case tile
        /// A compact capsule.
        case compact
    }

    enum Family: Equatable {
        /// The leading icon of a row: 24 pt in a 28 pt slot, caramel.
        case row
        /// An icon inside a line of text, in the line's colour.
        case inline(Font.TextStyle)
        /// An icon inside a pill, button, chip or action tile, in the control's content colour.
        case control(ControlSize)
        /// An icon standing on an espresso plate: cream.
        case plate(PlateSize)
        /// The picture at the top of a message card: 40 pt, caramel.
        case hero
        /// A source tile: where a record comes from (42 pt, opaque espresso).
        case source(CatalogueRowSource)
        /// A mark that is never recoloured, redrawn or stretched.
        case brand
    }

    let source: Source
    let family: Family
    /// A destructive row (delete account, remove other accounts): the system red, the documented exception of M2-T80,
    /// until the owner decides otherwise. Only the row family takes it.
    var isDestructive = false
    /// A source tile at this share of its usual size (M14-T65): the nearby tiles draw their mark smaller
    /// (`nearbyTileShare`). The mark keeps its clear space, because the whole tile scales.
    var tileShare: CGFloat = 1

    init(_ source: Source, family: Family, isDestructive: Bool = false, tileShare: CGFloat = 1) {
        self.source = source
        self.family = family
        self.isDestructive = isDestructive
        self.tileShare = tileShare
    }

    var body: some View {
        switch family {
        case .row:
            RowIcon(source: source, isDestructive: isDestructive)
        case .inline(let style):
            ScaledIcon(source: source, spec: Self.inlineSpec(style), tint: Self.tint(for: family))
        case .control(let size):
            ScaledIcon(source: source, spec: Self.controlSpec(size), tint: Self.tint(for: family))
        case .plate(let size):
            ScaledIcon(source: source, spec: Self.plateSpec(size), tint: Self.tint(for: family))
        case .hero:
            ScaledIcon(source: source, spec: Self.heroSpec, tint: Self.tint(for: family))
        case .source(let origin):
            SourceTile(source: source, origin: origin, share: tileShare)
        case .brand:
            BrandMark(source: source)
        }
    }

    // MARK: - The table of sizes (pinned by `ThemeIconTests`)

    /// How a family sizes its drawing: the base side at the default text size, the text style it scales with (nil: not
    /// at all), and the largest side.
    struct Spec: Equatable {
        let base: CGFloat
        let style: Font.TextStyle?
        let cap: CGFloat
        /// The side of the square the drawing is centred in, when it has one (the gear's 40 pt circle, the default-bag
        /// star's 20 pt plate); the plate itself is drawn by the caller.
        var slot: CGFloat?

        func side(scaled: CGFloat) -> CGFloat {
            min(scaled, cap)
        }
    }

    /// 16 (`.footnote`), 18 (`.subheadline`), 22 (`.body`), larger for the larger styles; the cap is twice the base.
    static func inlineSpec(_ style: Font.TextStyle) -> Spec {
        let base: CGFloat
        switch style {
        case .caption2, .caption, .footnote: base = 16
        case .subheadline, .callout: base = 18
        case .body, .headline: base = 22
        case .title3: base = 24
        case .title2: base = 28
        default: base = 36
        }
        return Spec(base: base, style: style, cap: base * 2)
    }

    static func controlSpec(_ size: ControlSize) -> Spec {
        switch size {
        case .pill: Spec(base: 30, style: .headline, cap: TitlePillMetrics.maximumIconSide)
        case .tile: Spec(base: 22, style: .body, cap: 44)
        case .compact: Spec(base: 18, style: .footnote, cap: 36)
        }
    }

    static func plateSpec(_ size: PlateSize) -> Spec {
        switch size {
        case .gear: Spec(base: 24, style: nil, cap: 24, slot: 40)
        case .disc: Spec(base: ThemeBlockMetrics.headerGlyphBaseSide, style: .title2, cap: ThemeBlockMetrics.maximumHeaderGlyphSide)
        case .badge: Spec(base: ThemeBlockMetrics.glyphBaseSide, style: .title, cap: ThemeBlockMetrics.maximumGlyphSide)
        case .mini: Spec(base: 12, style: nil, cap: 12, slot: 20)
        }
    }

    static let rowSpec = Spec(base: 24, style: .body, cap: 44)
    /// The row family's slot is the drawing and 4 points: 28 at the default size, so titles line up whether the
    /// drawing is narrow or wide.
    static let rowSlotExtra: CGFloat = 4
    static let heroSpec = Spec(base: 40, style: .largeTitle, cap: 72)
    /// The source tile at the default text size (`CatalogueRowSource.tileSide`) and the largest factor it grows by.
    static let sourceSpec = Spec(base: CatalogueRowSource.tileSide, style: .footnote, cap: CatalogueRowSource.tileSide * 1.6)
    /// The source tile of a nearby tile's mark, as a share of its usual size (M14-T65: the logo on the
    /// photo tiles is about 70 % of the tile it had). The tile of a row or a page header is unchanged.
    static let nearbyTileShare: CGFloat = 0.7
    /// The glyph of an Apple Maps (or other cream) source tile, as a share of the tile.
    static let sourceGlyphShare: CGFloat = 0.55
    /// The app's bean in the title row: 24 pt scaled with `.title3` up to 40.
    static let brandSpec = Spec(base: 24, style: .title3, cap: 40)

    // MARK: - Drawing

    enum Tint: Equatable {
        /// The `foregroundStyle` of the view around it (or, for a brand mark, the picture's own colours).
        case inherited
        case token(Color)
    }

    /// The tint of each family, in one place: the row is caramel (`textSecondary` when disabled, the system red when
    /// destructive), the plate and the source tile are cream, the hero is caramel, and `inline`, `control` and `brand`
    /// take none of their own. `ICON_FAMILIES` (`scripts/check-ios-colours.mjs`) checks these at 4.5:1.
    static func tint(for family: Family, isEnabled: Bool = true, isDestructive: Bool = false) -> Tint {
        switch family {
        case .row:
            if !isEnabled {
                return .token(Theme.textSecondary)
            }
            return .token(isDestructive ? Color.red : Theme.accent)
        case .plate, .source:
            return .token(Theme.cream)
        case .hero:
            return .token(Theme.accent)
        case .inline, .control, .brand:
            return .inherited
        }
    }

    /// An art icon or an SF Symbol in a `side` square, in `tint`.
    @ViewBuilder
    fileprivate static func glyph(_ source: Source, side: CGFloat, tint: Tint) -> some View {
        switch source {
        case .art(let icon):
            let image = Image(decorative: icon.rawValue)
                .renderingMode(.template)
                .resizable()
                .scaledToFit()
                .frame(width: side, height: side)
            switch tint {
            case .inherited:
                image
            case .token(let colour):
                image.foregroundStyle(colour)
            }
        case .system(let name):
            let image = Image(systemName: name)
                .font(.system(size: side * 0.78))
                .frame(width: side, height: side)
                .accessibilityHidden(true)
            switch tint {
            case .inherited:
                image
            case .token(let colour):
                image.foregroundStyle(colour)
            }
        case .brand(let mark):
            Image(decorative: mark.rawValue)
                .renderingMode(.original)
                .resizable()
                .scaledToFit()
                .frame(width: side, height: side)
                .accessibilityIgnoresInvertColors()
        }
    }
}

/// The base size at the default text size and the text style, resolved with `@ScaledMetric` (a metric needs its
/// style when the view is made, so each family builds its own).
private struct ScaledIcon: View {
    let source: ThemeIcon.Source
    let spec: ThemeIcon.Spec
    let tint: ThemeIcon.Tint
    @ScaledMetric private var scaledSide: CGFloat

    init(source: ThemeIcon.Source, spec: ThemeIcon.Spec, tint: ThemeIcon.Tint) {
        self.source = source
        self.spec = spec
        self.tint = tint
        _scaledSide = ScaledMetric(wrappedValue: spec.base, relativeTo: spec.style ?? .body)
    }

    var body: some View {
        // A fixed icon (the gear, the mini star) does not scale at all.
        let side = spec.style == nil ? spec.base : spec.side(scaled: scaledSide)
        ThemeIcon.glyph(source, side: side, tint: tint)
            .frame(width: spec.slot, height: spec.slot)
            .allowsHitTesting(false)
            .accessibilityHidden(true)
    }
}

/// The row family: caramel (`Theme.accent`), 24 pt in a 28 pt slot, both scaled with `.body`; a disabled row's
/// icon is `Theme.textSecondary`.
private struct RowIcon: View {
    let source: ThemeIcon.Source
    let isDestructive: Bool
    @Environment(\.isEnabled) private var isEnabled
    @ScaledMetric(relativeTo: .body) private var scaledSide: CGFloat = ThemeIcon.rowSpec.base

    var body: some View {
        let side = ThemeIcon.rowSpec.side(scaled: scaledSide)
        ThemeIcon.glyph(source, side: side, tint: ThemeIcon.tint(for: .row, isEnabled: isEnabled, isDestructive: isDestructive))
            .frame(width: side + ThemeIcon.rowSlotExtra, height: side)
            .allowsHitTesting(false)
            .accessibilityHidden(true)
    }

}

/// One square tile of opaque espresso for where a record comes from. The coffeeDB mark stands in the middle at its own
/// size with the clear space the brand rules ask for, never recoloured; any other glyph is cream at 55 % of the tile.
private struct SourceTile: View {
    let source: ThemeIcon.Source
    let origin: CatalogueRowSource
    let share: CGFloat
    @ScaledMetric(relativeTo: .footnote) private var scale: CGFloat = 1

    var body: some View {
        let factor = min(scale, ThemeIcon.sourceSpec.cap / ThemeIcon.sourceSpec.base) * share
        let tile = ThemeIcon.sourceSpec.base * factor
        ZStack {
            switch origin {
            case .coffeeDB:
                if case .brand(let mark) = source {
                    Image(decorative: mark.rawValue)
                        .renderingMode(.original)
                        .resizable()
                        .scaledToFit()
                        .frame(height: CatalogueRowSource.markHeight * factor)
                        .accessibilityIgnoresInvertColors()
                } else {
                    // The coffeeDB tile holds the coffeeDB mark and nothing else; a blank tile would hide the mistake.
                    let _ = assertionFailure("a coffeeDB source tile needs a brand mark")
                    EmptyView()
                }
            case .appleMaps:
                ThemeIcon.glyph(source, side: tile * ThemeIcon.sourceGlyphShare, tint: ThemeIcon.tint(for: .source(origin)))
            }
        }
        .frame(width: tile, height: tile)
        .background(Theme.espresso, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }
}

/// A brand mark: its own colours, as supplied. The app's bean is the icon of the app (rounded like it); the coffeeDB
/// mark is drawn only in a source tile.
private struct BrandMark: View {
    let source: ThemeIcon.Source
    @ScaledMetric(relativeTo: .title3) private var scaledSide: CGFloat = ThemeIcon.brandSpec.base

    var body: some View {
        let side = ThemeIcon.brandSpec.side(scaled: scaledSide)
        ThemeIcon.glyph(source, side: side, tint: ThemeIcon.tint(for: .brand))
            .clipShape(RoundedRectangle(cornerRadius: side * 0.22, style: .continuous))
            .allowsHitTesting(false)
            .accessibilityHidden(true)
    }
}

/// One rating bean (`IconBean`, a template), filled from the leading edge by `fill` (0 to 1). It is a data mark, not
/// an icon family: the shape is the scale and the fill is the value, so the filled part is `Theme.amber` (5.66:1 on
/// `Surface` in light, 6.71:1 in dark) and the empty bean is the same shape in `Theme.textSecondary` at 35 %, which is
/// decoration (the value is in the row's label). A half bean reads as half filled. Decorative.
struct ThemeRatingBean: View {
    let fill: Double
    let side: CGFloat

    /// How strong the empty bean is drawn.
    static let emptyOpacity = 0.35

    var body: some View {
        ZStack(alignment: .leading) {
            bean
                .foregroundStyle(Theme.textSecondary)
                .opacity(Self.emptyOpacity)
            bean
                .foregroundStyle(Theme.amber)
                .mask(alignment: .leading) {
                    Rectangle()
                        .frame(width: side * CGFloat(fill))
                }
        }
        .frame(width: side, height: side)
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }

    private var bean: some View {
        Image(decorative: Theme.Icon.bean.rawValue)
            .renderingMode(.template)
            .resizable()
            .scaledToFit()
    }
}
