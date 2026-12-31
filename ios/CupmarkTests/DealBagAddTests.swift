import SwiftData
import UIKit
import XCTest
@testable import Cupmark

/// "Add to Shelf" on a deal's bag (ADR 0124): the shop's name, brand and picture fill only what the coffee lacks, stay on
/// the phone, go with the bag, and never reach a request, the label photo queue, a contribution or the export. Every
/// shop, brand and product here is made up.
@MainActor
final class DealBagAddTests: XCTestCase {
    /// The shop's product name and brand of these tests, searched for in every request.
    private let productMarker = "SHOPNAME-MARKER-7A1F"
    private let brandMarker = "SHOPBRAND-MARKER-3C9D"
    private let digits = "4006381333931"
    private let imageID = "01JD00000000000000000000D1"
    private var folders: [URL] = []
    private var servers: [StubServer] = []

    override func tearDown() async throws {
        for folder in folders {
            try? FileManager.default.removeItem(at: folder)
        }
        folders = []
        servers = []
    }

    private func folder() -> URL {
        let url = FileManager.default.temporaryDirectory.appending(path: "DealBagAddTests-\(UUID().uuidString)", directoryHint: .isDirectory)
        folders.append(url)
        return url
    }

    private func fill() -> DealBagFill {
        DealBagFill(bag: API.DealBag(
            placementId: "awinp_2000001", productName: productMarker, brand: brandMarker, imageId: imageID, barcode: digits
        ))
    }

    /// A store whose bags can have own photos and shop pictures, in a folder of this test.
    private func storeWithFiles(previewSwitch: LawyerPreviewConsent = LawyerPreviewConsent(isOn: false)) throws -> AccountStore {
        let root = folder()
        return try AccountStore.inMemory(
            bagLabelPhotos: BagLabelPhotoStore(directory: root.appending(path: "Bags", directoryHint: .isDirectory)),
            bagLooks: BagLookStore(directory: root.appending(path: "Looks", directoryHint: .isDirectory)),
            bagShopPictures: BagLabelPhotoStore(directory: root.appending(path: "ShopPictures", directoryHint: .isDirectory)),
            previewSwitch: previewSwitch
        )
    }

    /// A product photo as the shop's picture: a JPEG with a coloured bag on white.
    private func picture() -> Data {
        let size = CGSize(width: 300, height: 400)
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        let image = UIGraphicsImageRenderer(size: size, format: format).image { context in
            UIColor.white.setFill()
            context.fill(CGRect(origin: .zero, size: size))
            UIColor.red.setFill()
            context.fill(CGRect(x: 40, y: 40, width: 220, height: 320))
        }
        return image.jpegData(compressionQuality: 0.9) ?? Data()
    }

    /// A bean the server has for the barcode: with a name and maker (Open Food Facts) or without either.
    private func apiBean(name: String?, brand: String?, imageID: String? = nil) -> API.Bean {
        let product = name == nil && brand == nil && imageID == nil ? nil : API.OpenFoodFactsProduct(name: name, brand: brand, imageId: imageID)
        return API.Bean(
            beanId: "01JD00000000000000000000B7",
            vocabularyVersion: Vocabulary.version,
            verified: false,
            barcode: digits,
            openFoodFactsMatch: product != nil,
            openFoodFacts: product,
            pickedAttributes: API.BeanAttributes(),
            operatorAttributes: API.BeanAttributes()
        )
    }

    /// A coffee described on the phone for the barcode, without a name, waiting for its create.
    private func describedBean(in store: AccountStore) throws -> StoredBean {
        var bean = StoredBean(API.BeanCreate(vocabularyVersion: Vocabulary.version, barcode: digits, attributes: API.BeanAttributes()))
        try store.addBean(&bean)
        return bean
    }

    // MARK: - Cutting the shop's text

