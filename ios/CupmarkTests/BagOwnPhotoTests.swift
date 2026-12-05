import CoreGraphics
import XCTest
@testable import Cupmark

private final class FakeBagCamera: LabelPhotoCameraEnvironment {
    var answer: LabelPhotoCameraAvailability

    init(_ answer: LabelPhotoCameraAvailability) {
        self.answer = answer
    }

    func availability() -> LabelPhotoCameraAvailability {
        answer
    }
}

/// The own photo of a stored bag taken, replaced and removed on its screen (M2-T166): applied at once on the device,
/// the header photo and the look follow, and nothing is queued, put in the outbox or sent.
///
/// Every folder is a temporary one, never the app's own.
@MainActor
final class BagOwnPhotoTests: XCTestCase {
    private let root = LabelPhotoFixtures.temporaryDirectory()

    private var folders: LabelPhotoFolders {
        LabelPhotoFolders(root: root)
    }

    private var bags: BagLabelPhotoStore {
        folders.bags(for: LabelPhotoFixtures.account)
    }

    private var looks: BagLookStore {
        folders.looks(for: LabelPhotoFixtures.account)
    }

    override func tearDown() {
        try? FileManager.default.removeItem(at: root)
        super.tearDown()
    }

    private struct PrepareFailed: Error {}

    private func makeStore() throws -> AccountStore {
        let store = try AccountStore.inMemory(bagLabelPhotos: bags, bagLooks: looks)
        store.packageVision = BagLookFixtures.vision()
        return store
    }

    private func capture(_ colour: PackageRGB = BagLookFixtures.blue) throws -> LabelPhotoCapture {
        let image = try XCTUnwrap(BagLookFixtures.image(colour: colour))
        return LabelPhotoCapture(image: image, orientation: .up)
    }

    /// Every file under the account's label photo folder, as paths relative to it.
    private func files() -> Set<String> {
        let account = folders.store(for: LabelPhotoFixtures.account).directory
        let found = FileManager.default.enumerator(atPath: account.path(percentEncoded: false))?.allObjects as? [String] ?? []
        return Set(found.filter { name in name.contains(".") })
    }

    private func look(of entry: UUID, in store: AccountStore) async -> BagLookRecord? {
        store.bagLookLibrary.refresh([entry], client: nil)
        await store.bagLookLibrary.waitUntilIdle()
        return looks.record(of: entry)
    }

    // MARK: - Adding

    func testAddingAPhotoWritesItOnTheDeviceAndTheHeaderAndLookFollow() async throws {
        let store = try makeStore()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        let id = entry.localID
        let header = BagPackagePhotoModel(entryLocalID: id, store: store)
        let model = BagOwnPhotoModel(entryLocalID: id, store: store)
        XCTAssertFalse(model.hasPhoto)
        let posted = expectation(forNotification: AccountStore.bagLabelPhotoDidChangeNotification, object: store)

        await model.attach(try capture())

        await fulfillment(of: [posted], timeout: 1)
        XCTAssertTrue(model.hasPhoto)
        XCTAssertEqual(model.activity, .idle)
        XCTAssertEqual(bags.entries(), [id])
        XCTAssertEqual(BrewPhotoFileStore.isExcludedFromBackup(bags.url(of: id)), true)
        header.reload(photoChanged: true)
        XCTAssertEqual(header.candidates.first, .own(bags.url(of: id)))
        await header.load(pixelSize: 64, readers: .live(client: nil))
        XCTAssertEqual(header.shown?.isOwn, true)
        let record = await look(of: id, in: store)
        XCTAssertTrue(record?.source.hasPrefix("own:") == true)
        XCTAssertNotNil(store.bagLookLibrary.look(of: id)?.backdrop)
    }

