import Foundation
import UIKit
import XCTest
@testable import Cupmark

/// The kept looks of CoffeeDB pictures (M14-T59): the 24-hour cache on the phone, its size bound, its backup and
/// protection flags, its off switch, the removal with the account, and the library's use of it.
@MainActor
final class CatalogueBagLookCacheTests: XCTestCase {
    /// A clock the test moves by hand.
    private final class Clock: Sendable {
        private let current: Locked<Date>

        var now: Date {
            get { current.value }
            set { current.value = newValue }
        }

        init(_ now: Date) {
            current = Locked(now)
        }
    }

    private let root = LabelPhotoFixtures.temporaryDirectory()
    private let clock = Clock(Date())
    private var servers: [AnyObject] = []

    override func tearDown() async throws {
        servers = []
        try? FileManager.default.removeItem(at: root)
        // No super call: XCTest\'s own async tearDown only reports success (it does nothing else), and calling it
        // from the main actor would send `self` off it, which Swift 6.1 rejects.
    }

    private var folder: URL {
        root.appending(path: "Looks", directoryHint: .isDirectory)
    }

    private func cache(on: Bool = true, byteLimit: Int = CatalogueBagLookCache.defaultByteLimit) -> CatalogueBagLookCache {
        let clock = clock
        return CatalogueBagLookCache(directory: folder, isOn: on, byteLimit: byteLimit, now: { clock.now })
    }

    private func entry(_ coffeeID: String = "C1", savedAt: Date? = nil, photo: Data? = nil) -> CatalogueBagLookEntry {
        CatalogueBagLookEntry(
            coffeeID: coffeeID,
            imageID: "IMG-\(coffeeID)",
            savedAt: savedAt ?? clock.now,
            record: BagLookRecord(source: "coffee:\(coffeeID)"),
            photo: photo
        )
    }

    // MARK: - The cache itself

    func testAKeptEntryIsReadBackWithItsRecordAndPhoto() throws {
        let kept = entry(photo: Data([1, 2, 3]))
        cache().write(kept)

        XCTAssertEqual(cache().entry(for: "C1"), kept)
        XCTAssertNil(cache().entry(for: "C2"), "another coffee has no entry")
    }

    func testAnEntryIsUsedFor24HoursThenDeletedOnTheNextRead() throws {
        let made = clock.now
        cache().write(entry(savedAt: made))
        let file = cache().url(for: "C1")

        clock.now = made.addingTimeInterval(CatalogueBagLookCache.maxAge - 60)
        XCTAssertNotNil(cache().entry(for: "C1"), "a minute before the 24 hours it is still used")

        clock.now = made.addingTimeInterval(CatalogueBagLookCache.maxAge)
        XCTAssertNil(cache().entry(for: "C1"), "at 24 hours it is no longer used")
        XCTAssertFalse(FileManager.default.fileExists(atPath: file.path(percentEncoded: false)), "and deleted on that read")
    }

    func testAnEntryOfAnotherVersionIsNoEntry() throws {
        var older = entry()
        older.version = CatalogueBagLookEntry.currentVersion + 1
        cache().write(older)
        XCTAssertNil(cache().entry(for: "C1"))
    }

    func testTheFolderAndItsFilesAreExcludedFromBackup() throws {
        cache().write(entry())

        let folderExcluded = try folder.resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup
        let fileExcluded = try cache().url(for: "C1").resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup
        XCTAssertEqual(folderExcluded, true)
        XCTAssertEqual(fileExcluded, true)
    }

    func testTheFileIsProtectedUntilTheFirstUnlockWhereTheSystemSaysSo() throws {
        cache().write(entry())
        let attributes = try FileManager.default.attributesOfItem(atPath: cache().url(for: "C1").path(percentEncoded: false))
        // The simulator may not report a protection class; a device does, and it must be the complete one.
        if let protection = attributes[.protectionKey] as? FileProtectionType {
            XCTAssertEqual(protection, .complete)
        }
    }

