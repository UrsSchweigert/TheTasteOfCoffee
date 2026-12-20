import SwiftUI
import XCTest
@testable import Cupmark

/// The rules of the shelf's swipe and tap menu (M2-T123, ADR 0041).
final class HomeShelfGesturesTests: XCTestCase {
    /// A page 360 points wide: a slow drag turns it from 108 points on.
    private func step(_ across: CGFloat, speed: CGFloat = 0, rightToLeft: Bool = false) -> HomeShelfSwipe.Step? {
        HomeShelfSwipe.step(across: across, speed: speed, pageWidth: 360, rightToLeft: rightToLeft)
    }

    func testALongDragTurnsThePageTowardsTheLeadingSide() {
        XCTAssertEqual(step(-108), .next)
        XCTAssertEqual(step(-300), .next)
        XCTAssertEqual(step(108), .previous)
        XCTAssertEqual(step(300), .previous)
    }

    func testRightToLeftMirrorsTheDirection() {
        XCTAssertEqual(step(-200, rightToLeft: true), .previous)
        XCTAssertEqual(step(200, rightToLeft: true), .next)
    }

    func testAShortSlowDragSpringsBack() {
        XCTAssertNil(step(0))
        XCTAssertNil(step(-107))
        XCTAssertNil(step(40, speed: HomeShelfSwipe.flickSpeed - 1))
        XCTAssertNil(HomeShelfSwipe.step(across: -200, speed: 0, pageWidth: 0, rightToLeft: false), "a width not yet known")
    }

    func testAShortQuickFlickTurnsThePage() {
        XCTAssertEqual(step(-25, speed: -HomeShelfSwipe.flickSpeed), .next)
        XCTAssertEqual(step(25, speed: 900), .previous)
        XCTAssertNil(step(-(HomeShelfSwipe.minimumDragDistance - 1), speed: -900), "a twitch is not a flick")
    }

    func testAFingerThatLeavesOnItsWayBackSpringsBack() {
        XCTAssertNil(step(-200, speed: HomeShelfSwipe.flickSpeed))
        XCTAssertNil(step(200, speed: -900))
        XCTAssertEqual(step(-200, speed: 100), .next, "a slow wobble back does not undo a long drag")
    }

    func testOnlyAClearlyHorizontalDragIsTheShelfs() {
        XCTAssertTrue(HomeShelfSwipe.isHorizontal(CGSize(width: -12, height: 0)))
        XCTAssertTrue(HomeShelfSwipe.isHorizontal(CGSize(width: -15, height: 10)), "at the limit of 1.5 to 1")
        XCTAssertFalse(HomeShelfSwipe.isHorizontal(CGSize(width: 0, height: -20)), "the list's scroll")
        XCTAssertFalse(HomeShelfSwipe.isHorizontal(CGSize(width: -10, height: 10)), "a diagonal is the list's")
        XCTAssertFalse(HomeShelfSwipe.isHorizontal(.zero))
    }

    /// M2-T170: the iOS 18 pan begins only when clearly sideways, judged on speed and way together.
    func testThePanBeginsOnlyWhenClearlySideways() {
        XCTAssertTrue(HomeShelfSwipe.panBegins(velocity: CGPoint(x: -600, y: 100), moved: CGPoint(x: -12, y: 2)))
        XCTAssertFalse(HomeShelfSwipe.panBegins(velocity: CGPoint(x: 40, y: -1_500), moved: CGPoint(x: 2, y: -18)), "a quick vertical flick is the list's")
        XCTAssertFalse(HomeShelfSwipe.panBegins(velocity: CGPoint(x: 300, y: 300), moved: CGPoint(x: 10, y: 10)), "a diagonal is the list's")
        XCTAssertFalse(HomeShelfSwipe.panBegins(velocity: .zero, moved: .zero))
    }

