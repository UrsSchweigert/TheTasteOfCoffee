import XCTest
@testable import Cupmark

/// The blocks of the home screen as a pure function of what the person has (M14-T13): with no bag and no brew, one
/// invitation and "New today" (now "Highlight of the day"); with the first bag, everything in the fixed order of ADR 0089 (M14-T20).
final class HomeBlocksTests: XCTestCase {
    func testWithNoBagAndNoBrewTheHomeScreenIsTheInvitationAndNewToday() {
        let blocks = HomeBlocks.list(bagCount: 0, brewCount: 0)
        XCTAssertEqual(blocks, [.firstBagInvitation, .newToday])
        XCTAssertEqual(blocks.count, 2, "two blocks, where five grey blocks stood")
        for absent in [HomeBlock.shelf, .addBrew, .yourWeek, .nearby, .community, .brewShots, .allBags] {
            XCTAssertFalse(blocks.contains(absent), "\(absent) is not in the first-run layout")
        }
    }

    func testWithTheFirstBagTheBlocksStandInTheFixedOrderOfTheADR() {
        // ADR 0089: shelf, Add Brew, Your week, roasters near you, Highlight of the day, Community, Brew Shots row, All bags row.
        let expected: [HomeBlock] = [.shelf, .addBrew, .yourWeek, .nearby, .newToday, .community, .brewShots, .allBags]
        XCTAssertEqual(HomeBlocks.list(bagCount: 1, brewCount: 0), expected, "one bag, no brew")
        XCTAssertEqual(HomeBlocks.list(bagCount: 1, brewCount: 1), expected, "one bag, one brew")
        XCTAssertEqual(HomeBlocks.all, expected)
    }

    /// The bags are one row now, not a list: the home screen has no block for the list or the photo grid.
    func testTheTitleScreenHasEightBlocksAndTheBagListAndPhotoGridAreBehindRows() {
        XCTAssertEqual(HomeBlocks.all.count, 8)
        XCTAssertEqual(HomeBlocks.all.last, .allBags, "All bags is the last row")
        XCTAssertEqual(HomeBlocks.all.firstIndex(of: .yourWeek), 2, "Your week is right under Add Brew")
    }

    func testTheInvitationIsOnlyForAPersonWithNothingYet() {
        XCTAssertTrue(HomeBlocks.isFirstRun(bagCount: 0, brewCount: 0))
        XCTAssertFalse(HomeBlocks.isFirstRun(bagCount: 1, brewCount: 0))
        XCTAssertFalse(HomeBlocks.isFirstRun(bagCount: 0, brewCount: 1), "a brew on the device: the person has used the app")
        XCTAssertFalse(HomeBlocks.isFirstRun(bagCount: 3, brewCount: 12))
        XCTAssertEqual(HomeBlocks.list(bagCount: 0, brewCount: 1), HomeBlocks.all)
    }

    func testNewTodayStaysInBothLayoutsAndNoBlockStandsTwice() {
        for (bags, brews) in [(0, 0), (1, 0), (1, 1), (5, 40)] {
            let blocks = HomeBlocks.list(bagCount: bags, brewCount: brews)
            XCTAssertTrue(blocks.contains(.newToday), "\(bags)/\(brews): New today stays (ADR 0073)")
            XCTAssertEqual(Set(blocks).count, blocks.count, "\(bags)/\(brews): a block stands twice")
            XCTAssertNotEqual(blocks.contains(.shelf), blocks.contains(.firstBagInvitation), "\(bags)/\(brews): the shelf is the invitation or the bags, never both")
        }
    }

    /// The model's counts: an unread shelf is not an empty one, an empty store is first run, a bag ends it.
    @MainActor
    func testTheShelfModelsCountsDecideTheFirstRun() throws {
        let store = try AccountStore.inMemory()
        let model = ShelfModel(store: store)
        XCTAssertFalse(model.hasLoaded, "not read yet: the screen shows every block")
        model.reload()
        XCTAssertTrue(model.hasLoaded)
        XCTAssertEqual(model.rows.count, 0)
        XCTAssertEqual(model.brewCount, 0)
        XCTAssertEqual(HomeBlocks.list(bagCount: model.rows.count, brewCount: model.brewCount), HomeBlocks.firstRun)

        var bean = StoredBean(try StoreFixtures.bean())
        try store.addBean(&bean, syncState: .synced)
        var entry = StoredShelfEntry(try StoreFixtures.shelfEntryInput(), serverID: FakeSyncBackend.id(710))
        try store.addShelfEntry(&entry, bean: bean, syncState: .synced)
        model.reload()
        XCTAssertEqual(model.rows.count, 1)
        XCTAssertEqual(model.brewCount, 0)
        XCTAssertEqual(HomeBlocks.list(bagCount: model.rows.count, brewCount: model.brewCount), HomeBlocks.all)

        var brew = try StoredBrew(try StoreFixtures.brewInput(brewedAt: "2026-11-24T08:30:00.000Z"), serverID: FakeSyncBackend.id(711))
        try store.addBrew(&brew, shelfEntry: entry, syncState: .synced)
        model.reload()
        XCTAssertEqual(model.brewCount, 1)
        XCTAssertEqual(HomeBlocks.list(bagCount: model.rows.count, brewCount: model.brewCount), HomeBlocks.all)

        // A finished bag is still a bag: no invitation for someone who used up their only bag.
        _ = try store.setFinished(true, for: entry)
        model.reload()
        XCTAssertEqual(model.currentRows.count, 0)
        XCTAssertEqual(HomeBlocks.list(bagCount: model.rows.count, brewCount: model.brewCount), HomeBlocks.all)
    }

    /// The invitation is as wide as a page of bags and stays inside the scene.
    func testTheInvitationIsAsWideAsAPageOfBags() {
        for width: CGFloat in [288, 343, 361, 398] {
            let layout = HomeSceneLayout(width: width, screenHeight: 844)
            XCTAssertEqual(layout.invitationWidth, layout.tileFrame(index: HomeSceneLayout.tilesPerPage - 1).maxX - layout.tileFrame(index: 0).minX, accuracy: 0.01)
            XCTAssertGreaterThan(layout.invitationWidth, 2 * layout.bagWidth, "\(width): large, not a tile")
            XCTAssertLessThanOrEqual(layout.leadingMargin + layout.invitationWidth, layout.width + 0.01, "\(width): inside the scene")
        }
    }

    func testTheInvitationIsInBothLanguages() throws {
        let app = Bundle(for: AppBundleToken.self)
        for (language, text) in [("en", "Add your first bag"), ("de", "Füge deine erste Packung hinzu")] {
            let bundle = try XCTUnwrap(app.path(forResource: language, ofType: "lproj").flatMap(Bundle.init(path:)))
            XCTAssertEqual(bundle.localizedString(forKey: "home.first_bag", value: nil, table: nil), text)
        }
    }
}
