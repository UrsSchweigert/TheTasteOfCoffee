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
        XCTAssertNil(HomeCarouselMotion.release(reduceMotion: true))
        XCTAssertNotNil(HomeCarouselMotion.release(reduceMotion: false))
        XCTAssertLessThan(HomeCarouselMotion.releaseDuration, HomeCarouselMotion.slideDuration)
    }

    func testATapRightAfterADragIsIgnored() {
        let drag = Date(timeIntervalSinceReferenceDate: 1_000)
        XCTAssertFalse(HomeShelfSwipe.allowsTap(lastDragAt: drag, now: drag))
        XCTAssertFalse(HomeShelfSwipe.allowsTap(lastDragAt: drag, now: drag.addingTimeInterval(HomeShelfSwipe.tapPause - 0.05)))
        XCTAssertTrue(HomeShelfSwipe.allowsTap(lastDragAt: drag, now: drag.addingTimeInterval(HomeShelfSwipe.tapPause + 0.05)))
        XCTAssertTrue(HomeShelfSwipe.allowsTap(lastDragAt: .distantPast, now: drag))
    }

    func testThePrimaryBagsMenuHasOnlyMore() {
        XCTAssertEqual(HomeBagMenuItem.items(isPrimary: true), [.more])
        XCTAssertEqual(HomeBagMenuItem.items(isPrimary: false), [.makePrimary, .more])
        XCTAssertEqual(Set(HomeBagMenuItem.allCases.map(\.identifier)).count, HomeBagMenuItem.allCases.count)
    }
}
