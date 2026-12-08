import CoreGraphics
import XCTest
@testable import Cupmark

/// A camera that answers what the test says.
@MainActor
private final class FakeHomeCamera: LabelPhotoCameraEnvironment {
    var answer: LabelPhotoCameraAvailability

    init(_ answer: LabelPhotoCameraAvailability = .available) {
        self.answer = answer
    }

    func availability() -> LabelPhotoCameraAvailability {
        answer
    }
}

/// The carousel of the title screen (M2-T55): tiles, selection, arrows, page dots, and the bag
/// that "Add Brew" is for. Pure state, no view.
@MainActor
final class HomeCarouselModelTests: XCTestCase {
    private let first = UUID()
    private let second = UUID()
    private let third = UUID()

    func testTheScanTileIsFirstAndAloneWithoutBags() {
        let model = HomeCarouselModel()
        XCTAssertEqual(model.items, [.scan])
        XCTAssertEqual(model.selection, .scan)
        XCTAssertFalse(model.isPaged, "no arrows and no dots for one tile")
        XCTAssertTrue(model.dots.isEmpty)
        XCTAssertFalse(model.canGoPrevious)
        XCTAssertFalse(model.canGoNext)
        XCTAssertNil(model.brewTargetBagID, "Add Brew needs a bag")
    }

    func testTheBagsFollowTheScanTileInShelfOrder() {
        let model = HomeCarouselModel(bagIDs: [first, second])
        XCTAssertEqual(model.items, [.scan, .bag(first), .bag(second)])
        XCTAssertEqual(model.count, 3)
        XCTAssertTrue(model.isPaged)
    }

    func testTheArrowsMoveOneTileAndStopAtTheEnds() {
        let model = HomeCarouselModel(bagIDs: [first, second])
        model.goPrevious()
        XCTAssertEqual(model.selection, .scan, "no tile before the scan tile")
        model.goNext()
        XCTAssertEqual(model.selection, .bag(first))
        XCTAssertTrue(model.canGoPrevious)
        XCTAssertTrue(model.canGoNext)
        model.goNext()
        model.goNext()
        XCTAssertEqual(model.selection, .bag(second), "stops at the last tile")
        XCTAssertFalse(model.canGoNext)
        model.goPrevious()
        XCTAssertEqual(model.selection, .bag(first))
    }

    func testEveryTileCanBeSelectedInTurnIncludingTheLastOnes() {
        let model = HomeCarouselModel(bagIDs: [first, second, third])
        var seen: [HomeCarouselItem] = []
        for _ in 0..<model.count {
            seen.append(model.selection ?? .scan)
            model.goNext()
        }
        XCTAssertEqual(seen, model.items)
        XCTAssertEqual(model.brewTargetBagID, third, "Add Brew follows the last tile")
        XCTAssertEqual(model.dots.last?.index, 3)
    }

    func testSelectingAnIndexOutsideTheTilesChangesNothing() {
        let model = HomeCarouselModel(bagIDs: [first])
        model.select(index: 5)
        model.select(index: -1)
        XCTAssertEqual(model.selection, .scan)
        model.select(index: 1)
        XCTAssertEqual(model.selectedIndex, 1)
    }

    func testAddBrewIsForTheSelectedBagElseTheNewest() {
        let model = HomeCarouselModel(bagIDs: [first, second])
        XCTAssertEqual(model.brewTargetBagID, first, "the scan tile is selected: the newest bag")
        model.select(index: 2)
        XCTAssertEqual(model.brewTargetBagID, second)
    }

    func testUpdateKeepsASelectionThatIsStillThereAndMovesToAValidTileOtherwise() {
        let model = HomeCarouselModel(bagIDs: [first, second])
        model.select(index: 2)
        model.update(bagIDs: [third, first, second])
        XCTAssertEqual(model.selection, .bag(second), "the selection follows its bag, not its index")
        XCTAssertEqual(model.selectedIndex, 3)
        model.update(bagIDs: [third])
        XCTAssertEqual(model.selection, .bag(third), "the selected bag is gone: the bag at its place (M2-T68)")
        model.update(bagIDs: [])
        XCTAssertEqual(model.selection, .scan, "no bag is left")
    }

    func testOnlyAChangeOfOrderCountsAsAReorder() {
        let model = HomeCarouselModel(bagIDs: [first, second])
        XCTAssertEqual(model.reorderCount, 0)
        model.update(bagIDs: [first, second])
        XCTAssertEqual(model.reorderCount, 0, "nothing changed")
        model.update(bagIDs: [second, first])
        XCTAssertEqual(model.reorderCount, 1, "the same bags in another order")
        model.update(bagIDs: [second, first, third])
        XCTAssertEqual(model.reorderCount, 1, "a bag added is not a reorder")
        model.update(bagIDs: [third])
        XCTAssertEqual(model.reorderCount, 1, "bags removed are not a reorder")
        XCTAssertTrue(HomeCarouselModel.isReorder(from: [.scan, .bag(first), .bag(second)], to: [.scan, .bag(second), .bag(first)]))
        XCTAssertFalse(HomeCarouselModel.isReorder(from: [.scan], to: [.scan, .bag(first)]))
    }

    // MARK: - "Set as primary" goes to the first page (M2-T153)

    /// A carousel of five bags in pages of three, on its second page, with `write` doing what the store's
    /// save does: the scene is updated with the new order before the write returns.
    private func pagedCarousel(_ ids: [UUID], page: Int) -> HomeCarouselModel {
        let model = HomeCarouselModel(bagIDs: ids)
        model.tilesPerPage = 3
        model.select(page: page)
        return model
    }

    private func moveToFront(_ id: UUID, of ids: [UUID]) -> [UUID] {
        [id] + ids.filter { $0 != id }
    }

    func testSetAsPrimaryFromALaterPageGoesToTheFirstPageWithoutAReorderOnTopOfTheSlide() {
        let ids = (0..<5).map { _ in UUID() }
        // Every bag of the second page: its first tile (the one the selection holds) and the others.
        for index in 2..<5 {
            let model = pagedCarousel(ids, page: 1)
            let moved = model.makePrimary(ids[index]) { id in
                model.update(bagIDs: moveToFront(id, of: ids))
                return true
            }
            XCTAssertTrue(moved)
            XCTAssertEqual(model.selectedPage, 0, "bag \(index): the first page is shown")
            XCTAssertEqual(model.items[1], .bag(ids[index]), "the bag stands first, on that page")
            XCTAssertEqual(model.brewTargetBagID, ids[index], "Add Brew is for the primary bag")
            XCTAssertEqual(model.reorderCount, 0, "the page slides; the tiles do not move on their own as well")
            // A later change of order animates again.
            model.update(bagIDs: ids)
            XCTAssertEqual(model.reorderCount, 1)
        }
    }

    func testSetAsPrimaryReachesTheFirstPageAlsoWhenTheSceneIsUpdatedAfterTheWrite() {
        let ids = (0..<5).map { _ in UUID() }
        let model = pagedCarousel(ids, page: 1)
        XCTAssertTrue(model.makePrimary(ids[4]) { _ in true })
        model.update(bagIDs: moveToFront(ids[4], of: ids))
        XCTAssertEqual(model.selectedPage, 0)
        XCTAssertEqual(model.brewTargetBagID, ids[4])
        XCTAssertEqual(model.reorderCount, 0)
    }

    func testSetAsPrimaryOnTheFirstPageKeepsThePageAndSlidesTheBags() {
        let ids = (0..<5).map { _ in UUID() }
        let model = pagedCarousel(ids, page: 0)
        XCTAssertTrue(model.makePrimary(ids[1]) { id in
            model.update(bagIDs: moveToFront(id, of: ids))
            return true
        })
        XCTAssertEqual(model.selectedPage, 0)
        XCTAssertEqual(model.reorderCount, 1, "the bags slide to their places (M2-T87)")
    }

    func testAFailedSetAsPrimaryKeepsThePageAndLaterReordersAnimate() {
        let ids = (0..<5).map { _ in UUID() }
        let model = pagedCarousel(ids, page: 1)
        XCTAssertFalse(model.makePrimary(ids[4]) { _ in false })
        XCTAssertEqual(model.selectedPage, 1, "nothing was written: the page stays")
        model.update(bagIDs: moveToFront(ids[4], of: ids))
        XCTAssertEqual(model.reorderCount, 1)
    }

    /// With Reduce Motion the page change that follows is a jump: no slide (M2-T131), and the focus waits for
    /// the slide to be over where there is one.
    func testTheFocusAfterSetAsPrimaryWaitsForTheSlide() {
        XCTAssertGreaterThan(HomeCarouselMotion.focusPause, HomeCarouselMotion.settlePause)
        XCTAssertNil(HomeCarouselMotion.slide(reduceMotion: true))
        var slide = HomePageSlide(page: 2)
        slide.jump(to: 0)
        XCTAssertEqual(slide.offsetPage, 0)
        XCTAssertFalse(slide.isSliding)
    }

    func testDotsAreOnePerTileAndAWindowWithManyTiles() {
        let few = HomeCarouselModel(bagIDs: [first, second])
        XCTAssertEqual(few.dots.map(\.index), [0, 1, 2])
        XCTAssertEqual(few.dots.filter(\.isSelected).map(\.index), [0])

        let ids = (0..<20).map { _ in UUID() }
        let many = HomeCarouselModel(bagIDs: ids)
        XCTAssertEqual(many.dots.count, HomeCarouselModel.maxDots)
        XCTAssertEqual(many.dots.first?.index, 0)
        many.select(index: 10)
        XCTAssertEqual(many.dots.count, HomeCarouselModel.maxDots)
        XCTAssertEqual(many.dots.filter(\.isSelected).map(\.index), [10])
        XCTAssertEqual(many.dots.map(\.index), Array(7...13))
        many.select(index: 20)
        XCTAssertEqual(many.dots.map(\.index), Array(14...20), "the window stops at the end")
    }

    // MARK: - Pages of tiles (M2-T85)

    private func model(bags: Int, perPage: Int) -> HomeCarouselModel {
        let model = HomeCarouselModel(bagIDs: (0..<bags).map { _ in UUID() })
        model.tilesPerPage = perPage
        return model
    }

    func testOnePageShowsNeitherArrowsNorDots() {
        let model = model(bags: 3, perPage: 4)
        XCTAssertEqual(model.pageCount, 1)
        XCTAssertFalse(model.isPaged)
        XCTAssertTrue(model.dots.isEmpty)
        XCTAssertFalse(model.canGoPrevious)
        XCTAssertFalse(model.canGoNext)
    }

