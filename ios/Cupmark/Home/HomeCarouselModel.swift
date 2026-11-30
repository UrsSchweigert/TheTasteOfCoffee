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

/// One page dot: the item's index and whether it is the selected one.
struct HomeCarouselDot: Equatable, Identifiable, Sendable {
    let index: Int
    let isSelected: Bool

    var id: Int { index }
}

/// The state of the shelf carousel: its tiles, the selected one, and what the arrows, the page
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
    /// The tile in view; set by the scroll view and by `select(_:)`.
    var selection: HomeCarouselItem? = .scan

    init(bagIDs: [UUID] = []) {
        update(bagIDs: bagIDs)
    }

    /// Replaces the bag tiles (the bags that are not finished, M2-T68). The selection stays on its
    /// tile when that is still there. When the selected bag is gone (finished, or removed), it
    /// moves to a valid tile: the bag that now stands at the same place, else the last bag, else
    /// the scan tile when no bag is left. A selected scan tile stays on it.
    func update(bagIDs: [UUID]) {
        let updated = [HomeCarouselItem.scan] + bagIDs.map { HomeCarouselItem.bag($0) }
        guard updated != items else {
            return
        }
        let previousIndex = selectedIndex
        items = updated
        if let selection, !updated.contains(selection) {
            self.selection = updated[min(previousIndex, updated.count - 1)]
        }
    }

    // MARK: - Reading

    var count: Int { items.count }
    /// There is more than the scan tile: the arrows and the dots are offered.
    var isPaged: Bool { items.count > 1 }

    /// The selected tile's index, 0 for the scan tile.
    var selectedIndex: Int {
        guard let selection, let index = items.firstIndex(of: selection) else {
            return 0
        }
        return index
    }

    var canGoPrevious: Bool { selectedIndex > 0 }
    var canGoNext: Bool { selectedIndex < items.count - 1 }

    /// The bag "Add Brew" is for: the selected bag, else the default bag (the first bag of the
    /// scene, M2-T78), nil without bags.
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

    /// The dots to draw: one per tile, or at most `maxDots` around the selection.
    var dots: [HomeCarouselDot] {
        let total = items.count
        guard total > 1 else {
            return []
        }
        let shown = min(total, Self.maxDots)
        let selected = selectedIndex
        var first = selected - shown / 2
        first = max(0, min(first, total - shown))
        return (first..<(first + shown)).map { index in
            HomeCarouselDot(index: index, isSelected: index == selected)
        }
    }

    // MARK: - Moving

    func goPrevious() {
        select(index: selectedIndex - 1)
    }

    func goNext() {
        select(index: selectedIndex + 1)
    }

    /// Selects the tile at `index`; an index outside the tiles changes nothing.
    func select(index: Int) {
        guard items.indices.contains(index) else {
            return
        }
        selection = items[index]
    }
}
