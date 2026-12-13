import SwiftUI

/// The bags before and after a stored bag in the shelf's order (M2-T144): the title screen's shelf, the current bags
/// only (`AccountStore.currentShelfEntriesInOrder()`). The shelf does not wrap around, so neither does this. A
/// finished bag is not on the shelf and has no neighbours. Pure, so it is tested without a view.
struct BagNeighbours: Equatable, Sendable {
    var previous: UUID?
    var next: UUID?

    init(previous: UUID? = nil, next: UUID? = nil) {
        self.previous = previous
        self.next = next
    }

    init(of bag: UUID, in order: [UUID]) {
        guard let index = order.firstIndex(of: bag) else {
            self.init()
            return
        }
        self.init(
            previous: index > 0 ? order[index - 1] : nil,
            next: index + 1 < order.count ? order[index + 1] : nil
        )
    }

    @MainActor
    init(of bag: UUID, in store: AccountStore) {
        let order = (try? store.currentShelfEntriesInOrder().map(\.localID)) ?? []
        self.init(of: bag, in: order)
    }

    func bag(for step: HomeShelfSwipe.Step) -> UUID? {
        step == .next ? next : previous
    }
}

/// Where the pages of the bag screen are during a turn (M2-T159): the shown bag's screen is `offset` points from its
/// place, and the screen of the bag it turns to stands one page beside it. Only `BagPagePlace` reads `offset`, so a
/// drag moves the built screens and evaluates none of them again.
@MainActor
@Observable
final class BagTurnMotion {
    /// How far the shown screen is from its place, in points; to the right is positive.
    var offset: CGFloat = 0
    /// One page's way: the width of the screen.
    var width: CGFloat = 0
    /// The bag whose screen is built beside the shown one; nil at rest.
    private(set) var neighbour: UUID?
    /// Where the neighbour stands: 1 to the right of the shown screen, -1 to its left.
    private(set) var side: CGFloat = 1
    /// A turn is finishing: the bag is about to change.
    var isTurning = false
    /// Counts the drags and finishes, so the end of an earlier spring back takes nothing away from a later drag.
    @ObservationIgnored private(set) var generation = 0

    /// The screens to build: the shown bag's, and the neighbour's during a turn. A screen keeps its identity (the
    /// bag's id) when it becomes the shown one, so a finished turn builds nothing new.
    func pages(shown: UUID) -> [UUID] {
        guard let neighbour, neighbour != shown else {
            return [shown]
        }
        return [shown, neighbour]
    }

    /// Where a screen is drawn, from its place.
    func place(isShown: Bool) -> CGFloat {
        isShown ? offset : offset + side * width
    }

    /// The finger has the screen `offset` points from its place, with `neighbour` coming in from the side it
    /// uncovers. Nil: there is no screen to come in (the end of the shelf, or unsaved changes).
    func drag(to offset: CGFloat, neighbour: UUID?) {
        generation += 1
        // Written only when different: every write of these builds the screens again.
        if offset != 0 {
            let side: CGFloat = offset < 0 ? 1 : -1
            if self.side != side {
                self.side = side
            }
            if self.neighbour != neighbour {
                self.neighbour = neighbour
            }
        }
        self.offset = offset
    }

    /// At rest: only the shown screen, at its place.
    func rest() {
        generation += 1
        offset = 0
        isTurning = false
        neighbour = nil
    }

    /// A spring back ended: takes the neighbour away, unless something moved the screen since.
    func settle(generation: Int) {
        if generation == self.generation {
            neighbour = nil
        }
    }
}

/// How the bag screen turns to another bag (M2-T144, M2-T159).
struct BagPaging {
    let neighbours: BagNeighbours
    /// False for the screen coming in beside the shown one: no toolbar, no touches, not read.
    let isShown: Bool
    /// The size of the whole screen, the same for both screens, so neither changes its layout when it arrives.
    let screen: CGSize
    let motion: BagTurnMotion
    /// Shows that bag.
    let turn: @MainActor (UUID) -> Void
}

/// The screen of a stored bag (M2-T144): one bag at a time, turned to its neighbours by a swipe on the title area or
/// by VoiceOver's actions. The turn replaces the bag in place and pushes nothing, so the back button returns to where
/// the person came from. During a swipe the whole screen follows the finger, the neighbouring bag's screen beside it
/// (M2-T159), over a marble that stays still.
struct BagScreen: View {
    let store: AccountStore
    let vocabulary: VocabularyStore
    let language: VocabularyLanguage
    @State private var bag: UUID
    @State private var neighbours = BagNeighbours()
    @State private var motion = BagTurnMotion()
    @State private var screenSize: CGSize = .zero
    /// A bag is about to be made primary on this screen (M14-T74); the title screen holds its order until it is back.
    private let onMakingPrimary: @MainActor (UUID) -> Void

