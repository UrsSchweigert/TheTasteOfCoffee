import XCTest
@testable import Cupmark

/// A store written by a build that bundled vocabulary v5 opens in this build, which bundles v6 (M2-T140).
///
/// The frozen schema models give `vocabularyVersion` the default `Vocabulary.version`, which changed from 5 to 6
/// with the switch, so a store written before it is opened here as it is on the owner's phone: the file
/// `Fixtures/v5-build.store` was written by the app at commit b73b8b7 (bundling v5, store schema 9) through
/// `AccountStore` itself, in one test run on the simulator, with the WAL folded into the file. It holds, for the
/// account `v5-build-store`, one synced bean and bag and four brews of vocabulary 5, brewed one minute apart:
/// 1. synced, rated 8, 7.5, 6.5, 1, 10, 1.5, 9, 2 (one per criterion in vocabulary order);
/// 2. synced as rated 6 everywhere, then rated 7.5 everywhere on the device: a pending update;
/// 3. made on the device and not sent: a pending create, rated 8 everywhere and 9.5 overall;
/// 4. synced, not rated.
/// The queue is the update of 2, then the create of 3. Every rating has buy again yes and the first flavour note.
///
/// Nothing stored may be lost or silently rewritten: the store opens, keeps every rating byte for byte with version
/// 5, shows them on the bean scale, sends the two pending writes with version 5 and their own values, and opening a
/// rating and leaving it writes nothing.
@MainActor
final class V5BuildStoreTests: XCTestCase {
    private let tenPointVersion = 5
    private let beanVersion = 6
    private var folders: [URL] = []

    override func tearDown() async throws {
        for folder in folders {
            try? FileManager.default.removeItem(at: folder)
        }
        folders = []
        // No super call: XCTest\'s own async tearDown only reports success (it does nothing else), and calling it
        // from the main actor would send `self` off it, which Swift 6.1 rejects.
    }

    private let account = StoreAccountID(stableID: "v5-build-store")

    private var fixture: URL {
        URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()
            .appending(path: "Fixtures/v5-build.store", directoryHint: .notDirectory)
    }

    private func id(_ n: Int) -> String {
        FakeSyncBackend.id(n)
    }

    private func scoreIDs(_ list: [Double]) -> [String: Double] {
        var scores: [String: Double] = [:]
        for (index, criterion) in Vocabulary.Criterion.allCases.enumerated() {
            scores[criterion.rawValue] = list[index]
        }
        return scores
    }

    private func values(_ list: [Double]) throws -> RatingValues {
        RatingValues(
            scores: scoreIDs(list),
            intensities: nil,
            flavourNotes: [try StoreFixtures.first(Vocabulary.FlavourNote.self).rawValue],
            buyAgain: true
        )
    }

    private func apiRating(_ list: [Double]) throws -> API.Rating {
        API.Rating(
            scores: try JSONDecoder().decode(API.Scores.self, from: JSONEncoder().encode(scoreIDs(list))),
            intensities: nil,
            flavourNotes: [try StoreFixtures.first(Vocabulary.FlavourNote.self)],
            buyAgain: true
        )
    }

    private let syncedScores: [Double] = [8, 7.5, 6.5, 1, 10, 1.5, 9, 2]
    private let updatedScores: [Double] = [7.5, 7.5, 7.5, 7.5, 7.5, 7.5, 7.5, 7.5]
    private let createdScores: [Double] = [8, 8, 8, 8, 8, 8, 8, 9.5]

    /// A copy of the fixture under this account's file name in a new folder, opened.
    private func openFixture() throws -> (store: AccountStore, folder: URL) {
        let folder = FileManager.default.temporaryDirectory.appending(path: "V5BuildStoreTests-\(UUID().uuidString)", directoryHint: .isDirectory)
        folders.append(folder)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        try FileManager.default.copyItem(at: fixture, to: try StoreLocation.fileURL(for: account, in: folder))
        return (try AccountStore.open(for: account, in: folder), folder)
    }

    private func queue(_ store: AccountStore) throws -> [String] {
        try store.outboxOperations().map { operation in "\(operation.actionRaw) \(operation.resourceRaw)" }
    }

    /// The device's brews, oldest first.
    private func brews(_ store: AccountStore) throws -> [StoredBrew] {
        try store.brewsNewestFirst().reversed()
    }

