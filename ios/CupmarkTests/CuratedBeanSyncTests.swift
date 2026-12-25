import SwiftData
import XCTest
@testable import Cupmark

/// How a curator's publish reaches a cached shelf bean (ADR 0069 point 7): every shelf entry the server answers carries
/// `curated_revision`, and the pull reads the bean again (`GET /beans/{bean_id}`) when it is there while the cached bean
/// keeps no curated entry, absent while it keeps one, or higher than the kept revision. An equal or lower revision
/// changes nothing. A new curated picture replaces the bag's picture and its look is made again; the person's own name
/// and maker (ADR 0058) are never touched.
@MainActor
final class CuratedBeanSyncTests: XCTestCase {
    private let root = LabelPhotoFixtures.temporaryDirectory()
    private var servers: [AnyObject] = []

    override func tearDown() async throws {
        servers = []
        try? FileManager.default.removeItem(at: root)
        // No super call: XCTest's own async tearDown only reports success, and calling it from the main actor would
        // send `self` off it, which Swift 6.1 rejects.
    }

    private static let beanID = FakeSyncBackend.id(901)
    private static let entryID = FakeSyncBackend.id(902)
    private static let firstPicture = FakeSyncBackend.id(951)
    private static let secondPicture = FakeSyncBackend.id(952)

    private static func curated(revision: Int, imageID: String? = firstPicture, name: String = "Kuratierte Bohne") -> API.BeanCurated {
        API.BeanCurated(name: name, makerId: "01JD0000000000000000MAKER1", maker: "Kuratierte Rösterei", imageId: imageID, revision: revision)
    }

    /// A verified bean without Open Food Facts data, with `curated` as given.
    private func serverBean(curated: API.BeanCurated?) throws -> API.Bean {
        var bean = try StoreFixtures.bean()
        bean.beanId = Self.beanID
        bean.barcode = nil
        bean.openFoodFacts = nil
        bean.openFoodFactsMatch = false
        bean.curated = curated
        return bean
    }

    /// The bean and a shelf entry on the server and, synced, on the device; the device keeps `cached` as the bean's
    /// curated entry, the server answers `onServer`.
    @discardableResult
    private func seed(
        _ store: AccountStore,
        _ server: FakeSyncServer,
        cached: API.BeanCurated?,
        onServer: API.BeanCurated?
    ) throws -> StoredShelfEntry {
        var values = try StoreFixtures.shelfEntryInput()
        values.beanId = Self.beanID
        server.backend.seed(bean: try serverBean(curated: onServer))
        server.backend.seed(shelfEntry: Self.entryID, values)
        var bean = StoredBean(try serverBean(curated: cached))
        try store.addBean(&bean, syncState: .synced)
        var entry = StoredShelfEntry(values, serverID: Self.entryID)
        try store.addShelfEntry(&entry, bean: bean, syncState: .synced)
        return entry
    }

    private func pull(_ store: AccountStore, _ server: FakeSyncServer) async throws -> PullReport {
        let result = await Puller(store: store, client: server.client()).pull()
        guard case .completed(let report) = result else {
            XCTFail("pull did not complete: \(result)")
            throw CancellationError()
        }
        return report
    }

    private func beanReads(_ server: FakeSyncServer) -> Int {
        server.log.filter { line in line == "GET /beans/\(Self.beanID)" }.count
    }

    private func keptCurated(_ store: AccountStore) throws -> API.BeanCurated? {
        try XCTUnwrap(try store.bean(serverID: Self.beanID)).curated
    }

    // MARK: - When the pull reads the bean again

    func testTheShelfAnswerCarriesTheRevisionOfThePublishedEntry() async throws {
        let store = try AccountStore.inMemory()
        let server = try FakeSyncServer()
        try seed(store, server, cached: nil, onServer: Self.curated(revision: 2))

        let page = try await server.client().allShelfEntries(updatedSince: nil)

        XCTAssertEqual(page.items.map(\.curatedRevision), [2])
    }

    func testAPublishedEntryTheCachedBeanLacksIsReadAndKept() async throws {
        let store = try AccountStore.inMemory()
        let server = try FakeSyncServer()
        try seed(store, server, cached: nil, onServer: Self.curated(revision: 1))

        let report = try await pull(store, server)

        XCTAssertEqual(beanReads(server), 1)
        XCTAssertEqual(report.beansFetched, 1)
        XCTAssertEqual(try keptCurated(store), Self.curated(revision: 1))
        XCTAssertTrue(try store.outboxOperations().isEmpty, "read from the server, nothing goes back")

        // The next pull finds the same revision: no read.
        _ = try await pull(store, server)
        XCTAssertEqual(beanReads(server), 1)
    }

    func testAnUnpublishedEntryIsReadAndTheKeptGroupCleared() async throws {
        let store = try AccountStore.inMemory()
        let server = try FakeSyncServer()
        try seed(store, server, cached: Self.curated(revision: 1), onServer: nil)

        _ = try await pull(store, server)

        XCTAssertEqual(beanReads(server), 1)
        XCTAssertNil(try keptCurated(store))
        let bean = try XCTUnwrap(try store.bean(serverID: Self.beanID))
        XCTAssertNil(bean.curatedName)
        XCTAssertNil(bean.curatedImageID)
        XCTAssertNil(bean.curatedRevision)
    }

