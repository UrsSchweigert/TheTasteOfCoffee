import CoreGraphics
import Foundation

/// The horizontal swipe on the shelf scene (M2-T123, ADR 0041). Pure, so it is tested without a view.
enum HomeShelfSwipe {
    /// Which page a swipe turns to.
    enum Step: Equatable {
        case next
        case previous
    }

    /// The finger must move this far before a touch is a drag at all; a tap wobbles less.
    static let minimumDragDistance: CGFloat = 15
    /// The horizontal distance a swipe needs to turn a page.
    static let pageDistance: CGFloat = 40
    /// A swipe pages only when it is this many times wider than it is high, so the list's vertical
    /// scroll never turns a page.
    static let horizontalDominance: CGFloat = 1.5
    /// A tile ignores a tap this long after a drag on the scene, so a swipe never opens its menu.
    static let tapPause: TimeInterval = 0.3

    /// The page step of a drag that ended `translation` away from its start, nil when it is too short
    /// or not clearly horizontal. A drag to the leading side shows the next page, as on any paged view.
    static func step(translation: CGSize, rightToLeft: Bool) -> Step? {
        let across = abs(translation.width)
        guard across >= pageDistance, across >= horizontalDominance * abs(translation.height) else {
            return nil
        }
        let toLeading = rightToLeft ? translation.width > 0 : translation.width < 0
        return toLeading ? .next : .previous
    }

    /// Whether a tap at `now` is a tap of its own and not the end of the drag last seen at `lastDragAt`.
    static func allowsTap(lastDragAt: Date, now: Date) -> Bool {
        now.timeIntervalSince(lastDragAt) >= tapPause
    }
}

/// The entries of the small menu a tap on a bag tile opens (M2-T123, ADR 0041).
enum HomeBagMenuItem: Equatable, CaseIterable {
    /// "Set as primary": the bag moves to the first place and is the one Add Brew uses.
    case makePrimary
    /// "More": opens the bag.
    case more

    /// The primary (first) bag offers only "More".
    static func items(isPrimary: Bool) -> [HomeBagMenuItem] {
        isPrimary ? [.more] : [.makePrimary, .more]
    }

    var identifier: String {
        switch self {
        case .makePrimary: "home-bag-menu-primary"
        case .more: "home-bag-menu-more"
        }
    }
}
