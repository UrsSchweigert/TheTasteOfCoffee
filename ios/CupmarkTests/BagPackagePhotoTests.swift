import ImageIO
import SwiftData
import XCTest
@testable import Cupmark

/// The package photo of the bag screen (M2-T129): the order of the three sources (the own label photo, the Open Food
/// Facts picture, none), the device's own copy of the label photo (written small, without metadata, out of the backup)
/// and every path that removes it: the bag's removal by the user and by sync, a bean change here and on another
/// device, the sweep at store open, a sign-out that keeps it, account deletion and "Remove Data of Other Accounts".
/// A bag added before M2-T129 has no own copy and falls back without an error.
///
/// Every folder is a temporary one, never the app's own. Every `StubServer` is kept for the whole test.
@MainActor
final class BagPackagePhotoTests: XCTestCase {
    private let root = LabelPhotoFixtures.temporaryDirectory()
    private var servers: [AnyObject] = []

    private var folders: LabelPhotoFolders {
        LabelPhotoFolders(root: root)
    }

    private var bags: BagLabelPhotoStore {
        folders.bags(for: LabelPhotoFixtures.account)
    }

    override func tearDown() {
        servers = []
        try? FileManager.default.removeItem(at: root)
        super.tearDown()
    }

    private struct SaveRefused: Error {}

    private func makeStore() throws -> AccountStore {
        try AccountStore.inMemory(bagLabelPhotos: bags)
    }

    /// A label photo as the encoder makes it for the upload.
    private func uploadJPEG(width: Int = 40, height: Int = 20) throws -> Data {
        try LabelPhotoEncoder.encode(try LabelPhotoEncoderTests.quadrantImage(width: width, height: height), orientation: .up).data
    }

    private func id(_ n: Int) -> String {
        FakeSyncBackend.id(n)
    }

    /// A synced bag of the fixture bean (with an Open Food Facts picture), with its own photo.
    private func bagWithOwnPhoto(in store: AccountStore) throws -> StoredShelfEntry {
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        try bags.write(labelPhoto: try uploadJPEG(), for: entry.localID)
        XCTAssertNotNil(store.bagLabelPhotoFile(ofShelfEntry: entry.localID))
        return entry
    }

    private func catalogueID() throws -> ResourceID {
        try XCTUnwrap(ResourceID(try XCTUnwrap(try StoreFixtures.bean().openFoodFacts?.imageId)))
    }

    // MARK: - The order of the sources

    func testTheOwnPhotoComesFirstThenTheCataloguePicture() throws {
        let own = URL(filePath: "/tmp/own.jpg")
        let catalogue = try catalogueID()

        XCTAssertEqual(BagPackagePhotoSource.candidates(ownPhoto: own, catalogueImageID: catalogue.rawValue), [.own(own), .catalogue(catalogue)])
        XCTAssertEqual(BagPackagePhotoSource.candidates(ownPhoto: nil, catalogueImageID: catalogue.rawValue), [.catalogue(catalogue)])
        XCTAssertEqual(BagPackagePhotoSource.candidates(ownPhoto: own, catalogueImageID: nil), [.own(own)])
        XCTAssertEqual(BagPackagePhotoSource.candidates(ownPhoto: nil, catalogueImageID: nil), [])
        // Only a contract id becomes a path of our API.
        XCTAssertEqual(BagPackagePhotoSource.candidates(ownPhoto: nil, catalogueImageID: "../not-an-id"), [])
    }

    func testAStoredBagWithItsOwnPhotoListsItBeforeTheCataloguePicture() throws {
        let store = try makeStore()
        let entry = try bagWithOwnPhoto(in: store)

        let candidates = BagPackagePhotoSource.candidates(ofShelfEntry: entry.localID, in: store)

        XCTAssertEqual(candidates, [.own(bags.url(of: entry.localID)), .catalogue(try catalogueID())])
    }

    func testABagAddedBeforeTheOwnCopyFallsBackToTheCataloguePictureWithoutAnError() async throws {
        let store = try makeStore()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)