    private func engine(_ store: AccountStore, _ server: FakeSyncServer) -> SyncEngine {
        let clock = TestClock()
        return SyncEngine(
            store: store,
            client: server.client(tokens: FakeTokenProvider()),
            now: { clock.now },
            jitter: { 1 },
            sleep: { _ in },
            isCurrentAccount: { true }
        )
    }

    func testTheStoreOfAV5BuildOpensWithEveryRatingAsItWasStored() throws {
        // This build rates in beans: the bundled vocabulary (v7 since M9-T6) has the scale of v6.
        XCTAssertTrue(RatingScale.sameScale(Vocabulary.version, beanVersion), "this build shows scores on the bean scale")
        let (store, _) = try openFixture()

        let all = try brews(store)
        XCTAssertEqual(all.count, 4)
        XCTAssertEqual(all.map(\.vocabularyVersion), [5, 5, 5, 5], "the stored versions, not the new default")
        XCTAssertEqual(all.map(\.syncState), [.synced, .pendingUpdate, .pendingCreate, .synced])
        XCTAssertEqual(all.map(\.rating), [try values(syncedScores), try values(updatedScores), try values(createdScores), nil])
        XCTAssertEqual(all.map(\.serverID), [id(1), id(2), nil, id(3)])
        XCTAssertEqual(try queue(store), ["update brew", "create brew"])
        for brew in all {
            XCTAssertNoThrow(try brew.checkRatingScale(), "each rating is on the scale of its own version")
        }
        let entry = try XCTUnwrap(all.first?.shelfEntry)
        XCTAssertEqual(entry.vocabularyVersion, tenPointVersion)
        XCTAssertEqual(entry.bean?.vocabularyVersion, tenPointVersion)
        XCTAssertEqual(entry.bean?.serverID, id(901))
        XCTAssertFalse(store.context.hasChanges, "opening rewrites nothing")

        // Shown on the bean scale, per brew, never stored that way.
        let shown = try XCTUnwrap(all.first?.shownRating)
        XCTAssertEqual(shown.score(for: .aroma), 4)
        XCTAssertEqual(shown.score(for: .flavour), 3.75, "an average is not rounded")
        XCTAssertEqual(all.first?.rating?.score(for: .aroma), 8)

        // A brew made now is made with the bundled version.
        let made = StoredBrew(brewedAtMilliseconds: 1_000, methodID: try StoreFixtures.first(Vocabulary.Method.self).rawValue)
        XCTAssertEqual(made.vocabularyVersion, Vocabulary.version)
    }

    func testOpeningEveryRatingAndLeavingItWritesNothingAndTheOfferIsInBeans() throws {
        let (store, _) = try openFixture()
        let all = try brews(store)
        let bytes = all.map(\.ratingData)

        for brew in all {
            let model = RatingFormModel(brew: brew.localID, store: store)
            XCTAssertFalse(model.isReadOnly)
            XCTAssertFalse(model.hasChanges)
            if brew.rating != nil {
                XCTAssertTrue(model.save(), "saving it unchanged counts as saved")
            }
        }
        let first = RatingFormModel(brew: all[0].localID, store: store)
        XCTAssertEqual(
            Vocabulary.Criterion.allCases.map { criterion in first.draft.score(for: criterion) },
            [4, 4, 3.5, 1, 5, 1, 4.5, 1]
        )
        // The unrated brew is offered the newest earlier rating, the pending create's: 8 is 4, 9.5 is 4.75 and gives 5.
        let unrated = RatingFormModel(brew: all[3].localID, store: store)
        XCTAssertTrue(unrated.offersLastRating)
        XCTAssertEqual(unrated.lastRating?.scores, scoreIDs([4, 4, 4, 4, 4, 4, 4, 5]))

        XCTAssertEqual(all.map(\.ratingData), bytes, "nothing rewritten")
        XCTAssertEqual(all.map(\.vocabularyVersion), [5, 5, 5, 5])
        XCTAssertEqual(try queue(store), ["update brew", "create brew"], "nothing more queued")
        XCTAssertFalse(store.context.hasChanges)
    }

