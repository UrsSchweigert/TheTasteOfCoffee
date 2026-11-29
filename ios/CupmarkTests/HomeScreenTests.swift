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

    func testUpdateKeepsASelectionThatIsStillThereAndFallsBackToScanOtherwise() {
        let model = HomeCarouselModel(bagIDs: [first, second])
        model.select(index: 2)
        model.update(bagIDs: [third, first, second])
        XCTAssertEqual(model.selection, .bag(second), "the selection follows its bag, not its index")
        XCTAssertEqual(model.selectedIndex, 3)
        model.update(bagIDs: [third])
        XCTAssertEqual(model.selection, .scan, "the selected bag is gone")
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
}

/// The Cup Shot of the title screen (M2-T55): which brew the photo belongs to, the way to choose
/// another, availability, and the photo going through the brew photos flow of M2-T42b.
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

    private func makeModel(
        _ store: AccountStore,
        camera: LabelPhotoCameraAvailability = .available,
        now: String = "2026-11-25T18:00:00Z"
    ) throws -> CupShotModel {
        let moment = try XCTUnwrap(ISO8601DateFormatter().date(from: now))
        let photo = try BrewPhotoFixtures.photo()
        return CupShotModel(
            store: store,
            vocabulary: try VocabularyStore.load(from: appBundle),
            language: .en,
            camera: FakeHomeCamera(camera),
            locale: Locale(identifier: "en_US"),
            calendar: try calendar(),
            bundle: appBundle,
            now: { moment },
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

    func testWithoutABrewTheCupShotIsNotOffered() throws {
        let store = try makeStore()
        let model = try makeModel(store)
        model.reload()
        XCTAssertNil(model.target)
        XCTAssertTrue(model.candidates.isEmpty)
        XCTAssertFalse(model.canTakePhoto)
        model.start()
        XCTAssertFalse(model.isCapturing, "no camera without a brew to attach the photo to")
    }

    func testTheDefaultIsTheBrewJustAddedToday() throws {
        let store = try makeStore()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        let older = try addBrew(store, at: "2026-11-20T08:00:00Z", entry: entry)
        let today = try addBrew(store, at: "2026-11-25T08:00:00Z", entry: entry)
        let model = try makeModel(store)
        model.reload()
        XCTAssertEqual(model.candidates.map(\.id), [today.localID, older.localID], "newest first")
        XCTAssertEqual(model.targetID, today.localID)
        XCTAssertFalse(model.hasChosen)
        XCTAssertTrue(model.canChoose)
        XCTAssertTrue(model.canTakePhoto)
    }

    func testWithNoBrewTodayTheDefaultIsTheNewestBrew() throws {
        let store = try makeStore()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        try addBrew(store, at: "2026-11-01T08:00:00Z", entry: entry)
        let newest = try addBrew(store, at: "2026-11-10T08:00:00Z", entry: entry)
        let model = try makeModel(store, now: "2026-11-25T18:00:00Z")
        model.reload()
        XCTAssertEqual(model.targetID, newest.localID)
    }

    func testTheUserCanChooseAnotherBrewAndTheChoiceHoldsAcrossReloads() throws {
        let store = try makeStore()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        let older = try addBrew(store, at: "2026-11-20T08:00:00Z", entry: entry)
        let newest = try addBrew(store, at: "2026-11-25T08:00:00Z", entry: entry)
        let model = try makeModel(store)
        model.reload()
        model.choose(older.localID)
        XCTAssertEqual(model.targetID, older.localID)
        XCTAssertTrue(model.hasChosen)
        model.reload()
        XCTAssertEqual(model.targetID, older.localID)
        // Choosing the default again is no choice.
        model.choose(newest.localID)
        XCTAssertFalse(model.hasChosen)
        XCTAssertEqual(model.targetID, newest.localID)
        // A brew that is not offered changes nothing.
        model.choose(UUID())
        XCTAssertEqual(model.targetID, newest.localID)
    }

    func testAChosenBrewThatIsGoneFallsBackToTheDefault() throws {
        let store = try makeStore()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        let older = try addBrew(store, at: "2026-11-20T08:00:00Z", entry: entry)
        let newest = try addBrew(store, at: "2026-11-25T08:00:00Z", entry: entry)
        let model = try makeModel(store)
        model.reload()
        model.choose(older.localID)
        try store.markDeleted(older)
        model.reload()
        XCTAssertEqual(model.targetID, newest.localID)
        XCTAssertFalse(model.hasChosen)
    }

    func testTheMenuOffersAtMostEightBrews() throws {
        let store = try makeStore()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        for day in 1...10 {
            try addBrew(store, at: String(format: "2026-11-%02dT08:00:00Z", day), entry: entry)
        }
        let model = try makeModel(store)
        model.reload()
        XCTAssertEqual(model.candidates.count, CupShotModel.candidateLimit)
    }

    func testTheCameraIsNotOpenedWithoutACameraOrWithAccessDenied() throws {
        let store = try makeStore()
        try addBrew(store, at: "2026-11-25T08:00:00Z")
        for availability in [LabelPhotoCameraAvailability.unavailable, .permissionDenied] {
            let model = try makeModel(store, camera: availability)
            model.reload()
            XCTAssertNotNil(model.target)
            XCTAssertFalse(model.canTakePhoto, "\(availability)")
            model.start()
            XCTAssertFalse(model.isCapturing, "\(availability)")
        }
    }

    func testAPhotoIsStoredOnTheTargetBrewThroughTheBrewPhotosFlow() async throws {
        let store = try makeStore()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        let older = try addBrew(store, at: "2026-11-20T08:00:00Z", entry: entry)
        let newest = try addBrew(store, at: "2026-11-25T08:00:00Z", entry: entry)
        let model = try makeModel(store)
        model.reload()
        model.start()
        XCTAssertTrue(model.isCapturing)
        let queued = try store.outboxOperations().count

        await model.add(try capture())

        XCTAssertFalse(model.isCapturing)
        XCTAssertEqual(model.outcome, .saved)
        XCTAssertEqual(try store.brewPhotos(of: newest).count, 1)
        XCTAssertEqual(try store.brewPhotos(of: older).count, 0)
        XCTAssertEqual(try store.outboxOperations().count, queued, "nothing about a photo is queued")

        // A chosen brew gets the next one.
        model.choose(older.localID)
        await model.add(try capture())
        XCTAssertEqual(try store.brewPhotos(of: older).count, 1)
    }

    func testAFailureIsReportedAndNothingIsStored() async throws {
        let store = try makeStore()
        let brew = try addBrew(store, at: "2026-11-25T08:00:00Z")
        let model = try makeModel(store)
        model.reload()
        // The brew has the most photos it can hold.
        let photo = try BrewPhotoFixtures.photo()
        for minute in 0..<BrewPhotoLimits.maxPerBrew {
            try store.addBrewPhoto(to: brew, jpeg: photo, createdAt: BrewPhotoFixtures.at(minute: minute))
        }
        await model.add(try capture())
        XCTAssertEqual(model.outcome, .failed(.limitReached))
        XCTAssertEqual(try store.brewPhotos(of: brew).count, BrewPhotoLimits.maxPerBrew)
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

    private func makeModel(_ store: AccountStore) throws -> RecentPhotosModel {
        RecentPhotosModel(
            store: store,
            vocabulary: try VocabularyStore.load(from: appBundle),
            language: .en,
            locale: Locale(identifier: "en_US"),
            calendar: try StoreFixtures.calendar("Europe/Berlin"),
            bundle: appBundle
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

    func testOnlyTheNewestFourAreShownNewestFirst() throws {
        let store = try makeStore()
        let first = try BrewPhotoFixtures.brew(in: store)
        let second = try BrewPhotoFixtures.brew(in: store, entry: first.shelfEntry, serverID: nil)
        let firstIDs = try addPhotos(3, to: first, in: store, from: 0)
        let newest = try addPhotos(3, to: second, in: store, from: 10)
        let model = try makeModel(store)
        model.reload()
        XCTAssertEqual(model.tiles.count, RecentPhotosModel.limit)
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

    /// A phone: the width decides. The iPhone SE is 375 by 667 points, the larger phones 393 by 852.
    func testASmallAndALargePhoneKeepTheSceneUnderAFifthOfTheScreen() {
        let small = HomeSceneLayout(width: 375, screenHeight: 667)
        XCTAssertEqual(small.scale, 375.0 / 1200.0, accuracy: 0.0001, "the width decides on a phone")
        XCTAssertEqual(small.height, 120, accuracy: 0.01)
        XCTAssertLessThanOrEqual(small.height, 0.20 * 667)

        let large = HomeSceneLayout(width: 393, screenHeight: 852)
        XCTAssertEqual(large.scale, 393.0 / 1200.0, accuracy: 0.0001)
        XCTAssertEqual(large.height, 125.76, accuracy: 0.01)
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
            // A bag's base is 56 pixels below the top of the back layer.
            XCTAssertEqual(layout.shelfBackTop + CGFloat(Scene.bagBase) * scale, layout.bagHeight, accuracy: 0.001)
            XCTAssertEqual(layout.shelfBackHeight, CGFloat(Scene.backHeight) * scale, accuracy: 0.001)
            // The front layer overlaps the back one by 10 pixels and ends at the bottom of the scene.
            XCTAssertEqual(layout.shelfBackTop + layout.shelfBackHeight - layout.shelfFrontTop, 10 * scale, accuracy: 0.001)
            XCTAssertEqual(layout.shelfFrontTop + layout.shelfFrontHeight, layout.height, accuracy: 0.001)
            // The shadow's top is 19 pixels under the back layer's top, and it is centred under the bag.
            XCTAssertEqual(layout.shadowTop - layout.shelfBackTop, CGFloat(Scene.shadowTop) * scale, accuracy: 0.001)
            XCTAssertEqual(layout.shadowOffsetX + layout.shadowWidth / 2, layout.bagWidth / 2, accuracy: 0.001)
            XCTAssertLessThan(layout.shadowOffsetX, 0)
            // The first bag's base is at least 110 pixels from the end of the shelf.
            XCTAssertGreaterThanOrEqual(layout.leadingMargin, CGFloat(Scene.endInset) * scale - 0.001)
            // The shadow stays inside the scene.
            XCTAssertLessThanOrEqual(layout.shadowTop + layout.shadowHeight, layout.height + 0.001)
            // The scan card is lower than a bag, so it stands on the same line.
            XCTAssertLessThan(layout.scanHeight, layout.bagHeight)
        }
    }

    /// The tiles start at the top of the scene: shelfBackTop, the shadow and the front lip are all
    /// measured from there, so the bags stand on the back layer with only 6 px behind the lip.
    func testTheTilesStartAtTheTopOfTheScene() {
        for (width, height) in [(375.0, 667.0), (393.0, 852.0)] {
            let layout = HomeSceneLayout(width: CGFloat(width), screenHeight: CGFloat(height))
            XCTAssertEqual(layout.tilesTop, 0)
            let bagBottom = layout.tilesTop + layout.bagHeight
            XCTAssertEqual(bagBottom - layout.shelfFrontTop, CGFloat(Scene.bagBase - (Scene.backHeight - Scene.frontTop)) * layout.scale, accuracy: 0.001)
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

    /// The last tiles can be scrolled to the leading edge: the empty space after them is the width of
    /// the scroll view without the margin, minus a tile and a gap.
    func testTheTrailingSpaceLetsTheLastTileReachTheLeadingEdge() {
        let layout = HomeSceneLayout(width: 393, screenHeight: 852)
        XCTAssertEqual(layout.trailingSpace, layout.width - layout.leadingMargin - layout.bagWidth - layout.tileGap, accuracy: 0.001)
        XCTAssertGreaterThan(layout.trailingSpace, 0)
    }

    /// Owner, M2-T59: the scan icon is at most about 40 % of the tile's width, and Dynamic Type scales it
    /// only up to that cap.
    func testTheScanIconIsAtMostFortyPercentOfTheTile() {
        let tile = HomeSceneLayout(width: 393, screenHeight: 852).bagWidth
        XCTAssertEqual(HomeSceneLayout.scanIconSide(scaled: 26, tileWidth: tile), 26, accuracy: 0.001, "small enough: as scaled")
        XCTAssertEqual(HomeSceneLayout.scanIconSide(scaled: 26 * 3, tileWidth: tile), tile * 0.4, accuracy: 0.001, "capped at 40 %")
        XCTAssertLessThanOrEqual(HomeSceneLayout.scanIconSide(scaled: 500, tileWidth: tile), tile * 0.4 + 0.001)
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

