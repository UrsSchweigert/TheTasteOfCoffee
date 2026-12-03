import XCTest
@testable import Cupmark

/// The photo list of one bag (M2-T118): only the photos of that bag's brews, newest first; another bag's photos and
/// those of a removed brew are left out. A real in-memory store with a temporary photo folder per test, fixed dates.
@MainActor
final class BagPhotosModelTests: XCTestCase {
    private let root = BrewPhotoFixtures.temporaryDirectory()

    override func tearDown() {
        try? FileManager.default.removeItem(at: root)
        super.tearDown()
    }

    private func makeStore() throws -> AccountStore {
        let files = BrewPhotoFolders(root: root.appending(path: "BrewPhotos", directoryHint: .isDirectory)).files(for: AccountID(subject: "bag-photos-tests"))
        return try AccountStore.inMemory(brewPhotoFiles: files)
    }

    private func model(_ entry: StoredShelfEntry, _ store: AccountStore) throws -> BagPhotosModel {
        let vocabulary = try VocabularyStore.load(from: Bundle(for: AppBundleToken.self))
        let model = BagPhotosModel(shelfEntry: entry.localID, store: store, vocabulary: vocabulary, language: .en)
        model.reload()
        return model
    }

    private func secondBag(in store: AccountStore) throws -> StoredShelfEntry {
        let beanID = "01JD00000000000000000BEAN2"
        let bean = StoredBean(API.Bean(
            beanId: beanID,
            vocabularyVersion: Vocabulary.version,
            verified: false,
            barcode: nil,
            openFoodFactsMatch: false,
            openFoodFacts: nil,
            pickedAttributes: API.BeanAttributes(process: try StoreFixtures.first(Vocabulary.Process.self)),
            operatorAttributes: API.BeanAttributes()
        ))
        try store.addBean(bean, syncState: .synced)
        let bag = StoredShelfEntry(
            API.ShelfEntryInput(vocabularyVersion: Vocabulary.version, beanId: beanID, purchaseDate: try StoreFixtures.day("2026-10-02")),
            serverID: "01JD00000000000000000SHEF2"
        )
        try store.addShelfEntry(bag, bean: bean, syncState: .synced)
        return bag
    }

    @discardableResult
    private func brew(in store: AccountStore, on entry: StoredShelfEntry, photoAt minutes: [Int]) throws -> StoredBrew {
        let brew = try StoredBrew(try StoreFixtures.brewInput(), serverID: nil)
        try store.addBrew(brew, shelfEntry: entry)
        for minute in minutes {
            try store.addBrewPhoto(to: brew, jpeg: try BrewPhotoFixtures.photo(), createdAt: BrewPhotoFixtures.at(minute: minute))
        }
        return brew
    }

    private func minutes(_ model: BagPhotosModel) -> [Int] {
        model.items.map { item in Int(item.createdAt.timeIntervalSince(BrewPhotoFixtures.start) / 60) }
    }

    func testOnlyThePhotosOfThisBagsBrewsAreListedNewestFirst() throws {
        let store = try makeStore()
        let first = try StoreFixtures.syncedShelfEntry(in: store)
        let second = try secondBag(in: store)
        try brew(in: store, on: first, photoAt: [1, 4])
        try brew(in: store, on: second, photoAt: [2])
        try brew(in: store, on: first, photoAt: [3])

        XCTAssertEqual(minutes(try model(first, store)), [4, 3, 1])
        XCTAssertEqual(minutes(try model(second, store)), [2])
    }

    func testABagWithoutPhotosHasNoneAlthoughAnotherBagHas() throws {
        let store = try makeStore()
        let first = try StoreFixtures.syncedShelfEntry(in: store)
        let second = try secondBag(in: store)
        try brew(in: store, on: first, photoAt: [1])

        let list = try model(second, store)
        XCTAssertTrue(list.items.isEmpty)
        XCTAssertFalse(list.loadFailed)
    }

    func testARemovedBrewsPhotosLeaveAndANewPhotoArrivesOnReload() throws {
        let store = try makeStore()
        let bag = try StoreFixtures.syncedShelfEntry(in: store)
        let removed = try brew(in: store, on: bag, photoAt: [1])
        let kept = try brew(in: store, on: bag, photoAt: [2])
        let list = try model(bag, store)
        XCTAssertEqual(minutes(list), [2, 1])

        try store.markDeleted(removed)
        try store.addBrewPhoto(to: kept, jpeg: try BrewPhotoFixtures.photo(), createdAt: BrewPhotoFixtures.at(minute: 7))
        list.reload()

        XCTAssertEqual(minutes(list), [7, 2])
    }
}
