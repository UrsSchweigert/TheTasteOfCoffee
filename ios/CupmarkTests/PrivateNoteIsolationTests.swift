import SwiftData
import XCTest
@testable import Cupmark

/// A private note never leaves the device (M4-T19, ADR 0044): no sync, networking, export or API
/// source names it, no outbox operation is for it, and neither the sync requests nor the export
/// request carry anything of it. `scripts/ios-scripts.test.mjs` runs the same source check on
/// Linux.
@MainActor
final class PrivateNoteIsolationTests: XCTestCase {
    private let paid = Entitlement(state: .subscribed)
    /// Typed into every note of these tests, and searched for in every request.
    private let marker = "PRIVATE-NOTE-MARKER-7F3A"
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

    private func place() throws -> PrivateNoteSubject {
        .place(try XCTUnwrap(PlaceIdentifier(rawValue: "I6FD7682FD36BB3BE")))
    }

    // MARK: - Sources

    /// The folders and files of the app that send, receive or describe what goes to the server.
    static let isolatedFolders = ["Sync", "Networking", "Export", "Generated"]
    static let isolatedFiles = ["Store/Outbox.swift", "Store/SyncIssues.swift", "Store/SyncState.swift", "Store/StoredValues.swift"]

    /// No sync, networking, export or generated API source names a private note: they cannot
    /// read, send or describe one. A source that does fails here.
    func testNoSyncNetworkingExportOrAPISourceNamesAPrivateNote() throws {
        let root = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .appendingPathComponent("Cupmark")
        // The check reads the sources: one that names the note must be found, or nothing is read.
        let model: String
        do {
            model = try String(contentsOf: root.appendingPathComponent("Store/PrivateNoteModel.swift"), encoding: .utf8)
        } catch {
            // The sources are not next to the test bundle (a device run); the Linux check covers it.
            throw XCTSkip("the sources are not readable from the test: \(error)")
        }
        XCTAssertNotNil(model.range(of: "PrivateNote"))

        var files = Self.isolatedFiles.map { path in root.appendingPathComponent(path) }
        for folder in Self.isolatedFolders {
            let url = root.appendingPathComponent(folder)
            let found = FileManager.default.enumerator(at: url, includingPropertiesForKeys: nil)?.allObjects as? [URL] ?? []
            let swift = found.filter { file in file.pathExtension == "swift" }
            XCTAssertFalse(swift.isEmpty, "\(folder) has Swift sources")
            files += swift
        }
        for file in files {
            let source = try String(contentsOf: file, encoding: .utf8)
            for name in ["privatenote", "private_note"] {
                XCTAssertNil(source.range(of: name, options: .caseInsensitive), "\(file.lastPathComponent) names a private note")
            }
        }
    }

    // MARK: - The outbox and the sync requests

    /// With notes on a brew, a recipe and a place, the outbox holds only the items' operations,
    /// and no request of the sync (the creates, then an edit) carries any note text.
    func testTheOutboxAndTheSyncRequestsCarryNoNote() async throws {
        let store = try AccountStore.inMemory()
        let server = try FakeSyncServer()
        let engine = SyncEngine(store: store, client: server.client(), isCurrentAccount: { true })
        var bean = StoredBean(API.BeanCreate(
            vocabularyVersion: Vocabulary.version,
            barcode: "4006381333931",
            attributes: API.BeanAttributes(process: try StoreFixtures.first(Vocabulary.Process.self))
        ))
        try store.addBean(&bean)
        var entry = StoredShelfEntry(try StoreFixtures.shelfEntryInput())
        try store.addShelfEntry(&entry, bean: bean)
        var brew = try StoredBrew(try StoreFixtures.brewInput())
        try store.addBrew(&brew, shelfEntry: entry)
        var recipe = StoredRecipe(API.RecipeInput(vocabularyVersion: Vocabulary.version, parameters: try StoreFixtures.parameters()))
        try store.addRecipe(&recipe)
        let notes = [
            try store.savePrivateNote("\(marker) brew", for: .brew(brew.localID), entitlement: paid),
            try store.savePrivateNote("\(marker) recipe", for: .recipe(recipe.localID), entitlement: paid),
            try store.savePrivateNote("\(marker) place", for: try place(), entitlement: paid),
        ]
        let noteIDs = Set(notes.map(\.localID))

        let operations = try store.outboxOperations()
        XCTAssertEqual(operations.map(\.resourceRaw), ["bean", "shelf_entry", "brew", "recipe"])
        XCTAssertTrue(operations.allSatisfy { operation in !noteIDs.contains(operation.localID) }, "no operation is for a note")

        let first = await engine.drain()
        XCTAssertEqual(first, .idle)
        // An edit of the brew and of its note: only the brew's values are sent.
        try store.savePrivateNote("\(marker) brew, edited", for: .brew(brew.localID), entitlement: paid)
        try store.update(brew) { item in
            item.waterG = 310
        }
        XCTAssertEqual(try store.outboxOperations().map(\.resourceRaw), ["brew"])
        let second = await engine.drain()
        XCTAssertEqual(second, .idle)

        XCTAssertEqual(Array(server.log.prefix(4)), ["POST /beans", "POST /shelf", "POST /brews", "POST /recipes"])
        // The edit reads the brew before its `PUT` (ADR 0104 point 4).
        XCTAssertEqual(server.log.count, 6)
        XCTAssertTrue(server.log.dropLast().last?.hasPrefix("GET /brews/") ?? false)
        XCTAssertTrue(server.log.last?.hasPrefix("PUT /brews/") ?? false)
        for request in server.requests {
            let body = String(decoding: request.body ?? Data(), as: UTF8.self)
            XCTAssertFalse(body.contains(marker), "\(request.method) \(request.path) carries a note")
            XCTAssertFalse(request.url.absoluteString.contains(marker))
            XCTAssertFalse(request.headers.values.contains { value in value.contains(marker) })
        }
        // The notes are still on the device.
        XCTAssertEqual(try store.allPrivateNotes(entitlement: paid).count, 3)
        XCTAssertTrue(try store.outboxOperations().isEmpty)
    }

    // MARK: - The export

    /// The CSV export is made by the server from what it has; the request sends nothing of the
    /// device's notes (no body, no query), so the file cannot hold one.
    func testTheExportRequestCarriesNothingOfTheNotes() async throws {
        let store = try AccountStore.inMemory()
        try store.savePrivateNote(marker, for: try place(), entitlement: paid)
        let server = try StubServer { _ in
            StubResponse(status: 200, body: Data("\"item_type\"\r\n".utf8), headers: ["Content-Type": "text/csv; charset=utf-8; header=present"])
        }
        servers.append(server)
        let client = APIClient(baseURL: server.baseURL, tokenProvider: FakeTokenProvider(), session: server.makeSession(), imageCache: nil)
        let engine = SyncEngine(store: store, client: client, isCurrentAccount: { true })
        let folder = FileManager.default.temporaryDirectory.appending(path: "PrivateNoteIsolationTests-\(UUID().uuidString)", directoryHint: .isDirectory)
        folders.append(folder)
        let model = ExportModel(source: client, outbox: .live(engine: engine, store: store), files: ExportFileStore(root: folder))

        await model.export()

        XCTAssertEqual(server.requests.map { request in "\(request.method) \(request.path)" }, ["GET /export"])
        let request = try XCTUnwrap(server.requests.first)
        XCTAssertNil(request.body)
        XCTAssertTrue(request.queryItems.isEmpty)
        XCTAssertFalse(request.url.absoluteString.contains(marker))
        XCTAssertFalse(request.headers.values.contains { value in value.contains(marker) })
    }
}
