import SwiftData
import XCTest
@testable import Cupmark

/// A bag's own name and maker never leave the device (M2-T128, ADR 0058): no sync, networking, export or
/// API source names it, no outbox operation is for it, and neither the sync requests nor the
/// export request carry anything of it. `scripts/ios-scripts.test.mjs` runs the same source
/// check on Linux.
@MainActor
final class BagTextIsolationTests: XCTestCase {
    /// The name of every bag of these tests, searched for in every request. Within the limit.
    private let marker = "OWN-NAME-MARKER-91C4"
    /// And every own maker.
    private let makerMarker = "OWN-MAKER-MARKER-5D2E"
    private var folders: [URL] = []
    private var servers: [StubServer] = []

    override func tearDown() async throws {
        for folder in folders {
            try? FileManager.default.removeItem(at: folder)
        }
        folders = []
        servers.removeAll()
        // No super call: XCTest\'s own async tearDown only reports success (it does nothing else), and calling it
        // from the main actor would send `self` off it, which Swift 6.1 rejects.
    }

    // MARK: - Sources

    func testNoSyncNetworkingExportOrAPISourceNamesABagsOwnTexts() throws {
        let root = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .appendingPathComponent("Cupmark")
        let model: String
        do {
            model = try String(contentsOf: root.appendingPathComponent("Store/BagTextModel.swift"), encoding: .utf8)
        } catch {
            // The sources are not next to the test bundle (a device run); the Linux check covers it.
            throw XCTSkip("the sources are not readable from the test: \(error)")
        }
        XCTAssertNotNil(model.range(of: "OwnBagText"))

        var files = ["Store/Outbox.swift", "Store/SyncIssues.swift", "Store/SyncState.swift", "Store/StoredValues.swift", "Shelf/ShelfEntryDraft.swift"]
            .map { path in root.appendingPathComponent(path) }
        for folder in ["Sync", "Networking", "Export", "Generated"] {
            let url = root.appendingPathComponent(folder)
            let found = FileManager.default.enumerator(at: url, includingPropertiesForKeys: nil)?.allObjects as? [URL] ?? []
            let swift = found.filter { file in file.pathExtension == "swift" }
            XCTAssertFalse(swift.isEmpty, "\(folder) has Swift sources")
            files += swift
        }
        for file in files {
            let source = try String(contentsOf: file, encoding: .utf8)
            for name in ["ownname", "own_name", "ownmaker", "own_maker", "owntext", "bagname", "bag_name", "bagmaker", "bag_maker", "bagtext", "nameinput", "makerinput"] {
                XCTAssertNil(source.range(of: name, options: .caseInsensitive), "\(file.lastPathComponent) names a bag's own name")
            }
        }
    }

    // MARK: - The outbox and the sync requests

    /// A bag added with a name queues only the bean and the entry; naming it again and removing
    /// the name queue nothing; no request of the sync carries the name.
    func testTheOutboxAndTheSyncRequestsCarryNoName() async throws {
        let store = try AccountStore.inMemory()
        let server = try FakeSyncServer()
        let engine = SyncEngine(store: store, client: server.client(), isCurrentAccount: { true })
        var bean = StoredBean(API.BeanCreate(
            vocabularyVersion: Vocabulary.version,
            barcode: "4006381333931",
            attributes: API.BeanAttributes(process: try StoreFixtures.first(Vocabulary.Process.self))
        ))
        try store.addBean(&bean)
        let editor = ShelfEntryEditorModel(mode: .addStored(bean.localID), store: store)
        editor.nameInput = "\(marker) one"
        let entryID = try XCTUnwrap(editor.save())
        XCTAssertEqual(try store.outboxOperations().map(\.resourceRaw), ["bean", "shelf_entry"])
        let first = await engine.drain()
        XCTAssertEqual(first, .idle)

        // A new name of a synced bag: nothing to send.
        let entry = try XCTUnwrap(store.shelfEntry(localID: entryID))
        let stored = ShelfEntryEditorModel(mode: .edit(entryID), store: store)
        XCTAssertTrue(stored.saveOwnTexts(name: "\(marker) two", maker: makerMarker))
        XCTAssertTrue(try store.outboxOperations().isEmpty, "a name queues nothing")
        XCTAssertEqual(entry.syncState, .synced)

        // An edit of the bag itself sends its values and nothing of the name.
        try store.update(entry) { item in
            item.bagSizeID = try StoreFixtures.first(Vocabulary.BagSize.self).rawValue
        }
        let second = await engine.drain()
        XCTAssertEqual(second, .idle)

        XCTAssertEqual(Array(server.log.prefix(2)), ["POST /beans", "POST /shelf"])
        // The plain edit reads the server's coffee first (ADR 0064 point 9, M2-T152).
        XCTAssertEqual(server.log.count, 4)
        XCTAssertTrue(server.log[2].hasPrefix("GET /shelf/"))
        XCTAssertTrue(server.log.last?.hasPrefix("PUT /shelf/") ?? false)
        for request in server.requests {
            let body = String(decoding: request.body ?? Data(), as: UTF8.self)
            XCTAssertFalse(body.contains(marker), "\(request.method) \(request.path) carries a name")
            XCTAssertFalse(body.contains(makerMarker), "\(request.method) \(request.path) carries a maker")
            XCTAssertFalse(request.url.absoluteString.contains(makerMarker))
            XCTAssertFalse(request.headers.values.contains { value in value.contains(self.makerMarker) })
            XCTAssertFalse(request.url.absoluteString.contains(marker))
            XCTAssertFalse(request.headers.values.contains { value in value.contains(marker) })
        }
        XCTAssertEqual(entry.ownName, "\(marker) two", "the name is still on the device")
        XCTAssertEqual(entry.ownMaker, makerMarker)
    }

    // MARK: - The export

    /// The CSV export is made by the server from what it has; the request sends nothing of the
    /// device's names (no body, no query), so the file cannot hold one.
    func testTheExportRequestCarriesNothingOfTheNames() async throws {
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        try store.setOwnTexts(name: marker, maker: makerMarker, for: entry)
        let server = try StubServer { _ in
            StubResponse(status: 200, body: Data("\"item_type\"\r\n".utf8), headers: ["Content-Type": "text/csv; charset=utf-8; header=present"])
        }
        servers.append(server)
        let client = APIClient(baseURL: server.baseURL, tokenProvider: FakeTokenProvider(), session: server.makeSession(), imageCache: nil)
        let engine = SyncEngine(store: store, client: client, isCurrentAccount: { true })
        let folder = FileManager.default.temporaryDirectory.appending(path: "BagTextIsolationTests-\(UUID().uuidString)", directoryHint: .isDirectory)
        folders.append(folder)
        let model = ExportModel(source: client, outbox: .live(engine: engine, store: store), files: ExportFileStore(root: folder))

        await model.export()

        XCTAssertEqual(server.requests.map { request in "\(request.method) \(request.path)" }, ["GET /export"])
        let request = try XCTUnwrap(server.requests.first)
        XCTAssertNil(request.body)
        XCTAssertTrue(request.queryItems.isEmpty)
        XCTAssertFalse(request.url.absoluteString.contains(marker))
        XCTAssertFalse(request.headers.values.contains { value in value.contains(marker) })
        XCTAssertFalse(request.url.absoluteString.contains(makerMarker))
        XCTAssertFalse(request.headers.values.contains { value in value.contains(self.makerMarker) })
    }
}