    /// M2-T170: once the pan began, a jittery or slightly diagonal first move does not hand the drag to the list,
    /// which can no longer scroll: the whole drag is the shelf's.
    func testADragThePanBeganStaysTheShelfsAfterADiagonalFirstMove() {
        let clock = ShelfDragClock()
        let start = CGPoint(x: 100, y: 300)
        clock.begin(at: start)
        XCTAssertEqual(clock.isHorizontal, true)
        XCTAssertFalse(HomeShelfSwipe.isHorizontal(CGSize(width: -4, height: 6)), "the first move alone reads as the list's")
        XCTAssertTrue(clock.moved(CGSize(width: -4, height: 6), start: start), "the shelf follows anyway")
        XCTAssertTrue(clock.moved(CGSize(width: -80, height: 10), start: start))
        XCTAssertFalse(clock.allowsTap, "the end of a swipe is no tap")
    }

    /// The SwiftUI drag of iOS 17 has no pan to decide: its first move decides once per drag, and a new drag decides again.
    func testADragNoPanDecidedTakesItsDirectionFromTheFirstMove() {
        let clock = ShelfDragClock()
        let first = CGPoint(x: 100, y: 300)
        XCTAssertFalse(clock.moved(CGSize(width: 2, height: -20), start: first), "a vertical drag is the list's")
        XCTAssertFalse(clock.moved(CGSize(width: -120, height: -22), start: first), "decided once for the drag")
        let second = CGPoint(x: 120, y: 280)
        XCTAssertTrue(clock.moved(CGSize(width: -20, height: 3), start: second), "another drag decides again")
    }

    func testTheRowFollowsTheFingerAtMostOnePage() {
        XCTAssertEqual(HomeShelfSwipe.followed(across: -50, pageWidth: 360, hasPage: true), -50)
        XCTAssertEqual(HomeShelfSwipe.followed(across: 120, pageWidth: 360, hasPage: true), 120)
        XCTAssertEqual(HomeShelfSwipe.followed(across: -500, pageWidth: 360, hasPage: true), -360)
        XCTAssertEqual(HomeShelfSwipe.followed(across: 80, pageWidth: 0, hasPage: true), 0)
    }

    func testBeyondTheEndsTheShelfGivesLessAndLess() {
        let small = HomeShelfSwipe.followed(across: 50, pageWidth: 360, hasPage: false)
        let large = HomeShelfSwipe.followed(across: 200, pageWidth: 360, hasPage: false)
        XCTAssertGreaterThan(small, 0)
        XCTAssertLessThan(small, 50)
        XCTAssertGreaterThan(large, small)
        XCTAssertLessThan(large, 100)
        XCTAssertEqual(HomeShelfSwipe.followed(across: -200, pageWidth: 360, hasPage: false), -large, accuracy: 0.001)
    }

    // MARK: - The row under a finger (M2-T143)

    func testADragBuildsTheNeighbouringPagesAndMovesNothingByItself() {
        var slide = HomePageSlide(page: 1)
        slide.drag(to: -40, pageCount: 4)
        XCTAssertTrue(slide.isDragging)
        XCTAssertEqual(slide.builtPages, 0...2)
        XCTAssertEqual(slide.dragOffset, -40)
        XCTAssertEqual(slide.offsetPage, 1)
        XCTAssertEqual(slide.targetPage, 1, "the shown page is still the one that is touched and read")
        XCTAssertFalse(slide.isSliding)
        let generation = slide.generation
        slide.drag(to: -60, pageCount: 4)
        XCTAssertEqual(slide.generation, generation, "the same drag")
        slide.settle(generation: generation)
        XCTAssertEqual(slide.builtPages, 0...2, "nothing is taken away under a finger")
    }

    func testAtTheEndsOnlyExistingPagesAreBuilt() {
        var first = HomePageSlide(page: 0)
        first.drag(to: 30, pageCount: 3)
        XCTAssertEqual(first.builtPages, 0...1)
        var only = HomePageSlide(page: 0)
        only.drag(to: -30, pageCount: 1)
        XCTAssertEqual(only.builtPages, 0...0)
    }