    init(
        store: AccountStore,
        bag: UUID,
        vocabulary: VocabularyStore,
        language: VocabularyLanguage,
        onMakingPrimary: @escaping @MainActor (UUID) -> Void = { _ in }
    ) {
        self.store = store
        self.vocabulary = vocabulary
        self.language = language
        self.onMakingPrimary = onMakingPrimary
        _bag = State(initialValue: bag)
    }

    var body: some View {
        ZStack {
            // Each bag has a screen state of its own: its draft, groups, photos and community values.
            ForEach(motion.pages(shown: bag), id: \.self) { page in
                ShelfEntryEditorScreen(
                    store: store,
                    mode: .edit(page),
                    vocabulary: vocabulary,
                    language: language,
                    paging: BagPaging(neighbours: neighbours, isShown: page == bag, screen: screenSize, motion: motion, turn: turn),
                    onMakingPrimary: onMakingPrimary
                )
                .modifier(BagPagePlace(motion: motion, isShown: page == bag))
            }
        }
        .marbleScreen()
        .onGeometryChange(for: CGSize.self) { proxy in
            // The whole screen, as the title screen measures it for its shelf.
            CGSize(
                width: proxy.size.width + proxy.safeAreaInsets.leading + proxy.safeAreaInsets.trailing,
                height: proxy.size.height + proxy.safeAreaInsets.top + proxy.safeAreaInsets.bottom
            )
        } action: { measured in
            screenSize = measured
            motion.width = measured.width
        }
        .onAppear {
            reload()
        }
        .onDisappear {
            motion.rest()
        }
        // The order may change while the screen is open (the move buttons, "Finished", a pull).
        .onReceive(NotificationCenter.default.publisher(for: AccountStore.didSaveNotification, object: store)) { _ in
            reload()
        }
    }

    private func reload() {
        neighbours = BagNeighbours(of: bag, in: store)
    }

    private func turn(to other: UUID) {
        // In one update: the screen that came in is now the shown one, at the same place.
        bag = other
        motion.rest()
        reload()
        // VoiceOver says which bag is shown now.
        let entry = try? store.shelfEntry(localID: other)
        let name = ShelfBeanSummary(bag: entry).title(vocabulary: vocabulary, language: language)
        Task { @MainActor in
            try? await Task.sleep(for: .milliseconds(500))
            AccessibilityNotification.Announcement(name).post()
        }
    }
}

/// One screen of `BagScreen` at its place during a turn. The screen that is not shown takes no touch and is not read.
private struct BagPagePlace: ViewModifier {
    let motion: BagTurnMotion
    let isShown: Bool

    func body(content: Content) -> some View {
        content
            .offset(x: motion.place(isShown: isShown))
            .allowsHitTesting(isShown && !motion.isTurning)
            .accessibilityHidden(!isShown)
    }
}