    func testFiveTilesWithFourPerPageAreTwoPagesAndTheArrowsMoveOnePage() {
        let model = model(bags: 4, perPage: 4)
        XCTAssertEqual(model.items.count, 5)
        XCTAssertEqual(model.pageCount, 2)
        XCTAssertTrue(model.isPaged)
        XCTAssertEqual(model.dots.map(\.index), [0, 1])
        XCTAssertFalse(model.canGoPrevious, "first page")
        XCTAssertTrue(model.canGoNext)
        model.goNext()
        XCTAssertEqual(model.selectedPage, 1)
        XCTAssertEqual(model.selectedIndex, 4, "the first tile of the second page")
        XCTAssertEqual(model.dots.filter(\.isSelected).map(\.index), [1])
        XCTAssertTrue(model.canGoPrevious)
        XCTAssertFalse(model.canGoNext, "last page")
        model.goNext()
        XCTAssertEqual(model.selectedPage, 1, "nothing after the last page")
        model.goPrevious()
        XCTAssertEqual(model.selection, .scan)
        XCTAssertEqual(model.selectedPage, 0)
    }

    func testNineTilesWithFourPerPageAreThreePagesAndSelectPageIgnoresOutsidePages() {
        let model = model(bags: 8, perPage: 4)
        XCTAssertEqual(model.pageCount, 3)
        model.select(page: 2)
        XCTAssertEqual(model.selectedIndex, 8)
        XCTAssertEqual(model.selectedPage, 2)
        model.select(page: 3)
        model.select(page: -1)
        XCTAssertEqual(model.selectedPage, 2)
        XCTAssertEqual(model.dots.map(\.index), [0, 1, 2])
    }

    func testTheDotsWindowRunsOverPagesAndAPageSizeBelowOneIsOne() {
        let many = model(bags: 39, perPage: 4)
        XCTAssertEqual(many.pageCount, 10)
        many.select(page: 5)
        XCTAssertEqual(many.dots.count, HomeCarouselModel.maxDots)
        XCTAssertEqual(many.dots.filter(\.isSelected).map(\.index), [5])
        many.tilesPerPage = 0
        XCTAssertEqual(many.tilesPerPage, 1)
    }

    func testAddBrewStaysOnTheDefaultBagOnTheFirstPageAndOnTheFirstBagOfAnotherPage() {
        let ids = (0..<6).map { _ in UUID() }
        let model = HomeCarouselModel(bagIDs: ids)
        model.tilesPerPage = 4
        XCTAssertEqual(model.brewTargetBagID, ids[0], "the page starts with the scan tile: the default bag")
        model.goNext()
        XCTAssertEqual(model.selection, .bag(ids[3]))
        XCTAssertEqual(model.brewTargetBagID, ids[3], "the first bag of the page")
        model.goPrevious()
        XCTAssertEqual(model.brewTargetBagID, ids[0])
    }

    func testAShrunkShelfAndAReorderKeepTheSelectionOnAPageStart() {
        // Three bags are four tiles: two pages at three per page. Two bags are three tiles: one page.
        let ids = (0..<3).map { _ in UUID() }
        let model = HomeCarouselModel(bagIDs: ids)
        model.tilesPerPage = 3
        XCTAssertEqual(model.pageCount, 2)
        model.goNext()
        XCTAssertEqual(model.selectedPage, 1)
        XCTAssertEqual(model.selection, .bag(ids[2]))
        model.update(bagIDs: Array(ids.prefix(2)))
        XCTAssertEqual(model.selection, .scan)
        XCTAssertFalse(model.isPaged)
        XCTAssertEqual(model.brewTargetBagID, ids[0], "Add Brew goes back to the default bag")

        // [S, b1, b2, b3, b4] with two per page, on page 2 (starts at b2); b4 made the default.
        let bags = (0..<4).map { _ in UUID() }
        let reorder = HomeCarouselModel(bagIDs: bags)
        reorder.tilesPerPage = 2
        reorder.select(page: 1)
        XCTAssertEqual(reorder.selection, .bag(bags[1]))
        reorder.update(bagIDs: [bags[3], bags[0], bags[1], bags[2]])
        XCTAssertEqual(reorder.selectedIndex % reorder.tilesPerPage, 0)
        XCTAssertTrue(reorder.selectedPage < reorder.pageCount)
    }

    /// M2-T107: a page is three tiles at every width (the scan tile counts on the first page); it no longer
    /// comes from the width. The model's own default and its floor of one are unchanged.
    func testAPageIsThreeTilesAtEveryWidth() {
        XCTAssertEqual(HomeSceneLayout.tilesPerPage, 3)
        XCTAssertEqual(Theme.Art.Scene.tilesPerPage, 3)
        // Scan tile and two bags are page 1, three bags each page after it.
        let ids = (0..<6).map { _ in UUID() }
        let model = HomeCarouselModel(bagIDs: ids)
        model.tilesPerPage = HomeSceneLayout.tilesPerPage
        XCTAssertEqual(model.items.count, 7)
        XCTAssertEqual(model.pageCount, 3)
        XCTAssertEqual(model.selection, .scan)
        model.goNext()
        XCTAssertEqual(model.selection, .bag(ids[2]), "page 2 starts with the third bag (tile 3)")
        model.goNext()
        XCTAssertEqual(model.selection, .bag(ids[5]))
        let two = HomeCarouselModel(bagIDs: Array(ids.prefix(2)))
        two.tilesPerPage = 3
        XCTAssertFalse(two.isPaged, "the scan tile and two bags are exactly one page")
    }

    /// M2-T107: the tiles on a page are visible and hittable, every other tile is not, whatever the page.
    func testOnlyTheTilesOfTheShownPageAreOnThePage() {
        let model = model(bags: 7, perPage: 3)
        XCTAssertEqual(model.pageCount, 3)
        for page in 0 ..< model.pageCount {
            model.select(page: page)
            let on = model.items.indices.filter {
                HomeSceneLayout.isOnPage(index: $0, selectedIndex: model.selectedIndex, perPage: model.tilesPerPage)
            }
            XCTAssertEqual(on, Array(page * 3 ..< min(page * 3 + 3, model.items.count)), "page \(page)")
        }
        // Page 2 does not show the last tile of page 1 (the bag that peeked in at the left edge), page 1 does not
        // show the first tile of page 2.
        XCTAssertFalse(HomeSceneLayout.isOnPage(index: 2, selectedIndex: 3, perPage: 3))
        XCTAssertFalse(HomeSceneLayout.isOnPage(index: 3, selectedIndex: 0, perPage: 3))
        XCTAssertTrue(HomeSceneLayout.isOnPage(index: 3, selectedIndex: 3, perPage: 3))
        XCTAssertTrue(HomeSceneLayout.isOnPage(index: 0, selectedIndex: 0, perPage: 0), "a page size below one is one")
    }

    /// M2-T107: three tiles fill the shelf with the same margin at both ends, at 320, 375, 393 and 430 pt
    /// (a row narrower than the screen is covered by 343 pt), whether the width or the height limit decides
    /// the scale. Tiles are larger than the 250 px art size, no fourth tile fits, and the scene stays
    /// within a fifth of the screen.
    func testThreeTilesFillTheShelfWithEqualMargins() {
        for (width, height) in [(320.0, 568.0), (343.0, 667.0), (375.0, 667.0), (393.0, 852.0), (430.0, 932.0)] {
            let layout = HomeSceneLayout(width: CGFloat(width), screenHeight: CGFloat(height))
            let scale = layout.scale
            let context = "\(width) pt"
            XCTAssertEqual(layout.tileFrame(index: 0).minX, 60 * scale, accuracy: 0.001, context)
            XCTAssertEqual(layout.tileGap, 40 * scale, accuracy: 0.001, context)
            XCTAssertEqual(layout.bagWidth, 1000.0 / 3.0 * scale, accuracy: 0.001, context)
            XCTAssertGreaterThan(layout.bagWidth, 250 * scale, "larger than the art's own size, \(context)")
            XCTAssertEqual(layout.bagHeight / layout.bagWidth, 340.0 / 250.0, accuracy: 0.0001, "the art's ratio, \(context)")
            let shelf = CGRect(x: 0, y: 0, width: layout.width, height: layout.height)
            for position in 0 ..< HomeSceneLayout.tilesPerPage {
                let frame = layout.tileFrame(index: position)
                XCTAssertTrue(shelf.contains(frame), "tile \(position) at \(context)")
                XCTAssertEqual(frame.size, layout.tileFrame(index: 0).size)
                if position > 0 {
                    XCTAssertEqual(frame.minX - layout.tileFrame(index: position - 1).maxX, layout.tileGap, accuracy: 0.001, context)
                }
            }
            let first = layout.tileFrame(index: 0)
            let last = layout.tileFrame(index: HomeSceneLayout.tilesPerPage - 1)
            XCTAssertEqual(first.minX, layout.width - last.maxX, accuracy: 0.001, "equal margins, \(context)")
            XCTAssertFalse(shelf.contains(layout.tileFrame(index: 3)), "no fourth tile fits whole, \(context)")
            // The scan tile has a bag's footprint.
            XCTAssertEqual(layout.scanHeight, layout.bagHeight, accuracy: 0.001, context)
            XCTAssertLessThanOrEqual(layout.height, CGFloat(height) * 0.20 + 0.001, "a fifth of the screen, \(context)")
            // The tiles end on the shelf: the foot is behind the front lip by 6 px, never below the scene.
            XCTAssertLessThanOrEqual(first.maxY, layout.shelfFrontTop + 6 * scale + 0.001, context)
            XCTAssertLessThanOrEqual(first.maxY, layout.height + 0.001, context)
            XCTAssertGreaterThan(layout.shelfBackTop, 0, context)
        }
        // On a phone the width decides, so the scene fills the row.
        let phone = HomeSceneLayout(width: 393, screenHeight: 852)
        XCTAssertEqual(phone.width, 393, accuracy: 0.001)
        // M2-T100's bags were 250 px on the 1200 px shelf; the bag is now a third wider.
        XCTAssertEqual(phone.bagWidth / (250 * phone.scale), 4.0 / 3.0, accuracy: 0.0001)
    }
}

/// A clock the tests move.
private final class HomeTestClock: @unchecked Sendable {
    var date: Date

    init(_ iso: String) throws {
        date = try XCTUnwrap(ISO8601DateFormatter().date(from: iso))
    }

