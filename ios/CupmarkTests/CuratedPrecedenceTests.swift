import XCTest
@testable import Cupmark

/// The order of the sources per field (ADR 0069 point 2, ADR 0061 addendum of 2026-12-04): name and maker (the person's
/// own, CoffeeDB, curated, Open Food Facts), the picture (own label photo, curated, Open Food Facts), the properties (the
/// bag's override, the operator's values, the picks), the Open Food Facts credit only while one of its fields is shown,
/// and which bags offer "Report a problem with this entry". Names are made up.
@MainActor
final class CuratedPrecedenceTests: XCTestCase {
    private static let curatedPicture = "01JD00000000000000000000C9"

    private static let curated = API.BeanCurated(
        name: "Kuratierte Bohne",
        makerId: "01JD0000000000000000MAKER1",
        maker: "Kuratierte Rösterei",
        imageId: curatedPicture,
        revision: 2
    )

    private static let coffee = API.BeanCatalogueCoffee(
        catalogueCoffeeId: "01JD0000000000000000C0FFE1",
        name: "Made-up Lot",
        coffeedbUrl: "https://coffeedb.pro/coffees/00000000-0000-4000-8000-000000000901"
    )

    /// The fixture bean: Open Food Facts name "Bohne", brand "Röster" and a picture; with `curated` as given.
    private func bean(curated: API.BeanCurated? = CuratedPrecedenceTests.curated) throws -> API.Bean {
        var bean = try StoreFixtures.bean()
        bean.curated = curated
        return bean
    }

    private func openFoodFactsPicture() throws -> String {
        try XCTUnwrap(try StoreFixtures.bean().openFoodFacts?.imageId)
    }

    // MARK: - Name

    func testTheNameIsOwnThenCoffeeDBThenCuratedThenOpenFoodFacts() throws {
        XCTAssertEqual(CuratedPrecedence(bean: try bean(curated: nil)).name, .openFoodFacts)
        XCTAssertEqual(CuratedPrecedence(bean: try bean()).name, .curated)
        XCTAssertEqual(CuratedPrecedence(bean: try bean(), ownName: "Meine Bohne").name, .own)
        var catalogue = try bean(curated: nil)
        catalogue.catalogueCoffee = Self.coffee
        XCTAssertEqual(CuratedPrecedence(bean: catalogue).name, .coffeeDB)
        XCTAssertEqual(CuratedPrecedence(bean: catalogue, ownName: "Meine Bohne").name, .own)

        // The shelf, the lists, the bag and brew screens read the same order through the summary.
        XCTAssertEqual(ShelfBeanSummary(apiBean: try bean()).title, "Kuratierte Bohne")
        XCTAssertEqual(ShelfBeanSummary(StoredBean(try bean())).title, "Kuratierte Bohne")
        XCTAssertEqual(ShelfBeanSummary(apiBean: try bean()).named("Meine Bohne").title, "Meine Bohne")
        XCTAssertEqual(ShelfBeanSummary(apiBean: catalogue).title, "Made-up Lot")
        XCTAssertEqual(ShelfBeanSummary(apiBean: try bean(curated: nil)).title, "Bohne")
    }

    // MARK: - Maker

    func testTheMakerIsOwnThenCoffeeDBThenCuratedThenOpenFoodFacts() throws {
        XCTAssertEqual(CuratedPrecedence(bean: try bean(curated: nil)).maker, .openFoodFacts)
        XCTAssertEqual(CuratedPrecedence(bean: try bean()).maker, .curated)
        XCTAssertEqual(CuratedPrecedence(bean: try bean(), ownMaker: "Mein Röster").maker, .own)
        var catalogue = try bean(curated: nil)
        catalogue.catalogueCoffee = Self.coffee
        catalogue.roaster = API.Roaster(
            roasterId: "01JD00000000000000000000R1",
            name: "CoffeeDB Rösterei",
            coffeedbUrl: "https://coffeedb.pro/roasters/made-up-roasters",
            linkSource: .catalogue
        )
        XCTAssertEqual(CuratedPrecedence(bean: catalogue).maker, .coffeeDB)

        let summary = ShelfBeanSummary(StoredBean(try bean()))
        XCTAssertEqual(summary.maker, "Kuratierte Rösterei")
        let named = summary.named(nil, maker: "Mein Röster")
        XCTAssertEqual(named.maker, "Mein Röster")
        XCTAssertEqual(named.catalogueMaker, "Kuratierte Rösterei", "the curated maker stays visible below the own one")
        XCTAssertEqual(ShelfBeanSummary(StoredBean(try bean(curated: nil))).maker, "Röster")
    }

