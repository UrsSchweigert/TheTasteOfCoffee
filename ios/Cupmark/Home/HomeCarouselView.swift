import SwiftUI

/// The width of the carousel's row (the width the list offers it), read by `HomeCarouselView`.
private struct CarouselRowWidthKey: PreferenceKey {
    static let defaultValue: CGFloat = 0

    static func reduce(value: inout CGFloat, nextValue: () -> CGFloat) {
        value = max(value, nextValue())
    }
}

/// The look and tap of a tile (M2-T123): plain (no tint), and only a real tap triggers the button. A
/// `Button`'s own tap also fires when a finger slides a little and lifts inside it, so a swipe could
/// trigger it; `onTapGesture` fails as soon as the finger moves. It also keeps the list row from
/// taking the touch.
private struct ShelfTileButtonStyle: PrimitiveButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .contentShape(Rectangle())
            .onTapGesture {
                configuration.trigger()
            }
    }
}

/// When a horizontal swipe's drag was last seen, and whose it is. A class, so writing it during a drag redraws
/// nothing. The shelf scene's, and the bag screen's title area's (M2-T144).
final class ShelfDragClock {
    var lastDragAt = Date.distantPast
    /// Decided where the drag starts: the shelf's (horizontal) or the list's; nil between drags.
    var isHorizontal: Bool?
    /// Where that drag started, so a decision never carries over to another drag.
    var start: CGPoint?

    /// Whether a tap now is a tap of its own, not part or the end of a swipe.
    var allowsTap: Bool {
        isHorizontal != true && HomeShelfSwipe.allowsTap(lastDragAt: lastDragAt, now: Date())
    }

    /// The UIKit pan of iOS 18 began at `start` (M2-T170). It begins only when `HomeShelfSwipe.panBegins` said
    /// sideways, and from then on the touch is the pan's and not the list's, so the drag is the shelf's from its start:
    /// a jittery or slightly diagonal first move must not hand it to a list that can no longer scroll.
    func begin(at start: CGPoint, now: Date = Date()) {
        lastDragAt = now
        self.start = start
        isHorizontal = true
    }

    /// The finger moved by `translation` from `start`: whether the shelf follows it. The first move of a drag that no
    /// pan decided (the SwiftUI drag of iOS 17) decides its direction once, by `HomeShelfSwipe.isHorizontal`.
    func moved(_ translation: CGSize, start: CGPoint, now: Date = Date()) -> Bool {
        lastDragAt = now
        if self.start != start {
            self.start = start
            isHorizontal = nil
        }
        let decided = isHorizontal ?? HomeShelfSwipe.isHorizontal(translation)
        isHorizontal = decided
        return decided
    }
}