    func testTheShopsTextIsCutAtAWordToFortyCharacters() throws {
        let hundred = String(repeating: "Bohne ", count: 17).prefix(100)
        XCTAssertEqual(hundred.count, 100)
        let cut = try XCTUnwrap(DealBagFill.cut(String(hundred)))
        XCTAssertLessThanOrEqual(cut.count, BagTextRules.maxCharacters)
        XCTAssertEqual(cut, "Bohne Bohne Bohne Bohne Bohne Bohne")
        XCTAssertTrue(BagTextRules.isAllowed(cut))

        let word = String(repeating: "x", count: 41)
        XCTAssertEqual(DealBagFill.cut(word), String(repeating: "x", count: 40), "a single longer word is cut at 40")

        XCTAssertEqual(DealBagFill.cut("Exactly forty characters long, as it is."), "Exactly forty characters long, as it is.")
        XCTAssertEqual(DealBagFill.cut(" Espresso\nRed "), "Espresso Red", "one line")
        XCTAssertNil(DealBagFill.cut("   "))
        // A word ends exactly at the limit: nothing of it is lost.
        XCTAssertEqual(DealBagFill.cut(String(repeating: "a", count: 40) + " more"), String(repeating: "a", count: 40))
    }

    // MARK: - Field by field

    func testACoffeeWithANameAndMakerGetsNeitherOfTheShops() throws {
        let store = try AccountStore.inMemory()
        let editor = ShelfEntryEditorModel(mode: .add(apiBean(name: "Catalogue Blend", brand: "Catalogue Roaster")), store: store)
        editor.applyDealFill(fill())
        XCTAssertFalse(editor.needsName)
        let id = try XCTUnwrap(editor.save())
        let entry = try XCTUnwrap(store.shelfEntry(localID: id))
        XCTAssertNil(entry.ownName)
        XCTAssertNil(entry.ownMaker)
    }

    func testACoffeeWithoutANameOrMakerTakesBothCut() throws {
        let store = try AccountStore.inMemory()
        let long = DealBagFill(bag: API.DealBag(
            placementId: "awinp_2000001",
            productName: "Made-up Espresso Red with a very long product name that goes on and on for the shelf",
            brand: String(repeating: "R", count: 41),
            imageId: imageID
        ))
        let bean = try describedBean(in: store)
        let editor = ShelfEntryEditorModel(mode: .addStored(bean.localID), store: store)
        XCTAssertTrue(editor.needsName)
        XCTAssertFalse(editor.canSave, "without the fill a name must be typed")
        editor.applyDealFill(long)
        XCTAssertEqual(editor.nameInput, "Made-up Espresso Red with a very long")
        XCTAssertTrue(editor.canSave)
        XCTAssertEqual(editor.titleSummary.title, "Made-up Espresso Red with a very long")
        let id = try XCTUnwrap(editor.save())
        let entry = try XCTUnwrap(store.shelfEntry(localID: id))
        XCTAssertEqual(entry.ownName, "Made-up Espresso Red with a very long")
        XCTAssertEqual(entry.ownMaker, String(repeating: "R", count: 40))
    }

    func testTheShopsNameIsKeptAsTheNameThePersonChangedItTo() throws {
        let store = try AccountStore.inMemory()
        let bean = try describedBean(in: store)
        let editor = ShelfEntryEditorModel(mode: .addStored(bean.localID), store: store)
        editor.applyDealFill(fill())
        editor.nameInput = "Morning Cup"
        let id = try XCTUnwrap(editor.save())
        let entry = try XCTUnwrap(store.shelfEntry(localID: id))
        XCTAssertEqual(entry.ownName, "Morning Cup")
        XCTAssertEqual(entry.ownMaker, brandMarker)
    }

    func testANamedCoffeeWithoutAMakerTakesOnlyTheShopsBrand() throws {
        let store = try AccountStore.inMemory()
        let editor = ShelfEntryEditorModel(mode: .add(apiBean(name: "Catalogue Blend", brand: nil)), store: store)
        editor.applyDealFill(fill())
        let id = try XCTUnwrap(editor.save())
        let entry = try XCTUnwrap(store.shelfEntry(localID: id))
        XCTAssertNil(entry.ownName)
        XCTAssertEqual(entry.ownMaker, brandMarker)
    }

