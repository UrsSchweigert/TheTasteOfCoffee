import CoreGraphics
import SwiftUI
import Foundation

/// The horizontal swipe on the shelf scene (M2-T123, ADR 0041), which the row of tiles follows (M2-T143). Pure, so it
/// is tested without a view. Translations and speeds are physical (to the right is positive).
enum HomeShelfSwipe {
    /// Which page a swipe turns to.
    enum Step: Equatable {
        case next
        case previous
    }

    /// The finger must move this far before a touch is a drag at all; a tap wobbles less. Not smaller: with 10 points
    /// the drag takes the touch from the list and a vertical swipe on the scene no longer scrolls (M2-T143).
    static let minimumDragDistance: CGFloat = 15
    /// A drag is a swipe only when it is this many times wider than it is high where it starts, so the list's vertical
    /// scroll never moves the shelf.
    static let horizontalDominance: CGFloat = 1.5
    /// A slow drag turns the page from this share of the page's width on; a shorter one springs back.
    static let turnFraction: CGFloat = 0.3
    /// A finger that leaves at this speed (points per second) turns the page after a short way too.
    static let flickSpeed: CGFloat = 300
    /// A finger that rested this long before it lifted is no flick, however fast it moved before.
    static let flickRest: TimeInterval = 0.1
    /// How hard the shelf resists beyond the first and the last page.
    static let resistance: CGFloat = 0.55
    /// A tile ignores a tap this long after a drag on the scene, so a swipe never opens its menu.
    static let tapPause: TimeInterval = 0.3

    /// Whether a drag that has come `translation` from its start is the shelf's and not the list's.
    static func isHorizontal(_ translation: CGSize) -> Bool {
        let across = abs(translation.width)
        return across > 0 && across >= horizontalDominance * abs(translation.height)
    }

    /// Whether the UIKit pan of iOS 18 (`ShelfPageSwipe`, M2-T170) may begin: the same rule as `isHorizontal`, on the
    /// finger's speed and its way so far together, so a quick flick is judged by where it is going. Once this said
    /// yes, the whole drag is the shelf's (`ShelfDragClock.begin`).
    static func panBegins(velocity: CGPoint, moved: CGPoint) -> Bool {
        let sideways = abs(velocity.x) + abs(moved.x)
        let upright = abs(velocity.y) + abs(moved.y)
        return sideways > 0 && sideways >= horizontalDominance * upright
    }

    /// The page a finger moving by `across` points is pulling towards: to the leading side the next one.
    static func step(towards across: CGFloat, rightToLeft: Bool) -> Step? {
        guard across != 0 else {
            return nil
        }
        return (rightToLeft ? across > 0 : across < 0) ? .next : .previous
    }

    /// The page step of a horizontal swipe that ends `across` points from its start while moving at `speed`, nil when
    /// the shelf springs back: a short slow drag, or a finger that left on its way back.
    static func step(across: CGFloat, speed: CGFloat, pageWidth: CGFloat, rightToLeft: Bool) -> Step? {
        let direction: CGFloat = across < 0 ? -1 : 1
        let forward = speed * direction
        guard forward > -flickSpeed else {
            return nil
        }
        let isFlick = abs(across) >= minimumDragDistance && forward >= flickSpeed
        let isLong = pageWidth > 0 && abs(across) >= turnFraction * pageWidth
        guard isFlick || isLong else {
            return nil
        }
        return step(towards: across, rightToLeft: rightToLeft)
    }

    /// How far the row moves for a finger `across` points from its start: with the finger, at most one page. Where
    /// there is no page to go to, the shelf gives less and less.
    static func followed(across: CGFloat, pageWidth: CGFloat, hasPage: Bool) -> CGFloat {
        guard pageWidth > 0 else {
            return 0
        }
        if hasPage {
            return max(-pageWidth, min(pageWidth, across))
        }
        let given = (1 - 1 / (abs(across) * resistance / pageWidth + 1)) * pageWidth
        return across < 0 ? -given : given
    }

    /// Whether a tap at `now` is a tap of its own and not the end of the drag last seen at `lastDragAt`.
    static func allowsTap(lastDragAt: Date, now: Date) -> Bool {
        now.timeIntervalSince(lastDragAt) >= tapPause
    }
}

/// The accessibility actions of a bag tile on the shelf (M14-T6, ADR 0074 c), for VoiceOver and Voice Control. A tap
/// opens the bag; the small menu of M2-T123 is gone, and "Set as primary" stays reachable here and on the bag screen
/// (M2-T178).
enum HomeBagTileAction: Hashable, CaseIterable {
    /// "Open bag": what a tap does.
    case open
    /// "Set as primary": the bag moves to the first place and is the one Add Brew uses.
    case makePrimary
    /// One place earlier.
    case moveUp
    /// One place later.
    case moveDown

    /// The actions of the bag at `place`, in the order they are read: always "Open bag"; "Set as primary" unless the
    /// bag is the primary (first) one; the moves where there is a bag to move past.
    static func actions(for place: ShelfOrder.Place) -> [HomeBagTileAction] {
        var actions: [HomeBagTileAction] = [.open]
        if !place.isFirst {
            actions.append(.makePrimary)
        }
        if place.canMoveUp {
            actions.append(.moveUp)
        }
        if place.canMoveDown {
            actions.append(.moveDown)
        }
        return actions
    }

    var title: LocalizedStringKey {
        switch self {
        case .open: L10n.homeBagOpen
        case .makePrimary: L10n.homeBagMakeDefault
        case .moveUp: L10n.homeBagMoveUp
        case .moveDown: L10n.homeBagMoveDown
        }
    }

    var systemImage: String {
        switch self {
        case .open: "bag"
        case .makePrimary: "arrow.backward.to.line"
        case .moveUp: "arrow.backward"
        case .moveDown: "arrow.forward"
        }
    }
}
