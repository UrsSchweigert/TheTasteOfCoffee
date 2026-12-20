import SwiftUI


/// The shelf carousel of the title screen (M2-T55, reworked in M2-T59): the scan tile first, then a
/// bag per tile, standing on a shelf drawn from the art, with previous and next arrows and page
/// dots under it.
///
/// - The scene is built from layers, bottom to top: the shelf's back layer, the tiles (each with its
///   shadow under it), the shelf's front lip. The back and front layers stay where they are; the
///   tiles scroll between them. All sizes come from `HomeSceneLayout`, which reads the screen's
///   height, so the scene never takes more than a fifth of it.
/// - Paging (M2-T85, M2-T123, ADR 0041): the tiles are a row clipped to the scene and moved by pages,
///   with no scroll view. The arrows move one page (a page is three tiles at every width,
///   `HomeSceneLayout.tilesPerPage`, the scan tile counts; one page and no arrows and dots when all
///   tiles fit), and so does a horizontal swipe on the scene (`HomeShelfSwipe`). Only a drag that starts
///   clearly horizontal is the shelf's (from iOS 18 a UIKit pan that begins only then, `ShelfPageSwipe`, M2-T170;
///   on iOS 17 a simultaneous SwiftUI drag), so the list still scrolls from the scene, also on a quick flick; it
///   never triggers a tile. The row follows the finger (M2-T143), the
///   neighbouring page coming in beside it; on release the page turns (a long way or a quick flick) or the row
///   springs back. At the first and the last page the shelf gives and springs back. With Reduce Motion the row
///   stays still and the page changes at once on release. For VoiceOver the page dots are one
///   adjustable element ("Shelf pages, 2 of 5": swipe up or down to change the page), and every tile is
///   a button of its own, so each can be reached without paging.
/// - A page change (M2-T131): the row slides one scene width in 0.35 s; the leaving page goes out on one side and the
///   arriving page comes in from the other, at full opacity, while the shelf layers stay still. The pages stand a whole
///   scene width apart, so no tile of a neighbour shows at rest. `HomePageSlide` says which pages are built during and
///   after the slide. Reduce Motion: no slide and no fade, the page changes at once (`HomeCarouselMotion`).
/// - After a finger the rest of the way starts at once, at the finger's speed, and takes about a quarter of a second at
///   most (M2-T158, `HomeShelfRelease`).
/// - A change of order (M2-T87: Set as primary, Move up, Move down) slides the bags to their new
///   places in about 0.3 s (`HomeCarouselModel.reorderCount`, tiles keep their identity by their
///   bag id); the default mark moves with its bag. Reduce Motion: they jump.
/// - A bag with a photo of its package can look like it (M2-T156, `looks`): colour, and the front as its label.
/// - A bag's name is drawn by the app on the plain label area of the bag art, scaled down to fit
///   (the art holds no text). It is untrusted Open Food Facts text: `Text(verbatim:)`.
/// - Every picture is decorative and takes no touches; the buttons have their own accessibility
///   labels and explicit content shapes.
/// - One tap opens a bag (M14-T6, ADR 0074 c; it was a small menu, M2-T123): a tap on a bag tile opens the bag
///   screen (`onOpen`), as the scan tile acts on one tap. There is no menu, no long press, no drag and no sorting by
///   gesture. "Set as primary" is on the bag screen (M2-T178) and, with "Open bag", "Move up" and "Move down", an
///   accessibility action of each bag (`HomeBagTileAction`, for VoiceOver and Voice Control): it moves the bag to the
///   first place (`onMakeDefault`, one store write, and the carousel goes to the first page, M2-T153). The first bag
///   is the primary one, which Add Brew uses: it carries a small mark, and its VoiceOver hint says so. `rows` come in
///   that order.
///
/// - Community tags (ADR 0098): when the row is shown (`showsTags`), each bag stands in a column with its tag under the
///   shelf board, so the tag pages, slides and is read right after its bag. The scan tile has none. The row's height is
///   reserved from the first draw and scales with Dynamic Type (`HomeCommunityTagMetrics`).
///
/// Identifiers: the scan tile keeps `shelf-scan`; a bag tile is `home-bag-tile`; the arrows are
/// `home-carousel-previous` and `home-carousel-next`; the dots `home-carousel-pages`.
struct HomeCarouselView: View {
    @Bindable var model: HomeCarouselModel
    let rows: [ShelfRow]
    let vocabulary: VocabularyStore
    let language: VocabularyLanguage
    /// The height of the screen, which limits the scene to a fifth of it (`HomeSceneLayout`).
    let screenHeight: CGFloat
    /// The width to use until the row's own width is measured: the screen's.
    let fallbackWidth: CGFloat
    let onScan: () -> Void
    /// Moves the bag one place earlier (-1) or later (+1).
    let onMove: (UUID, Int) -> Void
    /// Makes the bag the primary one (the first): the tile's accessibility action. False when nothing was written.
    let onMakeDefault: (UUID) -> Bool
    /// Opens the bag's screen: a tap on the tile (M14-T6), or the "Open bag" accessibility action.
    let onOpen: (UUID) -> Void
    /// The bag that was just added (M2-T101): a particle burst from its place, or with Reduce Motion a fading
    /// outline; VoiceOver focus moves to its tile. Nil when there is none or the launch switched it off.
    var burst: BagBurst? = nil
    /// The look of a bag that looks like its package (M2-T156), by the bag's id; nil draws the bag as always. A closure,
    /// not the dictionary: the carousel reads only the looks it draws, so a new look does not re-render the whole Home
    /// (M14-T56).
    var lookOf: (UUID) -> BagLook? = { _ in nil }
    /// The whole picture of a catalogue bag with no front or a poor look (M7-T161), by the bag's id; nil draws as always.
    var photoOf: (UUID) -> CGImage? = { _ in nil }
    /// The pop-in of a bag's look, by the bag's id (M14-T60); still draws as always.
    var popInOf: (UUID) -> BagPopInSource = { _ in .still }
    /// The first-run home screen (M14-T13): the scan tile is one large invitation, "Add your first bag", as wide as
    /// a page of bags. The same button, action and identifier (`shelf-scan`).
    var isInvitation = false
    /// The community tag under a bag, by the bag's id; nil leaves the slot empty. A closure, so the carousel reads only the
    /// tags it draws.
    var tagOf: (UUID) -> HomeBagTag? = { _ in nil }
    /// Whether the row of tags is drawn at all (paid access, or a rated current bag): its place is reserved from the first draw.
    var showsTags = false
    /// A tap on a tag that unfolds, with the bean's server id.
    var onTag: (String) -> Void = { _ in }
    /// The width of the list row this view is in, measured (a list card is narrower than the screen
    /// by the list's margins, which depend on the device).
    @State var rowWidth: CGFloat = 0
    /// Where the row stands and which pages are built (M2-T131); nil before the view first appears.
    @State var pageSlide: HomePageSlide?
    @State var dragClock = ShelfDragClock()
    /// True while the scene's drag is under way; falls back by itself when the touch is taken away, so a drag the
    /// system cancels still ends.
    @GestureState var isTouching = false
    /// The last bag made primary, for VoiceOver's focus once the first page is shown (M2-T153).
    @State var primaryFocus: PrimaryFocus?
    /// The bag VoiceOver focus is moved to after it was added or made primary.
    @AccessibilityFocusState var focusedBag: UUID?
    @Environment(\.accessibilityReduceMotion) var reduceMotion
    @Environment(\.layoutDirection) var layoutDirection
    @Environment(\.locale) var locale
    @Environment(\.dynamicTypeSize) var dynamicTypeSize
    /// The height of the tag row before the text size scales it.
    @ScaledMetric(relativeTo: .caption2) var tagBaseHeight: CGFloat = HomeCommunityTagMetrics.baseHeight
    /// UI tests only (Debug builds, M19-T14): a launch argument makes a page two tiles, so the few seeded bags still
    /// need the arrows and show the dots. Release builds have no reader.
    static let tilesPerPageOverride: Int? = {
        #if DEBUG
        // The argument is `-CupmarkTilesPerPage 2`.
        let arguments = ProcessInfo.processInfo.arguments
        guard let index = arguments.firstIndex(of: "-CupmarkTilesPerPage"), index + 1 < arguments.count,
              let value = Int(arguments[index + 1]), value > 0 else {
            return nil
        }
        return value
        #else
        return nil
        #endif
    }()