    func testAPhotoFromTheBagScreenIsNeverQueuedPutInTheOutboxOrSent() async throws {
        let server = try FakeSyncServer()
        let store = try makeStore()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        let beanBefore = entry.bean?.localID
        let operations = try store.outboxOperations().count
        let model = BagOwnPhotoModel(entryLocalID: entry.localID, store: store)

        await model.attach(try capture())
        await model.attach(try capture(BagLookFixtures.red))

        XCTAssertEqual(try store.outboxOperations().count, operations)
        XCTAssertTrue(try store.queuedLabelPhotos().isEmpty, "nothing waits for an upload")
        // The one file: the bag's copy. Nothing in the upload queue's folder, nothing to export.
        XCTAssertEqual(files(), ["\(LabelPhotoFolders.bagFolderName)/\(BagLabelPhotoStore.fileName(of: entry.localID))"])
        XCTAssertEqual(entry.syncState, .synced)
        XCTAssertEqual(entry.bean?.localID, beanBefore, "the coffee does not change")
        let engine = SyncEngine(store: store, client: server.client(), jitter: { 1 }, sleep: { _ in })
        _ = await engine.drain()
        model.remove()
        _ = await engine.drain()
        XCTAssertTrue(server.requests.isEmpty, "nothing is sent")
        XCTAssertEqual(try store.outboxOperations().count, operations)
    }

    func testAFinishedBagTakesAPhoto() async throws {
        let store = try makeStore()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        entry.finished = true
        try store.save()
        let model = BagOwnPhotoModel(entryLocalID: entry.localID, store: store)

        await model.attach(try capture())

        XCTAssertTrue(model.hasPhoto)
    }

    // MARK: - Replacing

    func testRetakingReplacesThePhotoAndTheHeaderAndLookAreMadeAgain() async throws {
        let store = try makeStore()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        let id = entry.localID
        let model = BagOwnPhotoModel(entryLocalID: id, store: store)
        await model.attach(try capture())
        let header = BagPackagePhotoModel(entryLocalID: id, store: store)
        let firstData = try Data(contentsOf: bags.url(of: id))
        let firstLook = await look(of: id, in: store)

        await model.attach(try capture(BagLookFixtures.red))

        XCTAssertEqual(bags.entries(), [id])
        XCTAssertNotEqual(try Data(contentsOf: bags.url(of: id)), firstData)
        XCTAssertNil(store.bagLookLibrary.look(of: id), "the old package's look is gone at once")
        header.reload(photoChanged: true)
        XCTAssertEqual(header.revision, 1, "the same file name is read again")
        let secondLook = await look(of: id, in: store)
        XCTAssertNotNil(secondLook)
        XCTAssertNotEqual(secondLook?.source, firstLook?.source)
    }

    func testAPhotoThatCannotBePreparedLeavesTheOneBefore() async throws {
        let store = try makeStore()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        try bags.write(labelPhoto: try BagLookFixtures.jpeg(), for: entry.localID)
        let before = try Data(contentsOf: bags.url(of: entry.localID))
        let model = BagOwnPhotoModel(entryLocalID: entry.localID, store: store, prepare: { _ in throw PrepareFailed() })

        await model.attach(try capture())

        XCTAssertEqual(model.activity, .failed)
        XCTAssertTrue(model.hasPhoto)
        XCTAssertEqual(try Data(contentsOf: bags.url(of: entry.localID)), before)
    }

    func testABagRemovedWhileThePhotoIsPreparedKeepsNone() async throws {
        let store = try makeStore()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        let id = entry.localID
        let model = BagOwnPhotoModel(entryLocalID: id, store: store)
        try store.markDeleted(entry)

        await model.attach(try capture())

        XCTAssertFalse(model.hasPhoto)
        XCTAssertTrue(bags.entries().isEmpty)
    }

    // MARK: - Removing