    // MARK: - Picture

    func testThePictureIsTheOwnPhotoThenCuratedThenOpenFoodFacts() throws {
        XCTAssertEqual(CuratedPrecedence(bean: try bean()).picture, .curated)
        XCTAssertEqual(CuratedPrecedence(bean: try bean(), hasOwnPhoto: true).picture, .own)
        XCTAssertEqual(CuratedPrecedence(bean: try bean(curated: nil)).picture, .openFoodFacts)
        var withoutPicture = Self.curated
        withoutPicture.imageId = nil
        XCTAssertEqual(CuratedPrecedence(bean: try bean(curated: withoutPicture)).picture, .openFoodFacts, "a curated entry without a picture")

        let own = URL(filePath: "/tmp/own.jpg")
        let curatedID = try XCTUnwrap(ResourceID(Self.curatedPicture))
        let openFoodFactsID = try XCTUnwrap(ResourceID(try openFoodFactsPicture()))
        XCTAssertEqual(
            BagPackagePhotoSource.candidates(ownPhoto: own, curatedImageID: curatedID.rawValue, catalogueImageID: openFoodFactsID.rawValue),
            [.own(own), .catalogue(curatedID), .catalogue(openFoodFactsID)]
        )
        XCTAssertEqual(
            BagPackagePhotoSource.candidates(ownPhoto: nil, curatedImageID: curatedID.rawValue, catalogueImageID: openFoodFactsID.rawValue).first,
            .catalogue(curatedID)
        )
        XCTAssertEqual(BagPackagePhotoSource.candidates(ownPhoto: nil, curatedImageID: "../not-an-id", catalogueImageID: nil), [])
    }

    func testAStoredBagWearsTheCuratedPictureUnlessItHasItsOwnPhoto() throws {
        let root = LabelPhotoFixtures.temporaryDirectory()
        defer { try? FileManager.default.removeItem(at: root) }
        let bags = LabelPhotoFolders(root: root).bags(for: LabelPhotoFixtures.account)
        let store = try AccountStore.inMemory(bagLabelPhotos: bags)
        var stored = StoredBean(try bean())
        try store.addBean(&stored, syncState: .synced)
        var entry = StoredShelfEntry(try StoreFixtures.shelfEntryInput(), serverID: StoreFixtures.shelfEntryID)
        try store.addShelfEntry(&entry, bean: stored, syncState: .synced)
        let curatedID = try XCTUnwrap(ResourceID(Self.curatedPicture))

        XCTAssertEqual(BagPackagePhotoSource.candidates(ofShelfEntry: entry.localID, in: store).first, .catalogue(curatedID))

        try bags.write(labelPhoto: try BagLookFixtures.jpeg(), for: entry.localID)
        guard case .own = BagPackagePhotoSource.candidates(ofShelfEntry: entry.localID, in: store).first else {
            return XCTFail("the own photo comes first")
        }
    }

    // MARK: - Properties

