import CoreGraphics
import SwiftUI

/// What a lower shelf of the title screen holds (M14-T49, `docs/design/home-shelf-boards.md`).
enum HomeShelfBoardContent: Equatable, Sendable {
    /// Bags with the coffees' names (and the community score) on their labels.
    case bags(Int)
    /// No board at all: the section shows nothing of it.
    case empty
    /// The locked teaser of ADR 0093 (built by M12-T62): three stock bags, no CoffeeDB data, nothing written on them.
    case locked

    /// The bags that stand on the board.
    var bagCount: Int {
        switch self {
        case .bags(let count): max(0, count)
        case .empty: 0
        case .locked: HomeShelfBoardLayout.lockedBagCount
        }
    }
}

/// The numbers of a lower shelf (M14-T49): the title shelf's art and standing line (`Theme.Art.Scene`) at the title
/// scene's scale, with `bagsPerBoard` bags filling the board's width the way three fill the title shelf (60 px ends,
/// 40 px gaps). Pure, so it is tested without a view.
struct HomeShelfBoardLayout: Equatable, Sendable {
    typealias Scene = Theme.Art.Scene

    /// The Highlight of the day keeps the title shelf's three bags; the community shelves hold four (owner, 2026-12-10).
    static let highlightBagsPerBoard = 3
    static let communityBagsPerBoard = 4
    /// The locked board's stock bags.
    static let lockedBagCount = 3
    /// At the accessibility text sizes the bags are drawn this much larger and the board scrolls instead.
    static let accessibilityGrowth: CGFloat = 1.3
    /// A bag is never a smaller target than this.
    static let minimumTarget: CGFloat = 44

    /// Points per art pixel: the title scene's (its width limit, and its height limit of a fifth of the screen).
    let scale: CGFloat
    let bagsPerBoard: Int
    private(set) var content: HomeShelfBoardContent
    let columnWidth: CGFloat
    /// The bags' growth at the accessibility text sizes (1 otherwise).
    let growth: CGFloat

    init(bagsPerBoard: Int, content: HomeShelfBoardContent, columnWidth: CGFloat, screenHeight: CGFloat, isAccessibilitySize: Bool = false) {
        self.scale = HomeSceneLayout.scale(width: columnWidth, screenHeight: screenHeight)
        self.bagsPerBoard = max(1, bagsPerBoard)
        self.content = content
        self.columnWidth = max(0, columnWidth)
        self.growth = isAccessibilitySize ? HomeShelfBoardLayout.accessibilityGrowth : 1
    }

    private func points(_ pixels: Double) -> CGFloat {
        CGFloat(pixels) * scale
    }

    /// A bag's width in art pixels when `bagsPerBoard` fill the 1200 px board: 333.3 for three (the title shelf's),
    /// 240 for four.
    var bagPixelWidth: Double {
        let count = Double(bagsPerBoard)
        return (Scene.width - 2 * Scene.endInset - (count - 1) * Scene.tileGap) / count
    }

    var bagWidth: CGFloat { points(bagPixelWidth) * growth }
    var bagHeight: CGFloat { bagWidth * CGFloat(Scene.bagHeight / Scene.bagWidth) }
    var tileGap: CGFloat { points(Scene.tileGap) }
    var endInset: CGFloat { points(Scene.endInset) }

    /// The numbers `BagFigure` draws one bag with (its label, strip and photo frames).
    var bag: HomeSceneLayout {
        HomeSceneLayout(bagWidth: bagWidth)
    }

    // MARK: - The board

    /// Whether there is a board at all.
    var isShown: Bool {
        content != .empty
    }

    /// The board's height: the bags stand 56 px into the back layer, the front layer ends the board; the wood is as
    /// thick as the title shelf's. Nothing for an empty board.
    var boardHeight: CGFloat {
        guard isShown else {
            return 0
        }
        return bagHeight - points(Scene.bagBase) + points(Scene.frontTop + Scene.frontHeight)
    }

    var backTop: CGFloat { bagHeight - points(Scene.bagBase) }
    var backHeight: CGFloat { points(Scene.backHeight) }
    var frontTop: CGFloat { backTop + points(Scene.frontTop) }
    var frontHeight: CGFloat { points(Scene.frontHeight) }

    /// What the bags need from one end of the board to the other.
    var bagsWidth: CGFloat {
        let count = content.bagCount
        guard count > 0 else {
            return 0
        }
        return 2 * endInset + CGFloat(count) * bagWidth + CGFloat(count - 1) * tileGap
    }