/// One request to move VoiceOver's focus to the bag made primary; `count` makes a repeat a new request.
private struct PrimaryFocus: Equatable {
    let bagID: UUID
    let count: Int
}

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
/// - The tap menu (M2-T123, ADR 0041): a tap on a bag tile opens a small popover at the tile with
///   "Set as primary" and "More" (`HomeBagMenuItem`; the primary bag only "More"); a tap outside closes
///   it. "More" opens the bag (`onOpen`), "Set as primary" moves it to the first place (`onMakeDefault`,
///   one store write, and the carousel goes to the first page, M2-T153). The scan tile acts on one tap. There is no long press, no drag and no sorting by
///   gesture. A `Menu` is not used: it opens when the finger touches down, so a swipe would open it.
///   "Open bag", "Set as primary", "Move up" and "Move down" are accessibility actions of each bag,
///   and the bag screen has the move buttons. The first bag is the primary one, which Add Brew uses: it
///   carries a small mark, and its VoiceOver hint says so. `rows` come in that order.
///
/// Identifiers: the scan tile keeps `shelf-scan`; a bag tile is `home-bag-tile`; the arrows are
/// `home-carousel-previous` and `home-carousel-next`; the dots `home-carousel-pages`; the menu's entries
/// `home-bag-menu-primary` and `home-bag-menu-more`.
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
    /// Makes the bag the primary one (the first): the tile's menu, or its accessibility action. False when
    /// nothing was written.
    let onMakeDefault: (UUID) -> Bool
    /// Opens the bag's screen ("More" in the tile's menu, or the "Open bag" accessibility action).
    let onOpen: (UUID) -> Void
    /// The bag that was just added (M2-T101): a particle burst from its place, or with Reduce Motion a fading
    /// outline; VoiceOver focus moves to its tile. Nil when there is none or the launch switched it off.
    var burst: BagBurst? = nil
    /// The bags that look like their package (M2-T156); a bag without a look is drawn as always.
    var looks: [UUID: BagLook] = [:]
    /// The width of the list row this view is in, measured (a list card is narrower than the screen
    /// by the list's margins, which depend on the device).
    @State private var rowWidth: CGFloat = 0
    /// Counts the bags made primary from their menu, for the haptic.
    @State private var madeDefaultCount = 0
    /// The bag whose tap menu is open.
    @State private var menuBag: UUID?
    /// Where the row stands and which pages are built (M2-T131); nil before the view first appears.
    @State private var pageSlide: HomePageSlide?
    @State private var dragClock = ShelfDragClock()
    /// True while the scene's drag is under way; falls back by itself when the touch is taken away, so a drag the
    /// system cancels still ends.
    @GestureState private var isTouching = false
    /// The last bag made primary, for VoiceOver's focus once the first page is shown (M2-T153).
    @State private var primaryFocus: PrimaryFocus?
    /// The bag VoiceOver focus is moved to after it was added or made primary.
    @AccessibilityFocusState private var focusedBag: UUID?
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.layoutDirection) private var layoutDirection
    @Environment(\.locale) private var locale
    @Environment(\.scenePhase) private var scenePhase
    @ScaledMetric(relativeTo: .caption) private var scaledScanIcon: CGFloat = 34
    /// The name on a bag (M2-T90): 12 pt, two more than before; the cap is `HomeSceneLayout.bagNameLargestSize`.
    @ScaledMetric(relativeTo: .caption2) private var scaledNameSize: CGFloat = HomeSceneLayout.bagNameBaseSize

    /// The score's size: fixed, so it never shrinks below what reads on a bag (M2-T65).
    private static let scoreSize: CGFloat = 11

    /// UI tests only: the launch argument `-CupmarkTilesPerPage 2` makes a
    /// page two tiles, so the few seeded bags still need the arrows and show the dots.
    private static let tilesPerPageOverride: Int? = {
        let arguments = ProcessInfo.processInfo.arguments
        guard let index = arguments.firstIndex(of: "-CupmarkTilesPerPage"), index + 1 < arguments.count,
              let value = Int(arguments[index + 1]), value > 0 else {
            return nil
        }
        return value
    }()

    /// The slide's state; at rest on the model's page until the view has appeared.
    private var slide: HomePageSlide {
        pageSlide ?? HomePageSlide(page: model.selectedPage)
    }

    /// The scene's sizes: the measured width of the row and the height of the screen.
    private var layout: HomeSceneLayout {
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
        .frame(height: layout.rowHeight(hasControls: model.isPaged))
        .onChange(of: burst) { _, added in
            // VoiceOver reads the new bag's tile; the announcement follows from the shelf screen.
            if let added {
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
        // No menu is left open over the shelf while the app is away (a question may be asked on return).
        .onChange(of: scenePhase) { _, phase in
            if phase != .active {
                menuBag = nil
            }
        }
        .onPreferenceChange(CarouselRowWidthKey.self) { width in
            // Runs on the main thread during layout; assumed isolated so the write is immediate
            // (a Task would delay it by a frame).
            MainActor.assumeIsolated {
                rowWidth = width
            }
        }
    }

    // MARK: - The page change

    private func changePage(to page: Int) {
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

    private func runSlide() async {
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

    // MARK: - The scene

    private var scene: some View {
        ZStack(alignment: .topLeading) {
            shelfLayer(Theme.Art.shelfBack, top: layout.shelfBackTop, height: layout.shelfBackHeight)
            tiles
            shelfLayer(Theme.Art.shelfFront, top: layout.shelfFrontTop, height: layout.shelfFrontHeight)
            burstOverlay
        }
        .frame(width: layout.width, height: layout.height, alignment: .topLeading)
        // The whole scene takes the swipe, the bare board too.
        .contentShape(Rectangle())
        // Only a sideways drag is the shelf's; a vertical one, also a quick flick, scrolls the list (M2-T170).
        .modifier(ShelfPageSwipe(
            drag: pageSwipe,
            onBegan: { start in dragClock.begin(at: start) },
            onChanged: { translation, start in dragChanged(translation, start: start) },
            onEnded: { translation, start, speed in dragEnded(translation, start: start, speed: speed) },
            onCancelled: { dragCancelled() }
        ))
    }

    /// The swipe on the scene of iOS 17 (M2-T123, M2-T143). In global coordinates: in the list's own coordinates a
    /// scroll moves the view with the finger, and its vertical distance would be lost.
    private var pageSwipe: AnyGesture<Void> {
        let drag = DragGesture(minimumDistance: HomeShelfSwipe.minimumDragDistance, coordinateSpace: .global)
            .updating($isTouching) { _, touching, _ in
                touching = true
            }
            .onChanged { value in
                dragChanged(value.translation, start: value.startLocation)
            }
            .onEnded { value in
                dragEnded(value.translation, start: value.startLocation, speed: value.velocity.width)
            }
        return AnyGesture(drag.map { _ in () })
    }

    /// The finger moved by `translation` from `start` (window coordinates).
    private func dragChanged(_ translation: CGSize, start: CGPoint) {
        if dragClock.moved(translation, start: start) {
            follow(translation.width)
        }
    }

    /// The finger lifted at `translation` from `start`, moving sideways at `speed` points a second.
    private func dragEnded(_ translation: CGSize, start: CGPoint, speed fingerSpeed: CGFloat) {
        // A finger that rested before lifting is no flick.
        let rested = Date().timeIntervalSince(dragClock.lastDragAt) > HomeShelfSwipe.flickRest
        dragClock.lastDragAt = Date()
        let decided = dragClock.start == start ? dragClock.isHorizontal : nil
        guard decided ?? HomeShelfSwipe.isHorizontal(translation) else {
            dragClock.isHorizontal = nil
            return
        }
        let speed = rested ? 0 : fingerSpeed
        endDrag(step: HomeShelfSwipe.step(
            across: translation.width,
            speed: speed,
            pageWidth: pageWidth,
            rightToLeft: layoutDirection == .rightToLeft
        ), speed: speed)
    }

    /// The system took the touch: the row springs back (the iOS 17 drag does this through `isTouching`).
    private func dragCancelled() {
        if dragClock.isHorizontal == true {
            endDrag(step: nil, speed: 0)
        } else {
            dragClock.isHorizontal = nil
        }
    }

    /// One page's way on the row.
    private var pageWidth: CGFloat {
        layout.pageStride(perPage: model.tilesPerPage)
    }

    /// The row moves with the finger (not with Reduce Motion), without an animation of its own.
    private func follow(_ across: CGFloat) {
        guard !reduceMotion else {
            return
        }
        let step = HomeShelfSwipe.step(towards: across, rightToLeft: layoutDirection == .rightToLeft)
        let hasPage = step == .next ? model.canGoNext : model.canGoPrevious
        var state = slide
        state.drag(to: HomeShelfSwipe.followed(across: across, pageWidth: pageWidth, hasPage: hasPage), pageCount: model.pageCount)
        var transaction = Transaction()
        transaction.disablesAnimations = true
        withTransaction(transaction) {
            pageSlide = state
        }
    }

    /// The finger is gone, moving at `speed`: the page turns by `step`, where there is a page, or the row springs
    /// back. The row starts at once (M2-T158): the pages beside it were built during the drag.
    private func endDrag(step: HomeShelfSwipe.Step?, speed: CGFloat) {
        dragClock.isHorizontal = nil
        dragClock.lastDragAt = Date()
        var page = model.selectedPage
        if step == .next, model.canGoNext {
            page += 1
        } else if step == .previous, model.canGoPrevious {
            page -= 1
        }
        guard slide.isDragging else {
            // Nothing was moved by the finger (Reduce Motion).
            if page != model.selectedPage {
                move { model.select(page: page) }
            }
            return
        }
        // One turn of the main actor later, not in the gesture's own update: there the animation is lost and the row
        // jumps to its place (seen in simulator recordings of a spring back). Nothing waits and nothing is built
        // first: the pages beside the row are there since the drag.
        Task { @MainActor in
            finishDrag(on: page, speed: speed)
        }
    }

    /// The rest of the way after a finger let go (M2-T158).
    private func finishDrag(on page: Int, speed: CGFloat) {
        var state = slide
        // A new drag or another change has the row by now.
        guard state.isDragging, dragClock.isHorizontal == nil else {
            return
        }
        let way = state.way(to: page, pageStride: pageWidth, rightToLeft: layoutDirection == .rightToLeft)
        state.release(to: page)
        state.start(generation: state.generation)
        let release = HomeShelfRelease(way: way, speed: speed, pageWidth: pageWidth)
        // One animation for the row, the dots and the arrows: the first animation of an update takes over all of it.
        withAnimation(HomeCarouselMotion.release(release, reduceMotion: reduceMotion)) {
            pageSlide = state
            if page != model.selectedPage {
                model.select(page: page)
            }
        }
    }

    /// Runs a tile's tap unless it is the end of a swipe.
    private func tap(_ action: () -> Void) {
        if HomeShelfSwipe.allowsTap(lastDragAt: dragClock.lastDragAt, now: Date()) {
            action()
        }
    }

    /// The effect of a bag that was just added (M2-T101), over the tiles. The centre of the bag is where the
    /// particles start; a bag that is not on the shown page gets none (the page is not changed for it).
    @ViewBuilder
    private var burstOverlay: some View {
        if let burst, !BagBurst.isSkippedByLaunch, let place = burstPlace(of: burst.bagID) {
            if reduceMotion {
                BagHighlightView(size: CGSize(width: layout.bagWidth, height: layout.bagHeight))
                    .position(x: place.x, y: place.y)
            } else {
                BagBurstView(burst: burst, origin: place, sceneHeight: layout.height)
                    .frame(width: layout.width, height: layout.height, alignment: .topLeading)
            }
        }
    }

    /// The centre of the bag's tile in the scene's coordinates, nil when it is not on the shown page.
    private func burstPlace(of id: UUID) -> CGPoint? {
        guard let index = model.items.firstIndex(of: .bag(id)) else {
            return nil
        }
        guard HomeSceneLayout.isOnPage(index: index, selectedIndex: model.selectedIndex, perPage: model.tilesPerPage) else {
            return nil
        }
        let step = layout.bagWidth + layout.tileGap
        let fromLeading = layout.leadingMargin + CGFloat(index - model.selectedIndex) * step + layout.bagWidth / 2
        let x = layoutDirection == .rightToLeft ? layout.width - fromLeading : fromLeading
        return CGPoint(x: x, y: layout.bagHeight / 2)
    }

    /// One layer of the shelf board, as wide as the scene. Decorative, no touches (the front layer
    /// lies over the tiles).
    private func shelfLayer(_ name: String, top: CGFloat, height: CGFloat) -> some View {
        Image(decorative: name)
            .resizable()
            .frame(width: layout.width, height: height)
            .offset(y: top)
            .allowsHitTesting(false)
            .accessibilityHidden(true)
    }

    // MARK: - Tiles

    /// The tiles stand in one row, clipped to the scene's width, and the row is moved by whole
    /// pages: there is no scroll view, because paging a disabled scroll view could not be verified (M2-T85).
    /// The pages stand one scene width apart (`HomeSceneLayout.pageGap`), so no tile of the next or previous
    /// page shows in the margins. At rest a tile that is not on the shown page is not built, so it is
    /// invisible, not hittable and hidden from VoiceOver (M2-T107). During a slide (M2-T131) the tiles of
    /// the leaving and the arriving page are both built and visible and move together; only those of the
    /// arriving page can be touched and read. A tile keeps its identity for the whole slide: a view that is
    /// inserted or removed in the same update as the move would fade in or out in place instead of sliding.
    private var tiles: some View {
        let perPage = model.tilesPerPage
        let direction: CGFloat = layoutDirection == .rightToLeft ? 1 : -1
        let slide = slide
        return HStack(alignment: .bottom, spacing: layout.tileGap) {
            ForEach(Array(model.items.enumerated()), id: \.element) { index, item in
                let isBuilt = slide.isBuilt(index: index, perPage: perPage)
                let isActive = HomeSceneLayout.isOnPage(index: index, selectedIndex: model.selectedIndex, perPage: perPage)
                Group {
                    if isBuilt {
                        tile(item)
                            .transition(.opacity)
                    } else {
                        // Keeps the tile's place in the row; no button, so there is nothing to touch, read or
                        // find (M2-T107: an accessibility-hidden button is still found by UI test queries).
                        Color.clear
                            .frame(width: layout.bagWidth, height: layout.bagHeight)
                            .transition(.opacity)
                    }
                }
                    .opacity(isBuilt ? 1 : 0)
                    // A tile that is leaving is seen but takes no touch and is not read.
                    .allowsHitTesting(isActive)
                    .accessibilityHidden(!isActive)
                    // The room between two pages, before the first tile of every page but the first.
                    .padding(.leading, index > 0 && index % max(1, perPage) == 0 ? layout.pageGap(perPage: perPage) : 0)
                    // An earlier tile is drawn over the next one's shadow, which reaches
                    // a little to the left of its bag.
                    .zIndex(Double(model.items.count - index))
            }
        }
        // As wide as all the tiles need (M2-T107): without it the row shares the scene's width among the
        // bags, a tile shrinks below the bag's width and the page offset no longer lands on a page.
        .fixedSize(horizontal: true, vertical: false)
        // The bags slide to their new places when only their order changed (M2-T87: Set as primary or
        // Move up and down). Placed before the page offset, so it never animates the paging.
        .animation(reduceMotion ? nil : .snappy(duration: 0.3), value: model.reorderCount)
        // A bag that is removed or finished goes and its neighbours close the gap (M2-T112).
        .animatesRemovals(of: model.items)
        // Pinned to the top of the scene (`HomeSceneLayout.tilesTop`, 0), so no bag sinks behind the
        // front lip of the shelf.
        .padding(.leading, layout.leadingMargin)
        .frame(width: layout.width, height: layout.height, alignment: .topLeading)
        .offset(x: direction * CGFloat(slide.offsetPage) * layout.pageStride(perPage: perPage) + slide.dragOffset)
        .frame(width: layout.width, height: layout.height, alignment: .topLeading)
        .clipped()
        .contentShape(Rectangle())
        // A tick when a bag was made primary.
        .sensoryFeedback(.impact, trigger: madeDefaultCount)
    }

    @ViewBuilder
    private func tile(_ item: HomeCarouselItem) -> some View {
        switch item {
        case .scan:
            Button {
                tap(onScan)
            } label: {
                scanTile
                    .minimumTapTarget()
            }
            .buttonStyle(ShelfTileButtonStyle())
            .accessibilityIdentifier("shelf-scan")
            // The card has a bag's footprint and stands on the same line (the shadow is placed from the
            // top of that frame).
            .frame(width: layout.bagWidth, height: layout.bagHeight, alignment: .bottom)
            .background(alignment: .topLeading) {
                shadow
            }
        case .bag(let id):
            let row = rows.first { $0.id == id }
            let title = row?.bean.title(vocabulary: vocabulary, language: language) ?? ""
            let score = HomeBagScore.text(row?.averages.bag, locale: locale)
            let place = ShelfOrder.place(of: id, in: rows.map(\.id))
            let isDefault = place.isFirst
            let canMoveUp = place.canMoveUp
            let canMoveDown = place.canMoveDown
            // A tap opens the bag's menu at the tile (M2-T123).
            Button {
                tap { menuBag = id }
            } label: {
                bagFace(title: title, score: score, art: HomeBagArt.name(for: id), look: looks[id])
                    .overlay(alignment: .topTrailing) {
                        if isDefault {
                            defaultMark
                        }
                    }
                    .minimumTapTarget()
            }
            .buttonStyle(ShelfTileButtonStyle())
            // Last, so they label the tile (the identifier stays).
            .accessibilityLabel(Text(verbatim: HomeBagScore.accessibilityLabel(title: title, score: score)))
            .accessibilityHint(Text(isDefault ? L10n.homeBagTileDefaultHint : L10n.homeBagTileHint))
            .accessibilityIdentifier("home-bag-tile")
            .accessibilityFocused($focusedBag, equals: id)
            .accessibilityActions {
                Button {
                    onOpen(id)
                } label: {
                    Text(L10n.homeBagOpen)
                }
                moveButtons(id, canMoveUp: canMoveUp, canMoveDown: canMoveDown, canMakeDefault: !isDefault)
            }
            .popover(isPresented: menuIsPresented(for: id), arrowEdge: .top) {
                bagMenu(id, isPrimary: isDefault)
            }
            // The same fixed outer frame as the scan tile (M2-T107): the minimum tap target below sets only
            // a minimum, so a crowded row could squeeze the bag narrower than its picture.
            .frame(width: layout.bagWidth, height: layout.bagHeight)
            .background(alignment: .topLeading) {
                shadow
            }
        }
    }

    // MARK: - The tap menu and the primary bag

    private func menuIsPresented(for id: UUID) -> Binding<Bool> {
        Binding(
            get: { menuBag == id },
            set: { isPresented in
                if !isPresented, menuBag == id {
                    menuBag = nil
                }
            }
        )
    }

    /// The small menu at a bag's tile (M2-T123): one 44-point row per entry. A popover also on a phone.
    private func bagMenu(_ id: UUID, isPrimary: Bool) -> some View {
        let items = HomeBagMenuItem.items(isPrimary: isPrimary)
        return VStack(spacing: 0) {
            ForEach(items, id: \.self) { item in
                if item != items.first {
                    Divider()
                }
                Button {
                    choose(item, for: id)
                } label: {
                    Text(item == .makePrimary ? L10n.homeBagMakeDefault : L10n.homeBagMore)
                        .foregroundStyle(Theme.textPrimary)
                        .multilineTextAlignment(.leading)
                        .fixedSize(horizontal: false, vertical: true)
                        .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier(item.identifier)
            }
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 4)
        .frame(minWidth: 220)
        .presentationCompactAdaptation(.popover)
        .presentationBackground(Theme.surface)
    }

    private func choose(_ item: HomeBagMenuItem, for id: UUID) {
        menuBag = nil
        switch item {
        case .makePrimary:
            if makePrimary(id) {
                madeDefaultCount += 1
            }
        case .more:
            onOpen(id)
        }
    }

    /// Writes the order, goes to the first page (M2-T153) and takes VoiceOver's focus there.
    @discardableResult
    private func makePrimary(_ id: UUID) -> Bool {
        guard model.makePrimary(id, write: onMakeDefault) else {
            return false
        }
        primaryFocus = PrimaryFocus(bagID: id, count: (primaryFocus?.count ?? 0) + 1)
        return true
    }

    /// "Set as primary", "Move up" and "Move down" for one bag: its accessibility actions.
    @ViewBuilder
    private func moveButtons(_ id: UUID, canMoveUp: Bool, canMoveDown: Bool, canMakeDefault: Bool) -> some View {
        if canMakeDefault {
            Button {
                makePrimary(id)
            } label: {
                Label {
                    Text(L10n.homeBagMakeDefault)
                } icon: {
                    Image(systemName: "arrow.backward.to.line")
                }
            }
        }
        if canMoveUp {
            Button {
                onMove(id, -1)
            } label: {
                Label {
                    Text(L10n.homeBagMoveUp)
                } icon: {
                    Image(systemName: "arrow.backward")
                }
            }
        }
        if canMoveDown {
            Button {
                onMove(id, 1)
            } label: {
                Label {
                    Text(L10n.homeBagMoveDown)
                } icon: {
                    Image(systemName: "arrow.forward")
                }
            }
        }
    }

    /// The mark of the primary bag, which Add Brew uses: a small star on a marble plate at the bag's top
    /// corner. Decorative (the tile's hint says it), no touches.
    private var defaultMark: some View {
        Image(decorative: Theme.Art.iconStarFill)
            .renderingMode(.template)
            .resizable()
            .scaledToFit()
            .frame(width: 12, height: 12)
            .foregroundStyle(Theme.cream)
            .frame(width: 20, height: 20)
            .marblePlate(cornerRadius: 10)
            .padding(2)
            .allowsHitTesting(false)
            .accessibilityHidden(true)
    }

    /// The soft contact shadow under a tile: wider than the tile, centred under it, drawn behind
    /// it. Decorative, no touches.
    private var shadow: some View {
        Image(decorative: Theme.Art.bagShadow)
            .resizable()
            .frame(width: layout.shadowWidth, height: layout.shadowHeight)
            .offset(x: layout.shadowOffsetX, y: layout.shadowTop)
            .allowsHitTesting(false)
            .accessibilityHidden(true)
    }

    // MARK: - The scan tile

    /// A card with the footprint of a bag (M2-T107), with an icon (at most 40 % of the tile's width, so it
    /// stays calm beside the bags) and the label centred under it.
    private var scanTile: some View {
        let side = HomeSceneLayout.scanIconSide(scaled: scaledScanIcon, tileWidth: layout.bagWidth)
        return VStack(spacing: 4) {
            Image(decorative: colorScheme == .dark ? Theme.Art.iconScan : Theme.Art.iconScanDark)
                .resizable()
                .scaledToFit()
                .frame(width: side, height: side)
                .allowsHitTesting(false)
            Text(L10n.rootScanBag)
                .font(.footnote.weight(.semibold))
                .foregroundStyle(Theme.textPrimary)
                .multilineTextAlignment(.center)
                .lineLimit(3)
                .minimumScaleFactor(0.6)
        }
        .padding(6)
        .frame(width: layout.bagWidth, height: layout.scanHeight)
        .themeCard(cornerRadius: 14)
        .contentShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
    }

    // MARK: - A bag

    /// The bag's picture with its name on the label area, in dark espresso. The name wraps, scales
    /// down and is limited to a few lines, so a long name never leaves the label.
    ///
    /// With a look made from the bag's photo (M2-T156) the bag has the package's colour; its label is the package's
    /// front with the name and score on a cream strip under it, or, where there is no good front, a cream label with
    /// bands of the second colour and the name and score where they always are. All pictures are decorative.
    private func bagFace(title: String, score: String?, art: String, look: BagLook?) -> some View {
        bagPicture(art: art, look: look)
            .frame(width: layout.bagWidth, height: layout.bagHeight)
            .allowsHitTesting(false)
            .overlay(alignment: .topLeading) {
                if let look, let front = look.label {
                    photoLabel(front: front, title: title, score: score)
                } else {
                    ZStack(alignment: .topLeading) {
                        if let look {
                            colourLabel(accent: look.accent)
                        }
                        plainLabel(title: title, score: score)
                    }
                }
            }
            .frame(width: layout.bagWidth, height: layout.bagHeight)
            .contentShape(Rectangle())
    }

    @ViewBuilder
    private func bagPicture(art: String, look: BagLook?) -> some View {
        if let look {
            Image(decorative: look.bag, scale: 1)
                .resizable()
        } else {
            Image(decorative: art)
                .resizable()
                .allowsHitTesting(false)
        }
    }

    /// The name takes the room the score leaves (it wraps, then scales down); the score is
    /// on a line of its own at the bottom of the label with a fixed size, so it is never the
    /// part that shrinks or is cut. Both are in the label's frame and clip nothing.
    private func plainLabel(title: String, score: String?) -> some View {
        VStack(spacing: 1) {
            Text(verbatim: title)
                .font(.system(size: HomeSceneLayout.bagNameSize(scaled: scaledNameSize), weight: .semibold))
                .foregroundStyle(Theme.espresso)
                .multilineTextAlignment(.center)
                .lineLimit(score == nil ? HomeSceneLayout.bagNameLinesWithoutScore : 2)
                .minimumScaleFactor(HomeSceneLayout.bagNameMinimumScale)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            if let score {
                scoreText(score)
            }
        }
        .frame(width: layout.labelSize.width, height: layout.labelSize.height)
        .offset(x: layout.labelOrigin.x, y: layout.labelOrigin.y)
        .allowsHitTesting(false)
    }

    private func scoreText(_ score: String) -> some View {
        Text(verbatim: score)
            .font(.system(size: Self.scoreSize, weight: .bold, design: .rounded))
            .monospacedDigit()
            .foregroundStyle(Theme.espresso)
            .lineLimit(1)
            .minimumScaleFactor(0.9)
            .fixedSize()
    }

    private func photoScore(_ score: String) -> some View {
        scoreText(score)
            .padding(.horizontal, HomeSceneLayout.photoScorePadding.width)
            .padding(.vertical, HomeSceneLayout.photoScorePadding.height)
            .background(Theme.cream, in: RoundedRectangle(cornerRadius: 3, style: .continuous))
            .padding(HomeSceneLayout.photoScoreInset)
    }

    private func colourLabel(accent: PackageRGB) -> some View {
        let frame = layout.colourLabelFrame
        return VStack(spacing: 0) {
            Theme.packageColour(accent)
                .frame(height: layout.colourBandTop)
            Theme.cream
            Theme.packageColour(accent)
                .frame(height: layout.colourBandBottom)
        }
        .frame(width: frame.width, height: frame.height)
        .clipShape(RoundedRectangle(cornerRadius: 4, style: .continuous))
        .offset(x: frame.minX, y: frame.minY)
        .allowsHitTesting(false)
    }

    /// The name has the strip's full width and up to two lines (M2-T167); the score is on a small cream plate in the
    /// photo's top trailing corner, so it never takes room from the name.
    private func photoLabel(front: CGImage, title: String, score: String?) -> some View {
        let frame = layout.photoLabelFrame
        return VStack(spacing: 0) {
            Image(decorative: front, scale: 1)
                .resizable()
                .scaledToFill()
                .frame(width: layout.photoSize.width, height: layout.photoSize.height)
                .clipped()
                .overlay(alignment: .topTrailing) {
                    if let score {
                        photoScore(score)
                    }
                }
            Text(verbatim: title)
                .font(.system(size: layout.stripNameSize(scaled: scaledNameSize), weight: .semibold))
                .foregroundStyle(Theme.espresso)
                .multilineTextAlignment(.center)
                .lineLimit(2)
                .minimumScaleFactor(HomeSceneLayout.bagNameMinimumScale)
                .frame(width: layout.stripNameWidth, height: layout.photoStripHeight)
                .frame(width: frame.width)
                .background(Theme.cream)
        }
        .frame(width: frame.width, height: frame.height)
        .clipShape(RoundedRectangle(cornerRadius: 4, style: .continuous))
        .offset(x: frame.minX, y: frame.minY)
        .allowsHitTesting(false)
    }

    // MARK: - Arrows and dots

    /// The arrows with the page dots between them, under the shelf.
    private var controls: some View {
        HStack(spacing: 0) {
            arrow(systemName: "chevron.left", label: L10n.homeCarouselPrevious, identifier: "home-carousel-previous", isEnabled: model.canGoPrevious) {
                move { model.goPrevious() }
            }
            Spacer(minLength: 0)
            dots
            Spacer(minLength: 0)
            arrow(systemName: "chevron.right", label: L10n.homeCarouselNext, identifier: "home-carousel-next", isEnabled: model.canGoNext) {
                move { model.goNext() }
            }
        }
        .padding(.horizontal, HomeSceneLayout.controlsInset)
        .frame(height: HomeSceneLayout.controlsHeight)
    }

    private func arrow(systemName: String, label: LocalizedStringKey, identifier: String, isEnabled: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: systemName)
                .font(.headline)
                .foregroundStyle(Theme.textPrimary)
                .accessibilityHidden(true)
                .frame(width: HomeSceneLayout.arrowSide, height: HomeSceneLayout.arrowSide)
                .background(Theme.surface, in: Circle())
                .overlay {
                    // Drawn inside the frame, so a row that clips at its edge never cuts it.
                    Circle().strokeBorder(Theme.accent, lineWidth: HomeSceneLayout.arrowOutline)
                }
                .minimumTapTarget()
                // Visibly off (M2-T161): the explicit colours above are not dimmed by the system.
                .opacity(HomeSceneLayout.arrowOpacity(isEnabled: isEnabled))
        }
        .buttonStyle(.borderless)
        .disabled(!isEnabled)
        .accessibilityLabel(Text(label))
        .accessibilityIdentifier(identifier)
    }

    /// Runs a page change without animation when Reduce Motion is on. The tiles' slide is `runSlide`; this
    /// animates the dots and the arrows.
    private func move(_ change: () -> Void) {
        if reduceMotion {
            change()
        } else {
            withAnimation(.easeInOut(duration: 0.25)) {
                change()
            }
        }
    }

    private var dots: some View {
        HStack(spacing: 8) {
            ForEach(model.dots) { dot in
                Circle()
                    .fill(dot.isSelected ? Theme.cream : Theme.cream.opacity(0.4))
                    .frame(width: 8, height: 8)
            }
        }
        .padding(.horizontal, 14)
        .frame(minWidth: 44, minHeight: 32)
        .marblePlate(cornerRadius: 16)
        .frame(minHeight: 44)
        .contentShape(Rectangle())
        // One element that VoiceOver adjusts: swipe up for the next page, down for the previous.
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(L10n.homeCarouselPages))
        .accessibilityValue(Text(verbatim: L10n.homeCarouselPosition((model.selectedPage + 1).formatted(), of: model.pageCount.formatted())))
        .accessibilityHint(Text(L10n.homeCarouselAdjustHint))
        .accessibilityAdjustableAction { direction in
            switch direction {
            case .increment:
                move { model.goNext() }
            case .decrement:
                move { model.goPrevious() }
            @unknown default:
                break
            }
        }
        .accessibilityIdentifier("home-carousel-pages")
    }
}