    func testTheConfirmScreenOfAHitWithoutANameStartsWithTheShopsName() throws {
        let store = try AccountStore.inMemory()
        let editor = ShelfEntryEditorModel(mode: .addConfirming, store: store)
        editor.applyDealFill(fill())
        XCTAssertEqual(editor.nameInput, "", "nothing before the product is known")
        editor.setConfirmingProduct(name: nil, brand: nil)
        XCTAssertEqual(editor.nameInput, productMarker)

        let named = ShelfEntryEditorModel(mode: .addConfirming, store: store)
        named.applyDealFill(fill())
        named.setConfirmingProduct(name: "Hit Blend", brand: "Hit Roaster")
        XCTAssertEqual(named.nameInput, "")
        let id = try XCTUnwrap(named.save(confirmedBean: apiBean(name: "Hit Blend", brand: "Hit Roaster")))
        let entry = try XCTUnwrap(store.shelfEntry(localID: id))
        XCTAssertNil(entry.ownName)
        XCTAssertNil(entry.ownMaker)
    }

    func testABagKeptForLaterTakesTheShopsNameAndMakerAtOnce() throws {
        let store = try AccountStore.inMemory()
        let barcode = try XCTUnwrap(CanonicalBarcode(digits))
        let editor = ShelfEntryEditorModel(mode: .addScanned(barcode), store: store)
        editor.applyDealFill(fill())
        let id = try XCTUnwrap(editor.save())
        let entry = try XCTUnwrap(store.shelfEntry(localID: id))
        XCTAssertEqual(entry.ownName, productMarker)
        XCTAssertEqual(entry.ownMaker, brandMarker)
    }

    func testAStoredBagIgnoresAFill() throws {
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        let editor = ShelfEntryEditorModel(mode: .edit(entry.localID), store: store)
        editor.applyDealFill(fill())
        XCTAssertNil(editor.dealFill)
        XCTAssertNil(entry.ownName)
    }

    // MARK: - On your shelf

    func testOnYourShelfNamesTheCurrentBagOfTheBarcodeOnly() throws {
        let store = try AccountStore.inMemory()
        XCTAssertNil(store.currentBag(barcode: digits))
        XCTAssertNil(store.currentBag(barcode: nil))
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        XCTAssertEqual(entry.bean?.barcode, digits)
        XCTAssertEqual(store.currentBag(barcode: digits), entry.localID)
        XCTAssertNil(store.currentBag(barcode: "4006381333948"), "another barcode")
        XCTAssertNil(store.currentBag(barcode: "123"), "not a barcode")

        try store.setFinished(true, for: entry)
        XCTAssertNil(store.currentBag(barcode: digits), "a finished bag does not count")
        try store.setFinished(false, for: entry)
        XCTAssertEqual(store.currentBag(barcode: digits), entry.localID)
        try store.markDeleted(entry)
        XCTAssertNil(store.currentBag(barcode: digits), "a removed bag does not count")
    }

    // MARK: - The flow of a scan

    func testEachLookupAnswerLeadsWhereAScanWouldWithoutTheNothingFoundCard() {
        let bean = apiBean(name: "A", brand: "B")
        let product = API.OpenFoodFactsProduct(name: "Hit", brand: "Roaster")
        XCTAssertEqual(DealAddStep.step(for: .idle), .lookup)
        XCTAssertEqual(DealAddStep.step(for: .lookingUp), .lookup)
        XCTAssertEqual(DealAddStep.step(for: .bean(bean)), .lookup, "the catalogue bean's confirm screen")
        XCTAssertEqual(DealAddStep.step(for: .openFoodFacts(product)), .lookup, "the hit's confirm screen")
        XCTAssertEqual(DealAddStep.step(for: .confirming(product)), .lookup)
        XCTAssertEqual(DealAddStep.step(for: .pickList(.noProduct)), .describe, "unknown: the describe screen at once")
        XCTAssertEqual(DealAddStep.step(for: .pickList(.rejected)), .describe, "Not my coffee")
        XCTAssertEqual(DealAddStep.step(for: .pickList(.unavailable)), .keepForLater, "no answer")
        XCTAssertEqual(DealAddStep.step(for: .pickList(.limitReached)), .keepForLater)
        XCTAssertEqual(DealAddStep.step(for: .pickList(.failed)), .lookup, "a broken answer offers Try again")
        XCTAssertEqual(DealAddStep.step(for: .keptForLater), .lookup)
        XCTAssertEqual(DealAddStep.step(for: .signInRequired), .lookup)
    }