    func iso(minutesAgo: Double, seconds: Double = 0) -> String {
        ISO8601DateFormatter().string(from: date.addingTimeInterval(-(minutesAgo * 60 + seconds)))
    }
}

/// The Brew Shot of the title screen (M2-T55, M2-T60, M14-T34): candidates only from the last 20 minutes, the
/// camera at once with one of them and a checklist first with several, availability, and the one picture
/// stored once and linked to each chosen brew.
@MainActor
final class CupShotModelTests: XCTestCase {
    private let root = BrewPhotoFixtures.temporaryDirectory()
    private let account = AccountID(subject: "cup-shot-tests")
    private var appBundle: Bundle { Bundle(for: AppBundleToken.self) }

    override func tearDown() {
        try? FileManager.default.removeItem(at: root)
        super.tearDown()
    }

    private func makeStore() throws -> AccountStore {
        let files = BrewPhotoFolders(root: root.appending(path: "BrewPhotos", directoryHint: .isDirectory)).files(for: account)
        return try AccountStore.inMemory(brewPhotoFiles: files)
    }

    private func calendar() throws -> Calendar {
        try StoreFixtures.calendar("Europe/Berlin")
    }

    private func makeClock() throws -> HomeTestClock {
        try HomeTestClock("2026-11-25T18:00:00Z")
    }

    private func makeModel(
        _ store: AccountStore,
        clock: HomeTestClock,
        camera: LabelPhotoCameraAvailability = .available
    ) throws -> CupShotModel {
        let photo = try BrewPhotoFixtures.photo()
        return CupShotModel(
            store: store,
            vocabulary: try VocabularyStore.load(from: appBundle),
            language: .en,
            camera: FakeHomeCamera(camera),
            locale: Locale(identifier: "en_US"),
            calendar: try calendar(),
            bundle: appBundle,
            now: { clock.date },
            encodeCapture: { _ in photo }
        )
    }

    @discardableResult
    private func addBrew(_ store: AccountStore, at timestamp: String, entry: StoredShelfEntry? = nil) throws -> StoredBrew {
        let shelfEntry = try entry ?? StoreFixtures.syncedShelfEntry(in: store)
        let brew = try StoredBrew(try StoreFixtures.brewInput(brewedAt: timestamp), serverID: nil)
        try store.addBrew(brew, shelfEntry: shelfEntry, syncState: .pendingCreate)
        return brew
    }

    private func capture() throws -> LabelPhotoCapture {
        LabelPhotoCapture(image: try LabelPhotoEncoderTests.quadrantImage(width: 64, height: 48), orientation: .up)
    }

    // MARK: The 20-minute rule

    // MARK: - The Brew Shot pill shows only when usable (M14-T3, ADR 0074 b)

    func testTheBrewShotPillShowsAtZeroAndNineteenAndTwentyMinutesAndNotAtTwentyOne() throws {
        let clock = try makeClock()
        let now = clock.date
        for (minutes, shown) in [(0.0, true), (19.0, true), (20.0, true), (21.0, false)] {
            let brewedAt = now.addingTimeInterval(-minutes * 60)
            XCTAssertEqual(CupShotModel.showsBrewShot(brewedAt: [brewedAt], now: now), shown, "\(minutes) minutes")
        }
        // A second past the window is out; a brew in the future does not count; no brew shows nothing.
        XCTAssertFalse(CupShotModel.showsBrewShot(brewedAt: [now.addingTimeInterval(-(20 * 60 + 1))], now: now))
        XCTAssertFalse(CupShotModel.showsBrewShot(brewedAt: [now.addingTimeInterval(60)], now: now))
        XCTAssertFalse(CupShotModel.showsBrewShot(brewedAt: [], now: now))
        // One brew in the window is enough, whatever else there is.
        let old = now.addingTimeInterval(-3600)
        XCTAssertTrue(CupShotModel.showsBrewShot(brewedAt: [old, now.addingTimeInterval(-60), old], now: now))
    }

    /// The layout follows while the screen is open: the pill comes with a brew that is saved and goes when the clock
    /// passes the 20 minutes, at the next read of the store (a save, or the screen's 30-second read).
    func testThePillFollowsTheWindowAsItOpensAndCloses() throws {
        let store = try makeStore()
        let clock = try makeClock()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        _ = try addBrew(store, at: clock.iso(minutesAgo: 60), entry: entry)
        // No camera: the pill is about the brew, not about the camera (a shown pill may still be dimmed).
        let model = try makeModel(store, clock: clock, camera: .unavailable)
        model.reload()
        XCTAssertFalse(model.hasRecentBrew, "an hour old: no pill")

        _ = try addBrew(store, at: clock.iso(minutesAgo: 0), entry: entry)
        model.reload()
        XCTAssertTrue(model.hasRecentBrew, "the window opened with the new brew")
        XCTAssertFalse(model.canTakePhoto, "shown, and dimmed without a camera")

        clock.date = clock.date.addingTimeInterval(20 * 60)
        model.reload()
        XCTAssertTrue(model.hasRecentBrew, "exactly 20 minutes still counts")
        clock.date = clock.date.addingTimeInterval(60)
        model.reload()
        XCTAssertFalse(model.hasRecentBrew, "the window closed")
        XCTAssertTrue(model.candidates.isEmpty)
    }

    // MARK: - Add Brew names its bag (M14-T3)

    func testTheSecondLineIsTheBagsNameAndAbsentWithoutABag() {
        XCTAssertEqual(HomeAddBrewLabel.secondLine(bag: "Morning bag"), "Morning bag")
        XCTAssertEqual(HomeAddBrewLabel.secondLine(bag: "  Yirgacheffe \n"), "Yirgacheffe")
        XCTAssertNil(HomeAddBrewLabel.secondLine(bag: nil), "no bag: no second line")
        XCTAssertNil(HomeAddBrewLabel.secondLine(bag: "   "), "an empty name is no line")
    }

    func testVoiceOverReadsAddBrewAndTheBagInEnglishAndGerman() throws {
        let expected = ["en": "Add Brew, Morning bag", "de": "Brew hinzufügen, Morning bag"]
        for (language, text) in expected {
            let path = try XCTUnwrap(appBundle.path(forResource: language, ofType: "lproj"))
            let bundle = try XCTUnwrap(Bundle(path: path))
            XCTAssertEqual(HomeAddBrewLabel.accessibilityLabel(bag: "Morning bag", bundle: bundle), text, language)
            XCTAssertNil(HomeAddBrewLabel.accessibilityLabel(bag: nil, bundle: bundle), "without a bag the pill's own title is read")
            // The permanent "add a brew first" note is gone with the dimmed pill.
            XCTAssertEqual(bundle.localizedString(forKey: "home.cup_shot.no_brew", value: "missing", table: nil), "missing", language)
        }
    }

    /// The name on the pill is the one the shelf shows: the person's own name, else the catalogue's.
    func testTheBagsNameIsTheOwnNameElseTheCataloguesName() throws {
        let store = try makeStore()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        let vocabulary = try VocabularyStore.load(from: appBundle)
        let catalogue = ShelfBeanSummary(bag: entry).title(vocabulary: vocabulary, language: .en)
        XCTAssertFalse(catalogue.isEmpty)
        XCTAssertEqual(HomeAddBrewLabel.secondLine(bag: catalogue), catalogue)
        let own = ShelfBeanSummary(bag: entry).named("Morning bag").title(vocabulary: vocabulary, language: .en)
        XCTAssertEqual(own, "Morning bag")
        XCTAssertEqual(HomeAddBrewLabel.secondLine(bag: own), "Morning bag")
    }

    func testTheWindowIsTwentyMinutes() {
        XCTAssertEqual(CupShotModel.recentWindow, 1200)
    }

    func testABrewJustInsideTheWindowCounts() throws {
        let now = try makeClock().date
        XCTAssertTrue(CupShotModel.isRecent(now.addingTimeInterval(-(20 * 60 - 1)), now: now))
        XCTAssertTrue(CupShotModel.isRecent(now, now: now), "a brew made this second")
    }

    func testABrewExactlyTwentyMinutesAgoCounts() throws {
        let now = try makeClock().date
        XCTAssertTrue(CupShotModel.isRecent(now.addingTimeInterval(-20 * 60), now: now))
    }

    func testABrewJustOutsideTheWindowDoesNotCount() throws {
        let now = try makeClock().date
        XCTAssertFalse(CupShotModel.isRecent(now.addingTimeInterval(-(20 * 60 + 1)), now: now))
        XCTAssertFalse(CupShotModel.isRecent(now.addingTimeInterval(-3 * 3600), now: now))
        XCTAssertFalse(CupShotModel.isRecent(now.addingTimeInterval(1), now: now), "a brew in the future is not from the last 20 minutes")
    }

    func testNoBrewsGiveNoCandidates() throws {
        let now = try makeClock().date
        XCTAssertEqual(CupShotModel.recentIDs([], now: now), [])
        let old = (id: UUID(), brewedAt: now.addingTimeInterval(-3600))
        XCTAssertEqual(CupShotModel.recentIDs([old], now: now), [])
    }

    func testSeveralRecentBrewsAreListedNewestFirstAndOldOnesLeftOut() throws {
        let now = try makeClock().date
        let tenAgo = (id: UUID(), brewedAt: now.addingTimeInterval(-10 * 60))
        let oneAgo = (id: UUID(), brewedAt: now.addingTimeInterval(-60))
        let edge = (id: UUID(), brewedAt: now.addingTimeInterval(-20 * 60))
        let old = (id: UUID(), brewedAt: now.addingTimeInterval(-20 * 60 - 5))
        XCTAssertEqual(
            CupShotModel.recentIDs([tenAgo, old, edge, oneAgo], now: now),
            [oneAgo.id, tenAgo.id, edge.id]
        )
    }

    func testBrewsWithTheSameTimeKeepTheirOrder() throws {
        let now = try makeClock().date
        let moment = now.addingTimeInterval(-5 * 60)
        let first = (id: UUID(), brewedAt: moment)
        let second = (id: UUID(), brewedAt: moment)
        XCTAssertEqual(CupShotModel.recentIDs([first, second], now: now), [first.id, second.id])
    }

    // MARK: States

    func testWithoutABrewTheCupShotIsNotOffered() throws {
        let store = try makeStore()
        let model = try makeModel(store, clock: try makeClock())
        model.reload()
        XCTAssertFalse(model.hasRecentBrew)
        XCTAssertTrue(model.candidates.isEmpty)
        XCTAssertFalse(model.canTakePhoto)
        model.start()
        XCTAssertFalse(model.isCapturing, "no camera without a brew to attach the photo to")
    }