    func testRemovingFallsBackToTheCataloguePictureAndTheLookGoes() async throws {
        let store = try makeStore()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        let id = entry.localID
        let operations = try store.outboxOperations().count
        let model = BagOwnPhotoModel(entryLocalID: id, store: store)
        await model.attach(try capture())
        _ = await look(of: id, in: store)
        let header = BagPackagePhotoModel(entryLocalID: id, store: store)
        await header.load(pixelSize: 64, readers: .live(client: nil))
        XCTAssertEqual(header.shown?.isOwn, true)
        let posted = expectation(forNotification: AccountStore.bagLabelPhotoDidChangeNotification, object: store)

        model.remove()

        await fulfillment(of: [posted], timeout: 1)
        XCTAssertFalse(model.hasPhoto)
        XCTAssertTrue(bags.entries().isEmpty)
        XCTAssertNil(looks.record(of: id))
        XCTAssertNil(store.bagLookLibrary.look(of: id))
        header.reload(photoChanged: true)
        XCTAssertNil(header.shown, "the removed photo leaves the screen before the next source loads")
        XCTAssertEqual(header.candidates, BagPackagePhotoSource.candidates(ofShelfEntry: id, in: store))
        XCTAssertEqual(header.candidates.count, 1, "the catalogue picture")
        XCTAssertEqual(try store.outboxOperations().count, operations)
    }

    // MARK: - The camera

    func testTheCameraIsAskedAgainAtEveryRefresh() throws {
        let store = try makeStore()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        let model = BagOwnPhotoModel(entryLocalID: entry.localID, store: store)
        XCTAssertEqual(model.availability, .unavailable, "nothing is shown before the device answered")
        let camera = FakeBagCamera(.permissionDenied)

        model.refresh(camera: camera)
        XCTAssertEqual(model.availability, .permissionDenied)
        camera.answer = .available
        model.refresh(camera: camera)
        XCTAssertEqual(model.availability, .available)
    }

    // MARK: - The check of the photo

    func testAPhotoNoLabelCanBeMadeFromIsKeptAndSaysSoUntilAnotherOrNone() async throws {
        let store = try makeStore()
        // The owner's case: the package runs out of the top, so no label is made.
        store.packageVision = BagLookFixtures.vision(maskRect: CGRect(x: 0.1, y: 0, width: 0.8, height: 0.9), words: [CGRect(x: 0.3, y: 0.02, width: 0.4, height: 0.08)])
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        let operations = try store.outboxOperations().count
        let model = BagOwnPhotoModel(entryLocalID: entry.localID, store: store)

        await model.attach(try capture())

        XCTAssertTrue(model.hasNoLabel)
        XCTAssertTrue(model.hasPhoto, "the photo is kept")
        XCTAssertEqual(model.activity, .idle)
        XCTAssertEqual(try store.outboxOperations().count, operations)
        XCTAssertTrue(try store.queuedLabelPhotos().isEmpty)

        store.packageVision = BagLookFixtures.vision()
        await model.attach(try capture())
        XCTAssertFalse(model.hasNoLabel, "a photo with the whole package gives a label")

        store.packageVision = BagLookFixtures.vision(maskRect: nil)
        await model.attach(try capture())
        XCTAssertTrue(model.hasNoLabel, "no package found")
        model.remove()
        XCTAssertFalse(model.hasNoLabel)
    }

    func testACheckThatCannotRunSaysNothing() async throws {
        let store = try makeStore()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        for vision in [BagLookFixtures.vision(maskFails: true), BagLookFixtures.vision(textFails: true)] {
            store.packageVision = vision
            let model = BagOwnPhotoModel(entryLocalID: entry.localID, store: store)

            await model.attach(try capture())

            XCTAssertFalse(model.hasNoLabel)
            XCTAssertTrue(model.hasPhoto)
        }
    }

