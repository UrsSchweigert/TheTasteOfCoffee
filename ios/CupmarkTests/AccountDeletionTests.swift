import Security
import SwiftData
import XCTest
@testable import Cupmark

/// Account deletion on the device (M2-T31, ADR 0017 and its Addendum, ADR 0031): the record
/// saved before the first request, the sync held, retries until a 204, no sign-out before it,
/// the local data and the sign-in removed after it, a restart, and a refresh that fails.
///
/// Each test runs the real `AuthModel`, `AuthSession`, `APIClient`, `SyncHost` and on-disk
/// stores in a temporary folder, with a fake token endpoint, a fake web sheet and a
/// `StubServer` for the API. Every `StubServer` is a local that the test reads after its last
/// request, so the stub registry (which holds servers weakly) keeps it for the whole test.
@MainActor
final class AccountDeletionTests: XCTestCase {
    private let account = AccountID(subject: AuthFixtures.subject)
    private let newAccount = AccountID(subject: AuthFixtures.otherSubject)
    private let bystander = AccountID(subject: "another-account-on-this-device")
    private let root = FileManager.default.temporaryDirectory.appending(path: "AccountDeletionTests-\(UUID().uuidString)", directoryHint: .isDirectory)

    /// Every launch of the test, closed in `tearDown`.
    private var launches: [Launch] = []

    override func tearDown() async throws {
        // Each launch's store is closed and its stopped work has ended before the folder goes: otherwise SQLite would
        // still have the files open when they are removed, and an engine of this test could still run during the next
        // (ADR 0031).
        for app in launches {
            app.deletion.stop()
            app.host.switchTo(nil)
            let ended = await app.host.waitUntilClosedStoresEnded(timeout: 10)
            XCTAssertTrue(ended, "the test's sync work ended")
        }
        launches = []
        // Stores the test opened itself close a little after they are gone: the folder goes once SQLite let go of them.
        let folder = root.lastPathComponent
        let deadline = Date().addingTimeInterval(5)
        while OpenFiles.paths().contains(where: { path in path.contains(folder) }), Date() < deadline {
            try await Task.sleep(for: .milliseconds(10))
        }
        try? FileManager.default.removeItem(at: root)
        // No super call: XCTest's own async tearDown only reports success (it does nothing else), and calling it from
        // the main actor would send `self` off it, which Swift 6.1 rejects.
    }

    private var stores: URL { root.appending(path: "Accounts", directoryHint: .isDirectory) }
    private var photos: LabelPhotoFolders { LabelPhotoFolders(root: root.appending(path: "LabelPhotos", directoryHint: .isDirectory)) }
    private var images: URL { root.appending(path: "CatalogueImages", directoryHint: .isDirectory) }
    private var exports: ExportFileStore { ExportFileStore(root: root.appending(path: "CupmarkExport", directoryHint: .isDirectory)) }
    private var brewPhotos: BrewPhotoFolders { BrewPhotoFolders(root: root.appending(path: "BrewPhotos", directoryHint: .isDirectory)) }
    /// How often the cached entitlement was forgotten, by the cleanup or a sign-out (M4-T19).
    private let entitlementForgets = DeletionCounter()
    /// Every removal of a store's files (ADR 0031): the files of them that were open at that moment, and whether the
    /// engine step that `holdEngineStep` holds had ended.
    private let removals = Locked<[StoreRemoval]>([])
    /// True while an engine step of a test that holds one (`launch(engineCheck:)`) has not returned.
    private let engineStepRuns = Locked(false)

    private struct StoreRemoval: Sendable, Equatable {
        let openFiles: [String]
        let engineStepRan: Bool
    }

    private var localData: AccountLocalData {
        let forgets = entitlementForgets
        let removals = removals
        let engineStepRuns = engineStepRuns
        return AccountLocalData(
            storesDirectory: stores,
            labelPhotos: photos,
            brewPhotos: brewPhotos,
            catalogueImages: images,
            exports: exports,
            forgetEntitlement: { forgets.increment() },
            willRemoveStoreFiles: { files in
                let removal = StoreRemoval(openFiles: OpenFiles.open(among: files), engineStepRan: engineStepRuns.value)
                removals.change { list in list.append(removal) }
            }
        )
    }

    // MARK: - Harness

    /// One launch of the app: what `CupmarkApp` builds, with fakes at the edges.
    private struct Launch {
        let auth: AuthModel
        let session: AuthSession
        let endpoint: FakeTokenEndpoint
        let host: SyncHost
        let deletion: AccountDeletionModel
        let opened: DeletionCounter
    }

    private func launch(
        server: StubServer,
        credentials: FakeCredentialStore,
        records: FakeAccountDeletionStore,
        endpoint: FakeTokenEndpoint = FakeTokenEndpoint(),
        respond: @escaping (URL) throws -> URL = FakeWebAuthenticator.returningCode("code-2"),
        authenticator: (any WebAuthenticator)? = nil,
        makeRequests: ((APIClient, AuthSession) -> AccountDeletionRequests)? = nil,
        sleep: @escaping @Sendable (TimeInterval) async throws -> Void = { _ in },
        engineCheck: (@Sendable () async -> Void)? = nil,
        storeCloseTimeout: TimeInterval = 10
    ) async throws -> Launch {
        let session = AuthSession(endpoint: endpoint, store: credentials, isSendingHeld: { records.holdsSending })
        let forgets = entitlementForgets
        let auth = AuthModel(
            hostedUI: try AuthFixtures.devHostedUI(),
            session: session,
            authenticator: authenticator ?? FakeWebAuthenticator(respond: respond),
            forgetEntitlement: { forgets.increment() }
        )
        let client = APIClient(baseURL: server.baseURL, tokenProvider: session, session: server.makeSession(), imageCache: nil)
        let stores = self.stores
        let brewPhotos = self.brewPhotos
        let opened = DeletionCounter()
        let host = SyncHost(
            makeStore: { account in
                opened.increment()
                return try AccountStore.open(for: account, in: stores, brewPhotos: brewPhotos)
            },
            makeEngine: { account, store in
                SyncEngine(store: store, client: client, isCurrentAccount: {
                    // A test may hold the engine's step here, before its request (ADR 0031).
                    await engineCheck?()
                    return await session.maySend(as: account)
                })
            },
            labelPhotos: photos,
            isHeld: { records.holdsSending }
        )
        let deletion = AccountDeletionModel(
            records: records,
            requests: makeRequests?(client, session) ?? .live(client: client, session: session),
            auth: auth,
            sync: host,
            localData: localData,
            jitter: { 0 },
            sleep: sleep,
            storeCloseTimeout: storeCloseTimeout
        )
        deletion.load()
        await auth.start()
        host.switchTo(auth.accountID)
        let launched = Launch(auth: auth, session: session, endpoint: endpoint, host: host, deletion: deletion, opened: opened)
        launches.append(launched)
        return launched
    }

    private func signedIn(_ account: AccountID, refreshToken: String = "refresh-1") -> FakeCredentialStore {
        FakeCredentialStore(StoredCredential(refreshToken: refreshToken, accountID: account))
    }

    /// The account's store with one recipe and its queued create, two synced brews with brew
    /// photos (M2-T42), a screen photo, a queued photo, a cached catalogue image and an export
    /// file.
    private func seedLocalData(of account: AccountID) throws {
        do {
            let store = try AccountStore.open(for: account, in: stores, brewPhotos: brewPhotos)
            try store.addRecipe { StoredRecipe(API.RecipeInput(vocabularyVersion: Vocabulary.version, parameters: try StoreFixtures.parameters())) }
            let first = try BrewPhotoFixtures.brew(in: store)
            let second = try BrewPhotoFixtures.brew(in: store, entry: first.shelfEntry, serverID: FakeSyncBackend.id(61), minute: 1)
            let jpeg = try BrewPhotoFixtures.photo()
            try store.addBrewPhoto(to: first, jpeg: jpeg, createdAt: BrewPhotoFixtures.at(minute: 1))
            try store.addBrewPhoto(to: first, jpeg: jpeg, createdAt: BrewPhotoFixtures.at(minute: 2))
            try store.addBrewPhoto(to: second, jpeg: jpeg, createdAt: BrewPhotoFixtures.at(minute: 3))
            XCTAssertEqual(try store.outboxOperations().count, 1)
            XCTAssertEqual(brewPhotos.files(for: account).entryNames().count, 3)
        }
        _ = try photos.store(for: account).write(LabelPhotoFixtures.jpeg)
        _ = try photos.queue(for: account).write(LabelPhotoFixtures.jpeg)
        try FileManager.default.createDirectory(at: images, withIntermediateDirectories: true)
        try LabelPhotoFixtures.jpeg.write(to: images.appending(path: "01JDQ6Y8Z5W4V3T2S1R0P9N8M0.jpg", directoryHint: .notDirectory))
        _ = try exports.write(Data("record_type\n".utf8), on: Date())
    }