    func testOnlyABrewOlderThanTwentyMinutesOffersNothing() throws {
        let store = try makeStore()
        let clock = try makeClock()
        try addBrew(store, at: clock.iso(minutesAgo: 20, seconds: 1))
        let model = try makeModel(store, clock: clock)
        model.reload()
        XCTAssertTrue(model.candidates.isEmpty)
        XCTAssertFalse(model.canTakePhoto)
        model.start()
        XCTAssertFalse(model.isCapturing)
    }

    func testABrewAtExactlyTwentyMinutesIsOffered() throws {
        let store = try makeStore()
        let clock = try makeClock()
        let brew = try addBrew(store, at: clock.iso(minutesAgo: 20))
        let model = try makeModel(store, clock: clock)
        model.reload()
        XCTAssertEqual(model.candidates.map(\.id), [brew.localID])
        XCTAssertTrue(model.canTakePhoto)
    }

    func testCandidatesAreTheRecentBrewsNewestFirstAndLabelledLikeTheGallery() throws {
        let store = try makeStore()
        let clock = try makeClock()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        let older = try addBrew(store, at: clock.iso(minutesAgo: 15), entry: entry)
        let newer = try addBrew(store, at: clock.iso(minutesAgo: 3), entry: entry)
        try addBrew(store, at: clock.iso(minutesAgo: 40), entry: entry)
        let model = try makeModel(store, clock: clock)
        model.reload()
        XCTAssertEqual(model.candidates.map(\.id), [newer.localID, older.localID])
        let first = try XCTUnwrap(model.candidates.first)
        XCTAssertTrue(first.title.contains(" bag, "), first.title)
        XCTAssertTrue(first.choiceLabel.hasSuffix(first.title))
        XCTAssertFalse(first.time.isEmpty)
    }

    func testTheCameraIsNotOpenedWithoutACameraOrWithAccessDenied() throws {
        let store = try makeStore()
        let clock = try makeClock()
        try addBrew(store, at: clock.iso(minutesAgo: 2))
        for availability in [LabelPhotoCameraAvailability.unavailable, .permissionDenied] {
            let model = try makeModel(store, clock: clock, camera: availability)
            model.reload()
            XCTAssertTrue(model.hasRecentBrew)
            XCTAssertFalse(model.canTakePhoto, "\(availability)")
            model.start()
            XCTAssertFalse(model.isCapturing, "\(availability)")
        }
    }

    func testTheCandidatesAreReadAgainWhenTheCameraOpens() throws {
        let store = try makeStore()
        let clock = try makeClock()
        try addBrew(store, at: clock.iso(minutesAgo: 19))
        let model = try makeModel(store, clock: clock)
        model.reload()
        XCTAssertTrue(model.canTakePhoto)
        // Two minutes pass with the screen open: the brew is now too old.
        clock.date = clock.date.addingTimeInterval(2 * 60)
        model.start()
        XCTAssertFalse(model.isCapturing)
        XCTAssertFalse(model.hasRecentBrew)
    }

    // MARK: The single choice and the photo (M14-T34, M14-T37)

    /// The three brews of the table, 12, 6 and 2 minutes old, on one bag: oldest first in the result.
    private func threeBrews(_ store: AccountStore, clock: HomeTestClock) throws -> [StoredBrew] {
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        return try [12, 6, 2].map { minutes in try addBrew(store, at: clock.iso(minutesAgo: minutes), entry: entry) }
    }

    private func fileNames(_ store: AccountStore, of brew: StoredBrew) throws -> [String] {
        try store.brewPhotos(of: brew).map(\.fileName)
    }

    func testWithOneCandidateTheCameraOpensAtOnceAndThePhotoIsSavedOnThatBrew() async throws {
        let store = try makeStore()
        let clock = try makeClock()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        let old = try addBrew(store, at: clock.iso(minutesAgo: 90), entry: entry)
        let recent = try addBrew(store, at: clock.iso(minutesAgo: 4), entry: entry)
        let model = try makeModel(store, clock: clock)
        model.reload()
        model.start()
        XCTAssertTrue(model.isCapturing, "one recent brew: the camera opens, with no step before it")
        XCTAssertFalse(model.isSelecting, "one recent brew: no choice")
        XCTAssertEqual(model.target, recent.localID)
        let queued = try store.outboxOperations().count

        await model.add(try capture())

        XCTAssertFalse(model.isCapturing)
        XCTAssertEqual(model.outcome, .saved)
        XCTAssertEqual(try store.brewPhotos(of: recent).count, 1)
        XCTAssertEqual(try store.brewPhotos(of: old).count, 0)
        XCTAssertEqual(try store.outboxOperations().count, queued, "nothing about a photo is queued")
    }

    func testWithNoCandidateThereIsNoChoiceAndNoCamera() throws {
        let store = try makeStore()
        let clock = try makeClock()
        try addBrew(store, at: clock.iso(minutesAgo: 25))
        let model = try makeModel(store, clock: clock)
        model.reload()
        model.start()
        XCTAssertFalse(model.isSelecting)
        XCTAssertFalse(model.isCapturing)
        XCTAssertNil(model.selection)
        XCTAssertNil(model.target)
        XCTAssertTrue(model.options.isEmpty)
    }

    func testWithThreeCandidatesTheChoiceComesFirstWithTheNewestBrewChosen() throws {
        let store = try makeStore()
        let clock = try makeClock()
        let brews = try threeBrews(store, clock: clock)
        let model = try makeModel(store, clock: clock)
        model.reload()
        model.start()

        XCTAssertTrue(model.isSelecting, "several recent brews: the choice")
        XCTAssertFalse(model.isCapturing, "the camera waits for the choice")
        XCTAssertEqual(model.options.map(\.id), brews.reversed().map(\.localID), "newest first")
        XCTAssertEqual(model.selection, brews[2].localID, "one brew is chosen at first: the newest")
        XCTAssertEqual(brews.map { brew in model.isSelected(brew.localID) }, [false, false, true], "exactly one")
        XCTAssertTrue(model.canConfirmSelection)
        XCTAssertFalse(model.canTakePhoto, "no second Brew Shot while the choice is open")
    }

    /// M14-T37: one picture goes to one brew. Without a tap in the choice that is the newest.
    func testThePhotoOfThreeRecentBrewsGoesToTheNewestOnlyWhenNothingElseIsChosen() async throws {
        let store = try makeStore()
        let clock = try makeClock()
        let brews = try threeBrews(store, clock: clock)
        let model = try makeModel(store, clock: clock)
        model.reload()
        model.start()
        model.confirmSelection()
        XCTAssertFalse(model.isSelecting)
        XCTAssertFalse(model.isCapturing, "the camera opens once the choice has gone")
        model.selectionClosed()
        XCTAssertTrue(model.isCapturing)
        XCTAssertEqual(model.target, brews[2].localID)
        let queued = try store.outboxOperations().count

        await model.add(try capture())

        XCTAssertEqual(model.outcome, .saved)
        let names = try brews.map { brew in try fileNames(store, of: brew) }
        XCTAssertEqual(names.map(\.count), [0, 0, 1], "the newest brew has the photo, the others none")
        XCTAssertEqual(try XCTUnwrap(store.brewPhotoFiles).entryNames().count, 1, "the picture is on disk once")
        XCTAssertEqual(try store.outboxOperations().count, queued, "nothing about a photo is queued")
        XCTAssertNil(model.target)
    }

    func testThePhotoGoesToExactlyTheChosenBrew() async throws {
        let store = try makeStore()
        let clock = try makeClock()
        let brews = try threeBrews(store, clock: clock)
        let model = try makeModel(store, clock: clock)
        model.reload()
        model.start()
        model.select(brews[1].localID)
        XCTAssertEqual(brews.map { brew in model.isSelected(brew.localID) }, [false, true, false], "choosing a brew takes the choice from the one before")
        model.select(UUID())
        XCTAssertEqual(model.selection, brews[1].localID, "a brew that is not on the list changes nothing")
        model.confirmSelection()
        model.selectionClosed()
        XCTAssertEqual(model.target, brews[1].localID)

        await model.add(try capture())

        XCTAssertEqual(model.outcome, .saved)
        XCTAssertEqual(try store.brewPhotos(of: brews[0]).count, 0)
        XCTAssertEqual(try store.brewPhotos(of: brews[1]).count, 1, "the chosen brew has the photo")
        XCTAssertEqual(try store.brewPhotos(of: brews[2]).count, 0, "the newest was not chosen: no photo")
        XCTAssertEqual(try store.allBrewPhotos().count, 1, "one picture, one record")
    }

    func testTappingTheChosenBrewKeepsItSoOneBrewIsAlwaysChosen() throws {
        let store = try makeStore()
        let clock = try makeClock()
        let brews = try threeBrews(store, clock: clock)
        let model = try makeModel(store, clock: clock)
        model.reload()
        model.start()
        for _ in 0..<2 {
            model.select(brews[2].localID)
            XCTAssertEqual(model.selection, brews[2].localID)
            XCTAssertTrue(model.canConfirmSelection, "Take photo is never off while the choice is open")
        }
        for brew in brews {
            model.select(brew.localID)
            XCTAssertEqual(model.selection, brew.localID)
        }
        // Outside the choice a pick changes nothing.
        model.cancelSelection()
        model.selectionClosed()
        model.select(brews[0].localID)
        XCTAssertNil(model.selection)
        XCTAssertFalse(model.canConfirmSelection)
    }

    func testCancellingTheChoiceOpensNoCameraAndSavesNothing() throws {
        let store = try makeStore()
        let clock = try makeClock()
        let brews = try threeBrews(store, clock: clock)
        let model = try makeModel(store, clock: clock)
        model.reload()
        model.start()

        model.cancelSelection()
        model.selectionClosed()

        XCTAssertFalse(model.isSelecting)
        XCTAssertFalse(model.isCapturing)
        XCTAssertNil(model.target)
        XCTAssertNil(model.outcome)
        for brew in brews {
            XCTAssertEqual(try store.brewPhotos(of: brew).count, 0)
        }
        XCTAssertTrue(model.canTakePhoto, "the Brew Shot is available again")
        // A swipe down closes the sheet without a button: the same.
        model.start()
        model.isSelecting = false
        model.selectionClosed()
        XCTAssertFalse(model.isCapturing)
    }