    /// The fixture was written with store schema 9 by a real build; this build opens it with the one baseline schema
    /// (version 13 since M19-T83), which SwiftData migrates to from the model the file keeps. Its bean has no catalogue
    /// coffee, the queue is unchanged, opening rewrites nothing, and a catalogue coffee given to the bean then is stored.
    func testTheStoreOfAV5BuildOpensWithSchema10AndItsBeanHasNoCatalogueCoffee() throws {
        let coffee = API.BeanCatalogueCoffee(
            catalogueCoffeeId: id(801),
            name: "Made-up Washed Lot",
            coffeedbUrl: "https://coffeedb.pro/coffees/00000000-0000-4000-8000-000000000801"
        )
        let folder: URL
        do {
            let (store, opened) = try openFixture()
            folder = opened

            let beans = try store.beans()
            XCTAssertEqual(beans.map(\.serverID), [id(901)])
            let bean = try XCTUnwrap(beans.first)
            XCTAssertNil(bean.catalogueCoffee)
            XCTAssertNil(bean.catalogueCoffeeID)
            XCTAssertNil(bean.catalogueCoffeeName)
            XCTAssertNil(bean.catalogueCoffeeURL)
            XCTAssertTrue(try store.catalogueBeansAwaitingCreate().isEmpty)
            // Schema 11 (M9-T4): no brew of the old store has a machine wheel.
            XCTAssertEqual(try brews(store).map(\.machineStrengthID), [nil, nil, nil, nil])
            XCTAssertEqual(try brews(store).map(\.machineAmountID), [nil, nil, nil, nil])
            XCTAssertEqual(try queue(store), ["update brew", "create brew"])
            XCTAssertFalse(store.context.hasChanges, "opening rewrites nothing")

            try store.writeAndSave {
                try store.sameItem(bean).catalogueCoffee = coffee
            }
        }
        let reopened = try AccountStore.open(for: account, in: folder)
        XCTAssertEqual(try reopened.bean(serverID: id(901))?.catalogueCoffee, coffee)
        XCTAssertEqual(try queue(reopened), ["update brew", "create brew"])
    }

    func testThePendingWritesOfAV5BuildAreSentWithVersion5AndTheirOwnValues() async throws {
        let (store, _) = try openFixture()
        let server = try FakeSyncServer()
        // The server as the v5 build left it: the bean, the bag and the synced brews (2 still with its old rating).
        server.backend.seed(bean: API.Bean(
            beanId: id(901),
            vocabularyVersion: tenPointVersion,
            verified: true,
            barcode: nil,
            openFoodFactsMatch: false,
            openFoodFacts: nil,
            pickedAttributes: API.BeanAttributes(),
            operatorAttributes: API.BeanAttributes()
        ))
        var entryValues = try StoreFixtures.shelfEntryInput()
        entryValues.vocabularyVersion = tenPointVersion
        entryValues.beanId = id(901)
        server.backend.seed(shelfEntry: id(902), entryValues)
        for (brewID, scores) in [(1, Optional(syncedScores)), (2, Optional([6, 6, 6, 6, 6, 6, 6, 6])), (3, nil)] as [(Int, [Double]?)] {
            let brew = try XCTUnwrap(try store.brew(serverID: id(brewID)))
            var input = try brew.apiInput()
            input.rating = try scores.map { list in try apiRating(list) }
            server.backend.seed(brew: id(brewID), input)
        }

        let result = await engine(store, server).drain()

        XCTAssertEqual(result, .idle)
        XCTAssertTrue(try store.outboxOperations().isEmpty)
        let sent = try server.requests
            .filter { request in (request.method == "POST" || request.method == "PUT") && request.path.hasPrefix("/brews") }
            .map { request in
                ("\(request.method) \(request.path)", try JSONDecoder().decode(API.BrewInput.self, from: XCTUnwrap(request.body)))
            }
        XCTAssertEqual(sent.map(\.0), ["PUT /brews/\(id(2))", "POST /brews"])
        XCTAssertEqual(sent.map(\.1.vocabularyVersion), [5, 5])
        XCTAssertEqual(sent.map { item in item.1.rating.map { rating in RatingValues(rating) } }, [try values(updatedScores), try values(createdScores)])
        // The device keeps them as they were made.
        let all = try brews(store)
        XCTAssertEqual(all.map(\.vocabularyVersion), [5, 5, 5, 5])
        XCTAssertEqual(all.map(\.rating), [try values(syncedScores), try values(updatedScores), try values(createdScores), nil])
        XCTAssertEqual(all.map(\.syncState), [.synced, .synced, .synced, .synced])
        withExtendedLifetime(server) {}
    }
}