    private func exists(_ url: URL) -> Bool {
        FileManager.default.fileExists(atPath: url.path(percentEncoded: false))
    }

    private func assertLocalDataGone(of account: AccountID, file: StaticString = #filePath, line: UInt = #line) throws {
        for url in try localData.storeFiles(of: account) {
            XCTAssertFalse(exists(url), "the store file \(url.lastPathComponent) is gone", file: file, line: line)
        }
        XCTAssertFalse(exists(photos.store(for: account).directory), "the label photo folder is gone, Queued included", file: file, line: line)
        XCTAssertFalse(exists(brewPhotos.files(for: account).directory), "the brew photo folder is gone, with every photo", file: file, line: line)
        let leftNames = (try? FileManager.default.contentsOfDirectory(atPath: brewPhotos.root.path(percentEncoded: false))) ?? []
        XCTAssertFalse(leftNames.contains(account.rawValue), "nothing of BrewPhotos is left for the account", file: file, line: line)
        XCTAssertFalse(exists(images), "the cached images are gone", file: file, line: line)
        XCTAssertFalse(exists(exports.root), "the export files are gone", file: file, line: line)
        // SQLite had none of the store's files open when they were removed.
        XCTAssertFalse(removals.value.isEmpty, "the store files were removed", file: file, line: line)
        for removal in removals.value {
            XCTAssertEqual(removal.openFiles, [], "no store file is open when it is removed", file: file, line: line)
            XCTAssertFalse(removal.engineStepRan, "no engine step runs when the store is removed", file: file, line: line)
        }
    }

    private func revokes(_ endpoint: FakeTokenEndpoint) async -> [FakeTokenEndpoint.Call] {
        let calls = await endpoint.calls
        return calls.filter { call in
            if case .revoke = call {
                return true
            }
            return false
        }
    }

    /// Lets the status handler's main-actor hop run.
    private func settle() async {
        for _ in 0..<20 {
            await Task.yield()
        }
    }

    /// Waits on the main actor until `condition` holds, at most `timeout` seconds.
    private func waitUntil(timeout: TimeInterval = 10, _ message: String, _ condition: () throws -> Bool) async throws {
        let deadline = Date().addingTimeInterval(timeout)
        while try !condition() {
            guard Date() < deadline else {
                XCTFail("timed out: \(message)")
                return
            }
            try await Task.sleep(for: .milliseconds(10))
        }
    }

    // MARK: - Acceptance

    func testThreeServerErrorsThenA204SignOutExactlyOnceAndLeaveTheStoreEmpty() async throws {
        let script = DeleteScript([500, 500, 500, 204])
        let server = try StubServer { request in try script.respond(to: request) }
        let credentials = signedIn(account)
        let records = FakeAccountDeletionStore()
        try seedLocalData(of: account)
        let delays = DelayRecorder()
        let app = try await launch(server: server, credentials: credentials, records: records, sleep: { seconds in delays.append(seconds) })
        XCTAssertEqual(app.auth.phase, .signedIn(account))
        XCTAssertNotNil(app.host.engine, "the outbox runs before the deletion")

        app.deletion.start()
        XCTAssertEqual(records.record, AccountDeletionRecord(phase: .requested, account: account, localAccounts: [account]), "saved before the first request")
        XCTAssertTrue(app.deletion.isActive)
        XCTAssertNil(app.host.engine, "the outbox stops")
        XCTAssertNil(app.host.store)
        await app.deletion.running?.value
        await settle()

        XCTAssertEqual(server.requests.map { "\($0.method) \($0.path)" }, Array(repeating: "DELETE /account", count: 4), "nothing but the deletion is sent")
        XCTAssertEqual(server.requests.map { $0.header("Authorization") }, Array(repeating: "Bearer access-2", count: 4))
        XCTAssertEqual(delays.count, 3, "each 500 backs off")
        XCTAssertEqual(delays.values, [1, 2, 4], "SyncBackoff with no jitter")
        let refreshes = await app.endpoint.refreshCount
        XCTAssertEqual(refreshes, 1, "the token is refreshed once, before the first DELETE /account")
        let revoked = await revokes(app.endpoint)
        XCTAssertEqual(revoked, [.revoke("refresh-1")], "signed out exactly once, after the 204")
        XCTAssertEqual(app.auth.phase, .signedOut)
        XCTAssertEqual(app.auth.failure, .accountDeleted)
        XCTAssertNil(credentials.credential, "the sign-in is gone from the Keychain")
        XCTAssertNil(records.record, "the record goes last")
        XCTAssertFalse(app.deletion.isActive)
        XCTAssertEqual(app.deletion.state, .idle)
        try assertLocalDataGone(of: account)
    }

    func testNoSignOutOnA500() async throws {
        let script = DeleteScript([500])
        let server = try StubServer { request in try script.respond(to: request) }
        let credentials = signedIn(account)
        let records = FakeAccountDeletionStore()
        try seedLocalData(of: account)
        let delays = DelayRecorder()
        let app = try await launch(server: server, credentials: credentials, records: records, sleep: { seconds in
            delays.append(seconds)
            if delays.count >= 3 {
                try await Task.sleep(for: .seconds(3600))
            }
        })

        app.deletion.start()
        try await waitUntil("three failed attempts") { delays.count >= 3 }
        await settle()

        XCTAssertEqual(server.requests.count, 3)
        XCTAssertEqual(app.deletion.state, .waitingToRetry)
        XCTAssertTrue(app.deletion.isActive)
        XCTAssertEqual(app.auth.phase, .signedIn(account), "the user stays signed in until a 204")
        XCTAssertNil(app.auth.failure)
        XCTAssertEqual(credentials.credential?.accountID, account, "no token is discarded")
        let revoked = await revokes(app.endpoint)
        XCTAssertTrue(revoked.isEmpty)
        XCTAssertEqual(records.record?.phase, .requested)
        for url in try localData.storeFiles(of: account).prefix(1) {
            XCTAssertTrue(exists(url), "nothing local is deleted before the 204")
        }
        XCTAssertTrue(exists(images), "the cached images stay until the 204")
        XCTAssertTrue(exists(photos.store(for: account).directory), "no label photo is deleted before the 204")
        XCTAssertEqual(brewPhotos.files(for: account).entryNames().count, 3, "no brew photo is deleted before the 204")
        app.deletion.stop()
    }

    /// Every path under `BrewPhotos`, relative and sorted. (Not the stores folder: SQLite may
    /// still remove a closed store's `-wal` and `-shm` files at any moment.)
    private func snapshot() -> [String] {
        let paths = FileManager.default.enumerator(atPath: brewPhotos.root.path(percentEncoded: false))?.allObjects as? [String]
        return (paths ?? []).sorted()
    }

    /// M2-T42: after a deletion run with brews that hold photos, no file and no folder of
    /// `BrewPhotos` is left for the account, another account's photos stay, and a second run
    /// changes nothing.
    func testADeletionRunLeavesNoBrewPhotoOfTheAccountAndASecondRunChangesNothing() async throws {
        let script = DeleteScript([204])
        let server = try StubServer { request in try script.respond(to: request) }
        let credentials = signedIn(account)
        let records = FakeAccountDeletionStore()
        try seedLocalData(of: account)
        let bystanderPhoto: String
        do {
            let store = try AccountStore.open(for: bystander, in: stores, brewPhotos: brewPhotos)
            let brew = try BrewPhotoFixtures.brew(in: store)
            bystanderPhoto = try store.addBrewPhoto(to: brew, jpeg: try BrewPhotoFixtures.photo(), createdAt: BrewPhotoFixtures.start).fileName
        }
        let app = try await launch(server: server, credentials: credentials, records: records)
        XCTAssertEqual(brewPhotos.files(for: account).entryNames().count, 3, "the sweep at open keeps the photos of live brews")

        app.deletion.start()
        await app.deletion.running?.value
        await settle()

        XCTAssertNil(records.record)
        XCTAssertEqual(app.auth.phase, .signedOut)
        try assertLocalDataGone(of: account)
        XCTAssertEqual(brewPhotos.files(for: bystander).entryNames(), [bystanderPhoto], "another account's brew photos stay")
        let after = snapshot()
        XCTAssertFalse(after.contains { path in path.hasPrefix(account.rawValue) }, "no file and no folder of the account")
        XCTAssertTrue(after.contains { path in path.hasPrefix(bystander.rawValue) })
        let requests = server.requests.count

        try localData.remove(account)
        app.deletion.resume()
        await app.deletion.running?.value
        await settle()

        XCTAssertEqual(snapshot(), after, "a second run changes nothing")
        XCTAssertEqual(server.requests.count, requests, "and sends nothing")
    }