    func testCancellingTheCameraSavesNothingAndForgetsTheBrew() throws {
        let store = try makeStore()
        let clock = try makeClock()
        _ = try threeBrews(store, clock: clock)
        let model = try makeModel(store, clock: clock)
        model.reload()
        model.start()
        model.confirmSelection()
        model.selectionClosed()
        model.cancel()
        XCTAssertFalse(model.isCapturing)
        XCTAssertNil(model.target)
        XCTAssertNil(model.outcome)
    }

    func testAChosenBrewThatAgesOutWhileTheChoiceOrTheCameraIsUpStillGetsThePhoto() async throws {
        let store = try makeStore()
        let clock = try makeClock()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        let older = try addBrew(store, at: clock.iso(minutesAgo: 19), entry: entry)
        let newer = try addBrew(store, at: clock.iso(minutesAgo: 2), entry: entry)
        let model = try makeModel(store, clock: clock)
        model.reload()
        model.start()
        XCTAssertEqual(model.options.map(\.id), [newer.localID, older.localID])
        model.select(older.localID)

        // The periodic reload runs while the choice is open and the older brew ages out.
        clock.date = clock.date.addingTimeInterval(5 * 60)
        model.reload()
        XCTAssertEqual(model.candidates.map(\.id), [newer.localID])
        XCTAssertEqual(model.options.map(\.id), [newer.localID, older.localID], "the choice keeps its list")
        XCTAssertEqual(model.selection, older.localID, "and what was chosen")

        model.confirmSelection()
        model.selectionClosed()
        await model.add(try capture())

        XCTAssertEqual(model.outcome, .saved)
        XCTAssertEqual(try store.brewPhotos(of: older).count, 1)
        XCTAssertEqual(try store.brewPhotos(of: newer).count, 0)
    }

    /// A photo that arrives without a start before it (no target) is for the newest recent brew only.
    func testAPhotoWithoutAStartGoesToTheNewestRecentBrewOnly() async throws {
        let store = try makeStore()
        let clock = try makeClock()
        let brews = try threeBrews(store, clock: clock)
        let model = try makeModel(store, clock: clock)
        model.reload()
        await model.add(try capture())
        XCTAssertEqual(model.outcome, .saved)
        XCTAssertEqual(try brews.map { brew in try store.brewPhotos(of: brew).count }, [0, 0, 1])
    }

    func testAPhotoWithoutARecentBrewSavesNothing() async throws {
        let store = try makeStore()
        let clock = try makeClock()
        let brew = try addBrew(store, at: clock.iso(minutesAgo: 25))
        let model = try makeModel(store, clock: clock)
        model.reload()
        model.start()
        XCTAssertFalse(model.isCapturing)
        XCTAssertFalse(model.isSelecting)
        await model.add(try capture())
        XCTAssertEqual(model.outcome, .failed(.brewNotFound))
        XCTAssertEqual(try store.brewPhotos(of: brew).count, 0)
        XCTAssertEqual(try XCTUnwrap(store.brewPhotoFiles).entryNames().count, 0)
    }

    func testAFailureIsReportedAndNothingIsStored() async throws {
        let store = try makeStore()
        let clock = try makeClock()
        let brew = try addBrew(store, at: clock.iso(minutesAgo: 3))
        let model = try makeModel(store, clock: clock)
        model.reload()
        // The brew has the most photos it can hold.
        let photo = try BrewPhotoFixtures.photo()
        for minute in 0..<BrewPhotoLimits.maxPerBrew {
            try store.addBrewPhoto(to: brew, jpeg: photo, createdAt: BrewPhotoFixtures.at(minute: minute))
        }
        model.start()
        await model.add(try capture())
        XCTAssertEqual(model.outcome, .failed(.limitReached))
        XCTAssertEqual(try store.brewPhotos(of: brew).count, BrewPhotoLimits.maxPerBrew)
        XCTAssertEqual(try XCTUnwrap(store.brewPhotoFiles).entryNames().count, BrewPhotoLimits.maxPerBrew, "no file is left behind")
    }

    /// The chosen brew is full: nothing is saved, and the picture does not go to another brew instead (M14-T37).
    func testAFullChosenBrewGetsNoPhotoAndNoOtherBrewTakesIt() async throws {
        let store = try makeStore()
        let clock = try makeClock()
        let brews = try threeBrews(store, clock: clock)
        let photo = try BrewPhotoFixtures.photo()
        for minute in 0..<BrewPhotoLimits.maxPerBrew {
            try store.addBrewPhoto(to: brews[2], jpeg: photo, createdAt: BrewPhotoFixtures.at(minute: minute))
        }
        let model = try makeModel(store, clock: clock)
        model.reload()
        model.start()
        model.confirmSelection()
        model.selectionClosed()
        await model.add(try capture())
        XCTAssertEqual(model.outcome, .failed(.limitReached))
        XCTAssertEqual(try store.brewPhotos(of: brews[2]).count, BrewPhotoLimits.maxPerBrew)
        XCTAssertEqual(try store.brewPhotos(of: brews[1]).count, 0)
        XCTAssertEqual(try store.brewPhotos(of: brews[0]).count, 0)
        XCTAssertEqual(try XCTUnwrap(store.brewPhotoFiles).entryNames().count, BrewPhotoLimits.maxPerBrew, "no file is left behind")
    }

    // MARK: One picture of several brews in the store (M14-T34; kept for the pictures taken before M14-T37)

    func testDeletingOneBrewKeepsThePictureForTheOthersAndTheLastTakesTheFile() throws {
        let store = try makeStore()
        let clock = try makeClock()
        let brews = try threeBrews(store, clock: clock)
        let files = try XCTUnwrap(store.brewPhotoFiles)
        let photos = try store.addBrewPhoto(toBrewsWithLocalIDs: brews.map(\.localID), jpeg: try BrewPhotoFixtures.photo(), createdAt: clock.date)
        XCTAssertEqual(photos.count, 3)
        let name = try XCTUnwrap(photos.first?.fileName)
        XCTAssertEqual(files.entryNames(), [name])

        // The first brew leaves the device (as after a delete that was synced).
        try store.write {
            try store.deleteFromDevice(brews[0])
            try store.save()
        }
        XCTAssertTrue(files.fileExists(name), "the others still show the picture")
        XCTAssertEqual(try store.brewPhotos(of: brews[1]).count, 1)
        XCTAssertEqual(try store.brewPhotos(of: brews[2]).count, 1)
        XCTAssertNoThrow(try store.brewPhotoFileURL(of: try XCTUnwrap(store.brewPhotos(of: brews[1]).first)))

        // The photo is removed from the second brew only.
        try store.deleteBrewPhoto(try XCTUnwrap(store.brewPhotos(of: brews[1]).first))
        XCTAssertTrue(files.fileExists(name))
        XCTAssertEqual(try store.brewPhotos(of: brews[2]).count, 1)

        // The sweep at the next store open keeps a file a record still lists.
        XCTAssertEqual(store.sweepBrewPhotos(), BrewPhotoSweep())
        XCTAssertTrue(files.fileExists(name))

        // The last record takes the file with it.
        try store.deleteBrewPhoto(try XCTUnwrap(store.brewPhotos(of: brews[2]).first))
        XCTAssertFalse(files.fileExists(name))
        XCTAssertTrue(try store.allBrewPhotos().isEmpty)
    }

    func testTheStoreLeavesOutMissingAndRepeatedBrewsAndRefusesWhenNoneIsLeft() throws {
        let store = try makeStore()
        let clock = try makeClock()
        let brews = try threeBrews(store, clock: clock)
        let photo = try BrewPhotoFixtures.photo()
        let linked = try store.addBrewPhoto(
            toBrewsWithLocalIDs: [brews[0].localID, UUID(), brews[0].localID, brews[1].localID], jpeg: photo, createdAt: clock.date
        )
        XCTAssertEqual(linked.map(\.brewLocalID), [brews[0].localID, brews[1].localID])
        XCTAssertEqual(Set(linked.map(\.fileName)).count, 1)
        XCTAssertThrowsError(try store.addBrewPhoto(toBrewsWithLocalIDs: [UUID()], jpeg: photo, createdAt: clock.date)) { error in
            XCTAssertEqual(error as? BrewPhotoError, .brewNotFound)
        }
        XCTAssertThrowsError(try store.addBrewPhoto(toBrewsWithLocalIDs: [], jpeg: photo, createdAt: clock.date)) { error in
            XCTAssertEqual(error as? BrewPhotoError, .brewNotFound)
        }
        XCTAssertEqual(try XCTUnwrap(store.brewPhotoFiles).entryNames().count, 1, "a refused add writes no file")
    }
}

/// The row of the last brew photos (M2-T55): the newest four, fewer when there are fewer, none
/// when there are none, and only photos of brews that are still there.
@MainActor
final class RecentPhotosModelTests: XCTestCase {
    private let root = BrewPhotoFixtures.temporaryDirectory()
    private let account = AccountID(subject: "recent-photos-tests")
    private var appBundle: Bundle { Bundle(for: AppBundleToken.self) }

    override func tearDown() {
        try? FileManager.default.removeItem(at: root)
        super.tearDown()
    }

    private func makeStore() throws -> AccountStore {
        let files = BrewPhotoFolders(root: root.appending(path: "BrewPhotos", directoryHint: .isDirectory)).files(for: account)
        return try AccountStore.inMemory(brewPhotoFiles: files)
    }

    private func makeModel(_ store: AccountStore, limit: Int = RecentPhotosModel.limit) throws -> RecentPhotosModel {
        RecentPhotosModel(
            store: store,
            vocabulary: try VocabularyStore.load(from: appBundle),
            language: .en,
            locale: Locale(identifier: "en_US"),
            calendar: try StoreFixtures.calendar("Europe/Berlin"),
            bundle: appBundle,
            limit: limit
        )
    }

    @discardableResult
    private func addPhotos(_ count: Int, to brew: StoredBrew, in store: AccountStore, from minute: Int = 0) throws -> [UUID] {
        let photo = try BrewPhotoFixtures.photo()
        return try (0..<count).map { offset in
            try store.addBrewPhoto(to: brew, jpeg: photo, createdAt: BrewPhotoFixtures.at(minute: minute + offset)).localID
        }
    }

    func testWithoutPhotosThereAreNoTiles() throws {
        let store = try makeStore()
        let model = try makeModel(store)
        model.reload()
        XCTAssertTrue(model.tiles.isEmpty)
    }

