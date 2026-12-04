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
struct HomePageSlide: Equatable, Sendable {
    /// The page the row is moved to.
    private(set) var offsetPage: Int
    /// The page asked for last: the one that can be touched and read.
    private(set) var targetPage: Int
    /// The pages whose tiles are built and visible.
    private(set) var builtPages: ClosedRange<Int>
    /// Counts the changes; a step of an earlier change does nothing.
    private(set) var generation = 0

    init(page: Int) {
        offsetPage = page
        targetPage = page
        builtPages = page...page
    }

    /// A change is under way: the row has still to move, or the pages that left are still built.
    var isSliding: Bool { offsetPage != targetPage || builtPages != targetPage...targetPage }

    /// Step 1 of a change to `page`; the page already asked for changes nothing.
    mutating func prepare(to page: Int) {
        guard page != targetPage else {
            return
        }
        targetPage = page
        builtPages = min(builtPages.lowerBound, page)...max(builtPages.upperBound, page)
        generation += 1
    }

    /// Step 2: the row moves to the page asked for.
    mutating func start(generation: Int) {
        guard generation == self.generation else {
            return
        }
        offsetPage = targetPage
    }

    /// Step 3: the slide is over; only the shown page stays. Nothing before the row has moved.
    mutating func settle(generation: Int) {
        guard generation == self.generation, offsetPage == targetPage else {
            return
        }
        builtPages = targetPage...targetPage
    }

    /// A change without a slide (Reduce Motion, or the view comes onto the screen): at rest on `page` at once.
    mutating func jump(to page: Int) {
        offsetPage = page
        targetPage = page
        builtPages = page...page
        generation += 1
    }

    /// Whether the tile at `index` of the whole row is built, with `perPage` tiles on a page.
    func isBuilt(index: Int, perPage: Int) -> Bool {
        builtPages.contains(index / max(1, perPage))
    }
}