    func testTheDeletionResumesAfterARestart() async throws {
        let script = DeleteScript([500])
        let server = try StubServer { request in try script.respond(to: request) }
        let credentials = signedIn(account)
        let records = FakeAccountDeletionStore()
        try seedLocalData(of: account)
        let delays = DelayRecorder()
        do {
            let first = try await launch(server: server, credentials: credentials, records: records, sleep: { seconds in
                delays.append(seconds)
                try await Task.sleep(for: .seconds(3600))
            })
            first.deletion.start()
            try await waitUntil("the first attempt failed") { delays.count >= 1 }
            // The app is ended while it waits to retry.
            first.deletion.stop()
        }
        XCTAssertEqual(records.record, AccountDeletionRecord(phase: .requested, account: account, localAccounts: [account]))
        XCTAssertEqual(credentials.credential?.accountID, account, "still signed in")
        // A queued label photo of the account, on disk when the app starts again.
        let queued = try photos.queue(for: account).write(LabelPhotoFixtures.jpeg)

        script.setStatuses([204])
        let endpoint = FakeTokenEndpoint()
        let second = try await launch(server: server, credentials: credentials, records: records, endpoint: endpoint)
        XCTAssertEqual(second.auth.phase, .signedIn(account))
        XCTAssertTrue(second.deletion.isActive, "the progress is shown, not the shelf")
        XCTAssertNil(second.host.store, "no store is opened while the deletion is recorded")
        XCTAssertNil(second.host.engine)
        XCTAssertEqual(second.opened.count, 0)
        let maySend = await second.session.maySend(as: account)
        XCTAssertFalse(maySend)

        second.deletion.resume()
        await second.deletion.running?.value
        await settle()

        XCTAssertEqual(server.requests.map(\.path), ["/account", "/account"])
        let refreshes = await endpoint.refreshCount
        XCTAssertEqual(refreshes, 1, "after the restart the token is refreshed, then DELETE /account is sent")
        XCTAssertEqual(server.requests.last?.header("Authorization"), "Bearer access-2")
        let revoked = await revokes(endpoint)
        XCTAssertEqual(revoked, [.revoke("refresh-1")])
        XCTAssertEqual(second.auth.phase, .signedOut)
        XCTAssertNil(records.record)
        XCTAssertFalse(exists(queued))
        try assertLocalDataGone(of: account)
    }

    func testARefreshThatFailsAsksForSignInAndADifferentAccountIsOnlyDeletedAfterATap() async throws {
        let script = DeleteScript([204])
        let server = try StubServer { request in try script.respond(to: request) }
        let credentials = signedIn(account)
        let records = FakeAccountDeletionStore()
        try seedLocalData(of: account)
        // Cognito had already deleted the user: the old refresh token is refused, and the same
        // Apple ID signs in as a new user with another `sub`.
        let endpoint = FakeTokenEndpoint(
            exchange: { try AuthFixtures.tokenResponse(access: "access-new", subject: AuthFixtures.otherSubject, refresh: "refresh-new") },
            refresh: { throw AuthError.invalidGrant }
        )
        let app = try await launch(server: server, credentials: credentials, records: records, endpoint: endpoint)

        app.deletion.start()
        await app.deletion.running?.value
        await settle()

        XCTAssertEqual(app.deletion.state, .signInRequired)
        XCTAssertTrue(server.requests.isEmpty, "no DELETE /account without a fresh token")
        XCTAssertEqual(app.auth.phase, .signedOut, "the session ended itself; the sign-in screen asks to sign in again")
        XCTAssertTrue(app.deletion.awaitsServerDeletion, "and says that signing in finishes the deletion")
        XCTAssertEqual(records.record?.account, account)
        let revokedBefore = await revokes(endpoint)
        XCTAssertTrue(revokedBefore.isEmpty, "the app signed nobody out")
        for url in try localData.storeFiles(of: account).prefix(1) {
            XCTAssertTrue(exists(url), "the local data waits for the 204")
        }

        await endpoint.setRefresh { try AuthFixtures.tokenResponse(access: "access-new-2", subject: AuthFixtures.otherSubject, refresh: nil) }
        await app.auth.signIn()
        XCTAssertEqual(app.auth.phase, .signedIn(newAccount))
        app.host.switchTo(newAccount)
        XCTAssertNil(app.host.store, "the new account's store is not opened during the deletion")
        app.deletion.resume()
        await app.deletion.running?.value
        await settle()

        XCTAssertEqual(app.deletion.state, .confirmDifferentAccount, "another account is never deleted without a tap")
        XCTAssertTrue(server.requests.isEmpty, "no DELETE /account before the tap")
        XCTAssertEqual(records.record?.account, account, "the record is unchanged until the tap")
        let refreshesBeforeTap = await endpoint.refreshCount
        XCTAssertEqual(refreshesBeforeTap, 1, "only the failed refresh of the old account")

        app.deletion.deleteSignedInAccount()
        XCTAssertEqual(records.record, AccountDeletionRecord(phase: .requested, account: newAccount, localAccounts: [account, newAccount]))
        await app.deletion.running?.value
        await settle()

        XCTAssertEqual(server.requests.map { "\($0.method) \($0.path)" }, ["DELETE /account"], "deleted exactly once")
        XCTAssertEqual(server.requests.first?.header("Authorization"), "Bearer access-new-2", "with the new token, refreshed first")
        let revoked = await revokes(endpoint)
        XCTAssertEqual(revoked, [.revoke("refresh-new")])
        XCTAssertEqual(app.auth.phase, .signedOut)
        XCTAssertEqual(app.auth.failure, .otherAccountDeleted, "the note does not claim the original account was deleted")
        XCTAssertNil(credentials.credential)
        XCTAssertNil(records.record)
        try assertLocalDataGone(of: account)
        for url in try localData.storeFiles(of: newAccount) {
            XCTAssertFalse(exists(url), "nothing of the new account is left")
        }
    }

    func testARefreshThatFailsThenASignInAsTheSameAccountRetriesWithTheNewToken() async throws {
        let script = DeleteScript([204])
        let server = try StubServer { request in try script.respond(to: request) }
        let credentials = signedIn(account)
        let records = FakeAccountDeletionStore()
        let endpoint = FakeTokenEndpoint(
            exchange: { try AuthFixtures.tokenResponse(access: "access-again", refresh: "refresh-again") },
            refresh: { throw AuthError.invalidGrant }
        )
        let app = try await launch(server: server, credentials: credentials, records: records, endpoint: endpoint)
        app.deletion.start()
        await app.deletion.running?.value
        await settle()
        XCTAssertEqual(app.deletion.state, .signInRequired)

        await endpoint.setRefresh { try AuthFixtures.tokenResponse(access: "access-again-2", refresh: nil) }
        await app.auth.signIn()
        XCTAssertEqual(app.auth.phase, .signedIn(account))
        app.deletion.resume()
        await app.deletion.running?.value
        await settle()

        XCTAssertEqual(server.requests.map { $0.header("Authorization") }, ["Bearer access-again-2"], "the same account goes on without a prompt")
        XCTAssertEqual(app.auth.phase, .signedOut)
        XCTAssertEqual(app.auth.failure, .accountDeleted)
        XCTAssertNil(records.record)
    }

    // MARK: - Bag names and makers (M2-T128, ADR 0058)

    /// Account deletion deletes the bags' own names and makers (they are in the account's store), sends none
    /// of them, and leaves another account's on the device.
    func testAccountDeletionDeletesTheBagTextsAndKeepsAnotherAccountsTexts() async throws {
        let script = DeleteScript([204])
        let server = try StubServer { request in try script.respond(to: request) }
        let credentials = signedIn(account)
        let records = FakeAccountDeletionStore()
        try seedLocalData(of: account)
        for owner in [account, bystander] {
            let store = try AccountStore.open(for: owner, in: stores, brewPhotos: brewPhotos)
            var bean = StoredBean(try StoreFixtures.bean())
            try store.addBean(&bean, syncState: .synced)
            var entry = StoredShelfEntry(try StoreFixtures.shelfEntryInput())
            try store.addShelfEntry(&entry, bean: bean, syncState: .synced)
            try store.setOwnTexts(name: "Own bag name", maker: "Own bag maker", for: entry)
        }
        let app = try await launch(server: server, credentials: credentials, records: records)

        app.deletion.start()
        await app.deletion.running?.value
        await settle()

        try assertLocalDataGone(of: account)
        XCTAssertEqual(try bagTextCount(of: account), 0)
        XCTAssertEqual(try bagTextCount(of: bystander), 1)
        for request in server.requests {
            XCTAssertFalse(String(decoding: request.body ?? Data(), as: UTF8.self).contains("Own bag"))
        }
    }

    private func bagTextCount(of account: AccountID) throws -> Int {
        let store = try AccountStore.open(for: account, in: stores, brewPhotos: brewPhotos)
        return try store.context.fetchCount(FetchDescriptor<OwnBagText>())
    }

    // MARK: - Private notes (M4-T19, ADR 0044)

