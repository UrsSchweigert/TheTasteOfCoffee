import CoreGraphics
import Foundation

/// The numbers of the shelf scene of the title screen in points (M2-T59). Pure, so it is tested
/// without a view: the art's standing line (`Theme.Art.Scene`, pixels of the 1200 px wide shelf)
/// scaled to the width the scene is drawn at, and never taller than a fifth of the screen.
///
/// The scale is read from the screen: `min(width / 1200, 0.20 * screenHeight / Scene.sceneHeight)`. Since
/// M2-T107 the scene is 497.3 art pixels high (three tiles of 333.3 px fill the 1200 px shelf, the bags
/// are drawn a third larger than the art's own 250 by 340; it was 384). On a phone the width decides
/// (a 361 pt row on a 393 by 852 phone: 150 pt tall, 18 % of the screen); on a low or wide screen the
/// height limit does (the 667 pt iPhone SE: 133 pt), and the scene is then drawn narrower than the row and centred.
struct HomeSceneLayout: Equatable, Sendable {
    typealias Scene = Theme.Art.Scene

    /// Points per art pixel.
    let scale: CGFloat

    /// `width` is the width the scene may use, `screenHeight` the height of the screen.
    init(width: CGFloat, screenHeight: CGFloat) {
        scale = Self.scale(width: width, screenHeight: screenHeight)
    }

    /// The numbers for one bag drawn `bagWidth` points wide, away from the shelf (M7-T108: a "New today" card, the
    /// backdrop of the bag screen): the same proportions as a bag of the scene.
    init(bagWidth: CGFloat) {
        scale = bagWidth > 0 ? bagWidth / CGFloat(Scene.tileWidth) : 0
    }

    /// The scale for a scene that may use `width` points on a screen `screenHeight` points high.
    /// Zero for a size that is not known yet.
    static func scale(width: CGFloat, screenHeight: CGFloat) -> CGFloat {
        guard width > 0, screenHeight > 0 else {
            return 0
        }
        let byWidth = width / CGFloat(Scene.width)
        let byHeight = screenHeight * CGFloat(Scene.maxScreenHeightFraction) / CGFloat(Scene.sceneHeight)
        return min(byWidth, byHeight)
    }

    private func points(_ pixels: Double) -> CGFloat {
        CGFloat(pixels) * scale
    }

    // MARK: - The scene

    var width: CGFloat { points(Scene.width) }
    var height: CGFloat { points(Scene.sceneHeight) }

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
    /// How strongly an arrow is drawn (M2-T161): one that cannot be used (the first page's "previous", the last
    /// page's "next") is faded, glyph, circle and outline alike, like the other disabled buttons of the app. A
    /// disabled control is exempt from the contrast minimum; an enabled one is drawn in full.
    static func arrowOpacity(isEnabled: Bool) -> Double {
        isEnabled ? 1 : disabledArrowOpacity
    }

    static let disabledArrowOpacity = 0.4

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
    var shelfBackTop: CGFloat { points(Scene.tileHeight - Scene.bagBase) }
    var shelfBackHeight: CGFloat { points(Scene.backHeight) }
    /// The front layer, 10 pixels over the back layer.
    var shelfFrontTop: CGFloat { shelfBackTop + points(Scene.frontTop) }
    var shelfFrontHeight: CGFloat { points(Scene.frontHeight) }

    // MARK: - The tiles

    /// A tile's size as drawn (M2-T107): the bag art scaled to the tile width, so three tiles fill the shelf.
    var bagWidth: CGFloat { points(Scene.tileWidth) }
    var bagHeight: CGFloat { points(Scene.tileHeight) }
    var tileGap: CGFloat { points(Scene.tileGap) }
    /// The space before the first tile of a page; the same space is left after the last one.
    var leadingMargin: CGFloat { points(Scene.endInset) }
    /// The frame of the tile at `position` (0 is the first of a page, so the scan tile on the first page)
    /// on a shown page, from the scene's top leading corner, without paging. Pure, so a test pins that
    /// whole tiles fit (M2-T100, M2-T107).
    func tileFrame(index position: Int) -> CGRect {
        CGRect(x: leadingMargin + CGFloat(position) * (bagWidth + tileGap), y: tilesTop, width: bagWidth, height: bagHeight)
    }

    /// How far one page is from the next (M2-T131): a whole scene width, so at rest no tile of a neighbouring
    /// page reaches into the scene and a slide takes one page fully out and the next fully in. (A page the
    /// UI-test override makes wider than the scene stands after its own tiles.)
    func pageStride(perPage: Int) -> CGFloat {
        max(width, CGFloat(max(1, perPage)) * (bagWidth + tileGap))
    }

    /// The room added before the first tile of every page but the first, on top of the tile gap.
    func pageGap(perPage: Int) -> CGFloat {
        pageStride(perPage: perPage) - CGFloat(max(1, perPage)) * (bagWidth + tileGap)
    }