    /// The board is the column's width, or wider when its bags need more (it scrolls then). It is never stretched to
    /// spread fewer bags: they keep their size and the rest of the board is empty.
    var boardWidth: CGFloat {
        isShown ? max(columnWidth, bagsWidth) : 0
    }

    /// The board scrolls sideways: its bags need more than the column.
    var scrolls: Bool {
        bagsWidth > columnWidth + 0.5
    }

    /// The bag at `index` from the board's top leading corner.
    func bagFrame(index: Int) -> CGRect {
        CGRect(x: endInset + CGFloat(index) * (bagWidth + tileGap), y: 0, width: bagWidth, height: bagHeight)
    }

    /// The bag's soft shadow: as wide as under a bag of the title shelf of this size, its top 19 px under the back
    /// layer's top, centred under the bag.
    var shadowSize: CGSize {
        CGSize(width: bag.shadowWidth, height: points(Scene.shadowHeight))
    }

    var shadowTop: CGFloat { backTop + points(Scene.shadowTop) }
    var shadowOffsetX: CGFloat { (bagWidth - shadowSize.width) / 2 }

    /// The share of the screen's height the board takes.
    func heightShare(screenHeight: CGFloat) -> CGFloat {
        screenHeight > 0 ? boardHeight / screenHeight : 0
    }

    // MARK: - Pages (M14-T54)

    /// The bags one page of a paged shelf holds: `bagsPerBoard`, or fewer where the larger bags of the accessibility
    /// sizes do not fit the column; never less than one. A page is one board of the column's width that never scrolls.
    var bagsPerPage: Int {
        // A hair of tolerance: four bags fill the column exactly, and the division may land just under 4.
        let fitting = Int(((columnWidth - 2 * endInset + tileGap) / max(bagWidth + tileGap, 1) + 0.001).rounded(.down))
        return max(1, min(bagsPerBoard, fitting))
    }

    /// The same shelf with `count` bags: the layout of one page.
    func page(holding count: Int) -> HomeShelfBoardLayout {
        var page = self
        page.content = .bags(count)
        return page
    }
}

/// The pages of a paged shelf (M14-T54, owner 2026-12-10: "a paginated swipe shelf"): the bags in the server's order,
/// `perPage` to a page, the last page holding the rest. Pure, so it is tested without a view.
struct HomeShelfPages: Equatable, Sendable {
    /// The bags of each page, as index ranges into the list.
    let pages: [Range<Int>]

    init(count: Int, perPage: Int) {
        let size = max(1, perPage)
        let total = max(0, count)
        pages = stride(from: 0, to: total, by: size).map { start in start..<min(start + size, total) }
    }

    var pageCount: Int { pages.count }
    /// Whether the shelf has page dots: only with more than one page.
    var showsDots: Bool { pageCount > 1 }

    /// The page that holds the bag at `index`, nil outside the list.
    func page(of index: Int) -> Int? {
        pages.firstIndex { $0.contains(index) }
    }

    /// `page` kept inside the pages (a list that got shorter while a later page was shown).
    func clamped(_ page: Int) -> Int {
        min(max(0, page), max(0, pageCount - 1))
    }

    /// The height of a paged shelf: the board, and the row of page dots under it when there is more than one page.
    func height(board: CGFloat) -> CGFloat {
        guard pageCount > 0 else {
            return 0
        }
        return board + (showsDots ? HomeShelfPages.dotsHeight : 0)
    }

    /// The row of page dots: a 44 pt target.
    static let dotsHeight: CGFloat = 44
}

/// One bag of a lower shelf (M14-T49): what its label says and what VoiceOver reads. Catalogue and server text,
/// response only, drawn verbatim; nothing is stored.
struct HomeShelfBagItem: Identifiable, Equatable {
    let id: String
    /// The coffee's name, on the bag's label.
    let title: String
    /// The community score on the label (`HomeBagScore`'s format); nil on the Highlight's bags.
    let score: String?
    let imageID: String?
    /// The stock bag it wears without a look.
    let artName: String
    let spokenLabel: String
}

