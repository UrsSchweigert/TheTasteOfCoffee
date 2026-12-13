import Foundation
import Observation

/// One tile of the title screen's shelf carousel (M2-T55): the scan tile first, then one tile
/// per bag, in shelf order.
enum HomeCarouselItem: Hashable, Identifiable, Sendable {
    case scan
    /// A shelf entry's `localID`.
    case bag(UUID)

    var id: HomeCarouselItem { self }
}

/// One page dot: the page's index and whether it is the selected one.
struct HomeCarouselDot: Equatable, Identifiable, Sendable {
    let index: Int
    let isSelected: Bool

    var id: Int { index }
}

/// The state of the shelf carousel: its tiles in pages, the selected one, and what the arrows, the page
/// dots and VoiceOver's adjustable action do. Pure state, no UI, so it is tested without a view.
///
/// The selection is the tile the user last scrolled to; "Add Brew" brews on the selected bag, or
/// on the default bag (the first bag of the scene, M2-T78) while the scan tile is selected
/// (`brewTargetBagID`).
@MainActor
@Observable
final class HomeCarouselModel {
    /// The most page dots drawn; with more tiles the dots show a window around the selection.
    static let maxDots = 7

    private(set) var items: [HomeCarouselItem] = [.scan]
    /// Counts the updates that only changed the order of the same tiles (M2-T87); the view animates
    /// the tiles' slide on this value, so a first load or an added or removed bag does not animate.
    private(set) var reorderCount = 0
    /// How many tiles a page holds (`HomeSceneLayout.tilesPerPage`, 3 at every width since M2-T107, set by
    /// the view; the scan tile counts as one): a page is that many tiles (M2-T85). At least 1.
    var tilesPerPage: Int = 1 {
        didSet {
            if tilesPerPage < 1 {
                tilesPerPage = 1
            }
            alignToPage()
        }
    }
    /// The tile in view; the first tile of the selected page. Set by `select(page:)` and
    /// `select(index:)` and `update(bagIDs:)`; the carousel does not swipe.
    var selection: HomeCarouselItem? = .scan
    /// The bag whose move to the first place must not count as a reorder, because the page slides at the same
    /// time (`makePrimary`).
    private var unanimatedPrimary: UUID?
    /// The tick when a bag was made primary (M14-T7; the carousel's haptic since M2-T123).
    private let haptics: any Haptics
    /// The bag just added, whose tile the carousel goes to (M14-T64): kept until its tile is among the tiles, since the
    /// shelf may update the tiles after the add announced the bag.
    private var pendingBag: UUID?

    init(bagIDs: [UUID] = [], haptics: any Haptics = SystemHaptics()) {
        self.haptics = haptics
        update(bagIDs: bagIDs)
    }

    /// Replaces the bag tiles (the bags that are not finished, M2-T68). The selection stays on its
    /// tile when that is still there. When the selected bag is gone (finished, or removed), it
    /// moves to a valid tile: the bag that now stands at the same place, else the last bag, else
    /// the scan tile when no bag is left. A selected scan tile stays on it.
    func update(bagIDs: [UUID]) {
        let updated = [HomeCarouselItem.scan] + bagIDs.map { HomeCarouselItem.bag($0) }
        guard updated != items else {
            applyPendingBag()
            alignToPage()
            return
        }
        if Self.isReorder(from: items, to: updated) {
            if let unanimatedPrimary, updated.dropFirst().first == .bag(unanimatedPrimary) {
                self.unanimatedPrimary = nil
            } else {
                reorderCount += 1
            }
        }
        let previousIndex = selectedIndex
        items = updated
        if let selection, !updated.contains(selection) {
            self.selection = updated[min(previousIndex, updated.count - 1)]
        }
        applyPendingBag()
        alignToPage()
    }

    /// Goes to the tile of a bag that was just added (M14-T64): the page that holds it, so the new bag is in view. When
    /// its tile is not among the tiles yet, the selection moves with the next `update(bagIDs:)` that has it.
    func select(bag id: UUID) {
        pendingBag = id
        applyPendingBag()
    }

    /// A bag was made primary on its own screen (M14-T74), while the Home screen was away and kept its order. The next
    /// `update(bagIDs:)` moves the carousel to the bag: its tile slides into the first place, or from another page the
    /// page slides there (as `makePrimary`, so the two motions do not cross).
    func showPrimary(_ id: UUID) {
        unanimatedPrimary = selectedPage == 0 ? nil : id
        pendingBag = id
    }