    private func lookup(_ handler: @escaping StubServer.Handler, isLocalOnly: Bool = false) throws -> (LookupModel, StubServer) {
        let server = try StubServer(handler: handler)
        servers.append(server)
        let client = APIClient(baseURL: server.baseURL, tokenProvider: FakeTokenProvider(), session: server.makeSession(), imageCache: nil)
        return (LookupModel(barcode: try XCTUnwrap(CanonicalBarcode(digits)), client: client, isLocalOnly: { isLocalOnly }), server)
    }

    func testTheLookupOfADealsBarcodeAnswersEachCase() async throws {
        let known = apiBean(name: "Catalogue Blend", brand: "Catalogue Roaster")
        let body = try JSONEncoder().encode(known)
        let (catalogue, _) = try lookup { _ in StubResponse(status: 200, body: body, headers: ["Content-Type": "application/json"]) }
        await catalogue.lookUp()
        XCTAssertEqual(DealAddStep.step(for: catalogue.state), .lookup)
        XCTAssertEqual(catalogue.state, .bean(known))

        let hit = try JSONEncoder().encode(API.OpenFoodFactsProduct(name: "Hit", brand: "Roaster"))
        let (offOnly, offServer) = try lookup { request in
            request.path.hasSuffix("/open_food_facts")
                ? StubResponse(status: 200, body: hit, headers: ["Content-Type": "application/json"])
                : StubResponse(status: 404)
        }
        await offOnly.lookUp()
        XCTAssertEqual(DealAddStep.step(for: offOnly.state), .lookup)
        // In local-only mode the confirmation keeps the barcode for later and sends no POST /beans.
        let (localOnly, localServer) = try lookup({ request in
            request.path.hasSuffix("/open_food_facts")
                ? StubResponse(status: 200, body: hit, headers: ["Content-Type": "application/json"])
                : StubResponse(status: 404)
        }, isLocalOnly: true)
        await localOnly.lookUp()
        await localOnly.confirm()
        XCTAssertEqual(localOnly.state, .keptForLater)
        XCTAssertFalse(localServer.requests.contains { $0.method == "POST" })
        XCTAssertFalse(offServer.requests.contains { $0.method == "POST" })

        let (unknown, _) = try lookup { _ in StubResponse(status: 404) }
        await unknown.lookUp()
        XCTAssertEqual(DealAddStep.step(for: unknown.state), .describe)

        let (down, _) = try lookup { _ in StubResponse(status: 503) }
        await down.lookUp()
        XCTAssertEqual(DealAddStep.step(for: down.state), .keepForLater)
        down.keepForLater()
        XCTAssertEqual(down.state, .keptForLater)
    }

    func testSaveWithNoPickSendsTheBarcodeAndEmptyAttributesOnly() async throws {
        let created = try JSONEncoder().encode(apiBean(name: nil, brand: nil))
        let server = try StubServer { _ in StubResponse(status: 201, body: created, headers: ["Content-Type": "application/json"]) }
        servers.append(server)
        let client = APIClient(baseURL: server.baseURL, tokenProvider: FakeTokenProvider(), session: server.makeSession(), imageCache: nil)
        let store = try AccountStore.inMemory()
        let entry = BeanEntryModel(barcode: try XCTUnwrap(CanonicalBarcode(digits)), client: client, offlineStore: store)
        XCTAssertTrue(entry.canSave)
        await entry.save()
        guard case .saved(let bean) = entry.state else {
            return XCTFail("not saved: \(entry.state)")
        }
        XCTAssertEqual(server.requests.map { "\($0.method) \($0.path)" }, ["POST /beans"])
        let sent = try XCTUnwrap(JSONSerialization.jsonObject(with: XCTUnwrap(server.requests.first?.body)) as? [String: Any])
        XCTAssertEqual(sent["barcode"] as? String, digits)
        XCTAssertEqual((sent["attributes"] as? [String: Any])?.isEmpty, true)
        XCTAssertEqual(Set(sent.keys), ["vocabulary_version", "barcode", "attributes"])

        let editor = ShelfEntryEditorModel(mode: .add(bean), store: store)
        editor.applyDealFill(fill())
        let id = try XCTUnwrap(editor.save())
        XCTAssertEqual(try store.shelfEntry(localID: id)?.ownName, productMarker)
    }

