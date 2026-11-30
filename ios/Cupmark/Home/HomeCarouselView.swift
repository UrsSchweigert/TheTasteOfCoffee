import SwiftUI

/// The width of the carousel's row (the width the list offers it), read by `HomeCarouselView`.
private struct CarouselRowWidthKey: PreferenceKey {
    static let defaultValue: CGFloat = 0

    static func reduce(value: inout CGFloat, nextValue: () -> CGFloat) {
        value = max(value, nextValue())
    }
}

/// What a bag drag holds while the finger is down: the lifted bag and how far the finger has moved
/// sideways since the lift (screen points, right is positive).
private struct BagDrag: Equatable {
    let id: UUID
    let dx: CGFloat
}

/// The shelf carousel of the title screen (M2-T55, reworked in M2-T59): the scan tile first, then a
/// bag per tile, standing on a shelf drawn from the art, with previous and next arrows and page
/// dots under it.
///
/// - The scene is built from layers, bottom to top: the shelf's back layer, the tiles (each with its
///   shadow under it), the shelf's front lip. The back and front layers stay where they are; the
///   tiles scroll between them. All sizes come from `HomeSceneLayout`, which reads the screen's
///   height, so the scene never takes more than a fifth of it.
/// - Swipe scrolls and snaps to a tile (`scrollTargetBehavior(.viewAligned)`); the arrows move one
///   tile; neither is required. For VoiceOver the page dots are one adjustable element
///   ("Shelf pages, 2 of 5": swipe up or down to change the page), and every tile is a button of
///   its own, so each can be reached without the arrows.
/// - Reduce Motion: the arrows and the adjustable action change the page without animation.
/// - A bag's name is drawn by the app on the plain label area of the bag art, scaled down to fit
///   (the pictures hold no text). It is untrusted Open Food Facts text: `Text(verbatim:)`.
/// - Every picture is decorative and takes no touches; the buttons have their own accessibility
///   labels and explicit content shapes.
/// - The order of the bags (M2-T78, ADR 0041): a long press (0.35 s) lifts a bag, which then
///   follows the finger sideways while the bags between make room; lifting the finger puts it at
///   the place it is over (`BagReorder` holds the arithmetic; one store write through `onDrop`).
///   The scroll is off while a bag is lifted. This is a gesture of the carousel itself: the
///   system drag and drop (`draggable`, `dropDestination`) is not used, because on a tile inside a
///   `List` row the list cell became the drag source and lifted the whole row. The same moves, one
///   place at a time, are the "Move up" and "Move down" actions of each bag, for VoiceOver and Full
///   Keyboard Access, and the buttons of the bag screen (`ShelfEntryEditorScreen`), so no move
///   needs a drag. No context menu (ADR 0041). The first bag is the default for Add Brew: it
///   carries a small mark, and its VoiceOver hint says so. `rows` come in that order.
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
    /// Moves the lifted bag (first) to the place of the bag it was dropped over (second).
    let onDrop: (UUID, UUID) -> Void
    /// The width of the list row this view is in, measured (a list card is narrower than the screen
    /// by the list's margins, which depend on the device).
    @State private var rowWidth: CGFloat = 0
    /// The lifted bag and its sideways movement; back to nil when the finger lifts or the gesture
    /// is cancelled.
    @GestureState private var drag: BagDrag? = nil
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.layoutDirection) private var layoutDirection
    @Environment(\.locale) private var locale
    @ScaledMetric(relativeTo: .caption) private var scaledScanIcon: CGFloat = 26
    @ScaledMetric(relativeTo: .caption2) private var scaledNameSize: CGFloat = 10

    /// The bag's name grows with Dynamic Type up to this size; it scales down to fit as well.
    private static let largestNameSize: CGFloat = 14
    /// The score's size: fixed, so it never shrinks below what reads on a bag (M2-T65).
    private static let scoreSize: CGFloat = 11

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
        .onPreferenceChange(CarouselRowWidthKey.self) { width in
            // Runs on the main thread during layout; assumed isolated so the write is immediate
            // (a Task would delay it by a frame).
            MainActor.assumeIsolated {
                rowWidth = width
            }
        }
    }

    // MARK: - The scene

    private var scene: some View {
        ZStack(alignment: .topLeading) {
            shelfLayer(Theme.Art.shelfBack, top: layout.shelfBackTop, height: layout.shelfBackHeight)
            tiles
            shelfLayer(Theme.Art.shelfFront, top: layout.shelfFrontTop, height: layout.shelfFrontHeight)
        }
        .frame(width: layout.width, height: layout.height, alignment: .topLeading)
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

    /// Every tile can be swiped to the leading edge, the last ones too: after the last tile there
    /// is empty space (`HomeSceneLayout.trailingSpace`), so the view aligned scrolling (and
    /// `scrollPosition(id:)`, which reports the leading tile) reaches each tile, and the
    /// selection, the dots and "Add Brew" agree with what is seen.
    private var tiles: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(alignment: .top, spacing: layout.tileGap) {
                HStack(alignment: .bottom, spacing: layout.tileGap) {
                    ForEach(Array(model.items.enumerated()), id: \.element) { index, item in
                        tile(item)
                            // The lifted bag follows the finger, a little larger; the bags it
                            // passes move one step aside.
                            .scaleEffect(isLifted(item) ? 1.05 : 1, anchor: .bottom)
                            .offset(x: reorderOffset(of: item))
                            .animation(isLifted(item) || reduceMotion ? nil : .easeOut(duration: 0.15), value: reorderOffset(of: item))
                            .id(item)
                            // An earlier tile is drawn over the next one's shadow, which reaches
                            // a little to the left of its bag; the lifted one is over all.
                            .zIndex(isLifted(item) ? Double(model.items.count + 1) : Double(model.items.count - index))
                    }
                }
                .scrollTargetLayout()
                Color.clear
                    .frame(width: layout.trailingSpace, height: 1)
                    .accessibilityHidden(true)
            }
            // The content is pinned to the top of the scene (`HomeSceneLayout.tilesTop`, 0): a
            // scroll view centres content that is shorter than itself, which would sink every bag
            // behind the front lip of the shelf.
            .frame(height: layout.height, alignment: .top)
        }
        .contentMargins(.leading, layout.leadingMargin, for: .scrollContent)
        .scrollTargetBehavior(.viewAligned)
        .scrollPosition(id: $model.selection)
        .scrollDisabled(drag != nil)
        // A tick when a bag is lifted and when it is put down, and one for each place it passes.
        .sensoryFeedback(.impact, trigger: drag?.id)
        .sensoryFeedback(.selection, trigger: liftedTarget)
        .frame(width: layout.width, height: layout.height, alignment: .topLeading)
    }

    @ViewBuilder
    private func tile(_ item: HomeCarouselItem) -> some View {
        switch item {
        case .scan:
            Button(action: onScan) {
                scanTile
                    .minimumTapTarget()
            }
            .buttonStyle(.borderless)
            .accessibilityIdentifier("shelf-scan")
            // The card is lower than a bag: it stands on the same line, in a frame as tall as a bag
            // (the shadow is placed from the top of that frame).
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
            // A value link to the entry screen (registered at the stack root in `ShelfScreen`),
            // plain so it takes no tint and no chevron.
            NavigationLink(value: ShelfEntryRoute(localID: id)) {
                bagFace(title: title, score: score, art: HomeBagArt.name(for: id))
                    .overlay(alignment: .topTrailing) {
                        if isDefault {
                            defaultMark
                        }
                    }
                    .minimumTapTarget()
            }
            .buttonStyle(.plain)
            // Long press, then drag: lifts the bag (a quick tap still opens it). Simultaneous, so the
            // carousel's own scroll pan keeps working (the macOS run showed a plain `.gesture` on the
            // tiles stopped the swipe); the link is off while a bag is lifted.
            .simultaneousGesture(reorderGesture(for: id))
            .disabled(drag != nil)
            // Last, so they label the tile with its drag (the identifier stays).
            .accessibilityLabel(Text(verbatim: HomeBagScore.accessibilityLabel(title: title, score: score)))
            .accessibilityHint(Text(isDefault ? L10n.homeBagTileDefaultHint : L10n.homeBagTileHint))
            .accessibilityIdentifier("home-bag-tile")
            .accessibilityActions {
                moveButtons(id, canMoveUp: canMoveUp, canMoveDown: canMoveDown)
            }
            .background(alignment: .topLeading) {
                shadow
            }
        }
    }

    // MARK: - Reordering

    /// Left to right: the width of a tile plus the gap, the distance between two places.
    private var reorderStep: CGFloat {
        layout.bagWidth + layout.tileGap
    }

    private var isRightToLeft: Bool {
        layoutDirection == .rightToLeft
    }

    private var bagIDs: [UUID] {
        rows.map(\.id)
    }

    private func isLifted(_ item: HomeCarouselItem) -> Bool {
        if case .bag(let id) = item {
            return drag?.id == id
        }
        return false
    }

    /// The place the lifted bag is over now, nil when no bag is lifted.
    private var liftedTarget: Int? {
        guard let drag, let from = bagIDs.firstIndex(of: drag.id) else {
            return nil
        }
        return BagReorder.targetIndex(from: from, count: bagIDs.count, translation: drag.dx, step: reorderStep, isRightToLeft: isRightToLeft)
    }

    /// How far a tile is moved sideways now: the lifted bag by the finger's movement (held to the
    /// shelf), the bags it passes by one step; the others not at all.
    private func reorderOffset(of item: HomeCarouselItem) -> CGFloat {
        guard let drag, case .bag(let id) = item, let from = bagIDs.firstIndex(of: drag.id),
              let index = bagIDs.firstIndex(of: id), let target = liftedTarget else {
            return 0
        }
        if id == drag.id {
            return BagReorder.clampedTranslation(drag.dx, from: from, count: bagIDs.count, step: reorderStep, isRightToLeft: isRightToLeft)
        }
        return BagReorder.shift(forIndex: index, dragged: from, target: target, step: reorderStep, isRightToLeft: isRightToLeft)
    }

    /// Long press (0.35 s), then drag. The drag is measured on the screen, because the tile moves
    /// with the finger. On the end the bag is moved to the place it is over; a cancelled gesture
    /// stores nothing.
    private func reorderGesture(for id: UUID) -> some Gesture {
        LongPressGesture(minimumDuration: 0.35, maximumDistance: 8)
            .sequenced(before: DragGesture(minimumDistance: 0, coordinateSpace: .global))
            .updating($drag) { value, state, _ in
                switch value {
                case .second(true, let dragValue):
                    state = BagDrag(id: id, dx: dragValue?.translation.width ?? 0)
                default:
                    break
                }
            }
            .onEnded { value in
                guard case .second(true, let dragValue?) = value,
                      let from = bagIDs.firstIndex(of: id) else {
                    return
                }
                let target = BagReorder.targetIndex(from: from, count: bagIDs.count, translation: dragValue.translation.width, step: reorderStep, isRightToLeft: isRightToLeft)
                if target != from {
                    onDrop(id, bagIDs[target])
                }
            }
    }

    /// "Move up" and "Move down" for one bag: its accessibility actions.
    @ViewBuilder
    private func moveButtons(_ id: UUID, canMoveUp: Bool, canMoveDown: Bool) -> some View {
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

    /// The mark of the default bag for Add Brew: a small star on a marble plate at the bag's top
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

    /// A card a little lower than a bag, with a small icon (at most 40 % of the tile's width, so it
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
                .font(.caption.weight(.semibold))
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
    private func bagFace(title: String, score: String?, art: String) -> some View {
        Image(decorative: art)
            .resizable()
            .frame(width: layout.bagWidth, height: layout.bagHeight)
            .allowsHitTesting(false)
            .overlay(alignment: .topLeading) {
                // The name takes the room the score leaves (it wraps, then scales down); the score is
                // on a line of its own at the bottom of the label with a fixed size, so it is never the
                // part that shrinks or is cut. Both are in the label's frame and clip nothing.
                VStack(spacing: 1) {
                    Text(verbatim: title)
                        .font(.system(size: min(scaledNameSize, Self.largestNameSize), weight: .semibold))
                        .foregroundStyle(Theme.espresso)
                        .multilineTextAlignment(.center)
                        .lineLimit(score == nil ? 4 : 2)
                        .minimumScaleFactor(score == nil ? 0.7 : 0.6)
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                    if let score {
                        Text(verbatim: score)
                            .font(.system(size: Self.scoreSize, weight: .bold, design: .rounded))
                            .monospacedDigit()
                            .foregroundStyle(Theme.espresso)
                            .lineLimit(1)
                            .minimumScaleFactor(0.9)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
                .frame(width: layout.labelSize.width, height: layout.labelSize.height)
                .offset(x: layout.labelOrigin.x, y: layout.labelOrigin.y)
                .allowsHitTesting(false)
            }
            .frame(width: layout.bagWidth, height: layout.bagHeight)
            .contentShape(Rectangle())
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
        }
        .buttonStyle(.borderless)
        .disabled(!isEnabled)
        .accessibilityLabel(Text(label))
        .accessibilityIdentifier(identifier)
    }

    /// Runs a page change without animation when Reduce Motion is on.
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
        .accessibilityValue(Text(verbatim: L10n.homeCarouselPosition((model.selectedIndex + 1).formatted(), of: model.count.formatted())))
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
