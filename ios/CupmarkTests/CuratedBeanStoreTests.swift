import SwiftData
import XCTest
@testable import Cupmark

/// The published curated entry of a bean in the local store (M7-T167, ADR 0069 points 2 and 7): the schema step from
/// version 18 to 19, which adds `curatedName`, `curatedMakerID`, `curatedMaker`, `curatedImageID` and `curatedRevision`
/// to the bean, the kept group as the server answered it, and the name and maker it gives the shelf.
///
/// Every new field is nil on every bean of an older store; every value a store of version 18 holds is carried over as it
/// is. The curated text is server text: never typed, and never in a body the app sends.
@MainActor
final class CuratedBeanStoreTests: XCTestCase {
    private let account = AccountID(subject: AuthFixtures.subject)
    private var folders: [URL] = []

    private static let curated = API.BeanCurated(
        name: "Kuratierte Bohne",
        makerId: "01JD0000000000000000MAKER1",
        maker: "Kuratierte Rösterei",
        imageId: "01JD000000000000000CURIMG1",
        revision: 3
    )

    override func tearDown() async throws {
        for folder in folders {
            try? FileManager.default.removeItem(at: folder)
        }
        folders = []
        // No super call: XCTest's own async tearDown only reports success, and calling it from the main actor would
        // send `self` off it, which Swift 6.1 rejects.
    }

    private func newFolder() throws -> URL {
        let folder = FileManager.default.temporaryDirectory
            .appending(path: "CuratedBeanStoreTests-\(UUID().uuidString)", directoryHint: .isDirectory)
        folders.append(folder)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        return folder
    }

    private func container(_ schema: Schema, in folder: URL) throws -> ModelContainer {
        let configuration = ModelConfiguration(
            try StoreLocation.fileStem(for: account),
            schema: schema,
            url: try StoreLocation.fileURL(for: account, in: folder),
            allowsSave: true,
            cloudKitDatabase: .none
        )
        return try ModelContainer(for: schema, configurations: configuration)
    }

    private func curatedBean() throws -> API.Bean {
        var bean = try StoreFixtures.bean()
        bean.openFoodFacts = nil
        bean.openFoodFactsMatch = false
        bean.curated = Self.curated
        return bean
    }

    // MARK: - The schema

    func testTheSchemaIsVersion19WithTheOptionalCuratedGroupOnTheBean() {
        XCTAssertEqual(CupmarkSchemaV19.versionIdentifier, Schema.Version(19, 0, 0))
        XCTAssertEqual(CupmarkMigrationPlan.schemas.last?.versionIdentifier, Schema.Version(19, 0, 0))
        XCTAssertEqual(CupmarkMigrationPlan.stages.count, 6)
        let bean = AccountStore.schema.entities.first { entity in entity.name == "StoredBean" }
        for name in ["curatedName", "curatedMakerID", "curatedMaker", "curatedImageID", "curatedRevision"] {
            let attribute = bean?.attributes.first { attribute in attribute.name == name }
            XCTAssertTrue(attribute?.isOptional ?? false, name)
        }
        XCTAssertEqual(
            Set(CupmarkSchemaV19.models.map { model in String(describing: model) }),
            Set(CupmarkSchemaV18.models.map { model in String(describing: model) }),
            "the same twelve models"
        )
        XCTAssertFalse(StoreOpening.knownSchemas.isEmpty)
        XCTAssertEqual(StoreOpening.knownSchemas.count, 7, "versions 13 to 19")
    }

    // MARK: - The migration

    private struct WrittenStore {
        let profile: UUID
        let beans: [UUID]
        let bag: UUID
        let brew: UUID
        let operation: UUID
    }

