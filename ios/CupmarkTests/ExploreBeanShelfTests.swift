import XCTest
@testable import Cupmark

/// "Add to shelf" on the community page of a coffee: what the page offers, where the tap leads, and that the bag it
/// saves is a bag of that coffee.
@MainActor
final class ExploreBeanShelfTests: XCTestCase {
    private let beanID = StoreFixtures.beanID

    /// The fake `GET /beans/{bean_id}`: a fixed answer and every id asked for.
    private final class Reads {
        var asked: [String] = []
        var answer: Result<API.Bean, Error>

        init(_ answer: Result<API.Bean, Error>) {
            self.answer = answer
        }
    }

    private func model(_ store: AccountStore, _ reads: Reads, mode: SharingMode = .community) -> ExploreBeanShelfModel {
        let model = ExploreBeanShelfModel(beanID: beanID, store: store, read: { id in
            reads.asked.append(id.rawValue)
            return try reads.answer.get()
        })
        model.refresh(mode: mode)
        return model
    }

    func testAnUnknownCoffeeIsReadOnlyOnTheTapAndItsBagIsSavedOnThatBean() async throws {
        let store = try AccountStore.inMemory()
        let reads = Reads(.success(try StoreFixtures.bean()))
        let model = model(store, reads)
        XCTAssertEqual(model.state, .offered)
        XCTAssertEqual(reads.asked, [], "nothing is read before the tap")

        await model.add()

        XCTAssertEqual(reads.asked, [beanID])
        let bean = try StoreFixtures.bean()
        XCTAssertEqual(model.destination, .server(bean))
        XCTAssertNil(try store.bean(serverID: beanID), "the tap alone stores nothing")

        let bag = ShelfEntryEditorModel(mode: .add(bean), store: store)
        XCTAssertNotNil(bag.save())
        let entry = try XCTUnwrap(store.shelfEntries().first)
        XCTAssertEqual(entry.bean?.serverID, beanID)
        XCTAssertEqual(entry.bean?.openFoodFactsName, "Bohne")
        XCTAssertEqual(entry.bean?.openFoodFactsBrand, "Röster")
        XCTAssertEqual(entry.bean?.openFoodFactsImageID, bean.openFoodFacts?.imageId)
        XCTAssertEqual(entry.syncState, .pendingCreate)

        model.refresh(mode: .community)
        XCTAssertEqual(model.state, .onShelf)
    }

    func testACoffeeWithACurrentBagSaysSoAndNothingIsAdded() async throws {
        let store = try AccountStore.inMemory()
        _ = try StoreFixtures.syncedShelfEntry(in: store)
        let reads = Reads(.failure(APIError.serviceUnavailable))
        let model = model(store, reads)

        XCTAssertEqual(model.state, .onShelf)
        await model.add()
        XCTAssertNil(model.destination)
        XCTAssertEqual(reads.asked, [])
    }

    func testAFinishedBagDoesNotCountAndTheStoredBeanIsUsed() async throws {
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        try store.setFinished(true, for: entry)
        let reads = Reads(.failure(APIError.serviceUnavailable))

        for mode in [SharingMode.community, .localOnly] {
            let model = model(store, reads, mode: mode)
            XCTAssertEqual(model.state, .offered)
            await model.add()
            let stored = try XCTUnwrap(store.bean(serverID: beanID))
            XCTAssertEqual(model.destination, .stored(stored.localID))
        }
        XCTAssertEqual(reads.asked, [], "a bean on the device needs no request")
    }

    func testInLocalOnlyModeAnUnknownCoffeeHasNoButtonAndNothingIsAsked() async throws {
        let store = try AccountStore.inMemory()
        let reads = Reads(.success(try StoreFixtures.bean()))
        let model = model(store, reads, mode: .localOnly)

        XCTAssertEqual(model.state, .hidden)
        await model.add()
        XCTAssertNil(model.destination)
        XCTAssertEqual(reads.asked, [])
    }

    func testAFailedReadSaysWhyAndTheNextTapClearsIt() async throws {
        let store = try AccountStore.inMemory()
        let reads = Reads(.failure(APIError.serviceUnavailable))
        let model = model(store, reads)

        await model.add()
        XCTAssertEqual(model.problem, .unreachable)
        XCTAssertNil(model.destination)
        XCTAssertFalse(model.isWorking)

        reads.answer = .failure(APIError.notFound)
        await model.add()
        XCTAssertEqual(model.problem, .unavailable)

        reads.answer = .success(try StoreFixtures.bean())
        await model.add()
        XCTAssertNil(model.problem)
        XCTAssertNotNil(model.destination)
    }