    /// The scan tile has the same footprint as a bag (M2-T107); it stands on the same line.
    var scanHeight: CGFloat { bagHeight }

    /// The width of the first-run invitation (M14-T13): the room of a whole page of tiles, from the first tile's
    /// leading edge to the last one's trailing edge, so it stands on the shelf where the bags will.
    var invitationWidth: CGFloat {
        tileFrame(index: max(0, HomeSceneLayout.tilesPerPage - 1)).maxX - tileFrame(index: 0).minX
    }

    /// A page of the carousel holds this many tiles at every width (M2-T107); the scan tile counts on the
    /// first page. The tiles' size and gap come from it, not the other way round.
    static let tilesPerPage = Scene.tilesPerPage

    /// Whether the tile at `index` of the whole row is on the page that starts at `selectedIndex`
    /// with `perPage` tiles: the others are hidden, not hittable and not read by VoiceOver, so no tile of
    /// a neighbouring page shows at the shelf's edge (M2-T107).
    static func isOnPage(index: Int, selectedIndex: Int, perPage: Int) -> Bool {
        index >= selectedIndex && index < selectedIndex + max(1, perPage)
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

    /// As wide as the tile grew (M2-T107), as high as before: it lies flat on the shelf's top.
    var shadowWidth: CGFloat { points(Scene.shadowWidth * Scene.tileFactor) }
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

    // MARK: - A bag that looks like its package (M2-T156)

    /// Points per pixel of the bag art, as drawn.
    private var artScale: CGFloat { bagWidth / CGFloat(Scene.bagWidth) }

    private func artRect(_ pixels: (x: Double, y: Double, width: Double, height: Double)) -> CGRect {
        CGRect(
            x: CGFloat(pixels.x) * artScale,
            y: CGFloat(pixels.y) * artScale,
            width: CGFloat(pixels.width) * artScale,
            height: CGFloat(pixels.height) * artScale
        )
    }

    /// The label with the package's front, from the bag's top leading corner, the strip included.
    var photoLabelFrame: CGRect { artRect(Scene.photoLabel) }
    var photoStripHeight: CGFloat { CGFloat(Scene.photoStripHeight) * artScale }
    /// The part of the label the photo fills.
    var photoSize: CGSize {
        CGSize(width: photoLabelFrame.width, height: photoLabelFrame.height - photoStripHeight)
    }

    /// The shape of that part, width over height: the front is cut to it.
    static var photoLabelAspect: CGFloat {
        CGFloat(Scene.photoLabel.width / (Scene.photoLabel.height - Scene.photoStripHeight))
    }

    var colourLabelFrame: CGRect { artRect(Scene.colourLabel) }

    /// The package's front on a bag without texts (the bag screen, a "New today" card): as wide as the photo label
    /// and where the colour label is, so it covers the art's printed label and no cream strip is under it. Its shape
    /// is the photo's within a pixel or two of the art, so the front is not cut visibly.
    var frontLabelFrame: CGRect {
        CGRect(x: photoLabelFrame.minX, y: colourLabelFrame.minY, width: photoLabelFrame.width, height: colourLabelFrame.height)
    }
    var colourBandTop: CGFloat { CGFloat(Scene.colourBandTop) * artScale }
    var colourBandBottom: CGFloat { CGFloat(Scene.colourBandBottom) * artScale }

    /// The name on the strip: a little smaller than on a plain label, as the strip is low, and never so large that its
    /// two lines are higher than the strip (on a small phone at the large text sizes the name would be cut).
    func stripNameSize(scaled: CGFloat) -> CGFloat {
        let smaller: CGFloat = scaled * 0.8
        let twoLines: CGFloat = 2 * Self.stripNameLineHeightFactor
        let fitting: CGFloat = photoStripHeight / twoLines
        return min(smaller, Self.stripNameLargestSize, fitting)
    }

    static let stripNameLineHeightFactor: CGFloat = 1.25

    static let stripNameLargestSize: CGFloat = 11

    /// The room at each side of the name on the strip.
    static let stripNameInset: CGFloat = 2

    /// The name has the whole width of the strip (M2-T167: beside the score it was cut to "Kaffee Crema G...");
    /// the score sits in the top trailing corner of the photo instead.
    var stripNameWidth: CGFloat { photoLabelFrame.width - 2 * Self.stripNameInset }

    /// The score's small cream plate in the photo's top trailing corner: its distance from the photo's edges and the
    /// room around the number.
    static let photoScoreInset: CGFloat = 2
    static let photoScorePadding = CGSize(width: 3, height: 0)

    /// The plate's height for a score drawn at `scoreSize` points: it must stay well inside the photo.
    static func photoScorePlateHeight(scoreSize: CGFloat) -> CGFloat {
        scoreSize * stripNameLineHeightFactor + 2 * photoScorePadding.height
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