    /// The slide's state; at rest on the model's page until the view has appeared.
    var slide: HomePageSlide {
        pageSlide ?? HomePageSlide(page: model.selectedPage)
    }

    /// The scene's sizes: the measured width of the row and the height of the screen.
    var layout: HomeSceneLayout {
        HomeSceneLayout(width: rowWidth > 0 ? rowWidth : fallbackWidth, screenHeight: screenHeight)
    }

    var body: some View {
        // The row is a `GeometryReader`, so its width is the one the list offers and does not depend on
        // what is drawn in it. The first version used `VStack.frame(maxWidth: .infinity)` and measured
        // that: while the scene was still drawn at the screen's width (before the first
        // measurement) a flexible frame grows to a wider child, so the measured width was the
        // screen's, the row (narrower by the list's margins) clipped the content on both sides and cut
        // the outline of both arrows (M2-T60). The height follows from the width, which is measured
        // once the row exists.
        GeometryReader { proxy in
            VStack(spacing: HomeSceneLayout.controlsSpacing) {
                scene
                if model.isPaged {
                    controls
                }
            }
            .frame(width: proxy.size.width, alignment: .top)
            .preference(key: CarouselRowWidthKey.self, value: proxy.size.width)
        }
        .frame(height: layout.rowHeight(hasControls: model.isPaged, extra: tagExtraHeight))
        .onChange(of: burst) { _, added in
            // The carousel goes to the bag just added, whichever add flow it came from (M14-T64); the slide follows the
            // selection (`onChange(of: model.selectedPage)`). VoiceOver reads the new bag's tile; the announcement follows
            // from the shelf screen.
            if let added {
                model.select(bag: added.bagID)
                focusedBag = added.bagID
            }
        }
        // After "Set as primary" the focus goes with the bag to the first page, once the slide is over and
        // the tile there is built (M2-T153).
        .task(id: primaryFocus) {
            guard let target = primaryFocus else {
                return
            }
            try? await Task.sleep(for: HomeCarouselMotion.focusPause)
            if !Task.isCancelled {
                focusedBag = target.bagID
            }
        }
        // A page is three tiles at every width (M2-T107); only a UI test overrides it.
        .onAppear {
            model.tilesPerPage = Self.tilesPerPageOverride ?? HomeSceneLayout.tilesPerPage
            // No slide for a change made while the view was away, and none left half done.
            var state = slide
            state.jump(to: model.selectedPage)
            pageSlide = state
            dragClock.isHorizontal = nil
            // A lazy list may build this row after the bag was added, when `burst` changed before the row existed (M14-T64):
            // the page of the added bag is selected here too. Once selected, a second call changes nothing.
            if let burst {
                model.select(bag: burst.bagID)
            }
        }
        // A cancelled drag has no `onEnded`: the row springs back. After a normal end there is nothing left to do.
        .onChange(of: isTouching) { _, touching in
            if !touching, dragClock.isHorizontal == true {
                endDrag(step: nil, speed: 0)
            } else if !touching {
                dragClock.isHorizontal = nil
            }
        }
        .onChange(of: model.selectedPage) { _, page in
            changePage(to: page)
        }
        // The move and the end of a slide. A newer change cancels this one (the id is its generation).
        .task(id: slide.generation) {
            await runSlide()
        }
        .onPreferenceChange(CarouselRowWidthKey.self) { width in
            // Runs on the main thread during layout; assumed isolated so the write is immediate
            // (a Task would delay it by a frame).
            MainActor.assumeIsolated {
                rowWidth = width
            }
        }
    }