    // MARK: - The curated name (M7-T167)

    private static let curatedName = "Kuratierte Bohne"
    private static let curatedMaker = "Kuratierte Rösterei"

    /// A coffee whose only name is its published curated entry: no Open Food Facts product, no catalogue coffee.
    private func curatedOnlyBean(barcode: String? = "4006381333931") throws -> API.Bean {
        var bean = try StoreFixtures.bean()
        bean.barcode = barcode
        bean.openFoodFacts = nil
        bean.openFoodFactsMatch = false
        bean.curated = API.BeanCurated(
            name: Self.curatedName,
            makerId: "01JD0000000000000000MAKER1",
            maker: Self.curatedMaker,
            imageId: "01JD000000000000000CURIMG1",
            revision: 2
        )
        return bean
    }

    func testACuratedOnlyCoffeeKeepsItsNameAndMakerOnTheShelfAndAsksForNoOwnName() async throws {
        let store = try AccountStore.inMemory()
        let bean = try curatedOnlyBean()
        let reads = Reads(.success(bean))
        let model = model(store, reads)

        await model.add()
        XCTAssertEqual(model.destination, .server(bean))

        let bag = ShelfEntryEditorModel(mode: .add(bean), store: store)
        XCTAssertFalse(bag.needsName, "a curated name counts as a name (ADR 0069 point 2)")
        XCTAssertFalse(bag.isAwaitingName)
        XCTAssertTrue(bag.canSave, "Save needs no typed name")
        XCTAssertEqual(bag.titleSummary.title, Self.curatedName)
        XCTAssertEqual(bag.titleSummary.maker, Self.curatedMaker)
        XCTAssertNotNil(bag.save())

        let entry = try XCTUnwrap(store.shelfEntries().first)
        XCTAssertNil(entry.ownName, "no own name was made up")
        XCTAssertNil(entry.ownMaker)
        XCTAssertEqual(entry.bean?.curated, bean.curated, "the curated group is kept with the bean")
        let row = ShelfRow(entry, now: Date(), calendar: Calendar(identifier: .gregorian))
        XCTAssertEqual(row.bean.title, Self.curatedName)
        XCTAssertEqual(row.bean.makerLine, Self.curatedMaker)
        XCTAssertFalse(row.bean.needsOwnName)

        // The curated text is server text: what the outbox sends for the bag holds none of it.
        let body = String(decoding: try JSONEncoder().encode(try entry.apiInput()), as: UTF8.self)
        XCTAssertFalse(body.contains(Self.curatedName))
        XCTAssertFalse(body.contains(Self.curatedMaker))
        XCTAssertEqual(try store.outboxOperations().map(\.resourceRaw), [OutboxResource.shelfEntry.rawValue], "only the bag is queued")
    }

    func testAKeptCopyWithoutANameIsReadOnTheTapRefreshedAndNamesTheBag() async throws {
        let store = try AccountStore.inMemory()
        // A copy kept from before version 19: the same coffee without its curated entry, and a finished bag.
        var nameless = try curatedOnlyBean()
        nameless.curated = nil
        var stored = StoredBean(nameless)
        try store.addBean(&stored, syncState: .synced)
        var entry = StoredShelfEntry(try StoreFixtures.shelfEntryInput(), serverID: StoreFixtures.shelfEntryID)
        try store.addShelfEntry(&entry, bean: stored, syncState: .synced)
        try store.setFinished(true, for: entry)
        let bean = try curatedOnlyBean()
        let reads = Reads(.success(bean))
        let model = model(store, reads)
        XCTAssertEqual(model.state, .offered)

        await model.add()

        XCTAssertEqual(reads.asked, [beanID], "a kept copy without a name is read once")
        XCTAssertEqual(model.destination, .stored(stored.localID, answered: bean))
        let refreshed = try XCTUnwrap(store.bean(serverID: beanID))
        XCTAssertEqual(refreshed.curated, bean.curated, "the answer refreshed the kept copy")
        let bag = ShelfEntryEditorModel(mode: .addStored(stored.localID), store: store, answered: bean)
        XCTAssertFalse(bag.needsName)
        XCTAssertEqual(bag.titleSummary.title, Self.curatedName)
    }

