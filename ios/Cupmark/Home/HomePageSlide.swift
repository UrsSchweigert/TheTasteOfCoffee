import Foundation
import SwiftUI

/// The motion of a page change of the shelf carousel (M2-T131), in one place so the Reduce Motion rule is tested.
/// The row of tiles slides by one scene width: the leaving page goes out on one side, the arriving page comes in from
/// the other. With Reduce Motion there is no slide and no fade: the page changes at once.
enum HomeCarouselMotion {
    /// How long the slide takes.
    static let slideDuration: TimeInterval = 0.35
    /// The pause between building the arriving page's tiles and moving the row, so they are on screen (beside the
    /// scene, clipped away) before it moves: a view inserted in the same update as the move appears at its end place.
    static let buildPause: Duration = .milliseconds(20)
    /// After the move starts, how long until the pages that left are taken away: the slide and a small margin.
    static let settlePause: Duration = .milliseconds(Int(slideDuration * 1000) + 50)

    /// How long after "Set as primary" VoiceOver's focus moves to the bag: the slide is over and the pages
    /// that left are gone (M2-T153).
    static let focusPause: Duration = settlePause + buildPause + .milliseconds(100)

    /// The slide of the row: calm, eased at both ends; none with Reduce Motion.
    static func slide(reduceMotion: Bool) -> Animation? {
        reduceMotion ? nil : .easeInOut(duration: slideDuration)
    }

    /// The row from where the finger left it to its page, turned or sprung back: it carries on at the finger's speed
    /// and slows down, without an overshoot (M2-T158, `HomeShelfRelease`); none with Reduce Motion.
    static func release(_ release: HomeShelfRelease, reduceMotion: Bool) -> Animation? {
        reduceMotion ? nil : .interpolatingSpring(duration: release.duration, bounce: 0, initialVelocity: release.initialVelocity)
    }
}

/// How the rest of the way goes after a finger let go (M2-T158): a spring without bounce that takes over the finger's
/// speed, shorter the less way is left. Pure, so it is tested without a view.
struct HomeShelfRelease: Equatable, Sendable {
    /// For a way of next to nothing.
    static let shortestDuration: TimeInterval = 0.14
    /// For a way of a whole page; an arrow's slide takes longer (`HomeCarouselMotion.slideDuration`).
    static let longestDuration: TimeInterval = 0.24

    /// The spring's duration.
    let duration: TimeInterval
    /// The speed at the start, in shares of the way left per second, as `Animation.interpolatingSpring` takes it.
    let initialVelocity: Double

    /// - Parameters:
    ///   - way: from where the finger left the row to where it ends, in points; to the right is positive.
    ///   - speed: the finger's speed as it lifted, in points per second; to the right is positive.
    ///   - pageWidth: one page's way.
    init(way: CGFloat, speed: CGFloat, pageWidth: CGFloat) {
        let share = pageWidth > 0 ? min(1, Double(abs(way) / pageWidth)) : 1
        let duration = Self.shortestDuration + (Self.longestDuration - Self.shortestDuration) * share
        let towards = way != 0 ? Double(speed / way) : 0
        self.duration = duration
        // A finger that left going the other way hands over no speed. A spring without bounce that starts faster than
        // 2 pi / duration of its way per second runs past its end, where a page may not be built.
        initialVelocity = min(max(towards, 0), 2 * Double.pi / duration)
    }
}