    /// The reserved height of one tag, scaled with Dynamic Type.
    var tagHeight: CGFloat {
        HomeCommunityTagMetrics.height(scaledBase: tagBaseHeight, isAccessibilitySize: dynamicTypeSize.isAccessibilitySize)
    }

    /// The room the tag row adds under the scene: nothing without tags.
    var tagExtraHeight: CGFloat {
        showsTags ? HomeCommunityTagMetrics.gap + tagHeight : 0
    }

    /// The scene's height with the tags under the shelf board.
    var sceneHeight: CGFloat {
        layout.height + tagExtraHeight
    }

    // MARK: - The page change

    func changePage(to page: Int) {
        var state = slide
        if reduceMotion {
            state.jump(to: page)
            pageSlide = state
        } else {
            // Already on its way there: a finger's release moves the row itself (M2-T158).
            guard page != state.targetPage else {
                return
            }
            state.prepare(to: page)
            // The arriving tiles are put in place without any animation; only the move is animated.
            var transaction = Transaction()
            transaction.disablesAnimations = true
            withTransaction(transaction) {
                pageSlide = state
            }
        }
    }

    func runSlide() async {
        guard slide.isSliding else {
            return
        }
        let generation = slide.generation
        // After a finger the row is already on its way (`endDrag`); only the settling is left.
        if slide.hasToMove {
            try? await Task.sleep(for: HomeCarouselMotion.buildPause)
            guard !Task.isCancelled else {
                return
            }
            // Animated explicitly. An implicit `.animation(_:value:)` on the offset left most slides of this list
            // row to jump in one frame (seen in simulator recordings).
            withAnimation(HomeCarouselMotion.slide(reduceMotion: reduceMotion)) {
                pageSlide?.start(generation: generation)
            }
        }
        try? await Task.sleep(for: HomeCarouselMotion.settlePause)
        guard !Task.isCancelled else {
            return
        }
        var transaction = Transaction()
        transaction.disablesAnimations = true
        withTransaction(transaction) {
            pageSlide?.settle(generation: generation)
        }
    }
}
