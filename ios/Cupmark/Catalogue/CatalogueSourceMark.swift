import SwiftUI

/// The mark of a roaster that comes from CoffeeDB (M7-T107, owner 2026-12-07), shown the way the amber bean marks a local
/// place on the nearby strip (`NearbyTile`): a small glyph in cream on an opaque espresso badge, left of the text.
///
/// The glyph is a drum roaster (M7-T113, owner 2026-12-08): our own one-colour vector drawing in the asset catalogue
/// (`IconRoasterMark`, a template image; drawn for this app, no third-party file), in place of the database symbol it
/// had before. It is not CoffeeDB's own logo or badge: whether and how that may be used is still open (ADR 0072, issue
/// #37). It is decoration: hidden from VoiceOver, so a row's label stays what it was; the credit is the text "Data by
/// coffeeDB" next to each record and "Powered by coffeeDB" on the Sources page.
struct CatalogueSourceMark: View {
    /// The image set of the drum roaster in the asset catalogue.
    static let asset = "IconRoasterMark"

    @ScaledMetric(relativeTo: .footnote) private var side: CGFloat = 20

    var body: some View {
        Image(decorative: CatalogueSourceMark.asset)
            .renderingMode(.template)
            .resizable()
            .scaledToFit()
            .foregroundStyle(Theme.cream)
            .frame(width: min(side, 40), height: min(side, 40))
            .padding(6)
            .background(Theme.espresso, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
            .accessibilityHidden(true)
            .allowsHitTesting(false)
    }
}

/// Where a row of "More Artisans" or of a country's roasters comes from (M7-T140, owner 2026-12-09): the mark at the start
/// of the row says it, so every row has one.
enum CatalogueRowSource: Equatable {
    /// A roaster of the coffeeDB index: coffeeDB's own logo mark.
    case coffeeDB
    /// A place Apple Maps found: the roaster icon, the same artwork as `CatalogueSourceMark`.
    case appleMaps

    /// The coffeeDB mark in the white colourway (the app is dark): the supplied file, never recoloured, redrawn or
    /// stretched. It is bundled in the asset catalogue and never fetched (`ios/README.md`, licence note).
    static let coffeeDBAsset = "LogoCoffeeDBMarkWhite"
    /// The height of the coffeeDB mark in points at the default text size. coffeeDB's brand rules ask for clear space of
    /// the mark's height on every side, so the tile is three times this wide and high.
    static let markHeight: CGFloat = 14
    /// The side of the tile (the mark's height plus the clear space on both sides) at the default text size.
    static let tileSide: CGFloat = markHeight * 3
}

/// The mark of one row, in a square espresso tile of one size for both sources, so the texts of the rows line up. The
/// coffeeDB mark stands in the middle with a clear space of its own height all around (the tile is opaque espresso, so the
/// white mark has full contrast); the roaster icon is the cream glyph of `CatalogueSourceMark`. Decoration: hidden from
/// VoiceOver, the credit is in the row's label and text.
struct CatalogueRowSourceMark: View {
    let source: CatalogueRowSource
    @ScaledMetric(relativeTo: .footnote) private var scale: CGFloat = 1

    var body: some View {
        let factor = min(scale, 1.6)
        let tile = CatalogueRowSource.tileSide * factor
        ZStack {
            switch source {
            case .coffeeDB:
                Image(decorative: CatalogueRowSource.coffeeDBAsset)
                    .resizable()
                    .scaledToFit()
                    .frame(height: CatalogueRowSource.markHeight * factor)
            case .appleMaps:
                Image(decorative: CatalogueSourceMark.asset)
                    .renderingMode(.template)
                    .resizable()
                    .scaledToFit()
                    .foregroundStyle(Theme.cream)
                    .frame(width: tile * 0.55, height: tile * 0.55)
            }
        }
        .frame(width: tile, height: tile)
        .background(Theme.espresso, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
        .accessibilityHidden(true)
        .allowsHitTesting(false)
    }
}
