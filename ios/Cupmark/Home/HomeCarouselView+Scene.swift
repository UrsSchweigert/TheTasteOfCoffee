import SwiftUI

// The carousel's scene, its drag and its arrows and dots (M19-T73: moved out of `HomeCarouselView.swift`, unchanged).

extension HomeCarouselView {
    // MARK: - The scene

    var scene: some View {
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
    var pageSwipe: AnyGesture<Void> {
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
    func dragChanged(_ translation: CGSize, start: CGPoint) {
        if dragClock.moved(translation, start: start) {
            follow(translation.width)
        }
    }

    /// The finger lifted at `translation` from `start`, moving sideways at `speed` points a second.
    func dragEnded(_ translation: CGSize, start: CGPoint, speed fingerSpeed: CGFloat) {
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
    func dragCancelled() {
        if dragClock.isHorizontal == true {
            endDrag(step: nil, speed: 0)
        } else {
            dragClock.isHorizontal = nil
        }
    }

    /// One page's way on the row.
    var pageWidth: CGFloat {
        layout.pageStride(perPage: model.tilesPerPage)
    }

    /// The row moves with the finger (not with Reduce Motion), without an animation of its own.
    func follow(_ across: CGFloat) {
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
    func endDrag(step: HomeShelfSwipe.Step?, speed: CGFloat) {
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
    func finishDrag(on page: Int, speed: CGFloat) {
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
    func tap(_ action: () -> Void) {
        if HomeShelfSwipe.allowsTap(lastDragAt: dragClock.lastDragAt, now: Date()) {
            action()
        }
    }

    /// The effect of a bag that was just added (M2-T101), over the tiles. The centre of the bag is where the
    /// particles start; a bag that is not on the shown page gets none (the page is not changed for it).
    @ViewBuilder
    var burstOverlay: some View {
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
    func burstPlace(of id: UUID) -> CGPoint? {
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
    func shelfLayer(_ name: String, top: CGFloat, height: CGFloat) -> some View {
        Image(decorative: name)
            .resizable()
            .frame(width: layout.width, height: height)
            .offset(y: top)
            .allowsHitTesting(false)
            .accessibilityHidden(true)
    }

    // MARK: - Arrows and dots

    /// The arrows with the page dots between them, under the shelf.
    var controls: some View {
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

    func arrow(systemName: String, label: LocalizedStringKey, identifier: String, isEnabled: Bool, action: @escaping () -> Void) -> some View {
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
    func move(_ change: () -> Void) {
        if reduceMotion {
            change()
        } else {
            withAnimation(.easeInOut(duration: 0.25)) {
                change()
            }
        }
    }

    var dots: some View {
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