    func testAKeptCopyWithoutANameIsUsedAsBeforeWhenTheReadFails() async throws {
        let store = try AccountStore.inMemory()
        var nameless = try curatedOnlyBean()
        nameless.curated = nil
        var stored = StoredBean(nameless)
        try store.addBean(&stored, syncState: .synced)
        let reads = Reads(.failure(APIError.serviceUnavailable))
        let model = model(store, reads)

        await model.add()

        XCTAssertEqual(model.destination, .stored(stored.localID))
        XCTAssertNil(model.problem)
    }

    func testANamedKeptCopyNeedsNoRequest() async throws {
        let store = try AccountStore.inMemory()
        var stored = StoredBean(try curatedOnlyBean())
        try store.addBean(&stored, syncState: .synced)
        let reads = Reads(.failure(APIError.serviceUnavailable))
        let model = model(store, reads)

        await model.add()

        XCTAssertEqual(model.destination, .stored(stored.localID))
        XCTAssertEqual(reads.asked, [])
        XCTAssertEqual(ShelfEntryEditorModel(mode: .addStored(stored.localID), store: store).titleSummary.title, Self.curatedName)
    }

    // MARK: - Beans that wait for their server id

    func testAWaitingScanWithTheSameBarcodeTakesTheBagAndTheAnswerNamesIt() async throws {
        let store = try AccountStore.inMemory()
        let barcode = try XCTUnwrap(CanonicalBarcode("4006381333931"))
        var pendingID = UUID()
        try store.writeAndSave {
            pendingID = try store.pendingBean(barcode: barcode).localID
        }
        let bean = try curatedOnlyBean(barcode: barcode.digits)
        let reads = Reads(.success(bean))
        let model = model(store, reads)

        await model.add()

        XCTAssertEqual(model.destination, .stored(pendingID, answered: bean))
        let bag = ShelfEntryEditorModel(mode: .addStored(pendingID), store: store, answered: bean)
        XCTAssertFalse(bag.needsName, "the server names the coffee")
        XCTAssertEqual(bag.titleSummary.title, Self.curatedName)
        XCTAssertNotNil(bag.save())
        let entry = try XCTUnwrap(store.shelfEntries().first)
        XCTAssertEqual(entry.bean?.localID, pendingID, "the bag goes on the waiting bean")
        XCTAssertNil(entry.ownName)
        XCTAssertEqual(try store.beans().count, 1, "no second copy of the coffee")
        XCTAssertNil(try store.bean(localID: pendingID)?.curatedName, "the waiting bean takes nothing from the answer")

        model.refresh(mode: .community)
        await model.add()
        XCTAssertEqual(model.state, .onShelf, "its current bag counts")
    }

    func testAWaitingScanWithAnotherBarcodeIsNotUsed() async throws {
        let store = try AccountStore.inMemory()
        try store.writeAndSave {
            _ = try store.pendingBean(barcode: try XCTUnwrap(CanonicalBarcode("4006381333931")))
        }
        let bean = try curatedOnlyBean(barcode: "5000112637922")
        let model = model(store, Reads(.success(bean)))

        await model.add()

        XCTAssertEqual(model.destination, .server(bean))
    }

    func testAWaitingCatalogueCoffeeTakesTheBag() async throws {
        let store = try AccountStore.inMemory()
        let coffee = API.BeanCatalogueCoffee(
            catalogueCoffeeId: "01JD0000000000000000COFFE1",
            name: "Made-up Lot",
            coffeedbUrl: "https://coffeedb.pro/coffees/00000000-0000-4000-8000-000000000901"
        )
        let create = API.BeanCreate(
            vocabularyVersion: Vocabulary.version,
            attributes: API.BeanAttributes(process: try StoreFixtures.first(Vocabulary.Process.self)),
            catalogueCoffeeId: coffee.catalogueCoffeeId
        )
        let pending = try store.addOfflineBean(create, catalogueCoffee: coffee).bean
        var bean = try StoreFixtures.bean()
        bean.barcode = nil
        bean.openFoodFacts = nil
        bean.catalogueCoffee = coffee
        let model = model(store, Reads(.success(bean)))

        await model.add()

        XCTAssertEqual(model.destination, .stored(pending.localID))
        let bag = ShelfEntryEditorModel(mode: .addStored(pending.localID), store: store)
        XCTAssertFalse(bag.needsName)
        XCTAssertNotNil(bag.save())
        XCTAssertEqual(try store.beans().count, 1, "no second copy of the coffee")

        model.refresh(mode: .community)
        await model.add()
        XCTAssertEqual(model.state, .onShelf)
    }
}