        XCTAssertEqual(BagPackagePhotoSource.candidates(ofShelfEntry: entry.localID, in: store), [.catalogue(try catalogueID())])
        // A store without a photo folder at all reads the same.
        let bare = try AccountStore.inMemory()
        let bareEntry = try StoreFixtures.syncedShelfEntry(in: bare)
        XCTAssertNil(bare.bagLabelPhotoFile(ofShelfEntry: bareEntry.localID))
        XCTAssertEqual(BagPackagePhotoSource.candidates(ofShelfEntry: bareEntry.localID, in: bare), [.catalogue(try catalogueID())])

        let model = BagPackagePhotoModel(entryLocalID: entry.localID, store: store)
        await model.load(pixelSize: 64, readers: readers(catalogue: try uploadJPEG()))
        XCTAssertEqual(model.shown?.source, .catalogue(try catalogueID()))
        XCTAssertEqual(model.shown?.isOwn, false)
    }

    func testABeanWithoutAPictureAndWithoutAnOwnPhotoShowsNone() async throws {
        let store = try makeStore()
        let bean = StoredBean(try StoreFixtures.bean())
        bean.openFoodFactsImageID = nil
        try store.addBean(bean, syncState: .synced)
        let entry = StoredShelfEntry(try StoreFixtures.shelfEntryInput(), serverID: StoreFixtures.shelfEntryID)
        try store.addShelfEntry(entry, bean: bean, syncState: .synced)

        let model = BagPackagePhotoModel(entryLocalID: entry.localID, store: store)
        XCTAssertEqual(model.candidates, [])
        var catalogueReads = 0
        await model.load(pixelSize: 64, readers: readers(catalogue: nil, onCatalogue: { catalogueReads += 1 }))
        XCTAssertNil(model.shown)
        XCTAssertEqual(catalogueReads, 0)
    }

    func testAPendingHitThatWaitsForConfirmationShowsNoCataloguePicture() throws {
        let store = try makeStore()
        // Made on the device, its Open Food Facts hit not confirmed yet (`showsOpenFoodFactsText` is false).
        let bean = StoredBean(barcode: "4006381333931")
        bean.openFoodFactsImageID = try catalogueID().rawValue
        try store.addBean(bean, syncState: .pendingCreate)
        let entry = StoredShelfEntry(try StoreFixtures.shelfEntryInput(), serverID: nil)
        try store.addShelfEntry(entry, bean: bean, syncState: .pendingCreate)

        XCTAssertEqual(BagPackagePhotoSource.candidates(ofShelfEntry: entry.localID, in: store), [])
    }

    func testTheModelShowsTheOwnPhotoAndDoesNotAskTheAPI() async throws {
        let store = try makeStore()
        let entry = try bagWithOwnPhoto(in: store)
        let model = BagPackagePhotoModel(entryLocalID: entry.localID, store: store)
        var catalogueReads = 0

        // The live reader of the own file (ImageIO), and a catalogue reader that counts.
        var readers = BagPackagePhotoModel.Readers.live(client: nil)
        readers.catalogue = { _ in
            catalogueReads += 1
            return nil
        }
        await model.load(pixelSize: 64, readers: readers)

        XCTAssertEqual(model.shown?.source, .own(bags.url(of: entry.localID)))
        XCTAssertEqual(model.shown?.isOwn, true)
        XCTAssertEqual(catalogueReads, 0, "the catalogue picture is not loaded when the own photo shows")
        XCTAssertLessThanOrEqual(max(model.shown?.thumbnail.image.width ?? 0, model.shown?.thumbnail.image.height ?? 0), 64)
    }

    func testAnOwnPhotoThatCannotBeReadFallsBackToTheCataloguePicture() async throws {
        let store = try makeStore()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        // Not a picture.
        try FileManager.default.createDirectory(at: bags.directory, withIntermediateDirectories: true)
        try Data("not a picture".utf8).write(to: bags.url(of: entry.localID))
        let model = BagPackagePhotoModel(entryLocalID: entry.localID, store: store)
        XCTAssertEqual(model.candidates.count, 2)

        await model.load(pixelSize: 64, readers: readers(catalogue: try uploadJPEG()))

        XCTAssertEqual(model.shown?.source, .catalogue(try catalogueID()))
    }

    func testACataloguePictureThatCannotBeLoadedShowsNone() async throws {
        let store = try makeStore()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        let model = BagPackagePhotoModel(entryLocalID: entry.localID, store: store)

        await model.load(pixelSize: 64, readers: readers(catalogue: nil))
        XCTAssertNil(model.shown, "offline or a failed read: nothing, no error")

        await model.load(pixelSize: 64, readers: readers(catalogue: Data("not a picture".utf8)))
        XCTAssertNil(model.shown)
    }

    func testAPhotoWrittenLaterIsShownAfterAReload() async throws {
        let store = try makeStore()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        let model = BagPackagePhotoModel(entryLocalID: entry.localID, store: store)
        XCTAssertEqual(model.candidates, [.catalogue(try catalogueID())])

        let kept = await BagLabelPhotoKeeper.keep(try uploadJPEG(), forShelfEntries: [entry.localID], in: store)
        XCTAssertEqual(kept, [entry.localID])
        model.reload(photoChanged: true)

        XCTAssertEqual(model.candidates.first, .own(bags.url(of: entry.localID)))
        XCTAssertEqual(model.revision, 1)
    }

    /// The catalogue reader answers `data`; the own reader is the live one.
    private func readers(catalogue data: Data?, onCatalogue: @escaping @MainActor () -> Void = {}) -> BagPackagePhotoModel.Readers {
        var readers = BagPackagePhotoModel.Readers.live(client: nil)
        readers.catalogue = { _ in
            onCatalogue()
            return data
        }
        return readers
    }

    // MARK: - The size

    func testThePhotoHasTheSizeOfABagOnTheTitleScreensShelf() {
        for screen in [CGSize(width: 375, height: 667), CGSize(width: 393, height: 852), CGSize(width: 440, height: 956)] {
            let size = BagPackagePhotoSize.bagSize(screen: screen)
            let layout = HomeSceneLayout(width: screen.width - 2 * HomeRecentPhotosLayout.listMargin, screenHeight: screen.height)
            XCTAssertEqual(size.width, layout.bagWidth, accuracy: 0.001)
            XCTAssertEqual(size.height, layout.bagHeight, accuracy: 0.001)
            XCTAssertGreaterThan(size.width, 60, "\(screen): a photo, not a dot")
            XCTAssertLessThan(size.width, screen.width / 3, "\(screen): the name keeps most of the row")
        }
        XCTAssertEqual(BagPackagePhotoSize.bagSize(screen: .zero), .zero)
        XCTAssertEqual(BagPackagePhotoSize.pixelSize(for: CGSize(width: 100, height: 136), displayScale: 3), 408)
    }

    // MARK: - The file

    func testTheOwnCopyIsSmallStrippedNamedByTheBagAndOutOfTheBackup() throws {
        let entry = UUID()
        try bags.write(labelPhoto: try uploadJPEG(width: 3000, height: 2000), for: entry)

        let url = bags.url(of: entry)
        XCTAssertEqual(url.lastPathComponent, "\(entry.uuidString).jpg")
        XCTAssertEqual(url.deletingLastPathComponent().lastPathComponent, LabelPhotoFolders.bagFolderName)
        XCTAssertEqual(url.deletingLastPathComponent().deletingLastPathComponent().lastPathComponent, LabelPhotoFixtures.account.rawValue)
        let data = try Data(contentsOf: url)
        XCTAssertLessThanOrEqual(data.count, BagLabelPhotoLimits.encoding.maxBytes)
        let source = try XCTUnwrap(CGImageSourceCreateWithData(data as CFData, nil))
        let properties = try XCTUnwrap(CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [String: Any])
        let width = try XCTUnwrap(properties[kCGImagePropertyPixelWidth as String] as? Int)
        let height = try XCTUnwrap(properties[kCGImagePropertyPixelHeight as String] as? Int)
        XCTAssertEqual(max(width, height), 1024)
        XCTAssertNil(properties[kCGImagePropertyGPSDictionary as String])
        XCTAssertNil(properties[kCGImagePropertyExifDictionary as String])
        XCTAssertEqual(BrewPhotoFileStore.isExcludedFromBackup(url), true)
        XCTAssertEqual(BrewPhotoFileStore.isExcludedFromBackup(bags.directory), true)
        XCTAssertEqual(bags.entries(), [entry], "no temporary file is left")

        // A second photo replaces the first.
        try bags.write(labelPhoto: try uploadJPEG(width: 40, height: 20), for: entry)
        XCTAssertEqual(bags.entries(), [entry])
        XCTAssertNotEqual(try Data(contentsOf: url), data)
    }

    func testOnlyBagNamesBecomeBags() {
        let entry = UUID()
        XCTAssertEqual(BagLabelPhotoStore.entry(ofFileName: "\(entry.uuidString).jpg"), entry)
        XCTAssertNil(BagLabelPhotoStore.entry(ofFileName: "\(entry.uuidString.lowercased()).jpg"))
        XCTAssertNil(BagLabelPhotoStore.entry(ofFileName: ".\(entry.uuidString).partial"))
        XCTAssertNil(BagLabelPhotoStore.entry(ofFileName: "label.jpg"))
    }

    func testTheKeeperWritesOnlyForBagsThatAreStillThere() async throws {
        let store = try makeStore()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        let gone = UUID()
        let posted = expectation(forNotification: AccountStore.bagLabelPhotoDidChangeNotification, object: store)

        let kept = await BagLabelPhotoKeeper.keep(try uploadJPEG(), forShelfEntries: [entry.localID, gone], in: store)

        XCTAssertEqual(kept, [entry.localID])
        XCTAssertEqual(bags.entries(), [entry.localID], "a bag that is not on the device keeps no photo")
        await fulfillment(of: [posted], timeout: 1)
        // Nothing is queued for the server.
        XCTAssertTrue(try store.outboxOperations().isEmpty)
        XCTAssertTrue(try store.queuedLabelPhotos().isEmpty)
    }

    func testAStoreWithoutAPhotoFolderKeepsNothing() async throws {
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)

        let kept = await BagLabelPhotoKeeper.keep(try uploadJPEG(), forShelfEntries: [entry.localID], in: store)

        XCTAssertTrue(kept.isEmpty)
        XCTAssertFalse(LabelPhotoFixtures.fileExists(root))
    }

    // MARK: - The add flow keeps the photo of the describe screen

    private func makeClient(status: Int = 503) throws -> APIClient {
        let server = try StubServer { _ in StubResponse(status: status) }
        servers.append(server)
        return APIClient(baseURL: server.baseURL, tokenProvider: FakeTokenProvider(), session: server.makeSession(), imageCache: nil)
    }

    func testABagAddedAfterADescriptionWithAPhotoKeepsItAsItsOwnPhoto() async throws {
        let store = try makeStore()
        // Offline: the bean is saved on the device, the bag on the one confirm screen after it.
        let entry = BeanEntryModel(barcode: nil, client: try makeClient(), offlineStore: store)
        await entry.labelPhoto.attach(LabelPhotoCapture(image: try LabelPhotoEncoderTests.quadrantImage(width: 40, height: 20), orientation: .up))

        await entry.save()

        guard case .savedOffline(let beanID) = entry.state else {
            return XCTFail("expected the bean on the device, got \(entry.state)")
        }
        XCTAssertNotNil(entry.keptLabelPhoto, "the photo is held for the bag")
        XCTAssertEqual(entry.labelPhoto.state, .empty)
        let bag = ShelfEntryEditorModel(namedBag: .addStored(beanID), store: store)
        let bagID = try XCTUnwrap(bag.save())
        await entry.keepLabelPhoto(forShelfEntry: bagID, in: store)

        XCTAssertEqual(bags.entries(), [bagID])
        XCTAssertEqual(BagPackagePhotoSource.candidates(ofShelfEntry: bagID, in: store).first, .own(bags.url(of: bagID)))
    }

    func testABeanSavedWithoutAPhotoKeepsNone() async throws {
        let store = try makeStore()
        let entry = BeanEntryModel(barcode: nil, client: try makeClient(), offlineStore: store)

        await entry.save()

        guard case .savedOffline(let beanID) = entry.state else {
            return XCTFail("expected the bean on the device, got \(entry.state)")
        }
        XCTAssertNil(entry.keptLabelPhoto)
        let bagID = try XCTUnwrap(ShelfEntryEditorModel(namedBag: .addStored(beanID), store: store).save())
        await entry.keepLabelPhoto(forShelfEntry: bagID, in: store)
        XCTAssertTrue(bags.entries().isEmpty)
    }

    func testDescribingAPendingBeanGivesItsBagsThePhoto() async throws {
        let store = try makeStore()
        let barcode = try XCTUnwrap(CanonicalBarcode("4006381333931"))
        let bagID = try XCTUnwrap(ShelfEntryEditorModel(namedBag: .addScanned(barcode), store: store).save())
        let beanID = try XCTUnwrap(store.shelfEntry(localID: bagID)?.bean?.localID)
        let entry = BeanEntryModel(barcode: barcode, client: try makeClient(), offlineStore: store, describing: beanID)
        await entry.labelPhoto.attach(LabelPhotoCapture(image: try LabelPhotoEncoderTests.quadrantImage(width: 40, height: 20), orientation: .up))

        await entry.save()

        XCTAssertEqual(entry.state, .savedOffline(beanID))
        XCTAssertEqual(bags.entries(), [bagID])
    }

    // MARK: - Removal with the bag

    func testRemovingASyncedBagRemovesItsPhotoAlthoughTheServerHasNotAnswered() throws {
        let store = try makeStore()
        let entry = try bagWithOwnPhoto(in: store)
        let other = try secondBagWithOwnPhoto(in: store)

        try store.markDeleted(entry)

        XCTAssertEqual(entry.syncState, .pendingDelete, "the delete waits for the server")
        XCTAssertNil(store.bagLabelPhotoFile(ofShelfEntry: entry.localID))
        XCTAssertNotNil(store.bagLabelPhotoFile(ofShelfEntry: other.localID), "another bag keeps its photo")
    }

    func testRemovingABagTheServerNeverHadRemovesItsPhoto() throws {
        let store = try makeStore()
        let bean = StoredBean(try StoreFixtures.bean())
        try store.addBean(bean, syncState: .synced)
        let entry = StoredShelfEntry(try StoreFixtures.shelfEntryInput(), serverID: nil)
        try store.addShelfEntry(entry, bean: bean, syncState: .pendingCreate)
        let entryID = entry.localID
        try bags.write(labelPhoto: try uploadJPEG(), for: entryID)

        XCTAssertTrue(ShelfEntryEditorModel(mode: .edit(entryID), store: store).delete())

        XCTAssertNil(try store.shelfEntry(localID: entryID))
        XCTAssertTrue(bags.entries().isEmpty)
    }

    func testAFailedRemovalKeepsThePhoto() throws {
        let store = try makeStore()
        let entry = try bagWithOwnPhoto(in: store)
        store.willSave = { throw SaveRefused() }

        XCTAssertThrowsError(try store.markDeleted(entry))

        store.willSave = nil
        XCTAssertNotNil(store.bagLabelPhotoFile(ofShelfEntry: entry.localID))
        XCTAssertTrue(store.bagLabelPhotosToRemove.isEmpty, "nothing is left to delete at the next save")
        try store.save()
        XCTAssertNotNil(store.bagLabelPhotoFile(ofShelfEntry: entry.localID))
    }

    /// "Scan or describe another coffee" puts the same bag on the new coffee (M2-T152): the old package's photo goes.
    func testABagPutOnAScannedCoffeeLosesItsPhoto() throws {
        let store = try makeStore()
        let entry = try bagWithOwnPhoto(in: store)
        let scanned = API.Bean(
            beanId: id(904), vocabularyVersion: Vocabulary.version, verified: true, barcode: nil,
            openFoodFactsMatch: false, openFoodFacts: nil,
            pickedAttributes: API.BeanAttributes(), operatorAttributes: API.BeanAttributes()
        )

        let flow = ShelfEntryEditorModel(mode: .add(scanned), store: store, replacing: entry.localID)
        XCTAssertEqual(flow.save(), entry.localID)

        XCTAssertEqual(entry.bean?.serverID, id(904))
        XCTAssertTrue(bags.entries().isEmpty)
    }

    func testPuttingTheBagOnAnotherBeanRemovesItsPhotoAndEditingItKeepsIt() throws {
        let store = try makeStore()
        let entry = try bagWithOwnPhoto(in: store)
        let otherBean = StoredBean(API.Bean(
            beanId: id(903), vocabularyVersion: Vocabulary.version, verified: true, barcode: nil,
            openFoodFactsMatch: false, openFoodFacts: nil,
            pickedAttributes: API.BeanAttributes(), operatorAttributes: API.BeanAttributes()
        ))
        try store.addBean(otherBean, syncState: .synced)

        // Another field: the photo stays.
        let editor = ShelfEntryEditorModel(mode: .edit(entry.localID), store: store)
        editor.setHasRoastDate(false)
        XCTAssertNil(entry.roastDate, "written at once (M2-T168)")
        XCTAssertNotNil(store.bagLabelPhotoFile(ofShelfEntry: entry.localID))

        // Another bean: the photo of the old package goes; the new bean has no picture, so none is shown.
        let change = ShelfEntryEditorModel(mode: .edit(entry.localID), store: store)
        change.chooseBean(ShelfBeanChoice(id: otherBean.localID, summary: ShelfBeanSummary(otherBean)))
        XCTAssertEqual(entry.bean?.localID, otherBean.localID)
        XCTAssertNil(store.bagLabelPhotoFile(ofShelfEntry: entry.localID))
        XCTAssertEqual(BagPackagePhotoSource.candidates(ofShelfEntry: entry.localID, in: store), [])
    }

    func testABagRemovedBySyncTakesItsPhoto() throws {
        let store = try makeStore()
        let entry = try bagWithOwnPhoto(in: store)

        try store.deleteFromDevice(entry)
        XCTAssertNotNil(store.bagLabelPhotoFile(ofShelfEntry: entry.localID), "the file goes after the save")
        try store.save()

        XCTAssertTrue(bags.entries().isEmpty)
    }

    func testAPullThatDropsABagDeletedOnAnotherDeviceRemovesItsPhoto() async throws {
        let store = try makeStore()
        let server = try FakeSyncServer()
        servers.append(server)
        let entry = try bagWithOwnPhoto(in: store)
        server.backend.seed(bean: try StoreFixtures.bean())

        let result = await Puller(store: store, client: server.client()).pull()

        guard case .completed(let report) = result else {
            return XCTFail("the pull did not complete: \(result)")
        }
        XCTAssertEqual(report.removed, 1)
        XCTAssertNil(try store.shelfEntry(localID: entry.localID))
        XCTAssertTrue(bags.entries().isEmpty)
    }

    func testAPullThatPutsTheBagOnAnotherBeanRemovesItsPhoto() async throws {
        let store = try makeStore()
        let server = try FakeSyncServer()
        servers.append(server)
        let entry = try bagWithOwnPhoto(in: store)
        let otherBean = API.Bean(
            beanId: id(903), vocabularyVersion: Vocabulary.version, verified: true, barcode: nil,
            openFoodFactsMatch: false, openFoodFacts: nil,
            pickedAttributes: API.BeanAttributes(), operatorAttributes: API.BeanAttributes()
        )
        try store.addBean(StoredBean(otherBean), syncState: .synced)
        server.backend.seed(bean: try StoreFixtures.bean())
        server.backend.seed(bean: otherBean)
        var moved = try StoreFixtures.shelfEntryInput()
        moved.beanId = id(903)
        server.backend.seed(shelfEntry: StoreFixtures.shelfEntryID, moved)

        let result = await Puller(store: store, client: server.client()).pull()

        guard case .completed = result else {
            return XCTFail("the pull did not complete: \(result)")
        }
        XCTAssertEqual(try store.shelfEntry(localID: entry.localID)?.bean?.serverID, id(903))
        XCTAssertTrue(bags.entries().isEmpty)
    }

    func testAPullThatChangesNothingKeepsThePhoto() async throws {
        let store = try makeStore()
        let server = try FakeSyncServer()
        servers.append(server)
        let entry = try bagWithOwnPhoto(in: store)
        server.backend.seed(bean: try StoreFixtures.bean())
        server.backend.seed(shelfEntry: StoreFixtures.shelfEntryID, try entry.apiInput())

        _ = await Puller(store: store, client: server.client()).pull()

        XCTAssertEqual(bags.entries(), [entry.localID])
    }

    // MARK: - Sweep and folders

    func testTheSweepDeletesThePhotosOfBagsThatAreGoneAndLeftoverFiles() throws {
        let store = try makeStore()
        let live = try bagWithOwnPhoto(in: store)
        let removed = try secondBagWithOwnPhoto(in: store)
        try store.markDeleted(removed)
        // Left by an app that was ended: a bag that is not in the store, a removed bag's file and a temporary file.
        let stranger = UUID()
        try bags.write(labelPhoto: try uploadJPEG(), for: stranger)
        try bags.write(labelPhoto: try uploadJPEG(), for: removed.localID)
        try Data([0xFF]).write(to: bags.directory.appending(path: ".\(UUID().uuidString)\(BagLabelPhotoStore.temporarySuffix)"))

        let deleted = store.sweepBagLabelPhotos()

        XCTAssertEqual(deleted, 3)
        XCTAssertEqual(bags.entries(), [live.localID])
        XCTAssertEqual(store.sweepBagLabelPhotos(), 0, "a second sweep changes nothing")
    }

    func testASignOutAndAnotherAccountsSignInKeepTheBagPhotosButAccountDeletionAndRemovingOtherAccountsDeleteThem() throws {
        let mine = LabelPhotoFixtures.account
        let theirs = LabelPhotoFixtures.otherAccount
        let entry = UUID()
        try folders.bags(for: mine).write(labelPhoto: try uploadJPEG(), for: entry)
        try folders.bags(for: theirs).write(labelPhoto: try uploadJPEG(), for: entry)
        let screenPhoto = try folders.store(for: mine).write(LabelPhotoFixtures.jpeg)

        folders.close(mine, keepingQueued: [])
        XCTAssertFalse(LabelPhotoFixtures.fileExists(screenPhoto), "the screen's photos end with the session")
        XCTAssertEqual(folders.bags(for: mine).entries(), [entry], "the bag's photo stays with the store")

        folders.signedIn(as: theirs)
        XCTAssertEqual(folders.bags(for: mine).entries(), [entry], "another account's sign-in keeps it")

        // "Remove Data of Other Accounts", signed in as the other account.
        folders.removeFolders(exceptOf: theirs)
        XCTAssertTrue(folders.bags(for: mine).entries().isEmpty)
        XCTAssertEqual(folders.bags(for: theirs).entries(), [entry])

        // Account deletion.
        folders.removeFolder(of: theirs)
        XCTAssertTrue(folders.bags(for: theirs).entries().isEmpty)
    }

    func testAccountDeletionOnTheDeviceDeletesTheBagPhotos() throws {
        let account = LabelPhotoFixtures.account
        try folders.bags(for: account).write(labelPhoto: try uploadJPEG(), for: UUID())
        let stores = root.appending(path: "Stores", directoryHint: .isDirectory)
        let local = AccountLocalData(
            storesDirectory: stores,
            labelPhotos: folders,
            brewPhotos: BrewPhotoFolders(root: root.appending(path: "BrewPhotos", directoryHint: .isDirectory)),
            catalogueImages: nil,
            forgetEntitlement: {}
        )

        try local.remove(account)

        XCTAssertTrue(folders.bags(for: account).entries().isEmpty)
    }

    func testTheStoreOfAnAccountFindsItsBagPhotosInItsLabelPhotoFolder() throws {
        let stores = root.appending(path: "Stores", directoryHint: .isDirectory)
        let store = try AccountStore.open(
            for: LabelPhotoFixtures.account,
            in: stores,
            brewPhotos: BrewPhotoFolders(root: root.appending(path: "BrewPhotos", directoryHint: .isDirectory)),
            labelPhotos: folders
        )

        XCTAssertEqual(store.bagLabelPhotos?.directory.standardizedFileURL, bags.directory.standardizedFileURL)
    }

    /// Another synced bag of the fixture bean (already in `store`), with its own photo.
    private func secondBagWithOwnPhoto(in store: AccountStore) throws -> StoredShelfEntry {
        let stored = try XCTUnwrap(try store.bean(serverID: StoreFixtures.beanID))
        let entry = StoredShelfEntry(try StoreFixtures.shelfEntryInput(), serverID: id(950 + bags.entries().count))
        try store.addShelfEntry(entry, bean: stored, syncState: .synced)
        try bags.write(labelPhoto: try uploadJPEG(), for: entry.localID)
        return entry
    }
}