    func testAReleaseTurnsThePageFromWhereTheFingerLeftIt() {
        var slide = HomePageSlide(page: 0)
        slide.drag(to: -150, pageCount: 3)
        slide.release(to: 1)
        XCTAssertTrue(slide.isSliding)
        XCTAssertEqual(slide.dragOffset, -150, "the row waits where it was left")
        XCTAssertEqual(slide.targetPage, 1)
        let generation = slide.generation
        slide.prepare(to: 1)
        XCTAssertEqual(slide.generation, generation, "the model's own change to the same page changes nothing")
        slide.start(generation: generation)
        XCTAssertEqual(slide.offsetPage, 1)
        XCTAssertEqual(slide.dragOffset, 0)
        slide.settle(generation: generation)
        XCTAssertEqual(slide.builtPages, 1...1)
        XCTAssertFalse(slide.isSliding)
    }

    func testASpringBackEndsOnTheSamePage() {
        var slide = HomePageSlide(page: 0)
        slide.drag(to: -30, pageCount: 2)
        slide.release(to: 0)
        XCTAssertTrue(slide.isSliding)
        slide.start(generation: slide.generation)
        XCTAssertEqual(slide.dragOffset, 0)
        XCTAssertEqual(slide.offsetPage, 0)
        slide.settle(generation: slide.generation)
        XCTAssertEqual(slide.builtPages, 0...0)
        XCTAssertFalse(slide.isSliding)
    }

    func testAJumpAndAReleaseWithoutADrag() {
        var slide = HomePageSlide(page: 0)
        slide.release(to: 2)
        XCTAssertEqual(slide, HomePageSlide(page: 0), "Reduce Motion never drags, so a release does nothing")
        slide.drag(to: -90, pageCount: 3)
        slide.jump(to: 2)
        XCTAssertEqual(slide.dragOffset, 0)
        XCTAssertFalse(slide.isDragging)
        XCTAssertEqual(slide.builtPages, 2...2)
    }

    func testTheReleaseIsQuickAndStillWithReduceMotion() {
        let release = HomeShelfRelease(way: -300, speed: -500, pageWidth: 300)
        XCTAssertNil(HomeCarouselMotion.release(release, reduceMotion: true))
        XCTAssertNotNil(HomeCarouselMotion.release(release, reduceMotion: false))
        XCTAssertLessThan(HomeShelfRelease.longestDuration, HomeCarouselMotion.slideDuration)
    }

    func testATapRightAfterADragIsIgnored() {
        let drag = Date(timeIntervalSinceReferenceDate: 1_000)
        XCTAssertFalse(HomeShelfSwipe.allowsTap(lastDragAt: drag, now: drag))
        XCTAssertFalse(HomeShelfSwipe.allowsTap(lastDragAt: drag, now: drag.addingTimeInterval(HomeShelfSwipe.tapPause - 0.05)))
        XCTAssertTrue(HomeShelfSwipe.allowsTap(lastDragAt: drag, now: drag.addingTimeInterval(HomeShelfSwipe.tapPause + 0.05)))
        XCTAssertTrue(HomeShelfSwipe.allowsTap(lastDragAt: .distantPast, now: drag))
    }

    // MARK: - The accessibility actions of a bag tile (M14-T6)