    func testAHigherRevisionIsReadAndReplacesTheKeptGroup() async throws {
        let store = try AccountStore.inMemory()
        let server = try FakeSyncServer()
        let republished = Self.curated(revision: 3, imageID: Self.secondPicture, name: "Neuer Name")
        try seed(store, server, cached: Self.curated(revision: 2), onServer: republished)

        _ = try await pull(store, server)

        XCTAssertEqual(beanReads(server), 1)
        XCTAssertEqual(try keptCurated(store), republished)
    }

    func testAnEqualOrLowerRevisionChangesNothing() async throws {
        for answered in [2, 1] {
            let store = try AccountStore.inMemory()
            let server = try FakeSyncServer()
            let kept = Self.curated(revision: 2)
            // The server's bean says something else, so a read would show; the revision says there is nothing new.
            try seed(store, server, cached: kept, onServer: Self.curated(revision: answered, name: "Anders"))

            let report = try await pull(store, server)

            XCTAssertEqual(beanReads(server), 0, "revision \(answered) against 2")
            XCTAssertEqual(report.beansFetched, 0)
            XCTAssertEqual(try keptCurated(store), kept)
        }
    }

    func testABeanWithoutAnyCuratedEntryIsNotReadAgain() async throws {
        let store = try AccountStore.inMemory()
        let server = try FakeSyncServer()
        try seed(store, server, cached: nil, onServer: nil)

        _ = try await pull(store, server)

        XCTAssertEqual(beanReads(server), 0)
    }

    func testTheRuleForTheRevision() {
        XCTAssertFalse(Puller.curatedEntryChanged(kept: nil, answered: nil))
        XCTAssertTrue(Puller.curatedEntryChanged(kept: nil, answered: 1))
        XCTAssertTrue(Puller.curatedEntryChanged(kept: 4, answered: nil))
        XCTAssertTrue(Puller.curatedEntryChanged(kept: 4, answered: 5))
        XCTAssertFalse(Puller.curatedEntryChanged(kept: 4, answered: 4))
        XCTAssertFalse(Puller.curatedEntryChanged(kept: 4, answered: 3))
    }

    func testTheOwnNameAndMakerAreNeverTouched() async throws {
        let store = try AccountStore.inMemory()
        let server = try FakeSyncServer()
        let entry = try seed(store, server, cached: nil, onServer: Self.curated(revision: 1))
        try store.setOwnTexts(name: "Meine Bohne", maker: "Mein Röster", for: entry)

        _ = try await pull(store, server)

        let bag = try XCTUnwrap(try store.shelfEntry(localID: entry.localID))
        XCTAssertEqual(bag.ownName, "Meine Bohne")
        XCTAssertEqual(bag.ownMaker, "Mein Röster")
        XCTAssertEqual(try keptCurated(store)?.name, "Kuratierte Bohne", "the curated group is kept beside them")
        XCTAssertTrue(try store.outboxOperations().isEmpty)
    }

    // MARK: - The picture and the bag's look

    func testANewCuratedPictureReplacesTheBagsPictureAndItsLookIsMadeAgain() async throws {
        let folders = LabelPhotoFolders(root: root)
        let looks = folders.looks(for: LabelPhotoFixtures.account)
        let store = try AccountStore.inMemory(bagLabelPhotos: folders.bags(for: LabelPhotoFixtures.account), bagLooks: looks)
        store.packageVision = BagLookFixtures.vision()
        let server = try FakeSyncServer()
        let picture = try BagLookFixtures.jpeg()
        // The pictures are served by the same fake; every other request goes to the fake's routes.
        server.backend.setOverride { request in
            request.path.hasPrefix("/catalogue_images/") ? StubResponse(status: 200, body: picture) : nil
        }
        let entry = try seed(store, server, cached: Self.curated(revision: 1), onServer: Self.curated(revision: 2, imageID: Self.secondPicture))
        let client = server.client()
        let library = store.bagLookLibrary

        XCTAssertEqual(
            BagPackagePhotoSource.candidates(ofShelfEntry: entry.localID, in: store),
            [.catalogue(try XCTUnwrap(ResourceID(Self.firstPicture)))]
        )
        library.refresh([entry.localID], client: client)
        await library.waitUntilIdle()
        XCTAssertEqual(looks.record(of: entry.localID)?.source, "catalogue:\(Self.firstPicture)")
        XCTAssertNotNil(library.look(of: entry.localID))

        _ = try await pull(store, server)

        XCTAssertEqual(
            BagPackagePhotoSource.candidates(ofShelfEntry: entry.localID, in: store),
            [.catalogue(try XCTUnwrap(ResourceID(Self.secondPicture)))],
            "the new picture is the bag's picture now"
        )
        library.refresh([entry.localID], client: client)
        await library.waitUntilIdle()
        XCTAssertEqual(looks.record(of: entry.localID)?.source, "catalogue:\(Self.secondPicture)", "the look is made again from it")
        XCTAssertNotNil(library.look(of: entry.localID))
        let pictureReads = server.log.filter { line in line.hasPrefix("GET /catalogue_images/") }
        XCTAssertEqual(pictureReads, ["GET /catalogue_images/\(Self.firstPicture)", "GET /catalogue_images/\(Self.secondPicture)"])
    }
}