    func testTheFolderStaysWithinItsByteLimitAndTheOldestGoFirst() throws {
        let photo = Data(repeating: 7, count: 4_000)
        let limited = cache(byteLimit: 10_000)
        for coffee in ["A", "B", "C"] {
            limited.write(entry(coffee, photo: photo))
            Thread.sleep(forTimeInterval: 0.02)
        }

        XCTAssertLessThanOrEqual(limited.totalBytes, 10_000)
        XCTAssertNotNil(limited.entry(for: "C"), "the newest is kept")
        XCTAssertNil(limited.entry(for: "A"), "the oldest went first")
    }

    func testSwitchedOffNothingIsWrittenOrRead() throws {
        let off = cache(on: false)
        off.write(entry())

        XCTAssertFalse(FileManager.default.fileExists(atPath: folder.path(percentEncoded: false)), "no folder, no file")
        XCTAssertNil(off.entry(for: "C1"))

        // An entry kept by a switched-on build is not read by a switched-off one either.
        cache().write(entry())
        XCTAssertNil(off.entry(for: "C1"))
    }

    func testTheProductionGateIsOffForAnAppStoreBuildAndOnForDebugAndTestFlight() {
        let appStore = TestDataGate(TestDataGate.Environment(isDebugBuild: false, receiptFileName: "receipt"))
        let testFlight = TestDataGate(TestDataGate.Environment(isDebugBuild: false, receiptFileName: "sandboxReceipt"))
        let debug = TestDataGate(TestDataGate.Environment(isDebugBuild: true, receiptFileName: nil))
        XCTAssertFalse(appStore.isOpen, "the App Store build keeps no look until the lawyer's check")
        XCTAssertTrue(testFlight.isOpen)
        XCTAssertTrue(debug.isOpen)
    }

    /// Account removal and "delete my data" take the folder with them (`AccountLocalData.removeCaches`).
    func testRemovingTheCachesDeletesTheFolder() throws {
        cache().write(entry())
        let local = AccountLocalData(
            storesDirectory: root.appending(path: "Stores", directoryHint: .isDirectory),
            labelPhotos: LabelPhotoFolders(root: root),
            brewPhotos: BrewPhotoFolders(root: root.appending(path: "BrewPhotos", directoryHint: .isDirectory)),
            catalogueImages: nil,
            catalogueBagLooks: folder,
            forgetEntitlement: {},
            forgetPlacementEvents: {}
        )

        local.removeCaches()

        XCTAssertFalse(FileManager.default.fileExists(atPath: folder.path(percentEncoded: false)))
        XCTAssertNil(cache().entry(for: "C1"))
    }

    // MARK: - The library

    private var ownFiles: BagLookStore {
        BagLookStore(directory: root.appending(path: "Own", directoryHint: .isDirectory))
    }

    private nonisolated static let pickedCoffeeID = "01JD0000000000000000000CF1"
    private nonisolated static let pickedPictureID = "01JD0000000000000000000PC1"

    private func makeStore(maskRect: CGRect? = BagLookFixtures.package, onMask: @escaping @Sendable () -> Void = {}) throws -> AccountStore {
        let store = try AccountStore.inMemory()
        store.packageVision = BagLookFixtures.vision(maskRect: maskRect, onMask: onMask)
        return store
    }

    /// A synced bag of a CoffeeDB coffee, as the roaster's list adds it (M7-T27): no own photo, no Open Food Facts picture.
    private func bagOfCatalogueCoffee(in store: AccountStore) throws -> StoredShelfEntry {
        var api = try StoreFixtures.bean()
        api.barcode = nil
        api.openFoodFacts = nil
        api.openFoodFactsMatch = false
        api.catalogueCoffee = API.BeanCatalogueCoffee(
            catalogueCoffeeId: Self.pickedCoffeeID,
            name: "Picked Lot",
            coffeedbUrl: "https://coffeedb.pro/coffees/00000000-0000-0000-0000-000000000000"
        )
        var bean = StoredBean(api)
        try store.addBean(&bean, syncState: .synced)
        var entry = StoredShelfEntry(try StoreFixtures.shelfEntryInput(), serverID: StoreFixtures.shelfEntryID)
        try store.addShelfEntry(&entry, bean: bean, syncState: .synced)
        return entry
    }