/// Which pages of the shelf carousel are built and where the row stands, during a page change and at rest (M2-T131).
/// Pure, so it is tested without a view.
///
/// At rest only the shown page is built: the tiles of the other pages are not there, so they cannot be seen, touched or
/// read (M2-T107). A page change has three steps:
/// 1. `prepare(to:)`: every page from the ones built now to the new one is built; the row has not moved.
/// 2. `start(generation:)`: the row moves to the new page (animated), so the old and the new tiles move together.
/// 3. `settle(generation:)`: after the slide only the new page stays.
/// A second change before the end keeps every page that may still be on screen and cancels the earlier steps by the
/// generation.
///
/// A finger on the shelf (M2-T143): `drag(to:pageCount:)` builds the neighbouring pages and moves the row with the
/// finger; `release(to:)` names the page the row ends on, and steps 2 and 3 take it there from where the finger left it.
/// Step 2 follows the release at once (M2-T158): the pages are already built, so there is nothing to wait for.
struct HomePageSlide: Equatable, Sendable {
    /// The page the row is moved to.
    private(set) var offsetPage: Int
    /// The page asked for last: the one that can be touched and read.
    private(set) var targetPage: Int
    /// The pages whose tiles are built and visible.
    private(set) var builtPages: ClosedRange<Int>
    /// Counts the changes; a step of an earlier change does nothing.
    private(set) var generation = 0
    /// How far the finger has the row away from `offsetPage`, in points.
    private(set) var dragOffset: CGFloat = 0
    /// A finger has the row: nothing moves or settles by itself.
    private(set) var isDragging = false

    init(page: Int) {
        offsetPage = page
        targetPage = page
        builtPages = page...page
    }

    /// The row has not been moved to the page asked for yet.
    var hasToMove: Bool {
        offsetPage != targetPage || dragOffset != 0
    }

    /// From where the row is to where `page` has it, in points, to the right positive: pages stand `pageStride` apart.
    func way(to page: Int, pageStride: CGFloat, rightToLeft: Bool) -> CGFloat {
        let direction: CGFloat = rightToLeft ? 1 : -1
        return direction * CGFloat(page - offsetPage) * pageStride - dragOffset
    }

    /// A change is under way: the row has still to move, or the pages that left are still built.
    var isSliding: Bool {
        !isDragging && (hasToMove || builtPages != targetPage...targetPage)
    }

    /// The finger has the row `offset` points from the page asked for. The first call builds the pages beside it and
    /// ends any change under way.
    mutating func drag(to offset: CGFloat, pageCount: Int) {
        if !isDragging {
            isDragging = true
            offsetPage = targetPage
            let first = max(0, targetPage - 1)
            let last = max(targetPage, min(pageCount - 1, targetPage + 1))
            builtPages = min(builtPages.lowerBound, first)...max(builtPages.upperBound, last)
            generation += 1
        }
        dragOffset = offset
    }

    /// The finger let go (or the touch was taken away): the row goes to `page` from where it is.
    mutating func release(to page: Int) {
        guard isDragging else {
            return
        }
        isDragging = false
        targetPage = page
        builtPages = min(builtPages.lowerBound, page)...max(builtPages.upperBound, page)
        generation += 1
    }

    /// Step 1 of a change to `page`; the page already asked for changes nothing.
    mutating func prepare(to page: Int) {
        guard page != targetPage else {
            return
        }
        targetPage = page
        builtPages = min(builtPages.lowerBound, page)...max(builtPages.upperBound, page)
        // A change from elsewhere takes the row away from a finger.
        isDragging = false
        generation += 1
    }

    /// Step 2: the row moves to the page asked for.
    mutating func start(generation: Int) {
        guard generation == self.generation else {
            return
        }
        offsetPage = targetPage
        dragOffset = 0
    }

    /// Step 3: the slide is over; only the shown page stays. Nothing before the row has moved.
    mutating func settle(generation: Int) {
        guard generation == self.generation, !isDragging, offsetPage == targetPage, dragOffset == 0 else {
            return
        }
        builtPages = targetPage...targetPage
    }

    /// A change without a slide (Reduce Motion, or the view comes onto the screen): at rest on `page` at once.
    mutating func jump(to page: Int) {
        offsetPage = page
        targetPage = page
        builtPages = page...page
        dragOffset = 0
        isDragging = false
        generation += 1
    }

    /// Whether the tile at `index` of the whole row is built, with `perPage` tiles on a page.
    func isBuilt(index: Int, perPage: Int) -> Bool {
        builtPages.contains(index / max(1, perPage))
    }
}