    func testEveryBagOffersOpenAndOnlyTheOthersSetAsPrimary() {
        let ids = [UUID(), UUID(), UUID()]
        // The primary (first) bag: open and move down; no "Set as primary", nothing to move up past.
        XCTAssertEqual(HomeBagTileAction.actions(for: ShelfOrder.place(of: ids[0], in: ids)), [.open, .moveDown])
        // A bag in the middle: everything.
        XCTAssertEqual(HomeBagTileAction.actions(for: ShelfOrder.place(of: ids[1], in: ids)), [.open, .makePrimary, .moveUp, .moveDown])
        // The last bag: no move down.
        XCTAssertEqual(HomeBagTileAction.actions(for: ShelfOrder.place(of: ids[2], in: ids)), [.open, .makePrimary, .moveUp])
        // The only bag: just open.
        XCTAssertEqual(HomeBagTileAction.actions(for: ShelfOrder.place(of: ids[0], in: [ids[0]])), [.open])
    }

    func testEveryActionHasItsOwnTitleAndTheMenuWordIsGone() throws {
        XCTAssertEqual(HomeBagTileAction.allCases.count, 4)
        XCTAssertEqual(HomeBagTileAction.open.title, L10n.homeBagOpen)
        XCTAssertEqual(HomeBagTileAction.makePrimary.title, L10n.homeBagMakeDefault)
        XCTAssertEqual(HomeBagTileAction.moveUp.title, L10n.homeBagMoveUp)
        XCTAssertEqual(HomeBagTileAction.moveDown.title, L10n.homeBagMoveDown)
        // "More" / "Details" of the tile menu is no longer a string of the app (ADR 0074 c).
        for language in ["en", "de"] {
            let path = try XCTUnwrap(Bundle(for: AccountStore.self).path(forResource: language, ofType: "lproj"))
            let bundle = try XCTUnwrap(Bundle(path: path))
            XCTAssertEqual(bundle.localizedString(forKey: "home.bag_tile.more", value: "missing", table: nil), "missing", language)
            XCTAssertNotEqual(bundle.localizedString(forKey: "home.bag_tile.open", value: "missing", table: nil), "missing", language)
            let hint = bundle.localizedString(forKey: "home.bag_tile.hint", value: "missing", table: nil)
            XCTAssertFalse(hint.contains("menu") || hint.contains("Menü"), "\(language): \(hint)")
        }
    }

    /// The accessibility action of a bag tile (M14-T6) goes through the same store path as the bag screen's button.
    @MainActor
    func testTheSetAsPrimaryActionWritesTheOrderThroughTheShelfModel() throws {
        let store = try AccountStore.inMemory()
        let first = try StoreFixtures.syncedShelfEntry(in: store)
        let bean = try XCTUnwrap(first.bean)
        var second = StoredShelfEntry(try StoreFixtures.shelfEntryInput(), serverID: "01JD00000000000000000SHEF2")
        try store.addShelfEntry(&second, bean: bean, syncState: .synced)
        let shelf = ShelfModel(store: store)
        shelf.reload()
        let before = shelf.sceneRows.map(\.id)
        XCTAssertEqual(before.count, 2)
        let last = try XCTUnwrap(before.last)
        XCTAssertTrue(HomeBagTileAction.actions(for: ShelfOrder.place(of: last, in: before)).contains(.makePrimary))

        let spy = HapticsSpy()
        let carousel = HomeCarouselModel(bagIDs: before, haptics: spy)
        let moved = carousel.makePrimary(last) { id in shelf.makeDefault(id) == .moved }
        XCTAssertTrue(moved)
        shelf.reload()
        carousel.update(bagIDs: shelf.sceneRows.map(\.id))
        XCTAssertEqual(shelf.sceneRows.first?.id, last, "the bag is the primary one")
        XCTAssertEqual(carousel.brewTargetBagID, last, "Add Brew is for it")
        XCTAssertEqual(spy.played, [.bagMadePrimary])
        XCTAssertFalse(HomeBagTileAction.actions(for: ShelfOrder.place(of: last, in: shelf.sceneRows.map(\.id))).contains(.makePrimary))
    }

    // MARK: - The finish after a finger let go (M2-T158)