/// A lower shelf of the title screen (M14-T49): the title shelf's board (back, the bags each with its shadow, front)
/// with the same bag (`BagFigure`) and its label. Scrolls sideways when the bags need more than the column; at rest
/// the board starts on the column. The board is one container VoiceOver names once ("On a shelf"); each bag is a
/// button with its own label and the section's identifier.
struct HomeShelfBoard: View {
    let layout: HomeShelfBoardLayout
    let bags: [HomeShelfBagItem]
    let looks: NewTodayLooks
    /// The board's identifier (`<prefix>-shelf`) and the prefix of its markers (`<prefix>-label-*`, `<prefix>-look`).
    let prefix: String
    /// Each bag's identifier, unchanged from the cards before (`home-new-today-card`, `home-community-bag`).
    let bagIdentifier: String
    let read: NewTodayLooks.ReadPicture?
    let open: (HomeShelfBagItem) -> Void

    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HomeShelfPlank(layout: layout, bags: bags, looks: looks, prefix: prefix, bagIdentifier: bagIdentifier, read: read, open: open)
                .homeColumnMarker("\(prefix)-shelf")
                .padding(.horizontal, HomeColumn.inset)
        }
        .scrollBounceBehavior(.basedOnSize, axes: .horizontal)
        .frame(height: layout.boardHeight)
        .accessibilityElement(children: .contain)
        .accessibilityLabel(Text(L10n.homeShelfSpoken))
        .accessibilityIdentifier("\(prefix)-shelf")
    }
}

/// A paged lower shelf (M14-T54, `docs/design/home-shelf-boards.md`, owner 2026-12-10): pages of the shelf, each one
/// board of the column's width with up to `bagsPerPage` bags (four on the community's, fewer at the accessibility
/// sizes, where the bags are larger), swiped sideways from page to page, with page dots under them when there is more
/// than one page. Each page is a container VoiceOver names once ("On a shelf"); the dots are one adjustable element
/// that reads the page position ("1 of 2") and turns the page. A page change is a plain jump with Reduce Motion.
/// Identifiers: `<prefix>-shelf` (each page), `<prefix>-pages` (the dots).
struct HomeShelfPagedBoard: View {
    let layout: HomeShelfBoardLayout
    let bags: [HomeShelfBagItem]
    let looks: NewTodayLooks
    let prefix: String
    let bagIdentifier: String
    let read: NewTodayLooks.ReadPicture?
    let open: (HomeShelfBagItem) -> Void
    @State private var page: Int? = 0
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private var pages: HomeShelfPages {
        HomeShelfPages(count: bags.count, perPage: layout.bagsPerPage)
    }

    var body: some View {
        let pages = pages
        let current = pages.clamped(page ?? 0)
        VStack(spacing: 0) {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 0) {
                    ForEach(Array(pages.pages.enumerated()), id: \.offset) { index, range in
                        HomeShelfPlank(
                            layout: layout.page(holding: range.count),
                            bags: Array(bags[range]),
                            looks: looks,
                            prefix: prefix,
                            bagIdentifier: bagIdentifier,
                            read: read,
                            open: open
                        )
                        .homeColumnMarker("\(prefix)-shelf")
                        .padding(.horizontal, HomeColumn.inset)
                        .containerRelativeFrame(.horizontal, alignment: .leading)
                        .accessibilityElement(children: .contain)
                        .accessibilityLabel(Text(L10n.homeShelfSpoken))
                        .accessibilityIdentifier("\(prefix)-shelf")
                        .id(index)
                    }
                }
                .scrollTargetLayout()
            }
            .scrollTargetBehavior(.paging)
            .scrollPosition(id: $page)
            .scrollBounceBehavior(.basedOnSize, axes: .horizontal)
            .frame(height: layout.boardHeight)
            if pages.showsDots {
                dots(pages, current: current)
            }
        }
        .onChange(of: bags.count) {
            // A shorter list (a new ranking) never leaves the shelf on a page that is gone.
            page = self.pages.clamped(page ?? 0)
        }
    }

    private func dots(_ pages: HomeShelfPages, current: Int) -> some View {
        HStack(spacing: 8) {
            ForEach(0..<pages.pageCount, id: \.self) { index in
                Circle()
                    .fill(index == current ? Theme.cream : Theme.cream.opacity(0.4))
                    .frame(width: 8, height: 8)
            }
        }
        .padding(.horizontal, 14)
        .frame(minWidth: 44, minHeight: 32)
        .marblePlate(cornerRadius: HomeColumn.cornerRadius)
        .frame(maxWidth: .infinity, minHeight: HomeShelfPages.dotsHeight)
        .contentShape(Rectangle())
        // One element that VoiceOver adjusts, as the title shelf's dots: swipe up for the next page, down for the previous.
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(L10n.homeCarouselPages))
        .accessibilityValue(Text(verbatim: L10n.homeCarouselPosition((current + 1).formatted(), of: pages.pageCount.formatted())))
        .accessibilityHint(Text(L10n.homeCarouselAdjustHint))
        .accessibilityAdjustableAction { direction in
            switch direction {
            case .increment:
                turn(to: current + 1, of: pages)
            case .decrement:
                turn(to: current - 1, of: pages)
            @unknown default:
                break
            }
        }
        .accessibilityIdentifier("\(prefix)-pages")
    }

    private func turn(to target: Int, of pages: HomeShelfPages) {
        let next = pages.clamped(target)
        if reduceMotion {
            page = next
        } else {
            withAnimation(.easeInOut(duration: 0.25)) {
                page = next
            }
        }
    }
}