    func testInLocalOnlyModeTheDescribedCoffeeIsQueuedAndNothingIsSent() async throws {
        let server = try StubServer { _ in StubResponse(status: 500) }
        servers.append(server)
        let client = APIClient(baseURL: server.baseURL, tokenProvider: FakeTokenProvider(), session: server.makeSession(), imageCache: nil)
        let store = try AccountStore.inMemory(previewSwitch: LawyerPreviewConsent(isOn: true))
        XCTAssertEqual(store.sharingMode(), .localOnly)
        let entry = BeanEntryModel(barcode: try XCTUnwrap(CanonicalBarcode(digits)), client: client, offlineStore: store)
        await entry.save()
        guard case .savedOffline(let beanID) = entry.state else {
            return XCTFail("not saved on the phone: \(entry.state)")
        }
        XCTAssertTrue(server.requests.isEmpty, "nothing is sent")
        let editor = ShelfEntryEditorModel(mode: .addStored(beanID), store: store)
        editor.applyDealFill(fill())
        let id = try XCTUnwrap(editor.save())
        XCTAssertEqual(try store.shelfEntry(localID: id)?.ownName, productMarker)
        XCTAssertEqual(Set(try store.outboxOperations().map(\.resourceRaw)), ["bean", "shelf_entry"])
        XCTAssertTrue(try store.queuedLabelPhotos().isEmpty)
    }

    // MARK: - The picture

    func testThePictureIsKeptApartFromTheOwnPhotoAndRanksLast() async throws {
        let store = try storeWithFiles()
        let bean = try describedBean(in: store)
        let editor = ShelfEntryEditorModel(mode: .addStored(bean.localID), store: store)
        editor.applyDealFill(fill())
        let id = try XCTUnwrap(editor.save())
        let shop = picture()
        let kept = await DealBagPictureKeeper.keep(fill(), forShelfEntry: id, in: store) { requested in
            requested == self.imageID ? shop : nil
        }
        XCTAssertTrue(kept)
        let file = try XCTUnwrap(store.bagShopPictureFile(ofShelfEntry: id))
        XCTAssertNil(store.bagLabelPhotoFile(ofShelfEntry: id), "not the own photo")
        XCTAssertEqual(try file.resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup, true)
        XCTAssertEqual(BagPackagePhotoSource.candidates(ofShelfEntry: id, in: store), [.shop(file)], "an unknown coffee shows the shop's")

        // The own photo wins.
        await BagLabelPhotoKeeper.keep(picture(), forShelfEntries: [id], in: store)
        let own = try XCTUnwrap(store.bagLabelPhotoFile(ofShelfEntry: id))
        XCTAssertEqual(BagPackagePhotoSource.candidates(ofShelfEntry: id, in: store), [.own(own), .shop(file)])
        BagLabelPhotoKeeper.remove(forShelfEntry: id, in: store)
        XCTAssertEqual(BagPackagePhotoSource.candidates(ofShelfEntry: id, in: store).first, .shop(file))
    }