    func testTheFinishTakesOverTheFingersSpeed() {
        // 200 points left to the left, the finger going left at 800 points per second: 4 ways per second.
        let left = HomeShelfRelease(way: -200, speed: -800, pageWidth: 300)
        XCTAssertEqual(left.initialVelocity, 4, accuracy: 0.001)
        let right = HomeShelfRelease(way: 200, speed: 800, pageWidth: 300)
        XCTAssertEqual(right, left)
        // A finger that rested, or that left going away from where the row ends, hands over nothing.
        XCTAssertEqual(HomeShelfRelease(way: -200, speed: 0, pageWidth: 300).initialVelocity, 0)
        XCTAssertEqual(HomeShelfRelease(way: -200, speed: 800, pageWidth: 300).initialVelocity, 0)
        XCTAssertEqual(HomeShelfRelease(way: 0, speed: 800, pageWidth: 300).initialVelocity, 0)
    }

    func testTheFinishIsShortAndShorterWithLessWayLeft() {
        let page = HomeShelfRelease(way: -300, speed: 0, pageWidth: 300)
        let half = HomeShelfRelease(way: -150, speed: 0, pageWidth: 300)
        let little = HomeShelfRelease(way: 20, speed: 0, pageWidth: 300)
        XCTAssertEqual(page.duration, HomeShelfRelease.longestDuration, accuracy: 0.001)
        XCTAssertLessThan(half.duration, page.duration)
        XCTAssertLessThan(little.duration, half.duration)
        XCTAssertGreaterThanOrEqual(little.duration, HomeShelfRelease.shortestDuration)
        // Never longer, however far, and with no width known.
        XCTAssertEqual(HomeShelfRelease(way: 900, speed: 0, pageWidth: 300).duration, HomeShelfRelease.longestDuration, accuracy: 0.001)
        XCTAssertEqual(HomeShelfRelease(way: 90, speed: 0, pageWidth: 0).duration, HomeShelfRelease.longestDuration, accuracy: 0.001)
    }

    /// The spring never runs past its end, however fast the finger was, and has no long tail.
    func testTheFinishNeverOvershootsAndHasNoLongTail() {
        for way: CGFloat in [4, 40, 150, 300] {
            for speed: CGFloat in [0, 300, 1500, 20000] {
                let release = HomeShelfRelease(way: way, speed: speed, pageWidth: 300)
                let spring = Spring(duration: release.duration, bounce: 0)
                for millisecond in 0...600 {
                    let share = spring.value(target: 1.0, initialVelocity: release.initialVelocity, time: Double(millisecond) / 1000)
                    XCTAssertLessThanOrEqual(share, 1.0005, "\(way) points at \(speed) runs past at \(millisecond) ms")
                }
                let late = spring.value(target: 1.0, initialVelocity: release.initialVelocity, time: release.duration * 1.1)
                XCTAssertGreaterThan(late, 0.99, "\(way) points at \(speed) is still under way")
            }
        }
    }

    func testTheWayToAPageIsFromWhereTheFingerLeftTheRow() {
        var slide = HomePageSlide(page: 1)
        slide.drag(to: -80, pageCount: 3)
        XCTAssertEqual(slide.way(to: 2, pageStride: 300, rightToLeft: false), -220)
        XCTAssertEqual(slide.way(to: 1, pageStride: 300, rightToLeft: false), 80)
        // Right to left the next page stands on the other side.
        var mirrored = HomePageSlide(page: 1)
        mirrored.drag(to: 80, pageCount: 3)
        XCTAssertEqual(mirrored.way(to: 2, pageStride: 300, rightToLeft: true), 220)
        // Released and started at once: nothing is left to move, only the other pages to take away.
        slide.release(to: 2)
        XCTAssertTrue(slide.hasToMove)
        slide.start(generation: slide.generation)
        XCTAssertFalse(slide.hasToMove)
        XCTAssertTrue(slide.isSliding)
        slide.settle(generation: slide.generation)
        XCTAssertFalse(slide.isSliding)
    }
}