/// One board of a lower shelf: the back layer, the bags each with its shadow, the front layer (M14-T49).
private struct HomeShelfPlank: View {
    let layout: HomeShelfBoardLayout
    let bags: [HomeShelfBagItem]
    let looks: NewTodayLooks
    let prefix: String
    let bagIdentifier: String
    let read: NewTodayLooks.ReadPicture?
    let open: (HomeShelfBagItem) -> Void
    @Environment(\.homeOnScreen) private var onScreen

    var body: some View {
        ZStack(alignment: .topLeading) {
            layer(Theme.Art.shelfBack, top: layout.backTop, height: layout.backHeight)
            ForEach(Array(bags.enumerated()), id: \.element.id) { index, item in
                bag(item)
                    .offset(x: layout.bagFrame(index: index).minX)
                    // An earlier bag is drawn over the next one's shadow, as on the title shelf.
                    .zIndex(Double(bags.count - index))
            }
            layer(Theme.Art.shelfFront, top: layout.frontTop, height: layout.frontHeight)
                .zIndex(Double(bags.count + 1))
        }
        .frame(width: layout.boardWidth, height: layout.boardHeight, alignment: .topLeading)
    }

    /// One layer of the board, as wide as the board. Decorative, no touches.
    private func layer(_ name: String, top: CGFloat, height: CGFloat) -> some View {
        Image(decorative: name)
            .resizable()
            .frame(width: layout.boardWidth, height: height)
            .offset(y: top)
            .allowsHitTesting(false)
            .accessibilityHidden(true)
    }

    private func bag(_ item: HomeShelfBagItem) -> some View {
        let choice = looks.choice(imageID: item.imageID, art: item.artName)
        let photo = looks.photo(imageID: item.imageID)
        return Button {
            open(item)
        } label: {
            BagFigure(
                choice: choice,
                layout: layout.bag,
                title: item.title,
                score: item.score,
                photo: photo,
                popIn: looks.popIn(imageID: item.imageID, read: read, marker: prefix)
            )
                .accessibilityHidden(true)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .frame(width: max(layout.bagWidth, HomeShelfBoardLayout.minimumTarget), height: max(layout.bagHeight, HomeShelfBoardLayout.minimumTarget))
        .background(alignment: .topLeading) {
            Image(decorative: Theme.Art.bagShadow)
                .resizable()
                .frame(width: layout.shadowSize.width, height: layout.shadowSize.height)
                .offset(x: layout.shadowOffsetX, y: layout.shadowTop)
                .allowsHitTesting(false)
                .accessibilityHidden(true)
        }
        .accessibilityLabel(Text(verbatim: item.spokenLabel))
        .accessibilityIdentifier(bagIdentifier)
        // The look is made when the bag appears (the title screen made it before, M14-T48), and tried again when it
        // appears again after a failure.
        // Only while the Home is on screen: a bag that is not shown starts no look (M14-T56).
        .task(id: "\(item.imageID ?? "")|\(onScreen)") {
            guard onScreen else {
                return
            }
            await BagLookLogSource.$current.withValue("home card") {
                await looks.load(item.imageID, read: read)
            }
        }
        .overlay(alignment: .topLeading) {
            lookMarker(choice)
        }
        .overlay(alignment: .topTrailing) {
            // UI tests only: which label the bag is drawn with (never an empty one).
            BagFigureMarker(choice: choice, hasText: true, hasPhoto: photo != nil, prefix: prefix)
        }
    }

    /// UI tests only (a Debug build's UI-test launch): an element that says a bag is drawn with its look.
    @ViewBuilder
    private func lookMarker(_ choice: BagGraphicChoice) -> some View {
        #if DEBUG
        if ProcessInfo.processInfo.arguments.contains(UITestLaunch.argument), choice.look != nil {
            Color.clear
                .frame(width: 1, height: 1)
                .allowsHitTesting(false)
                .accessibilityElement()
                .accessibilityIdentifier("\(prefix)-look")
        }
        #endif
    }
}

/// Whether the Home is on screen, not covered by a pushed screen (M14-T56). Its bags start no new bag looks while it is not.
private struct HomeOnScreenKey: EnvironmentKey {
    static let defaultValue = true
}

extension EnvironmentValues {
    var homeOnScreen: Bool {
        get { self[HomeOnScreenKey.self] }
        set { self[HomeOnScreenKey.self] = newValue }
    }
}