    func testTheOrderOfTheSources() throws {
        let own = URL(fileURLWithPath: "/own.jpg")
        let shop = URL(fileURLWithPath: "/shop.jpg")
        let curated = try XCTUnwrap(ResourceID("01JD00000000000000000000C1"))
        let off = try XCTUnwrap(ResourceID("01JD00000000000000000000C2"))
        XCTAssertEqual(
            BagPackagePhotoSource.candidates(ownPhoto: own, curatedImageID: curated.rawValue, catalogueImageID: off.rawValue, shopPicture: shop),
            [.own(own), .catalogue(curated), .catalogue(off), .shop(shop)]
        )
        XCTAssertEqual(
            BagPackagePhotoSource.candidates(ownPhoto: nil, curatedImageID: curated.rawValue, catalogueImageID: nil, shopPicture: shop).first,
            .catalogue(curated)
        )
        XCTAssertEqual(
            BagPackagePhotoSource.candidates(ownPhoto: nil, catalogueImageID: off.rawValue, shopPicture: shop).first,
            .catalogue(off)
        )
        XCTAssertEqual(BagPackagePhotoSource.candidates(ownPhoto: nil, catalogueImageID: nil, shopPicture: shop), [.shop(shop)])
        XCTAssertNotEqual(
            BagLookSource.key(of: .shop(shop), ownData: Data([1])),
            BagLookSource.key(of: .own(own), ownData: Data([1])),
            "a shop picture and an own photo with the same bytes are other sources"
        )
    }

    func testACataloguePictureThatArrivesAfterSavingTakesOver() async throws {
        let store = try storeWithFiles()
        let bean = try describedBean(in: store)
        let editor = ShelfEntryEditorModel(mode: .addStored(bean.localID), store: store)
        editor.applyDealFill(fill())
        let id = try XCTUnwrap(editor.save())
        let shop = picture()
        await DealBagPictureKeeper.keep(fill(), forShelfEntry: id, in: store) { _ in shop }
        let file = try XCTUnwrap(store.bagShopPictureFile(ofShelfEntry: id))
        XCTAssertEqual(BagPackagePhotoSource.candidates(ofShelfEntry: id, in: store), [.shop(file)])

        // The server answers the coffee later, with an Open Food Facts picture.
        let pictureID = "01JD00000000000000000000C3"
        let stored = try XCTUnwrap(store.bean(localID: bean.localID))
        try store.update(stored) { item in
            item.serverID = "01JD00000000000000000000B9"
            item.openFoodFactsImageID = pictureID
        }
        let candidates = BagPackagePhotoSource.candidates(ofShelfEntry: id, in: store)
        XCTAssertEqual(candidates.first, .catalogue(try XCTUnwrap(ResourceID(pictureID))))
        XCTAssertEqual(candidates.last, .shop(file), "the shop's stays as the last source")
    }

    func testACatalogueCoffeesBagFallsBackToTheShopsPictureOnly() async throws {
        let store = try storeWithFiles()
        var bean = StoredBean(try StoreFixtures.bean())
        bean.catalogueCoffeeID = "01JD00000000000000000000F1"
        try store.addBean(&bean, syncState: .synced)
        let editor = ShelfEntryEditorModel(mode: .addStored(bean.localID), store: store)
        let id = try XCTUnwrap(editor.save())
        let shop = picture()
        await DealBagPictureKeeper.keep(fill(), forShelfEntry: id, in: store) { _ in shop }
        let file = try XCTUnwrap(store.bagShopPictureFile(ofShelfEntry: id))
        XCTAssertFalse(BagPackagePhotoSource.candidates(ofShelfEntry: id, in: store).contains(.shop(file)), "the coffee's own path first")
        XCTAssertEqual(BagPackagePhotoSource.shopFallback(ofShelfEntry: id, in: store), .shop(file))
    }

    func testAPictureThatCannotBeHadLeavesTheBagWithoutOne() async throws {
        let store = try storeWithFiles()
        let bean = try describedBean(in: store)
        let editor = ShelfEntryEditorModel(mode: .addStored(bean.localID), store: store)
        editor.applyDealFill(fill())
        let id = try XCTUnwrap(editor.save())
        let none = await DealBagPictureKeeper.keep(fill(), forShelfEntry: id, in: store) { _ in nil }
        XCTAssertFalse(none)
        let broken = await DealBagPictureKeeper.keep(fill(), forShelfEntry: id, in: store) { _ in Data("not a picture".utf8) }
        XCTAssertFalse(broken)
        XCTAssertNil(store.bagShopPictureFile(ofShelfEntry: id))
        XCTAssertNotNil(try store.shelfEntry(localID: id), "the bag is saved")
    }