    func testThePropertiesAreTheOverrideThenTheOperatorsThenThePicks() throws {
        let origins = Vocabulary.Origin.allCases
        let processes = Vocabulary.Process.allCases
        let first = try XCTUnwrap(origins.first)
        let last = try XCTUnwrap(origins.last)
        let picked = try XCTUnwrap(processes.first)
        // The operator's values hold the published curated properties (and a catalogue coffee's mapping).
        let rows = BeanAttributeRow.rows(
            operatorAttributes: API.BeanAttributes(origin: last),
            pickedAttributes: API.BeanAttributes(process: picked, origin: first)
        )
        XCTAssertEqual(rows.first { $0.field == .origin }, BeanAttributeRow(field: .origin, valueID: last.rawValue, source: .operatorSet))
        XCTAssertEqual(rows.first { $0.field == .process }, BeanAttributeRow(field: .process, valueID: picked.rawValue, source: .picked))

        let override = BeanAttributeIDs(origin: first.rawValue)
        let effective = BeanAttributeRow.effective(override: override, beanRows: rows)
        XCTAssertEqual(effective.first { $0.field == .origin }, BeanAttributeRow(field: .origin, valueID: first.rawValue, source: .own))
        XCTAssertEqual(effective.first { $0.field == .process }?.source, .picked)

        // A curated bean reads its operator values from the server's answer, before the picks.
        let summary = ShelfBeanSummary(apiBean: try bean())
        let answer = try bean()
        XCTAssertEqual(summary.attributes, BeanAttributeRow.rows(operatorAttributes: answer.operatorAttributes, pickedAttributes: answer.pickedAttributes))
    }

    // MARK: - The Open Food Facts credit

    func testTheOpenFoodFactsCreditIsShownOnlyWhileOneOfItsFieldsIs() throws {
        // A curated entry with name, maker and picture: nothing of Open Food Facts, so no credit.
        let curatedBean = try bean()
        XCTAssertFalse(CuratedPrecedence(bean: curatedBean).showsOpenFoodFactsCredit)
        XCTAssertNil(CuratedPrecedence(bean: curatedBean).shownOpenFoodFacts(of: curatedBean))

        // Without a curated picture the Open Food Facts picture shows, with its credit, and only the picture.
        var withoutPicture = Self.curated
        withoutPicture.imageId = nil
        let pictureOnly = try bean(curated: withoutPicture)
        XCTAssertTrue(CuratedPrecedence(bean: pictureOnly).showsOpenFoodFactsCredit)
        XCTAssertEqual(
            CuratedPrecedence(bean: pictureOnly).shownOpenFoodFacts(of: pictureOnly),
            API.OpenFoodFactsProduct(name: nil, brand: nil, imageId: try openFoodFactsPicture())
        )

        // Without a curated entry every Open Food Facts field shows, with the credit.
        let plain = try bean(curated: nil)
        XCTAssertEqual(CuratedPrecedence(bean: plain).shownOpenFoodFacts(of: plain), plain.openFoodFacts)

        // A bean from a catalogue coffee takes no Open Food Facts text at all.
        var catalogue = plain
        catalogue.catalogueCoffee = Self.coffee
        XCTAssertFalse(CuratedPrecedence(bean: catalogue).showsOpenFoodFactsCredit)

        // The own name and maker and the own photo hide every Open Food Facts field.
        XCTAssertFalse(CuratedPrecedence(bean: plain, ownName: "Meine Bohne", ownMaker: "Mein Röster", hasOwnPhoto: true).showsOpenFoodFactsCredit)
    }

    // MARK: - The report entry

    func testOnlyABagOfACuratedCoffeeOffersTheReport() throws {
        XCTAssertTrue(ShelfBeanSummary(apiBean: try bean()).isCuratedEntry)
        XCTAssertTrue(ShelfBeanSummary(StoredBean(try bean())).isCuratedEntry)
        XCTAssertTrue(ShelfBeanSummary(StoredBean(try bean())).named("Meine Bohne").isCuratedEntry, "an own name keeps the entry reportable")
        XCTAssertFalse(ShelfBeanSummary(StoredBean(try bean(curated: nil))).isCuratedEntry)
        XCTAssertFalse(ShelfBeanSummary(nil).isCuratedEntry)
        XCTAssertTrue(CuratedPrecedence.showsCuratedEntry(try bean()))
        XCTAssertFalse(CuratedPrecedence.showsCuratedEntry(try bean(curated: nil)))
    }
}