    /// True when `bagID` stood somewhere else before and is the first bag now (M14-T74): the bag was made primary.
    static func isMoved(bagID: UUID, before: [UUID], after: [UUID]) -> Bool {
        after.first == bagID && before.first != bagID && before.contains(bagID)
    }

    /// Selects the pending bag's tile once it is among the tiles.
    private func applyPendingBag() {
        guard let pendingBag, let index = items.firstIndex(of: .bag(pendingBag)) else {
            return
        }
        self.pendingBag = nil
        select(index: index)
    }

    /// True when `new` holds the same tiles as `old` in another order (M2-T87).
    static func isReorder(from old: [HomeCarouselItem], to new: [HomeCarouselItem]) -> Bool {
        old != new && old.count == new.count && Set(old) == Set(new)
    }

    /// Keeps the selection on the first tile of a page that exists (after the tiles, their order
    /// or the page size changed), so no bag is hidden between two pages and a shrunk shelf does
    /// not stay on a page that is gone (with one page: the scan tile).
    private func alignToPage() {
        select(page: min(selectedPage, pageCount - 1))
    }

    // MARK: - Reading

    var count: Int { items.count }
    /// The number of pages: the tiles in groups of `tilesPerPage`.
    var pageCount: Int { (items.count + tilesPerPage - 1) / tilesPerPage }
    /// There is more than one page: the arrows and the dots are offered.
    var isPaged: Bool { pageCount > 1 }

    /// The selected tile's index, 0 for the scan tile.
    var selectedIndex: Int {
        guard let selection, let index = items.firstIndex(of: selection) else {
            return 0
        }
        return index
    }

    /// The page the selected tile is on, 0 for the first page.
    var selectedPage: Int { selectedIndex / tilesPerPage }

    /// The bags on the selected page, in order (M14-T59): their looks are made first, as they are on screen.
    var selectedPageBagIDs: [UUID] {
        let start = selectedPage * tilesPerPage
        guard start < items.count else {
            return []
        }
        return items[start..<min(start + tilesPerPage, items.count)].compactMap { item -> UUID? in
            if case .bag(let id) = item {
                return id
            }
            return nil
        }
    }

    var canGoPrevious: Bool { selectedPage > 0 }
    var canGoNext: Bool { selectedPage < pageCount - 1 }

    /// The bag "Add Brew" is for: the selected bag, else the default bag (the first bag of the
    /// scene, M2-T78), nil without bags. A selected page starts with its first tile: the scan
    /// tile on the first page (the default bag), else a bag.
    var brewTargetBagID: UUID? {
        if let selection, case .bag(let id) = selection {
            return id
        }
        for item in items {
            if case .bag(let id) = item {
                return id
            }
        }
        return nil
    }

    /// The dots to draw: one per page, or at most `maxDots` around the selected page.
    var dots: [HomeCarouselDot] {
        let total = pageCount
        guard total > 1 else {
            return []
        }
        let shown = min(total, Self.maxDots)
        let selected = selectedPage
        var first = selected - shown / 2
        first = max(0, min(first, total - shown))
        return (first..<(first + shown)).map { index in
            HomeCarouselDot(index: index, isSelected: index == selected)
        }
    }

    // MARK: - Moving

    /// "Set as primary" (M2-T153): `write` puts the bag first in the store, and only if it did, the carousel
    /// goes to the first page, where the bag now stands. From another page the view slides there, so the tiles'
    /// own reorder animation is left out (two motions at once would cross); on the first page the bags still
    /// slide to their new places (M2-T87). False when nothing was written; the page then stays, and nothing is felt
    /// (the tick of M14-T7 is for a bag that was made primary).
    @discardableResult
    func makePrimary(_ id: UUID, write: (UUID) -> Bool) -> Bool {
        unanimatedPrimary = selectedPage == 0 ? nil : id
        guard write(id) else {
            unanimatedPrimary = nil
            return false
        }
        haptics.play(.bagMadePrimary)
        select(page: 0)
        return true
    }

    /// One page back: the first tile of the previous page.
    func goPrevious() {
        select(page: selectedPage - 1)
    }

    /// One page on: the first tile of the next page.
    func goNext() {
        select(page: selectedPage + 1)
    }

    /// Selects the first tile of `page`; a page outside the pages changes nothing.
    func select(page: Int) {
        guard page >= 0, page < pageCount else {
            return
        }
        select(index: page * tilesPerPage)
    }

    /// Selects the tile at `index`; an index outside the tiles changes nothing.
    func select(index: Int) {
        guard items.indices.contains(index) else {
            return
        }
        selection = items[index]
    }
}
