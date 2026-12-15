import XCTest
@testable import Cupmark

/// The Repeat of a bag's row in "Your bags" (M14-T12): the icon at the row's end and the swipe action are offered
/// under one rule, so the visible twin never shows where the swipe has nothing.
final class ShelfRowActionsTests: XCTestCase {
    func testACurrentBagOffersRepeatWhileThereIsABrewToRepeat() {
        XCTAssertTrue(ShelfRowActions.offersRepeat(isFinished: false, canRepeatLastBrew: true))
    }

    func testNoRepeatWithoutABrewToRepeat() {
        XCTAssertFalse(ShelfRowActions.offersRepeat(isFinished: false, canRepeatLastBrew: false), "a device without a brew has nothing to repeat")
    }

    func testAFinishedBagOffersNoRepeat() {
        XCTAssertFalse(ShelfRowActions.offersRepeat(isFinished: true, canRepeatLastBrew: true), "the Finished sub-group is unchanged")
        XCTAssertFalse(ShelfRowActions.offersRepeat(isFinished: true, canRepeatLastBrew: false))
    }

    /// The model's answer follows the store: no brew on the device, no Repeat on any row.
    @MainActor
    func testTheShelfModelSaysWhetherThereIsABrewToRepeat() throws {
        let store = try AccountStore.inMemory()
        var bean = StoredBean(try StoreFixtures.bean())
        try store.addBean(&bean, syncState: .synced)
        var entry = StoredShelfEntry(try StoreFixtures.shelfEntryInput(), serverID: FakeSyncBackend.id(700))
        try store.addShelfEntry(&entry, bean: bean, syncState: .synced)
        let model = ShelfModel(store: store)
        model.reload()
        XCTAssertFalse(model.canRepeatLastBrew)
        XCTAssertFalse(ShelfRowActions.offersRepeat(isFinished: false, canRepeatLastBrew: model.canRepeatLastBrew))

        var brew = try StoredBrew(try StoreFixtures.brewInput(brewedAt: "2026-11-24T08:30:00.000Z"), serverID: FakeSyncBackend.id(701))
        try store.addBrew(&brew, shelfEntry: entry, syncState: .synced)
        model.reload()
        XCTAssertTrue(model.canRepeatLastBrew)
        XCTAssertTrue(ShelfRowActions.offersRepeat(isFinished: false, canRepeatLastBrew: model.canRepeatLastBrew))
    }

    /// The icon's label is the short word of the bag screen's Repeat button, in both languages.
    func testTheIconsLabelIsRepeatInBothLanguages() throws {
        let app = Bundle(for: AppBundleToken.self)
        for (language, word) in [("en", "Repeat"), ("de", "Nochmal")] {
            let bundle = try XCTUnwrap(app.path(forResource: language, ofType: "lproj").flatMap(Bundle.init(path:)))
            XCTAssertEqual(bundle.localizedString(forKey: "shelf.entry.action.repeat", value: nil, table: nil), word)
        }
    }
}