    /// Notes in `account`'s store on disk: on a new recipe, on a place, and on the newest brew
    /// when the store has one. Answers how many.
    @discardableResult
    private func seedPrivateNotes(of account: AccountID) throws -> Int {
        let paid = Entitlement(state: .subscribed)
        let store = try AccountStore.open(for: account, in: stores, brewPhotos: brewPhotos)
        var recipe = StoredRecipe(API.RecipeInput(vocabularyVersion: Vocabulary.version, parameters: try StoreFixtures.parameters()))
        try store.addRecipe(&recipe)
        try store.savePrivateNote("Recipe note", for: .recipe(recipe.localID), entitlement: paid)
        try store.savePrivateNote("Place note", for: .place(try XCTUnwrap(PlaceIdentifier(rawValue: "I6FD7682FD36BB3BE"))), entitlement: paid)
        if let brew = try store.brewsNewestFirst().first {
            try store.savePrivateNote("Brew note", for: .brew(brew.localID), entitlement: paid)
        }
        return try store.allPrivateNotes(entitlement: paid).count
    }

    /// The notes in `account`'s store on disk, opened again.
    private func privateNoteCount(of account: AccountID) throws -> Int {
        let store = try AccountStore.open(for: account, in: stores, brewPhotos: brewPhotos)
        return try store.allPrivateNotes(entitlement: .free).count
    }

    /// Account deletion deletes every note of the account (they are in its store), forgets the
    /// cached entitlement, and leaves another account's notes on the device.
    func testAccountDeletionDeletesThePrivateNotesAndKeepsAnotherAccountsNotes() async throws {
        let script = DeleteScript([204])
        let server = try StubServer { request in try script.respond(to: request) }
        let credentials = signedIn(account)
        let records = FakeAccountDeletionStore()
        try seedLocalData(of: account)
        XCTAssertEqual(try seedPrivateNotes(of: account), 3)
        XCTAssertEqual(try seedPrivateNotes(of: bystander), 2)
        let app = try await launch(server: server, credentials: credentials, records: records)
        XCTAssertEqual(try app.host.store?.allPrivateNotes(entitlement: .free).count, 3, "the open store reads them")

        app.deletion.start()
        await app.deletion.running?.value
        await settle()

        XCTAssertNil(records.record)
        XCTAssertEqual(app.auth.failure, .accountDeleted)
        try assertLocalDataGone(of: account)
        XCTAssertGreaterThanOrEqual(entitlementForgets.count, 1, "the cached entitlement is forgotten")
        XCTAssertEqual(try privateNoteCount(of: account), 0, "a store opened again for the account starts without notes")
        XCTAssertEqual(try privateNoteCount(of: bystander), 2, "another account's notes stay")
        for request in server.requests {
            let body = String(decoding: request.body ?? Data(), as: UTF8.self)
            for text in ["Recipe note", "Place note", "Brew note"] {
                XCTAssertFalse(body.contains(text), "\(request.method) \(request.path) carries a note")
            }
        }
    }

    // MARK: - The closed store's work ends first (ADR 0031)

    /// Holds the engine's step at its account check: it signals `entered`, then waits until `release` (or 10 s) and
    /// ignores cancellation, as a step whose request does not end at once would. `engineStepRuns` is true meanwhile.
    private func holdEngineStep(entered: Locked<Bool>, release: DispatchSemaphore) -> @Sendable () async -> Void {
        let engineStepRuns = engineStepRuns
        return {
            // Only the first step is held: a later one (there is none while the deletion holds sync) passes.
            guard !entered.change({ value -> Bool in
                defer { value = true }
                return value
            }) else {
                return
            }
            engineStepRuns.value = true
            await withCheckedContinuation { (continuation: CheckedContinuation<Void, Never>) in
                DispatchQueue.global().async {
                    _ = release.wait(timeout: .now() + 10)
                    continuation.resume()
                }
            }
            engineStepRuns.value = false
        }
    }

    /// The engine is in a step when the deletion starts, and the step goes on for a second after the
    /// engine was stopped. The store's files are removed only after it ended, with none of them open, and the deletion
    /// finishes as usual.
    func testTheDeletionRemovesTheStoreOnlyAfterTheStoppedEngineStepEndedWithNoFileOpen() async throws {
        let script = DeleteScript([204])
        let server = try StubServer { request in try script.respond(to: request) }
        let credentials = signedIn(account)
        let records = FakeAccountDeletionStore()
        try seedLocalData(of: account)
        let entered = Locked(false)
        let release = DispatchSemaphore(value: 0)
        let app = try await launch(server: server, credentials: credentials, records: records, engineCheck: holdEngineStep(entered: entered, release: release))
        try await waitUntil("the engine's step runs") { entered.value }
        let opened = OpenFiles.open(among: try localData.storeFiles(of: account))
        XCTAssertFalse(opened.isEmpty, "the check sees the open store")

        app.deletion.start()
        XCTAssertNil(app.host.engine, "the engine stopped")
        XCTAssertTrue(app.host.closedStoreWorkRuns, "its step still runs")
        DispatchQueue.global().asyncAfter(deadline: .now() + 1) {
            release.signal()
        }
        await app.deletion.running?.value
        await settle()

        XCTAssertEqual(server.requests.map { "\($0.method) \($0.path)" }, ["DELETE /account"], "the held step sent nothing")
        XCTAssertEqual(removals.value, [StoreRemoval(openFiles: [], engineStepRan: false)], "removed once, after the step, with no file open")
        XCTAssertFalse(app.host.closedStoreWorkRuns)
        XCTAssertNil(records.record)
        XCTAssertEqual(app.deletion.state, .idle)
        XCTAssertEqual(app.auth.failure, .accountDeleted)
        try assertLocalDataGone(of: account)
    }

    /// A step that does not end in time leaves everything in place (`cleanupFailed`, the record says the
    /// server deleted the account); the next run, when the engine is long gone, waits for the same step and then finishes
    /// without another request.
    func testAStepThatDoesNotEndInTimeLeavesTheCleanupForTheNextRunWhichWaitsForIt() async throws {
        let script = DeleteScript([204])
        let server = try StubServer { request in try script.respond(to: request) }
        let credentials = signedIn(account)
        let records = FakeAccountDeletionStore()
        try seedLocalData(of: account)
        let entered = Locked(false)
        let release = DispatchSemaphore(value: 0)
        let app = try await launch(
            server: server,
            credentials: credentials,
            records: records,
            engineCheck: holdEngineStep(entered: entered, release: release),
            storeCloseTimeout: 1
        )
        try await waitUntil("the engine's step runs") { entered.value }

        app.deletion.start()
        await app.deletion.running?.value
        await settle()

        XCTAssertEqual(app.deletion.state, .cleanupFailed, "the step did not end in time")
        XCTAssertEqual(records.record?.phase, .serverDeleted, "the server deleted the account")
        XCTAssertTrue(removals.value.isEmpty, "nothing was removed while the step ran")
        XCTAssertTrue(try localData.storeFiles(of: account).prefix(1).allSatisfy(exists), "the store stays")
        XCTAssertEqual(app.auth.phase, .signedIn(account), "no sign-out before the cleanup")
        XCTAssertNil(app.host.engine, "the next run has no engine to stop")

        // "Try Now" while the step still runs waits for it, then finishes.
        app.deletion.resume()
        DispatchQueue.global().asyncAfter(deadline: .now() + 0.1) {
            release.signal()
        }
        await app.deletion.running?.value
        await settle()

        XCTAssertEqual(server.requests.map { "\($0.method) \($0.path)" }, ["DELETE /account"], "no second request")
        XCTAssertEqual(removals.value, [StoreRemoval(openFiles: [], engineStepRan: false)])
        XCTAssertNil(records.record)
        XCTAssertEqual(app.deletion.state, .idle)
        try assertLocalDataGone(of: account)
    }

    /// A store that something still holds open after the 204 (no engine, nothing the host knows of) is not
    /// removed: `cleanupFailed`, everything stays. Once it is let go, the next run removes it with no file open.
    func testAStoreStillHeldOpenIsNotRemovedUntilItIsLetGo() async throws {
        let script = DeleteScript([500])
        let server = try StubServer { request in try script.respond(to: request) }
        let records = FakeAccountDeletionStore(AccountDeletionRecord(phase: .serverDeleted, account: account, localAccounts: [account]))
        try seedLocalData(of: account)
        let app = try await launch(server: server, credentials: signedIn(account), records: records, storeCloseTimeout: 0.5)
        XCTAssertNil(app.host.store, "the host opens none while the record exists")
        var holder: AccountStore? = try AccountStore.open(for: account, in: stores, brewPhotos: brewPhotos)
        XCTAssertFalse(OpenFiles.open(among: try localData.storeFiles(of: account)).isEmpty, "the holder has the files open")

        app.deletion.resume()
        await app.deletion.running?.value

        XCTAssertEqual(app.deletion.state, .cleanupFailed)
        XCTAssertTrue(removals.value.isEmpty, "nothing was removed while the store was open")
        XCTAssertTrue(try localData.storeFiles(of: account).prefix(1).allSatisfy(exists), "the store stays")
        XCTAssertEqual(records.record?.phase, .serverDeleted)
        XCTAssertEqual(app.auth.phase, .signedIn(account), "no sign-out before the cleanup")

        XCTAssertNotNil(holder)
        holder = nil
        app.deletion.resume()
        await app.deletion.running?.value
        await settle()

        XCTAssertTrue(server.requests.isEmpty, "the server already answered 204")
        XCTAssertEqual(removals.value, [StoreRemoval(openFiles: [], engineStepRan: false)])
        XCTAssertEqual(app.deletion.state, .idle)
        XCTAssertNil(records.record)
        try assertLocalDataGone(of: account)
    }

