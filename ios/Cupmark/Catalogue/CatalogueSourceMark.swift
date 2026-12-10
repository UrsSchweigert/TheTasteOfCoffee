import SwiftUI

/// Where a row or a tile comes from (M7-T140, owner 2026-12-09; M14-T42): the mark at the start says it, so every row has
/// one, in one square espresso tile of one size, drawn by `ThemeIcon`'s source family (`docs/design/icon-system.md`).
enum CatalogueRowSource: Equatable {
    /// A roaster of the coffeeDB index: coffeeDB's own logo mark (`BrandCoffeeDBMarkWhite`).
    case coffeeDB
    /// A place Apple Maps found: a cream glyph, the roaster drum (`IconRoasterMark`).
    case appleMaps

    /// The height of the coffeeDB mark in points at the default text size. coffeeDB's brand rules ask for clear space of
    /// the mark's height on every side, so the tile is three times this wide and high.
    static let markHeight: CGFloat = 14
    /// The side of the tile (the mark's height plus the clear space on both sides) at the default text size.
    static let tileSide: CGFloat = markHeight * 3

    /// Whether the coffeeDB mark may stand on the tiles of the nearby strip and in the header of a roaster's page, not only
    /// on the rows of the lists. The licence note in `ios/README.md` was written for rows ("it appears only on rows of
    /// coffeeDB roasters"), so until the lead confirms that it covers those two places they keep the roaster drum, and a
    /// place Apple Maps found keeps the bean (M14-T42). The lead flips this one value; nothing else changes.
    static let markCoversStripTilesAndPageHeader = false
}

/// The mark of one row of "More Artisans" or of a country's roasters: coffeeDB's own mark on a coffeeDB row, the roaster
/// drum on an Apple Maps row, one tile for both so the texts of the rows line up. Decoration: hidden from VoiceOver, the
/// credit is in the row's label and text.
struct CatalogueRowSourceMark: View {
    let source: CatalogueRowSource

    var body: some View {
        switch source {
        case .coffeeDB:
            ThemeIcon(.brand(.coffeeDBMarkWhite), family: .source(.coffeeDB))
        case .appleMaps:
            ThemeIcon(.art(.roasterMark), family: .source(.appleMaps))
        }
    }
}

/// The mark of a roaster of the coffeeDB index on the nearby strip and in the header of its page (M7-T107): the source
/// tile (42 pt, M14-T42; it was a 20 pt glyph on a 6 pt badge). Until the licence note covers those places
/// (`CatalogueRowSource.markCoversStripTilesAndPageHeader`) it is the drum, our own one-colour drawing (`IconRoasterMark`,
/// a template; drawn for this app, no third-party file); with it, coffeeDB's own mark like the rows of the lists.
/// Decoration: hidden from VoiceOver, so a row's label stays what it was; the credit is the text "Data by coffeeDB" next to
/// each record and "Powered by coffeeDB" on the Sources page.
struct CatalogueSourceMark: View {
    var body: some View {
        if CatalogueRowSource.markCoversStripTilesAndPageHeader {
            ThemeIcon(.brand(.coffeeDBMarkWhite), family: .source(.coffeeDB))
        } else {
            ThemeIcon(.art(.roasterMark), family: .source(.appleMaps))
        }
    }
}

/// The mark of a place that Apple Maps found, on the nearby strip's tile: the bean in the source tile until the licence
/// question above is settled, the drum after it (the one-meaning table: a roaster Apple Maps found is the drum).
struct NearbyPlaceMark: View {
    var body: some View {
        if CatalogueRowSource.markCoversStripTilesAndPageHeader {
            ThemeIcon(.art(.roasterMark), family: .source(.appleMaps))
        } else {
            ThemeIcon(.art(.bean), family: .source(.appleMaps))
        }
    }
}