    func testFewerThanFourPhotosShowFewerTiles() throws {
        let store = try makeStore()
        let brew = try BrewPhotoFixtures.brew(in: store)
        try addPhotos(2, to: brew, in: store)
        let model = try makeModel(store)
        model.reload()
        XCTAssertEqual(model.tiles.count, 2)
    }

    func testOnlyTheNewestUpToTheLimitAreReadNewestFirst() throws {
        let store = try makeStore()
        let first = try BrewPhotoFixtures.brew(in: store)
        let second = try BrewPhotoFixtures.brew(in: store, entry: first.shelfEntry, serverID: nil)
        let firstIDs = try addPhotos(3, to: first, in: store, from: 0)
        let newest = try addPhotos(3, to: second, in: store, from: 10)
        let model = try makeModel(store, limit: 4)
        model.reload()
        XCTAssertEqual(model.tiles.count, 4)
        XCTAssertEqual(model.tiles.map(\.id), newest.reversed() + [try XCTUnwrap(firstIDs.last)])
        XCTAssertTrue(model.tiles.allSatisfy { $0.fileURL != nil })
    }

    func testAPhotoOfARemovedBrewIsLeftOut() throws {
        let store = try makeStore()
        let kept = try BrewPhotoFixtures.brew(in: store)
        // A synced brew: removing it on the device leaves it `pendingDelete` until the server
        // answers, which is the state the photo row must skip.
        let removed = try BrewPhotoFixtures.brew(in: store, entry: kept.shelfEntry, serverID: "01JD00000000000000000BREW2")
        let keptPhotos = try addPhotos(1, to: kept, in: store, from: 0)
        try addPhotos(1, to: removed, in: store, from: 5)
        try store.markDeleted(removed)
        XCTAssertEqual(removed.syncState, .pendingDelete)
        let model = try makeModel(store)
        model.reload()
        XCTAssertEqual(model.tiles.map(\.id), keptPhotos)
    }

    /// M14-T34: one Brew Shot picture linked to three brews is one tile, and a later photo of one of them its own.
    func testAPictureOfSeveralBrewsIsOneTile() throws {
        let store = try makeStore()
        let first = try BrewPhotoFixtures.brew(in: store)
        let second = try BrewPhotoFixtures.brew(in: store, entry: first.shelfEntry, serverID: "01JD00000000000000000BREW2")
        let third = try BrewPhotoFixtures.brew(in: store, entry: first.shelfEntry, serverID: "01JD00000000000000000BREW3")
        let shared = try store.addBrewPhoto(
            toBrewsWithLocalIDs: [first.localID, second.localID, third.localID], jpeg: try BrewPhotoFixtures.photo(), createdAt: BrewPhotoFixtures.at(minute: 0)
        )
        let own = try addPhotos(1, to: second, in: store, from: 5)
        let model = try makeModel(store)
        model.reload()
        XCTAssertEqual(model.tiles.count, 2)
        XCTAssertEqual(model.tiles.first?.id, own.first)
        XCTAssertTrue(shared.map(\.localID).contains(try XCTUnwrap(model.tiles.last?.id)))
    }

    /// M2-T90: the model reads more tiles than two rows show at any width (the view shows the first ones).
    func testTheModelLimitIsAtLeastTwoRowsOfTheWidestGrid() {
        XCTAssertGreaterThanOrEqual(RecentPhotosModel.limit, HomeRecentPhotosLayout.capacity(width: 1400, side: 70))
    }

    func testATileIsLabelledLikeTheGalleryCell() throws {
        let store = try makeStore()
        let brew = try BrewPhotoFixtures.brew(in: store)
        try addPhotos(1, to: brew, in: store)
        let model = try makeModel(store)
        model.reload()
        let label = try XCTUnwrap(model.tiles.first?.accessibilityLabel)
        // The gallery's own label for the same photo.
        let gallery = BrewPhotoGalleryModel(
            store: store,
            vocabulary: try VocabularyStore.load(from: appBundle),
            language: .en,
            locale: Locale(identifier: "en_US"),
            calendar: try StoreFixtures.calendar("Europe/Berlin"),
            bundle: appBundle
        )
        gallery.reload()
        XCTAssertEqual(label, gallery.items.first?.accessibilityLabel)
        XCTAssertTrue(label.contains(" bag, "), label)
    }

    /// M2-T59: the line under a tile is the method and the day, the first and the last part of the
    /// gallery's label, without the bag.
    func testATileHasAShortCaptionWithTheMethodAndTheDay() throws {
        let store = try makeStore()
        let brew = try BrewPhotoFixtures.brew(in: store)
        try addPhotos(1, to: brew, in: store)
        let model = try makeModel(store)
        model.reload()
        let tile = try XCTUnwrap(model.tiles.first)
        let comma = try XCTUnwrap(tile.caption.range(of: ", "), tile.caption)
        let method = String(tile.caption[..<comma.lowerBound])
        let day = String(tile.caption[comma.upperBound...])
        XCTAssertFalse(method.isEmpty)
        XCTAssertFalse(day.isEmpty)
        XCTAssertTrue(tile.accessibilityLabel.hasPrefix(method + ", "), "\(tile.accessibilityLabel) / \(tile.caption)")
        XCTAssertTrue(tile.accessibilityLabel.hasSuffix(", " + day), "\(tile.accessibilityLabel) / \(tile.caption)")
        XCTAssertFalse(tile.caption.contains(" bag"), "the bag is not part of the short caption")
        XCTAssertLessThan(tile.caption.count, tile.accessibilityLabel.count)
    }
}

/// The shelf scene of the title screen in points (M2-T59): its height is read from the screen and
/// never more than a fifth of it, on the small phones too, and it keeps the art's standing line.
final class HomeSceneLayoutTests: XCTestCase {
    typealias Scene = Theme.Art.Scene

    /// M2-T60: both arrows, outline included, lie inside the row's visible bounds, so the list row's clip
    /// cannot cut them, at the common phone widths (the row is narrower than the screen by the list's
    /// margins) and on a wide screen; they do not overlap each other and the page dots have room.
    func testTheArrowsAndTheirOutlineLieInsideTheRowAtCommonPhoneWidths() {
        let outline = HomeSceneLayout.arrowOutline
        for rowWidth in [CGFloat(320), 343, 353, 361, 375, 393, 430, 834] {
            let bounds = CGRect(x: 0, y: 0, width: rowWidth, height: HomeSceneLayout.controlsHeight)
            let frames = HomeSceneLayout.arrowFrames(rowWidth: rowWidth)
            for frame in [frames.previous, frames.next] {
                XCTAssertTrue(bounds.contains(frame), "the arrow \(frame) is inside the row \(bounds)")
                // The outline is drawn inside the frame (`strokeBorder`), so it adds nothing outside it: the
                // frame inside the row is the whole proof. A frame grown by half the line width would be
                // taller than the 44 pt row and fail for a reason that is not in the app.
                XCTAssertLessThan(outline, frame.width / 2, "the outline fits inside the circle")
                XCTAssertGreaterThanOrEqual(frame.width, 44)
                XCTAssertGreaterThanOrEqual(frame.height, 44)
            }
            XCTAssertEqual(frames.previous.minX, HomeSceneLayout.controlsInset)
            XCTAssertEqual(rowWidth - frames.next.maxX, HomeSceneLayout.controlsInset, accuracy: 0.001)
            XCTAssertGreaterThan(frames.next.minX - frames.previous.maxX, 60, "room for the page dots between them")
        }
    }

    /// M2-T161: an arrow that cannot be used looks it; one that can is drawn in full.
    func testADisabledArrowIsDimmedAndAnEnabledOneIsNot() {
        XCTAssertEqual(HomeSceneLayout.arrowOpacity(isEnabled: true), 1)
        XCTAssertLessThanOrEqual(HomeSceneLayout.arrowOpacity(isEnabled: false), 0.5)
        XCTAssertGreaterThanOrEqual(HomeSceneLayout.arrowOpacity(isEnabled: false), 0.3, "still seen as an arrow")
    }

    /// M2-T60: the row's height is the scene's, plus the controls when the carousel is paged.
    func testTheRowHeightIsTheSceneAndTheControls() {
        let layout = HomeSceneLayout(width: 361, screenHeight: 852)
        XCTAssertEqual(layout.rowHeight(hasControls: false), layout.height, accuracy: 0.001)
        XCTAssertEqual(
            layout.rowHeight(hasControls: true),
            layout.height + HomeSceneLayout.controlsSpacing + HomeSceneLayout.controlsHeight,
            accuracy: 0.001
        )
        XCTAssertGreaterThanOrEqual(HomeSceneLayout.controlsHeight, HomeSceneLayout.arrowSide)
    }

    /// A phone: the scene is 497.3 art pixels high (M2-T107), so on the 375 by 667 iPhone SE the height limit decides
    /// (scale 0.2 x 667 / 497.33, 133.4 pt tall, narrower than the row), on the 393 by 852 phones the width does
    /// (393 x 1492 / 3600 = 162.88 pt, 19 % of the screen).
    func testASmallAndALargePhoneKeepTheSceneUnderAFifthOfTheScreen() {
        let small = HomeSceneLayout(width: 375, screenHeight: 667)
        XCTAssertEqual(small.scale, 0.20 * 667 / Scene.sceneHeight, accuracy: 0.0001, "the height limit decides on the SE since M2-T107")
        XCTAssertEqual(small.height, 133.4, accuracy: 0.01)
        XCTAssertLessThanOrEqual(small.height, 0.20 * 667 + 0.001)
        XCTAssertLessThan(small.width, 375)

        let large = HomeSceneLayout(width: 393, screenHeight: 852)
        XCTAssertEqual(large.scale, 393.0 / 1200.0, accuracy: 0.0001)
        XCTAssertEqual(large.height, 162.877, accuracy: 0.01)
        XCTAssertLessThanOrEqual(large.height, 0.20 * 852)
        // Both are smaller than the 170 point tiles of the first title screen.
        XCTAssertLessThan(large.height, 170)
    }

    /// A wide screen: the height limit decides, and the scene is narrower than the width it was offered.
    func testTheHeightLimitDecidesOnAWideOrLowScreen() {
        let pad = HomeSceneLayout(width: 820, screenHeight: 1180)
        XCTAssertEqual(pad.height, 0.20 * 1180, accuracy: 0.01)
        XCTAssertLessThan(pad.width, 820)

        let landscape = HomeSceneLayout(width: 852, screenHeight: 393)
        XCTAssertEqual(landscape.height, 0.20 * 393, accuracy: 0.01)
        XCTAssertLessThan(landscape.width, 852)

        for (width, height) in [(320.0, 568.0), (375, 667), (393, 852), (430, 932), (820, 1180), (1024, 1366), (852, 393)] {
            let layout = HomeSceneLayout(width: CGFloat(width), screenHeight: CGFloat(height))
            XCTAssertLessThanOrEqual(layout.height, CGFloat(0.20 * height) + 0.001, "\(width) by \(height)")
            XCTAssertLessThanOrEqual(layout.width, CGFloat(width) + 0.001, "\(width) by \(height)")
        }
    }