    /// A sign-out keeps the notes (they are local, like the rest of the store) and forgets the
    /// cached entitlement; the next sign-in of the account finds them.
    func testSignOutKeepsThePrivateNotes() async throws {
        let script = DeleteScript([])
        let server = try StubServer { request in try script.respond(to: request) }
        let credentials = signedIn(account)
        let records = FakeAccountDeletionStore()
        XCTAssertEqual(try seedPrivateNotes(of: account), 2)
        let app = try await launch(server: server, credentials: credentials, records: records)
        XCTAssertEqual(entitlementForgets.count, 0)

        await app.auth.signOut()
        app.host.switchTo(app.auth.accountID)
        await settle()

        XCTAssertEqual(app.auth.phase, .signedOut)
        XCTAssertNil(app.host.store, "the store is closed")
        XCTAssertEqual(entitlementForgets.count, 1)
        for url in try localData.storeFiles(of: account).prefix(1) {
            XCTAssertTrue(exists(url), "the store file stays")
        }
        XCTAssertEqual(try privateNoteCount(of: account), 2, "the notes are still there")
    }

    // MARK: - A different or unknown account (ADR 0031)

    func testSignOutInsteadOfDeletingADifferentAccountDeletesNothingAndSendsNoAccountRequest() async throws {
        let script = DeleteScript([204])
        let server = try StubServer { request in try script.respond(to: request) }
        let records = FakeAccountDeletionStore(AccountDeletionRecord(phase: .requested, account: account, localAccounts: [account]))
        let credentials = signedIn(newAccount, refreshToken: "refresh-new")
        try seedLocalData(of: account)
        let endpoint = FakeTokenEndpoint()
        let app = try await launch(server: server, credentials: credentials, records: records, endpoint: endpoint)
        app.deletion.resume()
        await app.deletion.running?.value
        XCTAssertEqual(app.deletion.state, .confirmDifferentAccount)

        await app.deletion.signOutOfSignedInAccount()
        await app.deletion.running?.value
        await settle()

        XCTAssertTrue(server.requests.isEmpty, "no account request: no DELETE /account, nothing else")
        let calls = await endpoint.calls
        XCTAssertEqual(calls, [.revoke("refresh-new")], "the sign-out revokes the new session's token, and nothing else goes to Cognito")
        XCTAssertNil(app.deletion.signInAgainFailure)
        XCTAssertEqual(app.auth.phase, .signedOut)
        XCTAssertNil(credentials.credential)
        XCTAssertEqual(records.record, AccountDeletionRecord(phase: .requested, account: account, localAccounts: [account]), "the record stays as it was")
        XCTAssertTrue(app.deletion.awaitsServerDeletion, "the sign-in screen still asks to finish the deletion")
        XCTAssertEqual(app.deletion.state, .signInRequired)
        XCTAssertTrue(exists(try localData.storeFiles(of: account)[0]), "nothing local is deleted")
    }

    func testARestartWhileTheConfirmationIsShownShowsItAgain() async throws {
        let script = DeleteScript([204])
        let server = try StubServer { request in try script.respond(to: request) }
        let records = FakeAccountDeletionStore(AccountDeletionRecord(phase: .requested, account: account, localAccounts: [account]))
        let credentials = signedIn(newAccount, refreshToken: "refresh-new")
        do {
            let first = try await launch(server: server, credentials: credentials, records: records)
            first.deletion.resume()
            await first.deletion.running?.value
            XCTAssertEqual(first.deletion.state, .confirmDifferentAccount)
        }
        let second = try await launch(server: server, credentials: credentials, records: records)
        XCTAssertTrue(second.deletion.isActive)
        XCTAssertNil(second.host.store)
        second.deletion.resume()
        await second.deletion.running?.value

        XCTAssertEqual(second.deletion.state, .confirmDifferentAccount, "derived again from the saved sign-in and the record")
        XCTAssertTrue(server.requests.isEmpty, "never deleted without the tap")
        XCTAssertEqual(second.auth.phase, .signedIn(newAccount))
        XCTAssertEqual(records.record?.account, account)
    }

    func testSignInAgainAsADifferentAccountAsksThenDeletesIt() async throws {
        let script = DeleteScript([204])
        let server = try StubServer { request in try script.respond(to: request) }
        let credentials = signedIn(account)
        let records = FakeAccountDeletionStore()
        let refreshes = DeletionCounter()
        // The saved session cannot be refreshed but stays saved (a Cognito 400 other than
        // invalid_grant); the next refreshes, of the new sign-in, work.
        let endpoint = FakeTokenEndpoint(
            exchange: { try AuthFixtures.tokenResponse(access: "access-new", subject: AuthFixtures.otherSubject, refresh: "refresh-new") },
            refresh: {
                refreshes.increment()
                if refreshes.count == 1 {
                    throw AuthError.server(status: 400)
                }
                return try AuthFixtures.tokenResponse(access: "access-new-2", subject: AuthFixtures.otherSubject, refresh: nil)
            }
        )
        let app = try await launch(server: server, credentials: credentials, records: records, endpoint: endpoint)
        app.deletion.start()
        await app.deletion.running?.value
        XCTAssertEqual(app.deletion.state, .signInRequired)
        XCTAssertEqual(app.auth.phase, .signedIn(account), "the saved session is kept")

        await app.deletion.signInAgain()
        await app.deletion.running?.value
        XCTAssertEqual(app.auth.phase, .signedIn(newAccount))
        XCTAssertEqual(app.deletion.state, .confirmDifferentAccount)
        XCTAssertTrue(server.requests.isEmpty)

        app.deletion.deleteSignedInAccount()
        await app.deletion.running?.value
        await settle()

        XCTAssertEqual(server.requests.map { $0.header("Authorization") }, ["Bearer access-new-2"])
        XCTAssertEqual(app.auth.failure, .otherAccountDeleted)
        XCTAssertNil(records.record)
    }

    func testAFailedSignInAgainIsShown() async throws {
        let script = DeleteScript([204])
        let server = try StubServer { request in try script.respond(to: request) }
        let records = FakeAccountDeletionStore()
        let endpoint = FakeTokenEndpoint(refresh: { throw AuthError.server(status: 400) })
        let app = try await launch(
            server: server,
            credentials: signedIn(account),
            records: records,
            endpoint: endpoint,
            respond: { _ in throw APIError.transport(.notConnectedToInternet) }
        )
        app.deletion.start()
        await app.deletion.running?.value
        XCTAssertEqual(app.deletion.state, .signInRequired)

        await app.deletion.signInAgain()

        XCTAssertEqual(app.deletion.signInAgainFailure, .offline)
        XCTAssertEqual(app.deletion.state, .signInRequired)
        XCTAssertEqual(app.auth.phase, .signedIn(account))
        XCTAssertTrue(server.requests.isEmpty)
    }

    func testAResumeDuringARunIsFollowedByAnotherRun() async throws {
        let script = DeleteScript([204])
        let server = try StubServer { request in try script.respond(to: request) }
        let records = FakeAccountDeletionStore()
        let refreshes = DeletionCounter()
        let endpoint = FakeTokenEndpoint(refresh: {
            refreshes.increment()
            if refreshes.count == 1 {
                throw AuthError.server(status: 400)
            }
            return try AuthFixtures.tokenResponse(access: "access-later", refresh: nil)
        })
        await endpoint.holdRefreshes()
        let app = try await launch(server: server, credentials: signedIn(account), records: records, endpoint: endpoint)

        app.deletion.start()
        await endpoint.waitUntilARefreshIsHeld()
        // For example the scene became active again while the run was still under way.
        app.deletion.resume()
        await endpoint.releaseRefreshes()
        try await waitUntil("the second run deleted") { !app.deletion.isActive }
        await settle()

        XCTAssertEqual(refreshes.count, 2, "the first run's refresh failed; the run that followed refreshed again")
        XCTAssertEqual(server.requests.map { $0.header("Authorization") }, ["Bearer access-later"])
        XCTAssertEqual(app.auth.phase, .signedOut)
    }

