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

/// How the bag screen turns to another bag (M2-T144).
struct BagPaging {
    let neighbours: BagNeighbours
    /// Shows that bag on the same screen.
    let turn: @MainActor (UUID) -> Void
}

/// The screen of a stored bag (M2-T144): one bag at a time, turned to its neighbours by a swipe on the title area or
/// by VoiceOver's actions. The turn replaces the bag in place and pushes nothing, so the back button returns to where
/// the person came from.
struct BagScreen: View {
    let store: AccountStore
    let vocabulary: VocabularyStore
    let language: VocabularyLanguage
    /// "Wrong coffee?" through the scanner (M2-T110), with the bag then shown.
    let onChooseDifferentBean: @MainActor (UUID) -> Void
    @State private var bag: UUID
    @State private var neighbours = BagNeighbours()

    init(
        store: AccountStore,
        bag: UUID,
        vocabulary: VocabularyStore,
        language: VocabularyLanguage,
        onChooseDifferentBean: @escaping @MainActor (UUID) -> Void
    ) {
        self.store = store
        self.vocabulary = vocabulary
        self.language = language
        self.onChooseDifferentBean = onChooseDifferentBean
        _bag = State(initialValue: bag)
    }

    var body: some View {
        ShelfEntryEditorScreen(
            store: store,
            mode: .edit(bag),
            vocabulary: vocabulary,
            language: language,
            paging: BagPaging(neighbours: neighbours, turn: turn),
            onChooseDifferentBean: onChooseDifferentBean
        )
        // Each bag has a screen state of its own: its draft, groups, photos and community values.
        .id(bag)
        .onAppear {
            reload()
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
        bag = other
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

/// The title area of the bag screen, which a horizontal drag moves like the shelf of the title screen (M2-T143,
/// `HomeShelfSwipe`): it follows the finger with the neighbouring bag's title coming in beside it; on release it turns
/// (a long way or a quick flick) or springs back, and where there is no bag it gives and springs back. A drag that
/// starts clearly vertical is the list's. With unsaved changes nothing turns: the area gives, and says why. With Reduce
/// Motion the area stays still and the bag changes at once on release.
struct BagSwipeArea<Content: View, Neighbour: View>: View {
    let neighbours: BagNeighbours
    /// There are changes not saved yet, which a turn would lose.
    let isBlocked: Bool
    /// When the drag was last seen, so the buttons of the area can ignore the end of a swipe.
    let clock: ShelfDragClock
    /// A swipe was refused because of `isBlocked`.
    let onBlocked: @MainActor () -> Void
    let onTurn: @MainActor (UUID) -> Void
    @ViewBuilder let content: Content
    @ViewBuilder let neighbour: (UUID) -> Neighbour
    /// How far the finger, or the end of a turn, has the area from its place.
    @State private var offset: CGFloat = 0
    @State private var width: CGFloat = 0
    /// A turn is under way: the bag is about to change.
    @State private var isTurning = false
    @GestureState private var isTouching = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.layoutDirection) private var layoutDirection

    var body: some View {
        content
            .padding(.horizontal, 16)
            .padding(.vertical, 11)
            .frame(maxWidth: .infinity, alignment: .leading)
            .overlay(alignment: .topLeading) {
                // Beside the area, on the side it comes in from; only while the area is away from its place.
                if offset != 0, !isBlocked, let other = bag(towards: offset) {
                    neighbour(other)
                        .id(other)
                        .padding(.horizontal, 16)
                        .padding(.vertical, 11)
                        .frame(width: width, alignment: .leading)
                        .offset(x: offset < 0 ? width : -width)
                        .allowsHitTesting(false)
                        .accessibilityHidden(true)
                }
            }
            .offset(x: offset)
            .clipped()
            .contentShape(Rectangle())
            .onGeometryChange(for: CGFloat.self) { proxy in
                proxy.size.width
            } action: { measured in
                width = measured
            }
            // Simultaneous, so the list still scrolls when the finger starts here.
            .simultaneousGesture(swipe)
            // A cancelled drag has no `onEnded`: the area springs back.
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
            .flatMap { step in neighbours.bag(for: step) }
    }

    private var swipe: some Gesture {
        DragGesture(minimumDistance: HomeShelfSwipe.minimumDragDistance, coordinateSpace: .global)
            .updating($isTouching) { _, touching, _ in
                touching = true
            }
            .onChanged { value in
                clock.lastDragAt = Date()
                if clock.start != value.startLocation {
                    clock.start = value.startLocation
                    clock.isHorizontal = nil
                }
                let isHorizontal = clock.isHorizontal ?? HomeShelfSwipe.isHorizontal(value.translation)
                clock.isHorizontal = isHorizontal
                if isHorizontal {
                    follow(value.translation.width)
                }
            }
            .onEnded { value in
                // A finger that rested before lifting is no flick.
                let rested = Date().timeIntervalSince(clock.lastDragAt) > HomeShelfSwipe.flickRest
                clock.lastDragAt = Date()
                let decided = clock.start == value.startLocation ? clock.isHorizontal : nil
                clock.isHorizontal = nil
                guard decided ?? HomeShelfSwipe.isHorizontal(value.translation) else {
                    return
                }
                let speed = rested ? 0 : value.velocity.width
                let across = value.translation.width
                let step = HomeShelfSwipe.step(
                    across: across,
                    speed: speed,
                    pageWidth: width,
                    rightToLeft: layoutDirection == .rightToLeft
                )
                // One turn of the main actor later, as the shelf does it (M2-T158): in the gesture's own update the
                // animation can be lost.
                Task { @MainActor in
                    end(across: across, speed: speed, step: step)
                }
            }
    }

    private func follow(_ across: CGFloat) {
        guard !reduceMotion, !isTurning else {
            return
        }
        let hasPage = !isBlocked && bag(towards: across) != nil
        offset = HomeShelfSwipe.followed(across: across, pageWidth: width, hasPage: hasPage)
    }

    private func end(across: CGFloat, speed: CGFloat, step: HomeShelfSwipe.Step?) {
        guard !isTurning else {
            return
        }
        guard let step, let other = neighbours.bag(for: step) else {
            springBack(speed: speed)
            return
        }
        if isBlocked {
            springBack(speed: speed)
            onBlocked()
        } else if reduceMotion {
            offset = 0
            onTurn(other)
        } else {
            let target = across < 0 ? -width : width
            // Inside the animation: a write before it would take the animation away from the whole update, and the
            // title would stand still and then be the next bag's (seen in a simulator recording).
            withAnimation(release(to: target, speed: speed)) {
                isTurning = true
                offset = target
            } completion: {
                onTurn(other)
            }
        }
    }

    private func springBack(speed: CGFloat = 0) {
        withAnimation(release(to: 0, speed: speed)) {
            offset = 0
        }
    }

    /// The same finish as the shelf's (M2-T158), from where the finger left the area to `target`.
    private func release(to target: CGFloat, speed: CGFloat) -> Animation? {
        HomeCarouselMotion.release(
            HomeShelfRelease(way: target - offset, speed: speed, pageWidth: width),
            reduceMotion: reduceMotion
        )
    }
}

/// The title of the neighbouring bag, seen while a swipe brings it in (M2-T144): the same photo, name, maker and score
/// as its screen shows. A picture only: it takes no touch and is not read.
struct BagTitlePreview: View {
    let bag: UUID
    let store: AccountStore
    let vocabulary: VocabularyStore
    let language: VocabularyLanguage
    /// The size of the package photo.
    let photoSize: CGSize
    /// Read once the preview is shown, not at every step of the drag.
    @State private var model: ShelfEntryEditorModel?
    @State private var photo: BagPackagePhotoModel?

    var body: some View {
        Group {
            if let model {
                BagTitleView(summary: model.titleSummary, vocabulary: vocabulary, language: language, onEdit: {}, identifier: "shelf-entry-neighbour-name") {
                    if let photo {
                        BagPackagePhotoView(model: photo, size: photoSize)
                    }
                } details: {
                    CoffeeSummaryRow(averages: model.averages, product: model.productAverage) {}
                }
            } else {
                Color.clear
            }
        }
        .onAppear {
            model = ShelfEntryEditorModel(mode: .edit(bag), store: store)
            photo = BagPackagePhotoModel(entryLocalID: bag, store: store)
        }
        .loadsPackagePhoto(photo, size: photoSize)
    }
}