    /// M2-T64: the gear's 44 pt row is reserved above the list (an inset), so the scene has no overlap with it
    /// at any scroll position or text size; the scene's own top inset is 0 and its size is unchanged (at most
    /// a fifth of the screen on 375 by 667 and 393 by 852; the scene does not depend on the text size).
    func testTheGearRowIsReservedAndTheSceneHasNoTopInset() {
        XCTAssertEqual(HomeSceneLayout.carouselTopInset, 0)
        XCTAssertGreaterThanOrEqual(HomeSceneLayout.gearRowHeight, 44)
        for (rowWidth, screenHeight) in [(CGFloat(361), CGFloat(852)), (343, 667)] {
            let layout = HomeSceneLayout(width: rowWidth, screenHeight: screenHeight)
            XCTAssertLessThanOrEqual(layout.height, 0.20 * screenHeight + 0.001)
            XCTAssertEqual(layout.tilesTop, 0)
        }
    }

    /// M2-T65: the score on a bag is the mean with one decimal in the locale's format, nothing without
    /// rated brews; the tile's label adds "Overall x".
    func testTheBagScoreIsOneDecimalInTheLocaleAndNoneWithoutRatedBrews() {
        let us = Locale(identifier: "en_US")
        let de = Locale(identifier: "de_DE")
        XCTAssertEqual(HomeBagScore.text(OverallAverage(mean: 6.94, ratedBrews: 3), locale: us), "6.9")
        XCTAssertEqual(HomeBagScore.text(OverallAverage(mean: 6.94, ratedBrews: 3), locale: de), "6,9")
        XCTAssertEqual(HomeBagScore.text(OverallAverage(mean: 5.8, ratedBrews: 3), locale: us), "5.8")
        XCTAssertEqual(HomeBagScore.text(OverallAverage(mean: 7.0, ratedBrews: 1), locale: us), "7.0")
        XCTAssertNil(HomeBagScore.text(nil, locale: us), "no rated brew: no score and no placeholder")
        XCTAssertEqual(HomeBagScore.accessibilityLabel(title: "Kenya", score: nil), "Kenya")
        let label = HomeBagScore.accessibilityLabel(title: "Kenya", score: "6.9")
        XCTAssertTrue(label.hasPrefix("Kenya, "), label)
        XCTAssertTrue(label.contains("6.9"), label)
        XCTAssertEqual(label, "Kenya, " + L10n.brewListOverall("6.9"))
    }

    func testASizeThatIsNotKnownYetHasNoScene() {
        XCTAssertEqual(HomeSceneLayout(width: 0, screenHeight: 852).scale, 0)
        XCTAssertEqual(HomeSceneLayout(width: 393, screenHeight: 0).scale, 0)
        XCTAssertEqual(HomeSceneLayout(width: -1, screenHeight: -1).height, 0)
    }

    /// The numbers of the art's standing line, scaled: back layer at the top of the shelf, front
    /// layer 10 pixels over it, bags on the back layer's base, the shadow centred under the bag.
    func testTheStandingLineIsTheArtsAtAnyScale() {
        for (width, height) in [(375.0, 667.0), (393.0, 852.0), (820.0, 1180.0)] {
            let layout = HomeSceneLayout(width: CGFloat(width), screenHeight: CGFloat(height))
            let scale = layout.scale
            // A bag's base is 56 pixels below the top of the back layer (the bag is drawn larger since M2-T107, the shelf layers are not).
            XCTAssertEqual(layout.shelfBackTop + CGFloat(Scene.bagBase) * scale, layout.bagHeight, accuracy: 0.001)
            XCTAssertEqual(layout.shelfBackHeight, CGFloat(Scene.backHeight) * scale, accuracy: 0.001)
            // The front layer overlaps the back one by 10 pixels and ends at the bottom of the scene.
            XCTAssertEqual(layout.shelfBackTop + layout.shelfBackHeight - layout.shelfFrontTop, 10 * scale, accuracy: 0.001)
            XCTAssertEqual(layout.shelfFrontTop + layout.shelfFrontHeight, layout.height, accuracy: 0.001)
            // The shadow's top is 19 pixels under the back layer's top, and it is centred under the bag.
            XCTAssertEqual(layout.shadowTop - layout.shelfBackTop, CGFloat(Scene.shadowTop) * scale, accuracy: 0.001)
            XCTAssertEqual(layout.shadowOffsetX + layout.shadowWidth / 2, layout.bagWidth / 2, accuracy: 0.001)
            XCTAssertLessThan(layout.shadowOffsetX, 0)
            // The first tile starts 60 pixels from the end of the shelf (M2-T107).
            XCTAssertEqual(layout.leadingMargin, 60 * scale, accuracy: 0.001)
            // The shadow stays inside the scene.
            XCTAssertLessThanOrEqual(layout.shadowTop + layout.shadowHeight, layout.height + 0.001)
            // The scan card has a bag's footprint (M2-T107), so it stands on the same line.
            XCTAssertEqual(layout.scanHeight, layout.bagHeight, accuracy: 0.001)
        }
    }

    /// The tiles start at the top of the scene: shelfBackTop, the shadow and the front lip are all
    /// measured from there, so the bags stand on the back layer with only 6 px behind the lip.
    func testTheTilesStartAtTheTopOfTheScene() {
        for (width, height) in [(375.0, 667.0), (393.0, 852.0)] {
            let layout = HomeSceneLayout(width: CGFloat(width), screenHeight: CGFloat(height))
            XCTAssertEqual(layout.tilesTop, 0)
            let bagBottom = layout.tilesTop + layout.bagHeight
            XCTAssertEqual(bagBottom - layout.shelfFrontTop, CGFloat(Scene.bagBase - Scene.frontTop) * layout.scale, accuracy: 0.001)
            XCTAssertEqual(bagBottom - layout.shelfFrontTop, 6 * layout.scale, accuracy: 0.001, "6 px of the bag's foot are behind the front lip")
        }
    }

    func testTheNameIsWrittenInsideTheBag() {
        let layout = HomeSceneLayout(width: 393, screenHeight: 852)
        XCTAssertGreaterThan(layout.labelOrigin.x, 0)
        XCTAssertGreaterThan(layout.labelOrigin.y, 0)
        XCTAssertLessThanOrEqual(layout.labelOrigin.x + layout.labelSize.width, layout.bagWidth)
        XCTAssertLessThanOrEqual(layout.labelOrigin.y + layout.labelSize.height, layout.bagHeight)
    }

    /// Owner, M2-T59: the scan icon is at most about 40 % of the tile's width, and Dynamic Type scales it
    /// only up to that cap.
    func testTheScanIconIsAtMostFortyPercentOfTheTile() {
        let tile = HomeSceneLayout(width: 393, screenHeight: 852).bagWidth
        XCTAssertEqual(HomeSceneLayout.scanIconSide(scaled: 26, tileWidth: tile), 26, accuracy: 0.001, "small enough: as scaled")
        XCTAssertEqual(HomeSceneLayout.scanIconSide(scaled: 26 * 3, tileWidth: tile), tile * 0.4, accuracy: 0.001, "capped at 40 %")
        XCTAssertLessThanOrEqual(HomeSceneLayout.scanIconSide(scaled: 500, tileWidth: tile), tile * 0.4 + 0.001)
    }

    /// M2-T90: the name on a bag is two points larger than before (it was 10 pt, capped at 14), still capped.
    func testTheBagNameIsTwoPointsLargerAndStillCapped() {
        XCTAssertEqual(HomeSceneLayout.bagNameBaseSize, 10 + 2)
        XCTAssertEqual(HomeSceneLayout.bagNameLargestSize, 14 + 2)
        XCTAssertEqual(HomeSceneLayout.bagNameSize(scaled: 12), 12, accuracy: 0.001, "the default size is the base")
        XCTAssertGreaterThan(HomeSceneLayout.bagNameSize(scaled: 14), HomeSceneLayout.bagNameSize(scaled: 12), "it scales up")
        XCTAssertEqual(HomeSceneLayout.bagNameSize(scaled: 12 * 5), HomeSceneLayout.bagNameLargestSize, accuracy: 0.001, "capped at the largest")
    }

    /// M2-T90: at the largest size the name shrinks to 16 x 0.6 pt, and four lines of that still fit the label
    /// (the label is about 39.7 by 46.9 pt on a 393 pt phone, a 361 pt row), so a long name without a score is not cut off.
    func testFourLinesOfTheShrunkBagNameFitTheLabel() {
        let label = HomeSceneLayout(width: 361, screenHeight: 852).labelSize
        let shrunk = HomeSceneLayout.bagNameLargestSize * HomeSceneLayout.bagNameMinimumScale
        let needed = shrunk * HomeSceneLayout.bagNameLineHeightFactor * CGFloat(HomeSceneLayout.bagNameLinesWithoutScore)
        XCTAssertLessThanOrEqual(needed, label.height, "four shrunk lines (\(needed) pt) fit the label (\(label.height) pt)")
        XCTAssertGreaterThanOrEqual(shrunk, 14 * 0.7 - 0.25, "no lower than the old floor")
    }

    func testABagKeepsItsPictureAndEveryPictureIsUsed() {
        let id = UUID()
        XCTAssertEqual(HomeBagArt.name(for: id), HomeBagArt.name(for: id))
        XCTAssertEqual(Set(HomeBagArt.names), [Theme.Art.bagKraft, Theme.Art.bagBlack, Theme.Art.bagCream])
        let used = Set((0..<200).map { _ in HomeBagArt.name(for: UUID()) })
        XCTAssertEqual(used, Set(HomeBagArt.names), "random ids reach all three bags")
    }
}

/// The pills (M2-T59): the label wraps, then scales down, so nothing is clipped at the accessibility
/// text sizes; the icon scales only up to a cap; a pill is a 44 point target.
final class TitlePillMetricsTests: XCTestCase {
    func testTheLabelWrapsAndScalesDownInsteadOfClipping() {
        XCTAssertEqual(TitlePillMetrics.lineLimit, 2)
        XCTAssertLessThan(TitlePillMetrics.minimumScaleFactor, 1)
        XCTAssertGreaterThanOrEqual(TitlePillMetrics.minimumScaleFactor, 0.5, "still legible when scaled")
        XCTAssertGreaterThanOrEqual(TitlePillMetrics.minimumHeight, 44)
    }