    /// Writes a store with version 18's schema (no plan), as a build of version 18 leaves it: a synced Open Food Facts
    /// bean with a bag (own name and maker, a brew), a bean from a catalogue coffee whose create waits, the profile and a
    /// queued write.
    private func writeVersion18Store(in folder: URL) throws -> WrittenStore {
        let context = ModelContext(try container(Schema(versionedSchema: CupmarkSchemaV18.self), in: folder))
        let profile = CupmarkSchemaV18.StoredProfile(localeID: VocabularyLanguage.de.rawValue, contributeToAggregates: true)
        profile.syncStateRaw = SyncState.synced.rawValue
        profile.offers = true
        context.insert(profile)

        let bean = CupmarkSchemaV15.StoredBean(serverID: StoreFixtures.beanID, barcode: "4006381333931")
        bean.syncStateRaw = SyncState.synced.rawValue
        bean.verified = true
        bean.openFoodFactsMatch = true
        bean.hasOpenFoodFactsProduct = true
        bean.openFoodFactsName = "Bohne"
        bean.openFoodFactsBrand = "Röster"
        bean.openFoodFactsImageID = "01JD000000000000000000MAGE"
        bean.pickedProcessID = try StoreFixtures.first(Vocabulary.Process.self).rawValue
        bean.operatorOriginID = try StoreFixtures.last(Vocabulary.Origin.self).rawValue
        context.insert(bean)

        let catalogue = CupmarkSchemaV15.StoredBean()
        catalogue.catalogueCoffeeID = "01JD0000000000000000COFFE1"
        catalogue.catalogueCoffeeName = "Made-up Lot"
        catalogue.catalogueCoffeeURL = "https://coffeedb.pro/coffees/00000000-0000-4000-8000-000000000901"
        context.insert(catalogue)

        let bag = CupmarkSchemaV15.StoredShelfEntry(serverID: StoreFixtures.shelfEntryID, purchaseDate: try StoreFixtures.day("2026-11-20"))
        bag.syncStateRaw = SyncState.synced.rawValue
        bag.roastDateRaw = "2026-11-18"
        bag.position = 0
        context.insert(bag)
        bag.bean = bean
        let brew = CupmarkSchemaV15.StoredBrew(
            serverID: StoreFixtures.brewID,
            brewedAtMilliseconds: 1_764_000_000_000,
            methodID: try StoreFixtures.first(Vocabulary.Method.self).rawValue
        )
        brew.syncStateRaw = SyncState.synced.rawValue
        brew.doseDg = 180
        context.insert(brew)
        brew.shelfEntry = bag
        if let texts = try OwnBagText.make(shelfEntry: bag.localID, name: "Meine Bohne", maker: "Mein Röster") {
            context.insert(texts)
        }
        let operation = CupmarkSchemaV13.OutboxOperation(
            sequence: 4,
            resourceRaw: OutboxResource.bean.rawValue,
            actionRaw: OutboxAction.create.rawValue,
            localID: catalogue.localID
        )
        context.insert(operation)
        try context.save()
        return WrittenStore(
            profile: profile.localID,
            beans: [bean.localID, catalogue.localID],
            bag: bag.localID,
            brew: brew.localID,
            operation: operation.localID
        )
    }

