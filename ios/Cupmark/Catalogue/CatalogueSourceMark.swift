import SwiftUI

/// Where a row or a tile comes from (M7-T140, owner 2026-12-09; M14-T42): the mark at the start says it, so every row has
/// one, in one square espresso tile of one size, drawn by `ThemeIcon`'s source family (`docs/design/icon-system.md`).
enum CatalogueRowSource: Equatable {
    /// A roaster of the coffeeDB index: coffeeDB's own logo mark (`BrandCoffeeDBMarkWhite`).
    case coffeeDB
    /// A place Apple Maps found: a cream glyph (the roaster drum for a roaster, the cup for a coffee house).
    case appleMaps

    /// The height of the coffeeDB mark in points at the default text size. coffeeDB's brand rules ask for clear space of
    /// the mark's height on every side, so the tile is three times this wide and high.
    static let markHeight: CGFloat = 14
    /// The side of the tile (the mark's height plus the clear space on both sides) at the default text size.
    static let tileSide: CGFloat = markHeight * 3

    /// Whether the coffeeDB mark stands on the tiles of the nearby strip and in the header of a roaster's page, not only on
    /// the rows of the lists. On since M14-T53 (owner, 2026-12-10: "please use three different icons. Apple and CoffeeDB
    /// roasters: you have the icon"): those places show coffeeDB roasters, the brand rules of the licence note in
    /// `ios/README.md` hold there as on the rows (coffee screens, the supplied file unchanged, its clear space), so every
    /// coffeeDB roaster wears the same mark. Turning it off brings back the drum there; nothing else changes.
    static let markCoversStripTilesAndPageHeader = true
}

/// The three kinds of place a source tile marks (M14-T53, owner 2026-12-10): one mark per kind, everywhere (the rows of
/// "More Artisans" and of a country's roasters, the nearby strips, the roaster page header), all in the same tile.
enum PlaceMarkKind: CaseIterable, Equatable, Sendable {
    /// A roaster of the coffeeDB index: coffeeDB's own mark.
    case coffeeDBRoaster
    /// A roaster Apple Maps found: the roaster drum (`IconRoasterMark`).
    case appleRoaster
    /// A coffee house (coffee bar) Apple Maps found: its own plain cup (`IconCoffeeHouse`, drawn for M14-T53, owner
    /// 2026-12-10: "I want an extra icon"), so the Brew Shot's cup (`IconCupShot`) keeps its one meaning.
    case coffeeHouse

    /// What the tile draws.
    var source: ThemeIcon.Source {
        switch self {
        case .coffeeDBRoaster: .brand(.coffeeDBMarkWhite)
        case .appleRoaster: .art(.roasterMark)
        case .coffeeHouse: .art(.coffeeHouse)
        }
    }

    /// The tile's family: coffeeDB's tile keeps the clear space of its mark, the others hold a cream glyph.
    var origin: CatalogueRowSource {
        self == .coffeeDBRoaster ? .coffeeDB : .appleMaps
    }

    /// The kind of an Apple Maps place by what the strip lists.
    init(_ kind: NearbyKind) {
        switch kind {
        case .roaster: self = .appleRoaster
        case .coffeeShop: self = .coffeeHouse
        }
    }

    /// A coffeeDB roaster where the licence switch decides (the strip tiles and the page header).
    static var coffeeDBOnStripAndHeader: PlaceMarkKind {
        CatalogueRowSource.markCoversStripTilesAndPageHeader ? .coffeeDBRoaster : .appleRoaster
    }
}

/// The one mark of a place (M14-T53): the source tile of `ThemeIcon`, the same box for every kind at every text size.
/// Decoration: hidden from VoiceOver; the credit is in the row's or tile's label and text.
struct PlaceSourceMark: View {
    let kind: PlaceMarkKind
    /// The tile's share of its usual size (`ThemeIcon.tileShare`); 1 on the lists and the page headers.
    var tileShare: CGFloat = 1

    var body: some View {
        ThemeIcon(kind.source, family: .source(kind.origin), tileShare: tileShare)
    }
}

/// The mark of one row of "More Artisans" or of a country's roasters: coffeeDB's own mark on a coffeeDB row, the roaster
/// drum on an Apple Maps row, one tile for both so the texts of the rows line up.
struct CatalogueRowSourceMark: View {
    let source: CatalogueRowSource

    var body: some View {
        PlaceSourceMark(kind: source == .coffeeDB ? .coffeeDBRoaster : .appleRoaster)
    }
}

/// The mark of a roaster of the coffeeDB index on the nearby strip and in the header of its page (M7-T107, M14-T53): the
/// source tile with coffeeDB's mark, as on the rows of the lists (`CatalogueRowSource.markCoversStripTilesAndPageHeader`).
/// Decoration: the credit is the text "Data by coffeeDB" next to each record and "Powered by coffeeDB" on the Sources page.
struct CatalogueSourceMark: View {
    /// 1 on the list and the header; `ThemeIcon.nearbyTileShare` on a photo tile (M14-T65).
    var tileShare: CGFloat = 1

    var body: some View {
        PlaceSourceMark(kind: .coffeeDBOnStripAndHeader, tileShare: tileShare)
    }
}

/// The mark of a place that Apple Maps found, on the nearby strip's tile (M14-T53): the roaster drum for a roaster, the
/// cup for a coffee house.
struct NearbyPlaceMark: View {
    let kind: NearbyKind

    var body: some View {
        PlaceSourceMark(kind: PlaceMarkKind(kind), tileShare: ThemeIcon.nearbyTileShare)
    }
}