    // MARK: - A session that changes during an attempt

    /// The live requests, with another account's sign-in landing at `when`.
    private func requestsWithASignInLanding(_ when: SignInLanding) -> (APIClient, AuthSession) -> AccountDeletionRequests {
        { client, session in
            let live = AccountDeletionRequests.live(client: client, session: session)
            return AccountDeletionRequests(
                refreshToken: { account in
                    try await live.refreshToken(account)
                    if when == .afterTheRefresh {
                        try await session.signIn(code: "code-b", verifier: "verifier-b")
                    }
                },
                deleteAccount: { account in
                    if when == .beforeTheDeleteTakesItsToken {
                        try await session.signIn(code: "code-b", verifier: "verifier-b")
                    }
                    try await live.deleteAccount(account)
                },
                signedInAccount: live.signedInAccount
            )
        }
    }

    private enum SignInLanding: Sendable {
        case afterTheRefresh
        case beforeTheDeleteTakesItsToken
    }

    private func assertALandingSignInSendsNothing(_ when: SignInLanding, file: StaticString = #filePath, line: UInt = #line) async throws {
        let script = DeleteScript([204])
        let server = try StubServer { request in try script.respond(to: request) }
        let records = FakeAccountDeletionStore()
        let endpoint = FakeTokenEndpoint(exchange: { try AuthFixtures.tokenResponse(access: "access-b", subject: AuthFixtures.otherSubject, refresh: "refresh-b") })
        let app = try await launch(
            server: server,
            credentials: signedIn(account),
            records: records,
            endpoint: endpoint,
            makeRequests: requestsWithASignInLanding(when)
        )

        app.deletion.start()
        await app.deletion.running?.value
        await settle()

        XCTAssertTrue(server.requests.isEmpty, "no DELETE /account with the other account's token", file: file, line: line)
        XCTAssertEqual(app.deletion.state, .confirmDifferentAccount, file: file, line: line)
        XCTAssertNil(app.deletion.confirmationAccount, "worked out again before a tap can delete", file: file, line: line)
        XCTAssertEqual(records.record?.account, account, "the record is unchanged", file: file, line: line)
        let revoked = await revokes(endpoint)
        XCTAssertTrue(revoked.isEmpty, file: file, line: line)

        // The model sees B through the session's status handler; wait for it rather than assume
        // the hop has run.
        try await waitUntil("the model sees the other account") { app.auth.phase == .signedIn(newAccount) }
        // A tap on the prompt shown with an unknown account only works it out again.
        app.deletion.deleteSignedInAccount()
        await app.deletion.running?.value
        XCTAssertTrue(server.requests.isEmpty, "still nothing sent without a tap for the account now known", file: file, line: line)
        XCTAssertEqual(app.deletion.state, .confirmDifferentAccount, file: file, line: line)
        XCTAssertEqual(app.deletion.confirmationAccount, newAccount, file: file, line: line)
        XCTAssertEqual(records.record?.account, account, file: file, line: line)
    }

    func testAnotherSessionLandingBetweenTheRefreshAndTheDeleteSendsNothingAndShowsThePrompt() async throws {
        try await assertALandingSignInSendsNothing(.afterTheRefresh)
    }

    func testAnotherSessionLandingJustBeforeTheDeleteTakesItsTokenSendsNothing() async throws {
        try await assertALandingSignInSendsNothing(.beforeTheDeleteTakesItsToken)
    }

    func testA401WhoseRefreshLosesTheSessionToAnotherAccountSendsOneDeleteWithTheFirstToken() async throws {
        let script = DeleteScript([401])
        let server = try StubServer { request in try script.respond(to: request) }
        let records = FakeAccountDeletionStore()
        let endpoint = FakeTokenEndpoint(exchange: { try AuthFixtures.tokenResponse(access: "access-b", subject: AuthFixtures.otherSubject, refresh: "refresh-b") })
        let app = try await launch(
            server: server,
            credentials: signedIn(account),
            records: records,
            endpoint: endpoint,
            makeRequests: { client, session in
                let live = AccountDeletionRequests.live(client: client, session: session)
                return AccountDeletionRequests(
                    refreshToken: { target in
                        try await live.refreshToken(target)
                        // The client's refresh after the 401 is held, so B can sign in inside it.
                        await endpoint.holdRefreshes()
                    },
                    deleteAccount: live.deleteAccount,
                    signedInAccount: live.signedInAccount
                )
            }
        )

        app.deletion.start()
        // DELETE /account answered 401; the client's one refresh for A is now in flight.
        await endpoint.waitUntilARefreshIsHeld()
        try await app.session.signIn(code: "code-b", verifier: "verifier-b")
        await endpoint.releaseRefreshes()
        await app.deletion.running?.value
        try await waitUntil("the model sees the other account") { app.auth.phase == .signedIn(newAccount) }
        // Anything that would go out late has time to arrive at the stub.
        try await Task.sleep(for: .milliseconds(300))

        XCTAssertEqual(server.requests.map { "\($0.method) \($0.path)" }, ["DELETE /account"], "exactly one DELETE, no retry with B's token")
        XCTAssertEqual(server.requests.first?.header("Authorization"), "Bearer access-2", "carrying A's token")
        XCTAssertEqual(app.deletion.state, .confirmDifferentAccount, "B is shown the prompt, not deleted")
        XCTAssertNil(app.deletion.confirmationAccount)
        XCTAssertEqual(records.record, AccountDeletionRecord(phase: .requested, account: account, localAccounts: [account]))
        let revoked = await revokes(endpoint)
        XCTAssertTrue(revoked.isEmpty, "nobody is signed out")
        XCTAssertEqual(app.auth.phase, .signedIn(newAccount))
    }

    func testAResumeDuringSignInAgainStartsNoRun() async throws {
        let script = DeleteScript([204])
        let server = try StubServer { request in try script.respond(to: request) }
        let records = FakeAccountDeletionStore()
        let refreshes = DeletionCounter()
        let endpoint = FakeTokenEndpoint(refresh: {
            refreshes.increment()
            if refreshes.count == 1 {
                throw AuthError.server(status: 400)
            }
            return try AuthFixtures.tokenResponse(access: "access-after", refresh: nil)
        })
        let sheet = GatedWebAuthenticator()
        let app = try await launch(server: server, credentials: signedIn(account), records: records, endpoint: endpoint, authenticator: sheet)
        app.deletion.start()
        await app.deletion.running?.value
        XCTAssertEqual(app.deletion.state, .signInRequired)

        let signingIn = Task { await app.deletion.signInAgain() }
        try await waitUntil("the web sheet is open") { sheet.isOpen }
        XCTAssertTrue(app.auth.isSigningInAgain)
        // The scene becomes active again while the sheet is open.
        app.deletion.resume()
        XCTAssertNil(app.deletion.running, "no run while the sign-in may still replace the session")
        XCTAssertEqual(refreshes.count, 1)

        try sheet.finish()
        await signingIn.value
        await app.deletion.running?.value
        await settle()

        XCTAssertFalse(app.auth.isSigningInAgain)
        XCTAssertEqual(server.requests.map { $0.header("Authorization") }, ["Bearer access-after"])
        XCTAssertEqual(app.auth.phase, .signedOut)
        XCTAssertNil(records.record)
    }

    func testDeleteThisAccountRefusesWhenTheSessionChangedSinceThePrompt() async throws {
        let script = DeleteScript([204])
        let server = try StubServer { request in try script.respond(to: request) }
        let records = FakeAccountDeletionStore(AccountDeletionRecord(phase: .requested, account: account, localAccounts: [account]))
        let third = AccountID(subject: "a-third-account")
        let endpoint = FakeTokenEndpoint(exchange: { try AuthFixtures.tokenResponse(access: "access-third", subject: "a-third-account", refresh: "refresh-third") })
        let app = try await launch(server: server, credentials: signedIn(newAccount, refreshToken: "refresh-new"), records: records, endpoint: endpoint)
        app.deletion.resume()
        await app.deletion.running?.value
        XCTAssertEqual(app.deletion.state, .confirmDifferentAccount)
        XCTAssertEqual(app.deletion.confirmationAccount, newAccount)

        // Another sign-in replaces the session behind the prompt.
        let renewed = await app.auth.signInAgain()
        XCTAssertEqual(renewed, .succeeded)
        XCTAssertEqual(app.auth.phase, .signedIn(third))

        app.deletion.deleteSignedInAccount()
        await app.deletion.running?.value
        await settle()

        XCTAssertTrue(server.requests.isEmpty, "nothing is sent for an account nobody confirmed")
        XCTAssertEqual(app.deletion.state, .confirmDifferentAccount, "the prompt is shown again")
        XCTAssertEqual(app.deletion.confirmationAccount, third, "now for the account signed in")
        XCTAssertEqual(records.record?.account, account, "the record is not moved")
    }