    func testAVersion18StoreMigratesWithTheCuratedGroupAbsentAndEveryStoredValueUnchanged() throws {
        let folder = try newFolder()
        let written = try writeVersion18Store(in: folder)
        XCTAssertFalse(StoreOpening.isOfAnotherSchema(try StoreLocation.fileURL(for: account, in: folder)), "known, never reset")

        let store = try AccountStore.open(for: account, in: folder)

        XCTAssertEqual(store.openOutcome, .opened, "taken to version 19 by the plan, not reset")
        XCTAssertEqual(try store.context.fetchCount(FetchDescriptor<StoredBean>()), 2)
        let bean = try XCTUnwrap(try store.bean(localID: written.beans[0]))
        for kept in [bean, try XCTUnwrap(try store.bean(localID: written.beans[1]))] {
            XCTAssertNil(kept.curatedName)
            XCTAssertNil(kept.curatedMakerID)
            XCTAssertNil(kept.curatedMaker)
            XCTAssertNil(kept.curatedImageID)
            XCTAssertNil(kept.curatedRevision)
            XCTAssertNil(kept.curated)
        }
        XCTAssertEqual(bean.serverID, StoreFixtures.beanID)
        XCTAssertEqual(bean.syncState, .synced)
        XCTAssertEqual(bean.barcode, "4006381333931")
        XCTAssertTrue(bean.verified)
        XCTAssertEqual(bean.openFoodFactsName, "Bohne")
        XCTAssertEqual(bean.openFoodFactsBrand, "Röster")
        XCTAssertEqual(bean.openFoodFactsImageID, "01JD000000000000000000MAGE")
        XCTAssertEqual(bean.pickedProcessID, try StoreFixtures.first(Vocabulary.Process.self).rawValue)
        XCTAssertEqual(bean.operatorOriginID, try StoreFixtures.last(Vocabulary.Origin.self).rawValue)
        let catalogue = try XCTUnwrap(try store.bean(localID: written.beans[1]))
        XCTAssertNil(catalogue.serverID)
        XCTAssertEqual(catalogue.catalogueCoffeeName, "Made-up Lot")

        let bag = try XCTUnwrap(try store.shelfEntry(localID: written.bag))
        XCTAssertEqual(bag.bean?.localID, written.beans[0])
        XCTAssertEqual(bag.purchaseDateRaw, "2026-11-20")
        XCTAssertEqual(bag.roastDateRaw, "2026-11-18")
        XCTAssertEqual(bag.position, 0)
        XCTAssertEqual(bag.ownName, "Meine Bohne", "the own name stays")
        XCTAssertEqual(bag.ownMaker, "Mein Röster")
        XCTAssertEqual(bag.brews.map(\.localID), [written.brew])
        XCTAssertEqual(bag.brews.first?.doseDg, 180)
        XCTAssertEqual(ShelfRow(bag, now: Date(), calendar: Calendar(identifier: .gregorian)).bean.title, "Meine Bohne")

        let operations = try store.outboxOperations()
        XCTAssertEqual(operations.map(\.sequence), [4], "the migration queues nothing and drops nothing")
        XCTAssertEqual(operations.first?.localID, written.operation)
        let profile = try XCTUnwrap(try store.profile())
        XCTAssertEqual(profile.localID, written.profile)
        XCTAssertEqual(profile.offers, true)
        XCTAssertTrue(profile.contributeToAggregates)
    }

    func testAMigratedStoreIsTheSameAfterASecondOpen() throws {
        let folder = try newFolder()
        _ = try writeVersion18Store(in: folder)
        let first = try StoreSnapshot.take(try AccountStore.open(for: account, in: folder).context)

        let again = try AccountStore.open(for: account, in: folder)

        XCTAssertEqual(again.openOutcome, .opened)
        StoreSnapshot.assertEqual(try StoreSnapshot.take(again.context), first, "a reopen changes nothing")
    }

    func testAMigratedBeanTakesTheCuratedGroupFromTheNextAnswer() throws {
        let folder = try newFolder()
        let written = try writeVersion18Store(in: folder)
        let store = try AccountStore.open(for: account, in: folder)
        var answer = try curatedBean()
        answer.barcode = "4006381333931"

        XCTAssertTrue(try store.takeShownBean(answer))

        let bean = try XCTUnwrap(try store.bean(localID: written.beans[0]))
        XCTAssertEqual(bean.curated, Self.curated)
        let bag = try XCTUnwrap(try store.shelfEntry(localID: written.bag))
        XCTAssertEqual(bag.ownName, "Meine Bohne", "the person's own name is never touched")
        XCTAssertEqual(ShelfRow(bag, now: Date(), calendar: Calendar(identifier: .gregorian)).bean.title, "Meine Bohne")
        XCTAssertEqual(ShelfBeanSummary(bean).title, Self.curated.name)
    }

    // MARK: - The kept group

