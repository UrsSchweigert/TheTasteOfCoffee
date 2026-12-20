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
        var bean = StoredBean(API.Bean(
            beanId: beanID,
            vocabularyVersion: Vocabulary.version,
            verified: false,
            barcode: nil,
            openFoodFactsMatch: false,
            openFoodFacts: nil,
            pickedAttributes: API.BeanAttributes(process: try StoreFixtures.first(Vocabulary.Process.self)),
            operatorAttributes: API.BeanAttributes()
        ))
        try store.addBean(&bean, syncState: .synced)
        var bag = StoredShelfEntry(
            API.ShelfEntryInput(vocabularyVersion: Vocabulary.version, beanId: beanID, purchaseDate: try StoreFixtures.day("2026-10-02")),
            serverID: "01JD00000000000000000SHEF2"
        )
        try store.addShelfEntry(&bag, bean: bean, syncState: .synced)
        return bag
    }

    @discardableResult
    private func brew(in store: AccountStore, on entry: StoredShelfEntry, photoAt minutes: [Int]) throws -> StoredBrew {
        var brew = try StoredBrew(try StoreFixtures.brewInput(), serverID: nil)
        try store.addBrew(&brew, shelfEntry: entry)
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

    /// M14-T34: one Brew Shot picture of three brews of a bag is one tile of that bag, and one of another bag whose
    /// brew is in the picture too; the gallery counts it once per bag. Removing it from the brew that stands for
    /// it leaves it with the next one, so the picture stays until its last brew of the bag lets go of it.
    func testAPictureSharedByBrewsOfABagIsShownOncePerBag() throws {
        let store = try makeStore()
        let first = try StoreFixtures.syncedShelfEntry(in: store)
        let second = try secondBag(in: store)
        let brews = try [brew(in: store, on: first, photoAt: []), brew(in: store, on: first, photoAt: [1]), brew(in: store, on: first, photoAt: [])]
        let other = try brew(in: store, on: second, photoAt: [])
        let shared = try store.addBrewPhoto(
            toBrewsWithLocalIDs: brews.map(\.localID) + [other.localID], jpeg: try BrewPhotoFixtures.photo(), createdAt: BrewPhotoFixtures.at(minute: 5)
        )
        XCTAssertEqual(shared.count, 4)

        let ofFirst = try model(first, store)
        XCTAssertEqual(minutes(ofFirst), [5, 1], "the shared picture once, then the brew's own photo")
        XCTAssertEqual(minutes(try model(second, store)), [5])

        let vocabulary = try VocabularyStore.load(from: Bundle(for: AppBundleToken.self))
        let gallery = BrewPhotoGalleryModel(store: store, vocabulary: vocabulary, language: .en)
        gallery.reload()
        XCTAssertEqual(gallery.allItems.count, 5, "a record per brew")
        XCTAssertEqual(gallery.count, 3, "the shared picture once per bag, and the own photo")
        gallery.bagFilter = first.localID
        XCTAssertEqual(gallery.count, 2)

        // The tile's record is removed: the picture is still on two brews of the bag, so the tile stays.
        let shown = try XCTUnwrap(ofFirst.items.first)
        try store.deleteBrewPhoto(localID: shown.id)
        ofFirst.reload()
        XCTAssertEqual(minutes(ofFirst), [5, 1])
        XCTAssertNotEqual(ofFirst.items.first?.id, shown.id)
        XCTAssertNotNil(ofFirst.items.first?.fileURL, "the file is kept for the others")
    }

    func testTheSameFileIsMergedOnlyWithinOneBagAndNeverWithoutAName() {
        let bag = UUID()
        let otherBag = UUID()
        func item(_ file: String, _ bag: UUID?) -> BrewPhotoGalleryItem {
            BrewPhotoGalleryItem(
                id: UUID(), brewLocalID: UUID(), createdAt: BrewPhotoFixtures.start, method: nil, shelfEntryID: bag,
                fileURL: nil, accessibilityLabel: file, fileName: file
            )
        }
        let items = [item("a.jpg", bag), item("a.jpg", bag), item("a.jpg", otherBag), item("b.jpg", bag), item("", bag), item("", bag), item("a.jpg", nil), item("a.jpg", nil)]
        let once = BrewPhotoGalleryItem.oncePerBag(items)
        XCTAssertEqual(once.map(\.id), [items[0], items[2], items[3], items[4], items[5], items[6]].map(\.id))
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
