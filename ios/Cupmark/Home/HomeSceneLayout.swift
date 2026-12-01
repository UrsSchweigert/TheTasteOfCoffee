import CoreGraphics
import Foundation

/// The numbers of the shelf scene of the title screen in points (M2-T59). Pure, so it is tested
/// without a view: the art's standing line (`Theme.Art.Scene`, pixels of the 1200 px wide shelf)
/// scaled to the width the scene is drawn at, and never taller than a fifth of the screen.
///
/// The scale is read from the screen: `min(width / 1200, 0.20 * screenHeight / 384)`. On a phone
/// the width decides (393 pt wide: 126 pt tall, about 15 % of an 852 pt screen; 375 pt wide on
/// the 667 pt iPhone SE: 120 pt, 18 %; a list row is narrower than the screen, so a little less); on a wide screen the height limit does, and the scene
/// is then drawn narrower than the screen and centred.
struct HomeSceneLayout: Equatable, Sendable {
    typealias Scene = Theme.Art.Scene

    /// Points per art pixel.
    let scale: CGFloat

    /// `width` is the width the scene may use, `screenHeight` the height of the screen.
    init(width: CGFloat, screenHeight: CGFloat) {
        scale = Self.scale(width: width, screenHeight: screenHeight)
    }

    /// The scale for a scene that may use `width` points on a screen `screenHeight` points high.
    /// Zero for a size that is not known yet.
    static func scale(width: CGFloat, screenHeight: CGFloat) -> CGFloat {
        guard width > 0, screenHeight > 0 else {
            return 0
        }
        let byWidth = width / CGFloat(Scene.width)
        let byHeight = screenHeight * CGFloat(Scene.maxScreenHeightFraction) / CGFloat(Scene.height)
        return min(byWidth, byHeight)
    }

    private func points(_ pixels: Double) -> CGFloat {
        CGFloat(pixels) * scale
    }

    // MARK: - The scene

    var width: CGFloat { points(Scene.width) }
    var height: CGFloat { points(Scene.height) }

    /// The tiles start at the top of the scene: every number below is measured from there.
    var tilesTop: CGFloat { 0 }

    // MARK: - The row: scene and controls (M2-T60)

    /// The gap between the scene and the controls row under it.
    static let controlsSpacing: CGFloat = 8
    /// The height of the controls row: the arrows are 44 points, so is the row.
    static let controlsHeight: CGFloat = 44
    /// The side of an arrow's circle.
    static let arrowSide: CGFloat = 44
    /// The line width of an arrow's outline, drawn inside its frame.
    static let arrowOutline: CGFloat = 1
    /// The space between the end of the row and an arrow.
    static let controlsInset: CGFloat = 16

    /// The height of the whole carousel row: the scene and, when the carousel is paged, the controls.
    func rowHeight(hasControls: Bool) -> CGFloat {
        hasControls ? height + Self.controlsSpacing + Self.controlsHeight : height
    }

    /// The frames of the previous and the next arrow, outline included, in a controls row
    /// `rowWidth` wide, measured from the row's top leading corner. Both must lie inside the row's
    /// visible bounds (`CGRect(x: 0, y: 0, width: rowWidth, height: controlsHeight)`), or the list
    /// row would clip their outline.
    static func arrowFrames(rowWidth: CGFloat) -> (previous: CGRect, next: CGRect) {
        let top = (controlsHeight - arrowSide) / 2
        let previous = CGRect(x: controlsInset, y: top, width: arrowSide, height: arrowSide)
        let next = CGRect(x: rowWidth - controlsInset - arrowSide, y: top, width: arrowSide, height: arrowSide)
        return (previous, next)
    }

    // MARK: - The top of the screen (M2-T64)

    /// The gear's row above the list: reserved (a safe-area inset), so no tile, arrow or row is ever under
    /// the gear and a swipe on the scene never lands on it. There is no overlap path to test.
    static let gearRowHeight: CGFloat = 44
    /// The scene row's own top inset (the list's default 6 pt is taken away).
    static let carouselTopInset: CGFloat = 0

    // MARK: - The shelf layers

    /// The back layer starts below the bags' heads: bag height minus the bags' base on it.
    var shelfBackTop: CGFloat { points(Scene.bagHeight - Scene.bagBase) }
    var shelfBackHeight: CGFloat { points(Scene.backHeight) }
    /// The front layer, 10 pixels over the back layer.
    var shelfFrontTop: CGFloat { shelfBackTop + points(Scene.frontTop) }
    var shelfFrontHeight: CGFloat { points(Scene.frontHeight) }

    // MARK: - The tiles