    func testTheCheckAnswersAsTheLookIsMade() async throws {
        let jpeg = try BagLookFixtures.jpeg()
        let usable = await BagLabelCheck.run(jpeg, vision: BagLookFixtures.vision())
        XCTAssertEqual(usable, .usable)
        let fewWords = await BagLabelCheck.run(jpeg, vision: BagLookFixtures.vision(words: []))
        XCTAssertEqual(fewWords, .noLabel)
        let failed = await BagLabelCheck.run(jpeg, vision: BagLookFixtures.vision(maskFails: true))
        XCTAssertEqual(failed, .notChecked)
        let notAPicture = await BagLabelCheck.run(Data("x".utf8), vision: BagLookFixtures.vision())
        XCTAssertEqual(notAPicture, .notChecked)
    }

    func testTheDescribeScreensPhotoStaysAttachedWithAndWithoutALabel() async throws {
        let store = try makeStore()
        store.packageVision = BagLookFixtures.vision(words: [])
        let draft = LabelPhotoDraft(check: { [vision = store.packageVision] jpeg in await BagLabelCheck.run(jpeg, vision: vision) })

        await draft.attach(try capture())

        XCTAssertTrue(draft.hasNoLabel)
        XCTAssertNotNil(draft.photo, "used as before")
        XCTAssertFalse(draft.isPreparing)
        draft.remove()
        XCTAssertFalse(draft.hasNoLabel)
    }

    func testTheDescribeFlowsCheckUsesTheStoresPictureRequests() async throws {
        let store = try makeStore()
        store.packageVision = BagLookFixtures.vision(words: [])
        let server = try FakeSyncServer()
        let entry = BeanEntryModel(barcode: nil, client: server.client(), offlineStore: store)

        await entry.labelPhoto.attach(try capture())

        XCTAssertTrue(entry.labelPhoto.hasNoLabel)
        XCTAssertTrue(server.requests.isEmpty, "the check sends nothing")
    }

    func testTheCameraInstructionTakesNoTouches() {
        let overlay = LabelPhotoCamera.overlay("Instruction", frame: CGRect(x: 0, y: 0, width: 320, height: 568))
        XCTAssertFalse(overlay.isUserInteractionEnabled)
        XCTAssertNil(overlay.hitTest(CGPoint(x: 160, y: 80), with: nil))
    }

    // MARK: - With the screen's unsaved changes

    func testAPhotoDoesNotTouchTheUnsavedChangesOfTheScreen() async throws {
        let store = try makeStore()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        let editor = ShelfEntryEditorModel(mode: .edit(entry.localID), store: store)
        editor.setHasRoastDate(false)
        let draft = editor.draft
        XCTAssertTrue(editor.hasChanges)
        XCTAssertFalse(editor.hasUnsavedCoffeeChange)
        let model = BagOwnPhotoModel(entryLocalID: entry.localID, store: store)

        await model.attach(try capture())
        editor.refresh()

        XCTAssertEqual(editor.draft, draft)
        XCTAssertTrue(editor.hasChanges)
        XCTAssertNotNil(editor.save())
        XCTAssertTrue(model.hasPhoto, "saving other changes keeps the photo")
        XCTAssertEqual(bags.entries(), [entry.localID])
    }

    func testAnotherCoffeeChosenButNotSavedIsReportedSoNoPhotoIsTakenBeforeIt() throws {
        let store = try makeStore()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        let other = StoredBean(API.Bean(
            beanId: FakeSyncBackend.id(905), vocabularyVersion: Vocabulary.version, verified: true, barcode: nil,
            openFoodFactsMatch: false, openFoodFacts: nil,
            pickedAttributes: API.BeanAttributes(), operatorAttributes: API.BeanAttributes()
        ))
        try store.addBean(other, syncState: .synced)
        let editor = ShelfEntryEditorModel(mode: .edit(entry.localID), store: store)

        editor.chooseBean(ShelfBeanChoice(id: other.localID, summary: ShelfBeanSummary(other)))

        XCTAssertTrue(editor.hasUnsavedCoffeeChange)
        XCTAssertNotNil(editor.save())
        XCTAssertFalse(editor.hasUnsavedCoffeeChange)
    }
}