    // MARK: - Removal

    func testThePictureGoesWithTheBagAndTheSweep() async throws {
        let store = try storeWithFiles()
        let bean = try describedBean(in: store)
        let editor = ShelfEntryEditorModel(mode: .addStored(bean.localID), store: store)
        editor.applyDealFill(fill())
        let id = try XCTUnwrap(editor.save())
        let shop = picture()
        await DealBagPictureKeeper.keep(fill(), forShelfEntry: id, in: store) { _ in shop }
        XCTAssertNotNil(store.bagShopPictureFile(ofShelfEntry: id))
        let entry = try XCTUnwrap(store.shelfEntry(localID: id))
        try store.markDeleted(entry)
        XCTAssertNil(store.bagShopPictureFile(ofShelfEntry: id), "removed with the bag")

        // A file no bag lists (an app ended in between) goes with the sweep.
        let orphan = UUID()
        let files = try XCTUnwrap(store.bagShopPictures)
        try files.write(labelPhoto: shop, for: orphan)
        XCTAssertNotNil(files.existingFile(of: orphan))
        store.sweepBagLabelPhotos()
        XCTAssertNil(files.existingFile(of: orphan))
    }

    func testAPictureWrittenForABagThatIsGoneIsNotKept() async throws {
        let store = try storeWithFiles()
        let removed = UUID()
        let kept = await DealBagPictureKeeper.keep(fill(), forShelfEntry: removed, in: store) { _ in self.picture() }
        XCTAssertFalse(kept)
        XCTAssertNil(store.bagShopPictureFile(ofShelfEntry: removed))
    }

    func testAccountDeletionAndRemoveDataOfOtherAccountsTakeThePictures() throws {
        let root = folder()
        let labels = LabelPhotoFolders(root: root.appending(path: "Labels", directoryHint: .isDirectory))
        let account = LabelPhotoFixtures.account
        let pictures = labels.shopPictures(for: account)
        let entry = UUID()
        try pictures.write(labelPhoto: picture(), for: entry)
        XCTAssertNotNil(pictures.existingFile(of: entry))

        // A sign-out keeps them with the store.
        labels.close(account, keepingQueued: [])
        XCTAssertNotNil(pictures.existingFile(of: entry), "kept across a sign-out")
        let other = try XCTUnwrap(AccountID(rawValue: String(repeating: "b", count: 64)))
        labels.signedIn(as: other)
        XCTAssertNotNil(pictures.existingFile(of: entry), "kept while another account is signed in")

        let local = AccountLocalData(
            storesDirectory: root.appending(path: "Stores"),
            labelPhotos: labels,
            brewPhotos: BrewPhotoFolders(root: root.appending(path: "Brews")),
            catalogueImages: nil, catalogueBagLooks: nil, dealPictures: nil,
            forgetEntitlement: {}, forgetPlacementEvents: {}, forgetSharingNotice: {}, forgetFreshnessReminders: {}
        )
        try local.remove(account)
        XCTAssertNil(pictures.existingFile(of: entry), "account deletion")

        try pictures.write(labelPhoto: picture(), for: entry)
        labels.removeFolders(exceptOf: other)
        XCTAssertNil(pictures.existingFile(of: entry), "Remove Data of Other Accounts")
    }

    // MARK: - Nothing leaves the phone