    func testAnUndecodableRecordHoldsSyncAndAsksBeforeDeletingTheSignedInAccount() async throws {
        let script = DeleteScript([204])
        let server = try StubServer { request in try script.respond(to: request) }
        let records = FakeAccountDeletionStore()
        records.failLoads(with: AccountDeletionStoreError.unreadableRecord)
        try seedLocalData(of: account)
        let app = try await launch(server: server, credentials: signedIn(account), records: records)

        XCTAssertTrue(app.deletion.isActive, "the progress is shown, not the shelf")
        XCTAssertTrue(records.holdsSending)
        XCTAssertNil(app.host.store, "sync stays held")
        let maySend = await app.session.maySend(as: account)
        XCTAssertFalse(maySend)
        app.deletion.resume()
        await app.deletion.running?.value
        XCTAssertEqual(app.deletion.state, .confirmUnreadableRecord)
        XCTAssertTrue(server.requests.isEmpty)

        app.deletion.deleteSignedInAccount()
        await app.deletion.running?.value
        await settle()

        XCTAssertEqual(server.requests.count, 1)
        XCTAssertEqual(app.auth.phase, .signedOut)
        XCTAssertEqual(app.auth.failure, .accountDeleted)
        XCTAssertNil(records.record)
        try assertLocalDataGone(of: account)
    }

    func testTheKeychainKeepsARecordItCannotDecode() throws {
        let store = KeychainAccountDeletionStore(service: "app.cupmark.Cupmark.deletion.test-\(UUID().uuidString)")
        defer { try? store.delete() }
        let item: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: store.service,
            kSecAttrAccount as String: KeychainAccountDeletionStore.account,
            kSecValueData as String: Data("not json".utf8),
            kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
        ]
        let status = SecItemAdd(item as CFDictionary, nil)
        let unavailable: Set<OSStatus> = [errSecMissingEntitlement, errSecNotAvailable, errSecInteractionNotAllowed]
        if unavailable.contains(status) {
            throw XCTSkip("NOT RUN: real Keychain test skipped, SecItem returned OSStatus \(status); this test process has no Keychain access (unsigned simulator build). The model's handling is covered with FakeAccountDeletionStore.")
        }
        XCTAssertEqual(status, errSecSuccess)
        XCTAssertThrowsError(try store.load()) { error in
            XCTAssertEqual(error as? AccountDeletionStoreError, .unreadableRecord)
        }
        XCTAssertThrowsError(try store.load(), "the item is still there") { error in
            XCTAssertEqual(error as? AccountDeletionStoreError, .unreadableRecord)
        }
        XCTAssertTrue(store.holdsSending)
    }

    // MARK: - Nothing more is sent

    func testNothingButTheDeletionIsSentOnceItStartedAlsoAfterAKickAForegroundOrASwitch() async throws {
        let script = DeleteScript([500])
        let server = try StubServer { request in try script.respond(to: request) }
        let credentials = signedIn(account)
        let records = FakeAccountDeletionStore()
        try seedLocalData(of: account)
        let delays = DelayRecorder()
        let app = try await launch(server: server, credentials: credentials, records: records, sleep: { seconds in
            delays.append(seconds)
            try await Task.sleep(for: .seconds(3600))
        })
        XCTAssertNotNil(app.host.engine, "the recipe's create is queued and the engine runs")

        app.deletion.start()
        try await waitUntil("the first attempt failed") { delays.count >= 1 }
        // What would start the outbox again: a local save's kick, the foreground, an account change.
        app.host.kick()
        app.host.sceneBecameActive()
        app.host.switchTo(account)
        XCTAssertNil(app.host.engine)
        XCTAssertNil(app.host.store)
        let maySend = await app.session.maySend(as: account)
        XCTAssertFalse(maySend, "label photo uploads and any other sender are refused too")
        try await Task.sleep(for: .milliseconds(300))

        XCTAssertEqual(server.requests.map { "\($0.method) \($0.path)" }, ["DELETE /account"])
        XCTAssertEqual(app.opened.count, 1, "the store is not opened again")
        app.deletion.stop()
    }

    func testOtherFailuresAreRetriedUntilA204() async throws {
        let script = DeleteScript([429, 0, 503, 502, 204])
        let server = try StubServer { request in try script.respond(to: request) }
        let records = FakeAccountDeletionStore()
        let delays = DelayRecorder()
        let app = try await launch(server: server, credentials: signedIn(account), records: records, sleep: { seconds in delays.append(seconds) })

        app.deletion.start()
        await app.deletion.running?.value
        await settle()

        XCTAssertEqual(server.requests.count, 5)
        XCTAssertEqual(delays.count, 4)
        XCTAssertEqual(app.auth.phase, .signedOut)
        XCTAssertNil(records.record)
    }

    func testARefreshThatFailsOfflineIsRetried() async throws {
        let script = DeleteScript([204])
        let server = try StubServer { request in try script.respond(to: request) }
        let records = FakeAccountDeletionStore()
        let endpoint = FakeTokenEndpoint(refresh: { throw APIError.transport(.notConnectedToInternet) })
        let delays = DelayRecorder()
        let app = try await launch(server: server, credentials: signedIn(account), records: records, endpoint: endpoint, sleep: { seconds in
            delays.append(seconds)
            await endpoint.setRefresh { try AuthFixtures.tokenResponse(access: "access-online", refresh: nil) }
        })

        app.deletion.start()
        await app.deletion.running?.value
        await settle()

        XCTAssertEqual(delays.count, 1, "a refresh without network backs off like a failed request")
        XCTAssertEqual(server.requests.map { $0.header("Authorization") }, ["Bearer access-online"])
        XCTAssertEqual(app.auth.phase, .signedOut)
    }

    func testARecordThatCannotBeSavedStartsNothing() async throws {
        let script = DeleteScript([204])
        let server = try StubServer { request in try script.respond(to: request) }
        let records = FakeAccountDeletionStore()
        records.failSaves(with: .keychain(-25308))
        let app = try await launch(server: server, credentials: signedIn(account), records: records)

        app.deletion.start()

        XCTAssertEqual(app.deletion.state, .couldNotStart)
        XCTAssertFalse(app.deletion.isActive)
        XCTAssertNil(app.deletion.running)
        XCTAssertNotNil(app.host.engine, "the outbox goes on")
        XCTAssertEqual(app.auth.phase, .signedIn(account))
        XCTAssertTrue(server.requests.isEmpty)
        app.host.switchTo(nil)
    }

    // MARK: - Interrupted after the 204

    func testACleanupInterruptedAfterThe204FinishesWithoutAnotherRequest() async throws {
        let script = DeleteScript([500])
        let server = try StubServer { request in try script.respond(to: request) }
        let credentials = signedIn(account)
        let records = FakeAccountDeletionStore(AccountDeletionRecord(phase: .serverDeleted, account: account, localAccounts: [account]))
        try seedLocalData(of: account)
        let app = try await launch(server: server, credentials: credentials, records: records)
        XCTAssertNil(app.host.store)

        app.deletion.resume()
        await app.deletion.running?.value
        await settle()

        XCTAssertTrue(server.requests.isEmpty, "the server already answered 204")
        let refreshes = await app.endpoint.refreshCount
        XCTAssertEqual(refreshes, 0)
        let revoked = await revokes(app.endpoint)
        XCTAssertEqual(revoked, [.revoke("refresh-1")])
        XCTAssertEqual(app.auth.phase, .signedOut)
        XCTAssertNil(records.record)
        try assertLocalDataGone(of: account)
    }

    func testACleanupInterruptedAfterTheSignOutOnlyRemovesWhatIsLeft() async throws {
        let script = DeleteScript([500])
        let server = try StubServer { request in try script.respond(to: request) }
        let records = FakeAccountDeletionStore(AccountDeletionRecord(phase: .serverDeleted, account: account, localAccounts: [account]))
        let app = try await launch(server: server, credentials: FakeCredentialStore(), records: records)
        XCTAssertEqual(app.auth.phase, .signedOut)
        XCTAssertFalse(app.deletion.awaitsServerDeletion, "the sign-in screen does not ask to finish a deletion the server did")

        app.deletion.resume()
        await app.deletion.running?.value

        XCTAssertTrue(server.requests.isEmpty)
        let revoked = await revokes(app.endpoint)
        XCTAssertTrue(revoked.isEmpty, "nobody to sign out")
        XCTAssertNil(records.record)
        XCTAssertFalse(app.deletion.isActive)
    }

    // MARK: - Parts

    func testLocalDataRemovesTheAccountsStoreAndPhotosOnlyAndCanRunTwice() async throws {
        try seedLocalData(of: account)
        let otherQueued = try photos.queue(for: bystander).write(LabelPhotoFixtures.jpeg)
        let otherBrewPhoto = try brewPhotos.files(for: bystander).write(try BrewPhotoFixtures.photo())
        do {
            let other = try AccountStore.open(for: bystander, in: stores)
            try other.addRecipe { StoredRecipe(API.RecipeInput(vocabularyVersion: Vocabulary.version, parameters: try StoreFixtures.parameters())) }
        }
        // As the deletion does before it removes anything (ADR 0031): Core Data closes the seeded store's files a
        // little after the store is gone.
        try await waitUntil("the seeded store's files are closed") { localData.openStoreFiles(of: [account]).isEmpty }

        try localData.remove(account)
        try localData.remove(account)
        localData.removeCaches()

        try assertLocalDataGone(of: account)
        XCTAssertTrue(brewPhotos.files(for: bystander).fileExists(otherBrewPhoto), "another account's brew photos stay")
        let reopened = try AccountStore.open(for: account, in: stores)
        XCTAssertTrue(try reopened.recipes().isEmpty)
        XCTAssertTrue(try reopened.outboxOperations().isEmpty, "the outbox went with the store")
        XCTAssertTrue(exists(otherQueued), "another account's photos stay")
        let other = try AccountStore.open(for: bystander, in: stores)
        XCTAssertEqual(try other.recipes().count, 1, "another account's store stays")
    }

    func testAHeldHostOpensNoStore() throws {
        let opened = DeletionCounter()
        let held = DeletionFlag()
        let host = SyncHost(
            makeStore: { _ in
                opened.increment()
                return try AccountStore.inMemory()
            },
            makeEngine: { _, store in
                SyncEngine(store: store, client: APIClient(baseURL: URL(filePath: "/"), tokenProvider: FakeTokenProvider(), imageCache: nil), sleep: { _ in })
            },
            labelPhotos: photos,
            isHeld: { held.value }
        )
        host.switchTo(account)
        let engine = try XCTUnwrap(host.engine)

        held.value = true
        host.holdForAccountDeletion()
        XCTAssertTrue(engine.isStopped)
        XCTAssertNil(host.store)
        host.switchTo(account)
        host.kick()
        XCTAssertNil(host.engine)
        XCTAssertEqual(opened.count, 1)

        held.value = false
        host.switchTo(account)
        XCTAssertNotNil(host.engine, "after the deletion record is gone a store opens again")
        XCTAssertEqual(opened.count, 2)
        host.switchTo(nil)
    }

    func testTheSessionSendsNothingWhileADeletionIsRecorded() async throws {
        let records = FakeAccountDeletionStore()
        let session = AuthSession(endpoint: FakeTokenEndpoint(), store: signedIn(account), isSendingHeld: { records.holdsSending })
        let before = await session.maySend(as: account)
        XCTAssertTrue(before)
        try records.save(AccountDeletionRecord(phase: .requested, account: account, localAccounts: []))
        let during = await session.maySend(as: account)
        let stillSignedIn = await session.isSignedIn(as: account)
        XCTAssertFalse(during)
        XCTAssertTrue(stillSignedIn, "still signed in")
        try records.delete()
        records.failLoads(with: AuthError.keychain(-25308))
        XCTAssertTrue(records.holdsSending, "a record that cannot be read holds too")
    }

    func testTheRecordAlwaysListsItsAccountAndRoundTrips() throws {
        let record = AccountDeletionRecord(phase: .requested, account: newAccount, localAccounts: [account])
        XCTAssertEqual(record.localAccounts, [account, newAccount])
        let decoded = try JSONDecoder().decode(AccountDeletionRecord.self, from: JSONEncoder().encode(record))
        XCTAssertEqual(decoded, record)
        XCTAssertEqual(KeychainAccountDeletionStore(stage: .dev).service, "app.cupmark.Cupmark.deletion.dev")
        XCTAssertEqual(KeychainAccountDeletionStore(stage: .prod).service, "app.cupmark.Cupmark.deletion.prod")
        XCTAssertNotEqual(KeychainAccountDeletionStore(stage: .dev).service, KeychainCredentialStore(stage: .dev).service, "removing the sign-in never removes the record")
    }

    func testTheKeychainRecordRoundTrip() throws {
        let store = KeychainAccountDeletionStore(service: "app.cupmark.Cupmark.deletion.test-\(UUID().uuidString)")
        defer { try? store.delete() }
        let unavailable: Set<OSStatus> = [errSecMissingEntitlement, errSecNotAvailable, errSecInteractionNotAllowed]
        let record = AccountDeletionRecord(phase: .requested, account: account, localAccounts: [account])
        do {
            // Outside an assertion, so an XCTSkip skips instead of failing the assertion.
            let initial = try store.load()
            XCTAssertNil(initial)
            try store.save(record)
        } catch AuthError.keychain(let status) where unavailable.contains(status) {
            throw XCTSkip("NOT RUN: real Keychain round trip skipped, SecItem returned OSStatus \(status); this test process has no Keychain access (unsigned simulator build). The deletion logic is covered with FakeAccountDeletionStore.")
        }
        XCTAssertEqual(try store.load(), record)
        var done = record
        done.phase = .serverDeleted
        try store.save(done)
        XCTAssertEqual(try store.load(), done)
        try store.delete()
        XCTAssertNil(try store.load())
        XCTAssertNoThrow(try store.delete())
    }
}

