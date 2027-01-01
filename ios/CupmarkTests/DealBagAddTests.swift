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

    // MARK: - Shortening the shop's name

    func testTheShopsNameLosesPackSizesAndTheForm() {
        let cases: [(String, String)] = [
            ("Kaffee Braun Rialto 1 kg | Ganze Bohne |", "Kaffee Braun Rialto"),
            ("Rialto 1000g", "Rialto"),
            ("Rialto 250 g gemahlen", "Rialto"),
            ("Rialto 2x500g", "Rialto"),
            ("Rialto 0,5 kg", "Rialto"),
            ("1 kg Rialto", "Rialto"),
            ("Rialto (1 kg)", "Rialto"),
            ("Rialto (Ganze Bohnen)", "Rialto"),
            ("Rialto - ganze Bohne - 1kg", "Rialto"),
            ("Rialto, GEMAHLEN, 250g", "Rialto"),
            ("Rialto Bohnen", "Rialto Bohnen"),
            ("Rialto | Bohnen", "Rialto"),
            ("Rialto Kaffeebohnen", "Rialto"),
            ("Rialto whole beans", "Rialto"),
            ("Rialto | Whole Bean", "Rialto"),
            ("Rialto Ground 250g", "Rialto Ground"),
            ("Rialto, Ground, 250g", "Rialto"),
            ("Rialto Ganze Kaffeebohnen 1 kg", "Rialto"),
            ("Rialto ganze Espressobohne", "Rialto"),
            ("Rialto in ganzen Bohnen", "Rialto"),
            ("Rialto als ganze Bohne", "Rialto"),
            ("Rialto, gemahlen oder ganze Bohne", "Rialto"),
            ("Higher Ground", "Higher Ground"),
            ("Holy Ground 250g", "Holy Ground"),
            ("Drei Bohnen", "Drei Bohnen"),
            ("Die Blaue Bohne | Blaue Bohnen 1kg", "Die Blaue Bohne | Blaue Bohnen"),
            ("Rialto 250 g.", "Rialto"),
            ("Rialto ca. 250 g", "Rialto"),
            ("Rialto 1kg-Beutel", "Rialto"),
            ("5G Blend", "5G Blend"),
            ("Rösterei - Rialto | 500 g", "Rösterei - Rialto"),
            ("Brasil, Santos, 250 g", "Brasil, Santos"),
            ("Bohnenmischung Gold Espresso No. 3 seit 1882", "Bohnenmischung Gold Espresso No. 3 seit 1882"),
            ("Goldene Bohne", "Goldene Bohne"),
            ("Background Blend", "Background Blend"),
            ("Caffè Nr. 100 Espresso", "Caffè Nr. 100 Espresso"),
            ("Ganze Bohnen 1 kg", "Ganze Bohnen 1 kg"),
            ("250g", "250g"),
        ]
        for (shop, short) in cases {
            XCTAssertEqual(DealBagFill.shortName(shop), short, shop)
        }
    }

    func testOnlyTheOwnNameIsShortenedNotTheMaker() {
        let fill = DealBagFill(bag: API.DealBag(
            placementId: "awinp_2000001", productName: "Made-up Rialto 1 kg | Ganze Bohne", brand: "Bohnen, 250 g", imageId: imageID
        ))
        XCTAssertEqual(fill.productLine, "Made-up Rialto")
        XCTAssertEqual(fill.makerLine, "Bohnen, 250 g")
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

    // MARK: - The look of a shop picture

    /// A made-up product photo: a cream product on a near-white studio background, with a flat drop shadow beside it.
    private func studioPicture(
        product: CGRect = CGRect(x: 0.25, y: 0.15, width: 0.5, height: 0.75),
        shadow: CGRect = CGRect(x: 0.05, y: 0.86, width: 0.2, height: 0.02)
    ) throws -> CGImage {
        let width = 600, height = 800
        var picture = PixelImage(width: width, height: height)
        for y in 0..<height {
            for x in 0..<width {
                let point = CGPoint(x: CGFloat(x) / CGFloat(width), y: CGFloat(y) / CGFloat(height))
                let colour = product.contains(point) ? Self.cream : shadow.contains(point) ? Self.shade : Self.studio
                picture.set(x, y, colour, alpha: 1)
            }
        }
        return try XCTUnwrap(picture.cgImage)
    }

    private static let cream = PackageRGB(r: 0.95, g: 0.89, b: 0.81)
    private static let studio = PackageRGB(r: 0.97, g: 0.97, b: 0.98)
    private static let shade = PackageRGB(r: 0.86, g: 0.86, b: 0.86)

    /// A shop look made with a mask request that must not be asked.
    private func shopRecord(of image: CGImage, words: [CGRect] = []) throws -> BagLookRecord {
        let asked = Locked(0)
        let maker = BagLookFixtures.maker(BagLookFixtures.vision(maskRect: nil, words: words, onMask: { asked.change { $0 += 1 } }))
        let jpeg = try XCTUnwrap(BagLookMaker.encode(image, as: .jpeg))
        let record = try XCTUnwrap(maker.make(from: jpeg, source: "a", shopPicture: true))
        XCTAssertEqual(asked.value, 0, "no foreground mask")
        return record
    }

    /// How many sampled pixels of the label have the studio's colour, and the label's mean colour.
    private func studioPixels(of record: BagLookRecord) throws -> (studio: Int, mean: PackageRGB) {
        let label = try XCTUnwrap(record.label.flatMap { BagLookMaker.decode($0, maxPixelSize: 1024) })
        XCTAssertEqual(CGFloat(label.width) / CGFloat(label.height), HomeSceneLayout.photoLabelAspect, accuracy: 0.02)
        let pixels = try XCTUnwrap(PixelImage(label, width: 50, height: 50))
        let colours = (0..<50).flatMap { y in (0..<50).map { x in pixels.colour(x, y).0 } }
        return (colours.filter { $0.distance(Self.studio) < 0.03 }.count, PackageRGB.mean(colours))
    }

    func testAShopPictureOfAProductOnWhiteGivesALabelWithoutBackground() throws {
        let record = try shopRecord(of: studioPicture())
        let label = try studioPixels(of: record)
        XCTAssertEqual(label.studio, 0)
        XCTAssertLessThan(label.mean.distance(Self.cream), 0.03)
        let picture = try studioPicture()
        let product = try XCTUnwrap(ShopFront.product(of: picture))
        let main = try XCTUnwrap(ShopFront.palette(of: picture, product: product).first?.colour)
        XCTAssertLessThan(main.distance(Self.cream), 0.02, "the bag is cream, not the background's grey")
        XCTAssertNotNil(BagLook(record)?.label)
    }

    func testTheProductBoxIgnoresTheDropShadow() throws {
        let product = try XCTUnwrap(ShopFront.product(of: studioPicture()))
        XCTAssertNotNil(product.background)
        XCTAssertEqual(product.box.minX, 0.25, accuracy: 0.01)
        XCTAssertEqual(product.box.maxX, 0.75, accuracy: 0.01)
        XCTAssertEqual(product.box.minY, 0.15, accuracy: 0.01)
        XCTAssertEqual(product.box.maxY, 0.9, accuracy: 0.01)
    }

    func testTheWordsPlaceTheShopsLabelInsideTheProduct() {
        let box = CGRect(x: 0.25, y: 0.15, width: 0.5, height: 0.75)
        let low = CGRect(x: 0.35, y: 0.7, width: 0.3, height: 0.05)
        let placed = ShopFront.window(in: box, words: [low], aspect: 1.2, pictureAspect: 0.75)
        XCTAssertTrue(placed.contains(low), "\(placed)")
        XCTAssertTrue(box.contains(placed))
        XCTAssertEqual(placed.width, box.width * ShopFront.widthShare, accuracy: 0.001)
        // A large name further down does not pull the label away from the brand.
        let brand = [CGRect(x: 0.35, y: 0.3, width: 0.3, height: 0.05), CGRect(x: 0.35, y: 0.355, width: 0.3, height: 0.05)]
        let name = CGRect(x: 0.4, y: 0.75, width: 0.2, height: 0.045)
        XCTAssertEqual(
            ShopFront.window(in: box, words: brand + [name], aspect: 1.2, pictureAspect: 0.75),
            ShopFront.window(in: box, words: brand, aspect: 1.2, pictureAspect: 0.75)
        )
        let plain = ShopFront.window(in: box, words: [], aspect: 1.2, pictureAspect: 0.75)
        XCTAssertEqual(plain.midY, box.minY + box.height * ShopFront.middle, accuracy: 0.001)
    }

    func testTheBagsColourIsThePacksNotItsPrints() throws {
        // A white pack, most of whose middle is a purple print.
        let width = 600, height = 800
        let pack = CGRect(x: 0.25, y: 0.15, width: 0.5, height: 0.75)
        let printed = pack.insetBy(dx: 0.09, dy: 0.06)
        let white = PackageRGB(r: 0.9, g: 0.9, b: 0.9), purple = PackageRGB(r: 0.55, g: 0.2, b: 0.45)
        var picture = PixelImage(width: width, height: height)
        for y in 0..<height {
            for x in 0..<width {
                let point = CGPoint(x: CGFloat(x) / CGFloat(width), y: CGFloat(y) / CGFloat(height))
                picture.set(x, y, printed.contains(point) ? purple : pack.contains(point) ? white : Self.studio, alpha: 1)
            }
        }
        let image = try XCTUnwrap(picture.cgImage)
        let product = try XCTUnwrap(ShopFront.product(of: image))
        let palette = ShopFront.palette(of: image, product: product)
        XCTAssertLessThan(try XCTUnwrap(palette.first?.colour).distance(white), 0.03)
        XCTAssertLessThan(try XCTUnwrap(PackageColours.accent(of: palette)).distance(purple), 0.05)
    }

    func testTheLabelGrowsSoThatNoLargeLineIsCut() {
        let box = CGRect(x: 0.2, y: 0.1, width: 0.6, height: 0.8)
        func window(_ words: [CGRect]) -> CGRect {
            ShopFront.window(in: box, words: words, aspect: 1.2, pictureAspect: 0.75)
        }
        let plain = window([])
        // A name wider than the label.
        let wide = CGRect(x: 0.23, y: 0.4, width: 0.54, height: 0.06)
        XCTAssertTrue(window([wide]).contains(wide), "\(window([wide]))")
        XCTAssertGreaterThan(window([wide]).width, plain.width)
        XCTAssertTrue(box.insetBy(dx: -0.001, dy: -0.001).contains(window([wide])))
        // A title below the brand that the label would cut through.
        let brand = CGRect(x: 0.35, y: 0.3, width: 0.3, height: 0.08)
        let title = CGRect(x: 0.3, y: 0.5, width: 0.4, height: 0.06)
        let both = window([brand, title])
        XCTAssertTrue(both.contains(brand) && both.contains(title), "\(both)")
        XCTAssertTrue(box.insetBy(dx: -0.001, dy: -0.001).contains(both))
        XCTAssertEqual(both.width / both.height, 1.2, accuracy: 0.001)
        // Small print does not make it grow.
        let small = CGRect(x: 0.23, y: 0.53, width: 0.54, height: 0.02)
        XCTAssertEqual(window([brand, small]).width, window([brand]).width, accuracy: 0.001)
    }

    /// A line that reaches past the product, with a union a rounding step short of its end, once looped for ever.
    func testALineReachingPastTheProductDoesNotHangTheWindow() {
        let box = CGRect(x: 0.08369840089051604, y: 0.2320830944937675, width: 0.8002531163745898, height: 0.5611074776794538)
        let words = [
            CGRect(x: 0.32213748989823904, y: 0.3724860683209498, width: 0.5951739076900259, height: 0.026259150210475427),
            CGRect(x: 0.3945277067401681, y: 0.25155533719094586, width: 0.5388699515558775, height: 0.05976548251124231),
        ]
        let window = ShopFront.window(in: box, words: words, aspect: 1.1133987826828862, pictureAspect: 1.077780952039876)
        XCTAssertTrue(box.insetBy(dx: -1e-9, dy: -1e-9).contains(window), "\(window)")
    }

    func testAFlatProductsLabelNeverLeavesIt() {
        // Flatter than the label, with a line no window in it holds.
        let box = CGRect(x: 0.1, y: 0.35, width: 0.8, height: 0.3)
        let line = CGRect(x: 0.14, y: 0.46, width: 0.72, height: 0.06)
        let window = ShopFront.window(in: box, words: [line], aspect: 1.2, pictureAspect: 0.75)
        XCTAssertTrue(box.insetBy(dx: -0.001, dy: -0.001).contains(window), "\(window)")
        XCTAssertEqual(window.width / window.height, 1.2, accuracy: 0.001)
    }

    func testLinesThatNoLabelHoldsTogetherKeepTheTallestWhole() {
        // A wide, flat label: the two lines of the block do not both fit in its height.
        let box = CGRect(x: 0.2, y: 0.1, width: 0.6, height: 0.8)
        let first = CGRect(x: 0.3, y: 0.4, width: 0.4, height: 0.09)
        let second = CGRect(x: 0.3, y: 0.52, width: 0.4, height: 0.085)
        let window = ShopFront.window(in: box, words: [first, second], aspect: 4, pictureAspect: 0.75)
        XCTAssertTrue(window.insetBy(dx: -0.001, dy: -0.001).contains(first), "\(window)")
        XCTAssertTrue(box.insetBy(dx: -0.001, dy: -0.001).contains(window))
    }

    func testAPictureWithoutAnEvenBorderGivesItsCentre() throws {
        let lifestyle = try XCTUnwrap(BagLookFixtures.image(
            rect: CGRect(x: 0, y: 0, width: 0.5, height: 1), colour: BagLookFixtures.blue, band: nil, background: BagLookFixtures.red
        ))
        XCTAssertEqual(ShopFront.product(of: lifestyle), ShopFront.Product(box: ShopFront.centre, background: nil))
        XCTAssertNotNil(try shopRecord(of: lifestyle).label)
    }

    func testAUniformShopPictureIsNeverABareBag() throws {
        let uniform = try XCTUnwrap(BagLookFixtures.image(rect: .zero))
        let record = try shopRecord(of: uniform)
        XCTAssertNotNil(record.bag)
        XCTAssertNotNil(BagLook(record)?.label)
    }

    /// A synced bag of a CoffeeDB coffee with a kept shop picture; the words on it would be cut.
    private func dealBagOfCatalogueCoffee(in store: AccountStore) async throws -> UUID {
        store.packageVision = BagLookFixtures.vision(words: [])
        var api = try StoreFixtures.bean()
        api.barcode = nil
        api.openFoodFacts = nil
        api.openFoodFactsMatch = false
        api.catalogueCoffee = API.BeanCatalogueCoffee(
            catalogueCoffeeId: Self.coffeeID,
            name: "Picked Lot",
            coffeedbUrl: "https://coffeedb.pro/coffees/00000000-0000-0000-0000-000000000000"
        )
        var bean = StoredBean(api)
        try store.addBean(&bean, syncState: .synced)
        var entry = StoredShelfEntry(try StoreFixtures.shelfEntryInput(), serverID: StoreFixtures.shelfEntryID)
        try store.addShelfEntry(&entry, bean: bean, syncState: .synced)
        let shop = picture()
        let kept = await DealBagPictureKeeper.keep(fill(), forShelfEntry: entry.localID, in: store) { _ in shop }
        XCTAssertTrue(kept)
        return entry.localID
    }

    private static let coffeeID = "01JD0000000000000000000CF1"
    private static let coffeePictureID = "01JD0000000000000000000PC1"

    private func refresh(_ library: BagLookLibrary, _ entry: UUID, client: APIClient?) async {
        library.refresh([entry], client: client)
        await library.waitUntilIdle()
    }

    /// The coffee read and its picture read, each answering `status` until `recovered` is set.
    private func coffeeServer(failingCoffee: Int?, failingPicture: Int?, recovered: Locked<Bool>, requests: Locked<Int>) throws -> APIClient {
        let detail = try JSONEncoder().encode(API.CatalogueCoffeeDetail(
            catalogueCoffeeId: Self.coffeeID,
            name: "Picked Lot",
            available: true,
            vocabularyVersion: Vocabulary.version,
            prefillAttributes: API.BeanAttributes(),
            imageId: Self.coffeePictureID,
            coffeedbUrl: "https://coffeedb.pro/coffees/00000000-0000-0000-0000-000000000000"
        ))
        let coffeePicture = try BagLookFixtures.jpeg()
        let server = try StubServer { request in
            requests.change { $0 += 1 }
            let isPicture = request.path.contains("/catalogue_pictures/")
            if !recovered.value, let status = isPicture ? failingPicture : failingCoffee {
                return StubResponse(status: status)
            }
            return StubResponse(status: 200, body: isPicture ? coffeePicture : detail)
        }
        servers.append(server)
        return APIClient(baseURL: server.baseURL, tokenProvider: FakeTokenProvider(), session: server.makeSession(), imageCache: nil)
    }

    func testACatalogueCoffeeThatCannotBeShownWearsTheShopsLookUntilItCan() async throws {
        let cases: [(coffee: Int?, picture: Int?)] = [(404, nil), (403, nil), (503, nil), (nil, 404), (nil, 503)]
        for failing in cases {
            let store = try storeWithFiles()
            let id = try await dealBagOfCatalogueCoffee(in: store)
            let recovered = Locked(false)
            let requests = Locked(0)
            let client = try coffeeServer(failingCoffee: failing.coffee, failingPicture: failing.picture, recovered: recovered, requests: requests)
            let library = store.bagLookLibrary

            await refresh(library, id, client: client)
            XCTAssertNotNil(library.look(of: id)?.label, "\(failing): the shop's picture")
            let asked = requests.value
            await refresh(library, id, client: client)
            XCTAssertNotNil(library.look(of: id)?.label, "\(failing): it stays")
            XCTAssertEqual(requests.value, asked, "\(failing): nothing is asked again before the pause")

            recovered.value = true
            library.retryFailed()
            // The picture loader leaves a failed picture alone itself (an unknown id for the session, a 5xx for 10 minutes).
            guard failing.picture == nil else {
                continue
            }
            await refresh(library, id, client: client)
            XCTAssertEqual(library.popKey(of: id), "picture:\(Self.coffeePictureID)", "\(failing): the coffee's picture takes over")
        }
    }

    func testWithoutAClientACatalogueCoffeesBagWearsTheShopsLook() async throws {
        let store = try storeWithFiles()
        let id = try await dealBagOfCatalogueCoffee(in: store)
        await refresh(store.bagLookLibrary, id, client: nil)
        XCTAssertNotNil(store.bagLookLibrary.look(of: id)?.label)
    }

    func testAKeptShopLookOfAnEarlierBuildIsMadeAgain() async throws {
        let root = folder()
        let looks = BagLookStore(directory: root.appending(path: "Looks", directoryHint: .isDirectory))
        let store = try AccountStore.inMemory(
            bagLooks: looks,
            bagShopPictures: BagLabelPhotoStore(directory: root.appending(path: "ShopPictures", directoryHint: .isDirectory))
        )
        store.packageVision = BagLookFixtures.vision(words: [])
        let bean = try describedBean(in: store)
        let editor = ShelfEntryEditorModel(mode: .addStored(bean.localID), store: store)
        editor.applyDealFill(fill())
        let id = try XCTUnwrap(editor.save())
        let shop = picture()
        await DealBagPictureKeeper.keep(fill(), forShelfEntry: id, in: store) { _ in shop }
        let file = try XCTUnwrap(store.bagShopPictureFile(ofShelfEntry: id))
        let key = BagLookSource.key(of: .shop(file), ownData: try Data(contentsOf: file))
        XCTAssertTrue(key.hasPrefix("shop:v4:"))
        // What the earlier build kept: the same photo under the old key, without a front.
        looks.write(BagLookRecord(source: key.replacingOccurrences(of: "shop:v4:", with: "shop:v3:")), for: id)

        await refresh(store.bagLookLibrary, id, client: nil)
        XCTAssertNotNil(store.bagLookLibrary.look(of: id)?.label)
        XCTAssertEqual(looks.record(of: id)?.source, key)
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