    func testTheKeptGroupRebuildsTheAnswerSoAnUnchangedAnswerWritesNothing() throws {
        let store = try AccountStore.inMemory()
        let answer = try curatedBean()
        var bean = StoredBean(answer)
        try store.addBean(&bean, syncState: .synced)

        XCTAssertEqual(try bean.apiBean(), answer.storedPart)
        XCTAssertFalse(try store.takeShownBean(answer), "the same answer is no change")

        var unpublished = answer
        unpublished.curated = nil
        XCTAssertTrue(try store.takeShownBean(unpublished), "an unpublish clears the group")
        let cleared = try XCTUnwrap(try store.bean(serverID: StoreFixtures.beanID))
        XCTAssertNil(cleared.curatedName)
        XCTAssertNil(cleared.curatedMakerID)
        XCTAssertNil(cleared.curatedMaker)
        XCTAssertNil(cleared.curatedImageID)
        XCTAssertNil(cleared.curatedRevision)
    }

    func testAGroupWithoutAPictureIsKeptAndAPartialGroupReadsAsNone() {
        let bean = StoredBean(serverID: StoreFixtures.beanID)
        var withoutPicture = Self.curated
        withoutPicture.imageId = nil
        bean.curated = withoutPicture
        XCTAssertEqual(bean.curated, withoutPicture)

        bean.curatedRevision = nil
        XCTAssertNil(bean.curated, "a group without its revision is not one")
    }

    func testTheCreateOfABeanNeverCarriesCuratedText() throws {
        let bean = StoredBean(try curatedBean())
        bean.serverID = nil
        let body = String(decoding: try JSONEncoder().encode(try bean.apiCreate()), as: UTF8.self)
        XCTAssertFalse(body.contains("curated"))
        XCTAssertFalse(body.contains(Self.curated.name))
        XCTAssertFalse(body.contains(Self.curated.maker))
    }

    // MARK: - Precedence (ADR 0069 point 2)

    func testTheCuratedNameAndMakerComeAfterCoffeeDBAndBeforeOpenFoodFacts() throws {
        var answer = try StoreFixtures.bean()
        answer.curated = Self.curated
        let curatedFirst = ShelfBeanSummary(apiBean: answer)
        XCTAssertEqual(curatedFirst.title, Self.curated.name, "curated before Open Food Facts")
        XCTAssertEqual(curatedFirst.maker, Self.curated.maker)
        XCTAssertEqual(ShelfBeanSummary(StoredBean(answer)), curatedFirst, "the store reads the same")

        answer.curated = nil
        XCTAssertEqual(ShelfBeanSummary(apiBean: answer).title, "Bohne", "Open Food Facts without a curated entry")
        XCTAssertEqual(ShelfBeanSummary(apiBean: answer).maker, "Röster")

        var catalogue = try curatedBean()
        catalogue.catalogueCoffee = API.BeanCatalogueCoffee(
            catalogueCoffeeId: "01JD0000000000000000COFFE1",
            name: "Made-up Lot",
            coffeedbUrl: "https://coffeedb.pro/coffees/00000000-0000-4000-8000-000000000901"
        )
        let coffee = ShelfBeanSummary(apiBean: catalogue).withCatalogueRoaster("CoffeeDB Rösterei")
        XCTAssertEqual(coffee.title, "Made-up Lot", "CoffeeDB first")
        XCTAssertEqual(coffee.maker, "CoffeeDB Rösterei")
    }

    func testTheOwnNameAndMakerWinOverTheCuratedOnes() throws {
        let summary = ShelfBeanSummary(apiBean: try curatedBean())
        XCTAssertFalse(summary.needsOwnName)
        let named = summary.named("Meine Bohne", maker: "Mein Röster")
        XCTAssertEqual(named.title, "Meine Bohne")
        XCTAssertEqual(named.maker, "Mein Röster")
        XCTAssertEqual(named.catalogueMaker, Self.curated.maker, "the curated maker stays visible below the own one")
    }

    func testABeanWithoutAnyNameStillAsksForOne() throws {
        var answer = try curatedBean()
        answer.curated = nil
        XCTAssertTrue(ShelfBeanSummary(apiBean: answer).needsOwnName)
    }
}