    /// M14-T35: pills that stand together get one height, side by side in equal widths or one under the other.
    func testPillsThatStandTogetherAreEquallyHighAndWide() {
        let row = EqualHeightPills.frames(count: 2, width: 343, height: 62, stacked: false, spacing: 12)
        XCTAssertEqual(row.count, 2)
        XCTAssertEqual(row[0], CGRect(x: 0, y: 0, width: 165.5, height: 62))
        XCTAssertEqual(row[1], CGRect(x: 177.5, y: 0, width: 165.5, height: 62))
        XCTAssertEqual(row[1].maxX, 343, accuracy: 0.001, "the row fills the width")

        let column = EqualHeightPills.frames(count: 2, width: 343, height: 90, stacked: true, spacing: 12)
        XCTAssertEqual(column[0], CGRect(x: 0, y: 0, width: 343, height: 90))
        XCTAssertEqual(column[1], CGRect(x: 0, y: 102, width: 343, height: 90))

        // One pill alone (no recent brew: Add Brew only) has the whole width.
        XCTAssertEqual(EqualHeightPills.frames(count: 1, width: 343, height: 56, stacked: false, spacing: 12), [CGRect(x: 0, y: 0, width: 343, height: 56)])
        XCTAssertEqual(EqualHeightPills.frames(count: 0, width: 343, height: 56, stacked: false, spacing: 12), [])
        XCTAssertEqual(EqualHeightPills.pillWidth(count: 2, width: 10, stacked: false, spacing: 12), 0, "never negative")
    }

    func testTheIconScalesWithTheTextOnlyUpToACap() {
        XCTAssertEqual(TitlePillMetrics.iconSide(scaled: 30), 30)
        XCTAssertEqual(TitlePillMetrics.iconSide(scaled: 30 * 3), TitlePillMetrics.maximumIconSide)
        XCTAssertEqual(TitlePillMetrics.maximumIconSide, 44)
    }

    func testEachPillHasItsPicture() {
        XCTAssertEqual(TitlePillKind.dark.artName, Theme.Art.pillDark)
        XCTAssertEqual(TitlePillKind.amber.artName, Theme.Art.pillAmber)
    }

    /// The pictures of the pills have the size the stretch maths assumes (700 by 180, round ends of 90).
    func testThePillArtNumbers() {
        XCTAssertEqual(Theme.Art.Pill.width, 700)
        XCTAssertEqual(Theme.Art.Pill.height, 180)
        XCTAssertEqual(Theme.Art.Pill.endWidth, Theme.Art.Pill.height / 2, "round ends are half the height")
        XCTAssertEqual(Theme.Art.Pill.middleWidth, 520)
    }
}


/// The grid of the last brew photos (M2-T90): at most two rows, as many columns as fit the width.
final class HomeRecentPhotosLayoutTests: XCTestCase {
    func testAnIphoneWidthFitsFourColumnsAndShowsEightTiles() {
        // 393 pt wide, 16 pt list margins: 361 pt; a tile is 70 + 8 = 78 pt wide with 6 pt between: 4 columns.
        let width: CGFloat = 393 - 32
        XCTAssertEqual(HomeRecentPhotosLayout.columns(width: width, side: 70), 4)
        XCTAssertEqual(HomeRecentPhotosLayout.capacity(width: width, side: 70), 8)
    }

    func testALargerSideFitsFewerColumnsAndAWiderRowMore() {
        let width: CGFloat = 361
        XCTAssertLessThanOrEqual(HomeRecentPhotosLayout.columns(width: width, side: 84), HomeRecentPhotosLayout.columns(width: width, side: 70))
        XCTAssertGreaterThan(HomeRecentPhotosLayout.columns(width: 700, side: 70), HomeRecentPhotosLayout.columns(width: width, side: 70))
    }

    func testTheTilesAlwaysFitTheWidthAndAreAtLeastOneColumn() {
        for width in stride(from: CGFloat(100), through: 1200, by: 37) {
            for side in [CGFloat(70), 77, 84] {
                let columns = HomeRecentPhotosLayout.columns(width: width, side: side)
                XCTAssertGreaterThanOrEqual(columns, 1)
                let used = CGFloat(columns) * HomeRecentPhotosLayout.tileWidth(side: side) + CGFloat(columns - 1) * HomeRecentPhotosLayout.spacing
                if columns > 1 {
                    XCTAssertLessThanOrEqual(used, width + 0.01, "width \(width), side \(side)")
                }
                XCTAssertEqual(HomeRecentPhotosLayout.capacity(width: width, side: side), columns * 2)
            }
        }
        XCTAssertEqual(HomeRecentPhotosLayout.columns(width: 0, side: 70), 1)
    }

    func testAtAccessibilitySizesAtMostTwoPhotosShow() {
        XCTAssertEqual(HomeRecentPhotosLayout.accessibilityCapacity(), 2)
    }

    // MARK: - The page slide (M2-T131)

    func testAPageChangeSlidesAndReduceMotionDoesNot() {
        XCTAssertEqual(HomeCarouselMotion.slide(reduceMotion: false), .easeInOut(duration: 0.35), "the row slides")
        XCTAssertNil(HomeCarouselMotion.slide(reduceMotion: true), "no slide with Reduce Motion")
        XCTAssertGreaterThan(HomeCarouselMotion.settlePause, .seconds(HomeCarouselMotion.slideDuration), "the leaving page stays until the slide is over")
    }

    func testAtRestOnlyTheShownPageIsBuilt() {
        let slide = HomePageSlide(page: 1)
        XCTAssertFalse(slide.isSliding)
        XCTAssertEqual(slide.offsetPage, 1)
        XCTAssertEqual((0..<9).filter { slide.isBuilt(index: $0, perPage: 3) }, [3, 4, 5])
    }

    func testTheLeavingAndTheArrivingPageAreBuiltForTheWholeSlide() {
        var slide = HomePageSlide(page: 0)
        slide.prepare(to: 1)
        XCTAssertTrue(slide.isSliding)
        XCTAssertEqual(slide.offsetPage, 0, "the arriving page is built before the row moves")
        XCTAssertEqual(slide.builtPages, 0...1)
        slide.settle(generation: slide.generation)
        XCTAssertEqual(slide.builtPages, 0...1, "nothing is taken away before the row has moved")
        slide.start(generation: slide.generation)
        XCTAssertEqual(slide.offsetPage, 1)
        XCTAssertEqual((0..<9).filter { slide.isBuilt(index: $0, perPage: 3) }, [0, 1, 2, 3, 4, 5], "both pages move")
        slide.settle(generation: slide.generation)
        XCTAssertFalse(slide.isSliding)
        XCTAssertEqual((0..<9).filter { slide.isBuilt(index: $0, perPage: 3) }, [3, 4, 5], "the page that left is gone")
    }

    func testASlideBackBuildsThePreviousPage() {
        var slide = HomePageSlide(page: 2)
        slide.prepare(to: 1)
        XCTAssertEqual(slide.builtPages, 1...2)
        slide.start(generation: slide.generation)
        slide.settle(generation: slide.generation)
        XCTAssertEqual(slide, { var rest = HomePageSlide(page: 2); rest.jump(to: 1); return rest }())
    }

    func testAQuickSecondChangeKeepsEveryPageOnScreenAndDropsTheEarlierSteps() {
        var slide = HomePageSlide(page: 0)
        slide.prepare(to: 1)
        let first = slide.generation
        slide.start(generation: first)
        slide.prepare(to: 2)
        XCTAssertEqual(slide.builtPages, 0...2, "the first page may still be on screen")
        XCTAssertEqual(slide.offsetPage, 1)
        slide.settle(generation: first)
        slide.start(generation: first)
        XCTAssertEqual(slide.builtPages, 0...2, "the first change's end does nothing")
        XCTAssertEqual(slide.offsetPage, 1)
        slide.start(generation: slide.generation)
        slide.settle(generation: slide.generation)
        XCTAssertEqual(slide.builtPages, 2...2)
        XCTAssertEqual(slide.offsetPage, 2)
    }

    func testThereAndBackBeforeTheRowMovedEndsOnTheFirstPage() {
        var slide = HomePageSlide(page: 0)
        slide.prepare(to: 1)
        slide.prepare(to: 0)
        XCTAssertEqual(slide.targetPage, 0)
        XCTAssertTrue(slide.isSliding, "the second page is still to be taken away")
        slide.start(generation: slide.generation)
        slide.settle(generation: slide.generation)
        XCTAssertEqual(slide.builtPages, 0...0)
        XCTAssertFalse(slide.isSliding)
    }

    func testTheSamePageAgainIsNoChange() {
        var slide = HomePageSlide(page: 1)
        slide.prepare(to: 1)
        XCTAssertEqual(slide, HomePageSlide(page: 1))
    }

    func testAJumpIsAtRestAtOnceAndCancelsASlide() {
        var slide = HomePageSlide(page: 0)
        slide.prepare(to: 1)
        let old = slide.generation
        slide.jump(to: 2)
        XCTAssertFalse(slide.isSliding)
        XCTAssertEqual(slide.offsetPage, 2)
        XCTAssertEqual(slide.builtPages, 2...2)
        slide.start(generation: old)
        XCTAssertEqual(slide.offsetPage, 2)
    }

    func testPagesStandOneSceneWidthApartSoNoNeighbourTileIsInTheScene() {
        for width: CGFloat in [320, 343, 375, 393, 430] {
            let layout = HomeSceneLayout(width: width, screenHeight: 900)
            let stride = layout.pageStride(perPage: 3)
            XCTAssertEqual(stride, layout.width, accuracy: 0.01)
            XCTAssertEqual(layout.pageGap(perPage: 3) + 3 * (layout.bagWidth + layout.tileGap), stride, accuracy: 0.01)
            XCTAssertGreaterThan(layout.pageGap(perPage: 3), 0)
            // The next page's first tile starts at or past the scene's end, the previous page's last ends before it.
            XCTAssertGreaterThanOrEqual(layout.tileFrame(index: 0).minX + stride, layout.width)
            XCTAssertLessThanOrEqual(layout.tileFrame(index: 2).maxX - stride, 0)
        }
    }
}