    private func holdPickedCoffee(in store: AccountStore) {
        store.catalogueSession.hold(API.CatalogueCoffeeDetail(
            catalogueCoffeeId: Self.pickedCoffeeID,
            name: "Picked Lot",
            available: true,
            vocabularyVersion: Vocabulary.version,
            prefillAttributes: API.BeanAttributes(),
            imageId: Self.pickedPictureID,
            coffeedbUrl: "https://coffeedb.pro/coffees/00000000-0000-0000-0000-000000000000"
        ))
    }

    /// A picture server that counts its picture requests and answers with `picture`.
    private func pictureServer(_ picture: Data, requests: CatalogueRequestCounter) throws -> APIClient {
        let server = try StubServer { request in
            if request.path.hasSuffix("/catalogue_pictures/\(Self.pickedPictureID)") {
                requests.add()
                return StubResponse(status: 200, body: picture)
            }
            return StubResponse(status: 404)
        }
        servers.append(server)
        return APIClient(baseURL: server.baseURL, tokenProvider: FakeTokenProvider(), session: server.makeSession(), imageCache: nil)
    }

    private func makeLibrary(_ store: AccountStore, cache: CatalogueBagLookCache?) -> BagLookLibrary {
        let clock = clock
        return BagLookLibrary(
            store: store,
            files: ownFiles,
            maker: .app(vision: store.packageVision),
            now: { clock.now },
            diagnostics: BagLookDiagnostics(),
            catalogueCache: cache
        )
    }

    private func refresh(_ library: BagLookLibrary, _ entry: UUID, client: APIClient?) async {
        library.refresh([entry], client: client)
        await library.waitUntilIdle()
    }

    /// The first look of a CoffeeDB bag is made from the picture and kept; the next start shows it with no picture request
    /// and no look work (M14-T59).
    func testAKeptLookIsShownAtOnceWithNoPictureRequestAndNoLookWork() async throws {
        let masks = CatalogueRequestCounter()
        let store = try makeStore(onMask: { masks.add() })
        let entry = try bagOfCatalogueCoffee(in: store)
        holdPickedCoffee(in: store)
        let requests = CatalogueRequestCounter()
        let client = try pictureServer(try BagLookFixtures.jpeg(), requests: requests)

        await refresh(makeLibrary(store, cache: cache()), entry.localID, client: client)
        XCTAssertEqual(requests.value, 1)
        XCTAssertEqual(masks.value, 1)
        XCTAssertNotNil(cache().entry(for: Self.pickedCoffeeID), "the look is kept")

        // The next start: a new library, no network answer at all.
        let next = makeLibrary(store, cache: cache())
        let refused = try pictureServer(Data(), requests: CatalogueRequestCounter())
        next.refresh([entry.localID], client: refused)
        await next.waitUntilIdle()

        XCTAssertNotNil(next.look(of: entry.localID))
        XCTAssertEqual(requests.value, 1, "no picture request from the second start")
        XCTAssertEqual(masks.value, 1, "no look work from the second start")
    }

    /// A fallback look (no outline) keeps the whole picture too, so the stock bag shows it from the kept copy.
    func testAKeptFallbackKeepsItsWholePictureAndShowsItFromTheCopy() async throws {
        let store = try makeStore(maskRect: nil)
        let entry = try bagOfCatalogueCoffee(in: store)
        holdPickedCoffee(in: store)
        let requests = CatalogueRequestCounter()
        let client = try pictureServer(try BagLookFixtures.darkSquareJpeg(), requests: requests)

        await refresh(makeLibrary(store, cache: cache()), entry.localID, client: client)
        XCTAssertNotNil(cache().entry(for: Self.pickedCoffeeID)?.photo, "the whole picture is kept with the fallback")

        let next = makeLibrary(store, cache: cache())
        await refresh(next, entry.localID, client: nil)
        XCTAssertNil(next.look(of: entry.localID), "the fallback is not drawn as a look")
        XCTAssertNotNil(next.photo(of: entry.localID), "the whole picture is on the stock bag")
        XCTAssertEqual(requests.value, 1)
    }