    /// A deal bag is added with the shop's name, brand and picture; the sync sends the bean and the bag, and no request,
    /// outbox body or queued label photo holds anything of the three.
    func testNoRequestOrQueueHoldsTheShopsNameBrandOrPicture() async throws {
        let store = try storeWithFiles()
        let server = try FakeSyncServer()
        let engine = SyncEngine(store: store, client: server.client(), isCurrentAccount: { true })
        let bean = try describedBean(in: store)
        let editor = ShelfEntryEditorModel(mode: .addStored(bean.localID), store: store)
        editor.applyDealFill(fill())
        let id = try XCTUnwrap(editor.save())
        let shop = picture()
        await DealBagPictureKeeper.keep(fill(), forShelfEntry: id, in: store) { _ in shop }
        XCTAssertEqual(try store.outboxOperations().map(\.resourceRaw), ["bean", "shelf_entry"])
        XCTAssertTrue(try store.queuedLabelPhotos().isEmpty, "nothing in the label photo queue")

        let result = await engine.drain()
        XCTAssertEqual(result, .idle)
        XCTAssertEqual(server.log, ["POST /beans", "POST /shelf"])
        let jpegStart = Data([0xFF, 0xD8, 0xFF])
        for request in server.requests {
            let body = request.body ?? Data()
            let text = String(decoding: body, as: UTF8.self)
            for marker in [productMarker, brandMarker, imageID] {
                XCTAssertFalse(text.contains(marker), "\(request.method) \(request.path) carries the shop's text")
                XCTAssertFalse(request.url.absoluteString.contains(marker))
                XCTAssertFalse(request.headers.values.contains { $0.contains(marker) })
            }
            XCTAssertNil(body.range(of: jpegStart), "\(request.method) \(request.path) carries a picture")
        }
        let entry = try XCTUnwrap(store.shelfEntry(localID: id))
        XCTAssertEqual(entry.ownName, productMarker, "still on the phone")
        XCTAssertEqual(entry.ownMaker, brandMarker)
        XCTAssertNotNil(store.bagShopPictureFile(ofShelfEntry: id))
    }

    func testTheExportRequestAndAContributionCarryNothingOfTheShop() async throws {
        let store = try AccountStore.inMemory()
        let bean = try describedBean(in: store)
        let editor = ShelfEntryEditorModel(mode: .addStored(bean.localID), store: store)
        editor.applyDealFill(fill())
        _ = try XCTUnwrap(editor.save())

        let server = try StubServer { _ in
            StubResponse(status: 200, body: Data("\"item_type\"\r\n".utf8), headers: ["Content-Type": "text/csv; charset=utf-8; header=present"])
        }
        servers.append(server)
        let client = APIClient(baseURL: server.baseURL, tokenProvider: FakeTokenProvider(), session: server.makeSession(), imageCache: nil)
        let outbox = ExportOutbox(drain: { .idle }, pendingChanges: { 0 })
        let model = ExportModel(source: client, outbox: outbox, files: ExportFileStore(root: folder()))
        await model.export()
        XCTAssertEqual(server.requests.map { "\($0.method) \($0.path)" }, ["GET /export"])
        let export = try XCTUnwrap(server.requests.last)
        XCTAssertNil(export.body)
        XCTAssertTrue(export.queryItems.isEmpty)

        // The contribution screen of that bag's barcode starts empty: nothing of the shop is prefilled.
        let files = LabelPhotoFileStore(directory: folder())
        let contribution = ContributionModel(
            target: .barcode(try XCTUnwrap(CanonicalBarcode(digits))),
            api: client,
            account: LabelPhotoFixtures.account,
            uploader: LabelPhotoUploader(api: ContributionPhotoAPI(client: client), files: files, isCurrentAccount: { _ in true }),
            files: files
        )
        XCTAssertEqual(contribution.name, "")
        XCTAssertEqual(contribution.maker, "")
        XCTAssertTrue(contribution.photos.isEmpty)
        XCTAssertNil(contribution.request.name)
        XCTAssertNil(contribution.request.maker)
    }

    /// Adding counts nothing for the deal (no placement event, no `tapped`), and the add's sources log nothing.
    func testTheAddSourcesSendNoEventAndLogNothing() throws {
        let root = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent().appendingPathComponent("Cupmark/Deals")
        let names = ["DealAddFlow.swift", "DealBagFill.swift", "DealBagPictureKeeper.swift"]
        for name in names {
            let source: String
            do {
                source = try String(contentsOf: root.appendingPathComponent(name), encoding: .utf8)
            } catch {
                throw XCTSkip("the sources are not readable from the test: \(error)")
            }
            for word in ["batcher", "tapped", "PlacementEvent", "Logger", "print(", "os_log", "LabelPhotoQueue", "ContributionModel", "uploads"] {
                XCTAssertNil(source.range(of: word), "\(name) uses \(word)")
            }
        }
    }
}