/// The title area of the bag screen, where a horizontal drag turns the page like on the shelf of the title screen
/// (M2-T143, `HomeShelfSwipe`): the whole screen follows the finger, the neighbouring bag's screen coming in beside it
/// (M2-T159); on release it turns (a long way or a quick flick) or springs back, and where there is no bag it gives
/// and springs back. A drag that starts clearly vertical is the list's. A stored bag has nothing unsaved (M2-T168, every
/// change is written as it is made), so a turn is never refused. With Reduce Motion the screen stays still and the bag
/// changes at once on release.
struct BagSwipeArea<Content: View>: View {
    let paging: BagPaging
    /// When the drag was last seen, so the buttons of the area can ignore the end of a swipe.
    let clock: ShelfDragClock
    @ViewBuilder let content: Content
    @GestureState private var isTouching = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.layoutDirection) private var layoutDirection

    private var motion: BagTurnMotion { paging.motion }

    var body: some View {
        content
            .padding(.horizontal, 16)
            .padding(.vertical, 11)
            .frame(maxWidth: .infinity, alignment: .leading)
            .contentShape(Rectangle())
            // Only a sideways drag is the swipe's; a vertical one, also a quick flick, scrolls the list (M2-T171, as the
            // shelf scene's since M2-T170): from iOS 18 a UIKit pan that begins only by the horizontal-dominance rule,
            // on iOS 17 the simultaneous SwiftUI drag.
            .modifier(ShelfPageSwipe(
                drag: pageSwipe,
                onBegan: { start in clock.begin(at: start) },
                onChanged: { translation, start in dragChanged(translation, start: start) },
                onEnded: { translation, start, speed in dragEnded(translation, start: start, speed: speed) },
                onCancelled: { dragCancelled() }
            ))
            // A cancelled drag has no `onEnded`: the screen springs back.
            .onChange(of: isTouching) { _, touching in
                if !touching, clock.isHorizontal == true {
                    clock.isHorizontal = nil
                    clock.lastDragAt = Date()
                    springBack()
                }
            }
    }

    private func bag(towards across: CGFloat) -> UUID? {
        HomeShelfSwipe.step(towards: across, rightToLeft: layoutDirection == .rightToLeft)
            .flatMap { step in paging.neighbours.bag(for: step) }
    }

    /// The swipe of iOS 17, in global coordinates (a scroll moves the view with the finger).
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
        if clock.moved(translation, start: start) {
            follow(translation.width)
        }
    }

    /// The finger lifted at `translation` from `start`, moving sideways at `fingerSpeed` points a second.
    private func dragEnded(_ translation: CGSize, start: CGPoint, speed fingerSpeed: CGFloat) {
        // A finger that rested before lifting is no flick.
        let rested = Date().timeIntervalSince(clock.lastDragAt) > HomeShelfSwipe.flickRest
        clock.lastDragAt = Date()
        let decided = clock.start == start ? clock.isHorizontal : nil
        clock.isHorizontal = nil
        guard decided ?? HomeShelfSwipe.isHorizontal(translation) else {
            return
        }
        let speed = rested ? 0 : fingerSpeed
        let across = translation.width
        let step = HomeShelfSwipe.step(
            across: across,
            speed: speed,
            pageWidth: motion.width,
            rightToLeft: layoutDirection == .rightToLeft
        )
        // One turn of the main actor later, as the shelf does it (M2-T158): in the gesture's own update the
        // animation can be lost.
        Task { @MainActor in
            end(across: across, speed: speed, step: step)
        }
    }

    /// The system took the touch: the screen springs back (the iOS 17 drag does this through `isTouching`).
    private func dragCancelled() {
        if clock.isHorizontal == true {
            clock.isHorizontal = nil
            clock.lastDragAt = Date()
            springBack()
        } else {
            clock.isHorizontal = nil
        }
    }

    private func follow(_ across: CGFloat) {
        guard !reduceMotion, !motion.isTurning else {
            return
        }
        let other = bag(towards: across)
        motion.drag(to: HomeShelfSwipe.followed(across: across, pageWidth: motion.width, hasPage: other != nil), neighbour: other)
    }

    private func end(across: CGFloat, speed: CGFloat, step: HomeShelfSwipe.Step?) {
        guard !motion.isTurning else {
            return
        }
        guard let step, let other = paging.neighbours.bag(for: step) else {
            springBack(speed: speed)
            return
        }
        if reduceMotion {
            paging.turn(other)
        } else {
            let target = across < 0 ? -motion.width : motion.width
            let turn = paging.turn
            // Inside the animation: a write before it would take the animation away from the whole update, and the
            // screen would stand still and then be the next bag's (seen in a simulator recording).
            withAnimation(release(to: target, speed: speed)) {
                motion.isTurning = true
                motion.offset = target
            } completion: {
                // Not where the screen was left meanwhile.
                if motion.isTurning {
                    turn(other)
                }
            }
        }
    }

    private func springBack(speed: CGFloat = 0) {
        guard !motion.isTurning else {
            return
        }
        let generation = motion.generation
        guard motion.offset != 0 else {
            motion.settle(generation: generation)
            return
        }
        withAnimation(release(to: 0, speed: speed)) {
            motion.offset = 0
        } completion: {
            motion.settle(generation: generation)
        }
    }

    /// The same finish as the shelf's (M2-T158), from where the finger left the screen to `target`.
    private func release(to target: CGFloat, speed: CGFloat) -> Animation? {
        HomeCarouselMotion.release(
            HomeShelfRelease(way: target - motion.offset, speed: speed, pageWidth: motion.width),
            reduceMotion: reduceMotion
        )
    }
}
