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
    let content: HomeShelfBoardContent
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
            board
                .homeColumnMarker("\(prefix)-shelf")
                .padding(.horizontal, HomeColumn.inset)
        }
        .scrollBounceBehavior(.basedOnSize, axes: .horizontal)
        .frame(height: layout.boardHeight)
        .accessibilityElement(children: .contain)
        .accessibilityLabel(Text(L10n.homeShelfSpoken))
        .accessibilityIdentifier("\(prefix)-shelf")
    }

    private var board: some View {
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
            BagFigure(choice: choice, layout: layout.bag, title: item.title, score: item.score, photo: photo)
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
        .task(id: item.imageID) {
            await looks.load(item.imageID, read: read)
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