    var bagWidth: CGFloat { points(Scene.bagWidth) }
    var bagHeight: CGFloat { points(Scene.bagHeight) }
    var tileGap: CGFloat { points(Scene.tileGap) }
    /// The space before the first tile: a tile's base stays this far from the end of the shelf.
    var leadingMargin: CGFloat { points(Scene.endInset) }
    /// The frame of tile `index` (0 is the scan tile) on the first page, from the scene's top leading
    /// corner, without paging. Pure, so a test pins that whole tiles fit (M2-T100).
    func tileFrame(index: Int) -> CGRect {
        CGRect(x: leadingMargin + CGFloat(index) * (bagWidth + tileGap), y: tilesTop, width: bagWidth, height: bagHeight)
    }

    /// The scan tile is a card a little lower than a bag; it stands on the same line.
    var scanHeight: CGFloat { bagHeight * 0.88 }

    /// How many tiles fit on the screen at once (the scan tile counts as one), at least 1: a page of
    /// the carousel (M2-T85).
    var tilesPerPage: Int {
        let step = bagWidth + tileGap
        guard step > 0 else {
            return 1
        }
        // The gap after the last tile is not needed to draw it, so a tile that fits exactly counts
        // (the epsilon keeps a float rounding from dropping it).
        return max(1, Int(((width - leadingMargin + tileGap) / step + 0.0001).rounded(.down)))
    }


    /// The scan icon is at most this share of the tile's width (owner, M2-T59: about 40 %).
    static let scanIconMaxFraction: CGFloat = 0.40

    /// The side of the scan icon: it scales with Dynamic Type (`scaled`) up to a cap of 40 % of the
    /// tile's width.
    static func scanIconSide(scaled: CGFloat, tileWidth: CGFloat) -> CGFloat {
        min(scaled, tileWidth * scanIconMaxFraction)
    }

    /// The name on a bag (M2-T90): 12 pt at the default text size (it was 10), scaled with Dynamic Type
    /// relative to `caption2` and capped at 16 pt (it was 14); the label's own shrink
    /// (`minimumScaleFactor`) and line limits still keep it from clipping.
    static let bagNameBaseSize: CGFloat = 12
    static let bagNameLargestSize: CGFloat = 16
    /// The smallest the name shrinks to, as a share of its size: 0.6 at the largest size is 9.6 pt, no
    /// lower than the old floor (14 x 0.7 = 9.8 pt), so four lines still fit the label (a bag without a score).
    static let bagNameMinimumScale: CGFloat = 0.6
    /// The name's line limit on a bag without a score (with a score it is two lines above the score).
    static let bagNameLinesWithoutScore = 4
    /// A line's height as a share of the font size (a generous 1.2 for the system font).
    static let bagNameLineHeightFactor: CGFloat = 1.2

    /// The point size of the bag name for a scaled metric `scaled` (the base size scaled by Dynamic Type).
    static func bagNameSize(scaled: CGFloat) -> CGFloat {
        min(scaled, bagNameLargestSize)
    }

    // MARK: - The shadow under a tile

    var shadowWidth: CGFloat { points(Scene.shadowWidth) }
    var shadowHeight: CGFloat { points(Scene.shadowHeight) }
    /// The shadow's top, from the top of the tile: the back layer's top plus 19 pixels.
    var shadowTop: CGFloat { shelfBackTop + points(Scene.shadowTop) }
    /// The shadow is wider than the bag; this moves it left so it is centred under it (negative).
    var shadowOffsetX: CGFloat { (bagWidth - shadowWidth) / 2 }

    // MARK: - The name on a bag

    /// Where the app writes a bag's name, from the bag's top leading corner.
    var labelOrigin: CGPoint {
        CGPoint(x: bagWidth * CGFloat(Scene.labelX), y: bagHeight * CGFloat(Scene.labelY))
    }

    var labelSize: CGSize {
        CGSize(width: bagWidth * CGFloat(Scene.labelWidth), height: bagHeight * CGFloat(Scene.labelHeight))
    }
}

/// Which of the three bag pictures a bag on the shelf wears. Taken from the shelf entry's id, so a
/// bag keeps its colour when others are added or removed.
enum HomeBagArt {
    static let names = [Theme.Art.bagKraft, Theme.Art.bagBlack, Theme.Art.bagCream]

    static func name(for id: UUID) -> String {
        names[Int(id.uuid.0) % names.count]
    }
}

/// The score on a bag of the shelf scene (M2-T65): the user's own mean overall score of the bag, the
/// number the shelf card shows as "Overall x" (`ShelfAverages.bag`), one decimal in the locale's format.
/// Nothing for a bag with no rated brew: no zero and no placeholder.
enum HomeBagScore {
    /// The number as drawn on the label, "6.9" or "6,9"; nil without rated brews.
    static func text(_ average: OverallAverage?, locale: Locale) -> String? {
        guard let average else {
            return nil
        }
        return average.mean.formatted(StatisticsRules.meanStyle().locale(locale))
    }

    /// The tile's VoiceOver label: the bag's name and, with a score, "Overall 6.9".
    static func accessibilityLabel(title: String, score: String?) -> String {
        guard let score else {
            return title
        }
        return "\(title), \(L10n.brewListOverall(score))"
    }
}