// MARK: - Fakes

/// An `AccountDeletionStore` in memory. One instance outlives a simulated restart, as the
/// Keychain item does.
final class FakeAccountDeletionStore: AccountDeletionStore, @unchecked Sendable {
    private let lock = NSLock()
    private var stored: AccountDeletionRecord?
    private var saveError: AuthError?
    private var loadError: (any Error)?

    init(_ record: AccountDeletionRecord? = nil) {
        stored = record
    }

    var record: AccountDeletionRecord? {
        lock.withLock { stored }
    }

    func failSaves(with error: AuthError?) {
        lock.withLock { saveError = error }
    }

    func failLoads(with error: (any Error)?) {
        lock.withLock { loadError = error }
    }

    func load() throws -> AccountDeletionRecord? {
        try lock.withLock {
            if let error = loadError {
                throw error
            }
            return stored
        }
    }

    func save(_ record: AccountDeletionRecord) throws {
        try lock.withLock {
            if let error = saveError {
                throw error
            }
            // A save overwrites the item, also one that could not be decoded.
            loadError = nil
            stored = record
        }
    }

    func delete() throws {
        lock.withLock { stored = nil }
    }
}

/// The answers of `DELETE /account`, in order; the last one repeats. 0 fails in transport. Any
/// other request answers 503 (and is recorded by the stub, so a test sees it).
final class DeleteScript: @unchecked Sendable {
    private let lock = NSLock()
    private var statuses: [Int]

    init(_ statuses: [Int]) {
        self.statuses = statuses
    }

    func setStatuses(_ statuses: [Int]) {
        lock.withLock { self.statuses = statuses }
    }

    func respond(to request: RecordedRequest) throws -> StubResponse {
        guard request.method == "DELETE", request.path == "/account" else {
            return StubResponse(status: 503)
        }
        let status: Int = lock.withLock {
            let next = statuses.first ?? 204
            if statuses.count > 1 {
                statuses.removeFirst()
            }
            return next
        }
        if status == 0 {
            throw URLError(.notConnectedToInternet)
        }
        return StubResponse(status: status)
    }
}

/// The waits a model asked for.
final class DelayRecorder: @unchecked Sendable {
    private let lock = NSLock()
    private var recorded: [TimeInterval] = []

    func append(_ seconds: TimeInterval) {
        lock.withLock { recorded.append(seconds) }
    }

    var values: [TimeInterval] {
        lock.withLock { recorded }
    }

    var count: Int {
        values.count
    }
}

/// A count that closures on any thread can raise.
final class DeletionCounter: @unchecked Sendable {
    private let lock = NSLock()
    private var value = 0

    func increment() {
        lock.withLock { value += 1 }
    }

    var count: Int {
        lock.withLock { value }
    }
}

/// A flag that `@Sendable` closures can read.
final class DeletionFlag: @unchecked Sendable {
    private let lock = NSLock()
    private var current = false

    var value: Bool {
        get { lock.withLock { current } }
        set { lock.withLock { current = newValue } }
    }
}

/// A web sheet that stays open until the test finishes it, answering like Cognito with the
/// request's `state`.
@MainActor
final class GatedWebAuthenticator: WebAuthenticator {
    private var pending: CheckedContinuation<URL, any Error>?
    private var openedURL: URL?

    nonisolated init() {}

    var isOpen: Bool {
        pending != nil
    }

    func authenticate(url: URL, callbackScheme: String) async throws -> URL {
        openedURL = url
        return try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<URL, any Error>) in
            pending = continuation
        }
    }

    func finish() throws {
        let continuation = try XCTUnwrap(pending)
        let url = try XCTUnwrap(openedURL)
        pending = nil
        continuation.resume(returning: try FakeWebAuthenticator.returningCode("code-gated")(url))
    }
}
