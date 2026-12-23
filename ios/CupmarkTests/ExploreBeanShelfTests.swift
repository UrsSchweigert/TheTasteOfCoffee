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
}