    /// The work of the bags on screen comes first; the order of the others is kept.
    func testTheBagsOnScreenAreWorkedOnBeforeTheHiddenOnes() {
        let a = UUID(), b = UUID(), c = UUID(), d = UUID()
        XCTAssertEqual(BagLookLibrary.prioritized([a, b, c, d], first: [c, a]), [c, a, b, d])
        XCTAssertEqual(BagLookLibrary.prioritized([a, b, c], first: []), [a, b, c])
        XCTAssertEqual(BagLookLibrary.prioritized([a, b], first: [d, b, b]), [b, a], "a bag that does not wait is ignored")
    }

    /// Backgrounding cancels the round; the picture read that was cut short is no failure, and the return carries on
    /// without making the finished look again (M14-T59).
    func testBackgroundingCancelsNothingThatFailsAndTheReturnMakesNoLookAgain() async throws {
        let masks = CatalogueRequestCounter()
        let store = try makeStore(onMask: { masks.add() })
        let entry = try bagOfCatalogueCoffee(in: store)
        holdPickedCoffee(in: store)
        let requests = CatalogueRequestCounter()
        let client = try pictureServer(try BagLookFixtures.jpeg(), requests: requests)
        let diagnostics = BagLookDiagnostics()
        let clock = clock
        let library = BagLookLibrary(
            store: store,
            files: ownFiles,
            maker: .app(vision: store.packageVision),
            now: { clock.now },
            diagnostics: diagnostics,
            catalogueCache: nil
        )

        // The app goes to the background before the round has started: nothing is read.
        library.refresh([entry.localID], client: client)
        library.pauseWork()
        await library.waitUntilIdle()
        XCTAssertNil(library.look(of: entry.localID))
        XCTAssertEqual(requests.value, 0)
        XCTAssertEqual(diagnostics.picturesNotRead, 0, "a cancelled read is no failure")

        // The return: the bag is made once.
        await refresh(library, entry.localID, client: client)
        XCTAssertNotNil(library.look(of: entry.localID))
        XCTAssertEqual(requests.value, 1)
        XCTAssertEqual(diagnostics.picturesNotRead, 0)

        // Another background and return, and a refresh of the whole shelf: no picture and no look work again.
        library.pauseWork()
        library.retryFailed()
        await refresh(library, entry.localID, client: client)
        await refresh(library, entry.localID, client: client)
        XCTAssertNotNil(library.look(of: entry.localID), "a finished look stays")
        XCTAssertEqual(requests.value, 1)
        XCTAssertEqual(masks.value, 1)
    }

    /// A look that is kept is not made again when the app comes back, even with the copy switched off.
    func testAFinishedLookStaysAfterBackgroundingAndNoPictureIsAskedAgain() async throws {
        let store = try makeStore()
        let entry = try bagOfCatalogueCoffee(in: store)
        holdPickedCoffee(in: store)
        let requests = CatalogueRequestCounter()
        let client = try pictureServer(try BagLookFixtures.jpeg(), requests: requests)
        let library = makeLibrary(store, cache: nil)
        await refresh(library, entry.localID, client: client)
        XCTAssertNotNil(library.look(of: entry.localID))

        library.pauseWork()
        library.refresh([entry.localID], client: client)
        await library.waitUntilIdle()

        XCTAssertNotNil(library.look(of: entry.localID), "never the empty outline for a bag with a finished look")
        XCTAssertEqual(requests.value, 1)
    }

    func testSwitchedOffTheLibraryKeepsNoLookAndWritesNoFile() async throws {
        let store = try makeStore()
        let entry = try bagOfCatalogueCoffee(in: store)
        holdPickedCoffee(in: store)
        let client = try pictureServer(try BagLookFixtures.jpeg(), requests: CatalogueRequestCounter())

        let library = makeLibrary(store, cache: cache(on: false))
        await refresh(library, entry.localID, client: client)

        XCTAssertNotNil(library.look(of: entry.localID), "the look is made as always")
        XCTAssertFalse(FileManager.default.fileExists(atPath: folder.path(percentEncoded: false)))
    }
}

/// Counts requests from any thread (the stub server answers off the main actor).
private final class CatalogueRequestCounter: @unchecked Sendable {
    private let lock = NSLock()
    private var count = 0

    var value: Int {
        lock.lock()
        defer { lock.unlock() }
        return count
    }

    func add() {
        lock.lock()
        defer { lock.unlock() }
        count += 1
    }
}
