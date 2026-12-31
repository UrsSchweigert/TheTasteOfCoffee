import SwiftData
import XCTest
@testable import Cupmark

/// The lawyer preview in sync (ADR 0112, 0113, 0114; ADR 0025 addendum 2026-12-22): in local-only mode the outbox sends
/// only the profile write and keeps every other operation, in its order, until the mode is community; a waiting profile
/// write goes before every upload and holds them while it fails; the write carries the answers and the versions; the
/// pull and the write's answer take the server's answers, versions and dates; a conflict keeps the more private answer.
/// With the build switch off, or the server's switch known off, the outbox is as before.
@MainActor
final class LocalOnlySyncTests: XCTestCase {
    private let on = LawyerPreviewConsent(isOn: true)
    private let off = LawyerPreviewConsent(isOn: false)
    private let allThree = SharingAnswers(communityNumbers: true, shelfStatistics: true, roasterTalks: true)
    private let twoOfThree = SharingAnswers(communityNumbers: true, shelfStatistics: true, roasterTalks: false)

    private struct Device {
        let store: AccountStore
        let server: FakeSyncServer
        let engine: SyncEngine
        let puller: Puller
        let clock: TestClock
    }

    private var folders: [URL] = []

    override func tearDown() async throws {
        for folder in folders {
            try? FileManager.default.removeItem(at: folder)
        }
        folders = []
        // No super call: XCTest's own async tearDown only reports success, and calling it from the main actor would
        // send `self` off it, which Swift 6.1 rejects.
    }

    /// A phone on `server` (a new one with the preview's profile rules and its switch on, unless given), with the
    /// lawyer preview's build switch `preview`.
    private func device(preview: Bool = true, server: FakeSyncServer? = nil, store: AccountStore? = nil) throws -> Device {
        let server = try server ?? {
            let made = try FakeSyncServer()
            made.backend.setAgreements(switchOn: true)
            return made
        }()
        let store = try store ?? AccountStore.inMemory(previewSwitch: preview ? on : off)
        let clock = TestClock()
        let tokens = FakeTokenProvider()
        let engine = SyncEngine(store: store, client: server.client(tokens: tokens), now: { clock.now }, jitter: { 1 }, sleep: { _ in })
        let puller = Puller(store: store, client: server.client(tokens: tokens))
        return Device(store: store, server: server, engine: engine, puller: puller, clock: clock)
    }

    private func id(_ n: Int) -> String {
        FakeSyncBackend.id(n)
    }

    private func profileValues(
        _ answers: SharingAnswers,
        offers: Bool? = nil,
        version: Int? = nil,
        aiCoach: Bool? = nil,
        aiTermsVersion: Int? = nil
    ) -> API.Profile {
        API.Profile(
            locale: VocabularyLanguage.fallback,
            consent: API.Consent(
                contributeToAggregates: answers.communityNumbers,
                aiCoach: aiCoach,
                contributeShelfStatistics: answers.shelfStatistics,
                contributeRoasterTalks: answers.roasterTalks,
                offers: offers,
                agreementsVersion: version,
                aiTermsVersion: aiTermsVersion
            ),
            entitlement: API.Entitlement(state: .free)
        )
    }

    /// The profile on the server and the same, synced, on the phone.
    private func syncedProfile(_ device: Device, _ answers: SharingAnswers, offers: Bool = false, version: Int? = 1) throws {
        let values = profileValues(answers, offers: offers, version: version)
        device.server.backend.seed(profile: values)
        try device.store.writeAndSave {
            let profile = StoredProfile(values)
            profile.contributeRoasterTalks = answers.roasterTalks
            profile.offers = offers
            profile.agreementsVersion = version
            profile.syncState = .synced
            device.store.context.insert(profile)
        }
    }

    /// A coffee scanned on the phone, its bag, a rated brew of it and a recipe: four creates queued in this order.
    @discardableResult
    private func logCoffee(_ store: AccountStore) throws -> (bean: StoredBean, entry: StoredShelfEntry, brew: StoredBrew, recipe: StoredRecipe) {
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
        return (bean, entry, brew, recipe)
    }

    private func queue(_ store: AccountStore) throws -> [String] {
        try store.outboxOperations().map { operation in "\(operation.actionRaw) \(operation.resourceRaw)" }
    }

    /// Every request but the profile's: what the phone uploaded or changed of the person's coffees.
    private func uploads(_ server: FakeSyncServer) -> [String] {
        server.log.filter { line in !line.hasSuffix(" /profile") }
    }

    /// The bodies of every `PUT /profile`, in order.
    private func profileWrites(_ server: FakeSyncServer) throws -> [API.ProfileInput] {
        try server.requests.filter { $0.method == "PUT" && $0.path == "/profile" }.map { request in
            try JSONDecoder().decode(API.ProfileInput.self, from: try XCTUnwrap(request.body))
        }
    }

    @discardableResult
    private func pull(_ device: Device, file: StaticString = #filePath, line: UInt = #line) async throws -> PullReport {
        let result = await device.puller.pull()
        guard case .completed(let report) = result else {
            XCTFail("pull did not complete: \(result)", file: file, line: line)
            throw CancellationError()
        }
        return report
    }

    /// Counts calls across threads.
    private final class Counter: @unchecked Sendable {
        private let lock = NSLock()
        private var value = 0

        func next() -> Int {
            lock.withLock {
                defer { value += 1 }
                return value
            }
        }
    }

    // MARK: - The rules

    func testTheModeAndTheGateFollowTheBuildSwitchAndTheAnswersOnly() {
        let answerSets: [SharingAnswers] = [
            .none,
            SharingAnswers(communityNumbers: true, shelfStatistics: false, roasterTalks: false),
            twoOfThree,
            allThree,
        ]
        for answers in answerSets {
            // The build switch off (a UI-test launch only): as before.
            XCTAssertEqual(SharingMode(answers: answers, previewSwitch: off), .community)
            XCTAssertEqual(OutboxGate(answers: answers, previewSwitch: off), .asBefore)
            // On, as in every build: the answers decide (ADR 0126).
            let community = answers.areAllGiven
            XCTAssertEqual(SharingMode(answers: answers, previewSwitch: on), community ? .community : .localOnly)
            XCTAssertEqual(OutboxGate(answers: answers, previewSwitch: on), community ? .profileFirst : .profileOnly)
            XCTAssertEqual(OutboxGate(answers: answers, previewSwitch: on).holdsUploads, !community)
        }
    }

    /// ADR 0126: whatever the server said about its switch, and whether or not the person ever answered, the server's
    /// "off" opens nothing in a store build. Only the person's own three answers do.
    func testTheServersOffNeverOpensTheOutboxInAStoreBuild() {
        let store = LawyerPreviewConsent.builtIn
        for answers in [SharingAnswers.none, twoOfThree, allThree] {
            let profile = StoredProfile(localeID: "en", contributeToAggregates: answers.communityNumbers)
            profile.isContributingShelfStatistics = answers.shelfStatistics
            profile.isContributingRoasterTalks = answers.roasterTalks
            let unanswered = StoredProfile(localeID: "en", contributeToAggregates: false)
            for read in [true, false] {
                let state = AgreementsSyncState(previewSwitch: store)
                var plain = profileValues(.none)
                plain.agreements = nil
                state.learn(from: plain, isRead: read)
                for stored in [profile, unanswered, nil] as [StoredProfile?] {
                    let all = SharingAnswers(stored).areAllGiven
                    XCTAssertEqual(state.outboxGate(for: stored), all ? .profileFirst : .profileOnly, "\(answers) read \(read)")
                    XCTAssertEqual(state.sharingMode(of: stored), all ? .community : .localOnly)
                }
            }
        }
    }

    func testTheServerSwitchIsLearnedOnlyFromWhatAnAnswerCanSay() {
        let state = AgreementsSyncState(previewSwitch: on)
        var plain = profileValues(.none)
        XCTAssertEqual(state.serverSwitch, .unknown)
        // The answer of a write without `agreements` says nothing: the server leaves it out when its read failed.
        state.learn(from: plain, isRead: false)
        XCTAssertEqual(state.serverSwitch, .unknown)
        state.learn(from: plain, isRead: true)
        XCTAssertEqual(state.serverSwitch, .off)
        plain.agreements = API.Agreements()
        state.learn(from: plain, isRead: false)
        XCTAssertEqual(state.serverSwitch, .on)
        plain.agreements = nil
        state.learn(from: plain, isRead: false)
        XCTAssertEqual(state.serverSwitch, .on, "a write's answer never turns it off")
        state.learn(from: plain, isRead: true)
        XCTAssertEqual(state.serverSwitch, .off)
    }

    func testTheNextOperationFollowsTheGate() throws {
        let store = try AccountStore.inMemory()
        try store.addRecipe { StoredRecipe(API.RecipeInput(vocabularyVersion: Vocabulary.version, parameters: try StoreFixtures.parameters())) }
        try store.setProfile(profileValues(.none))
        let now = Date(timeIntervalSince1970: 1_800_000_000)
        // The profile write backs off: `profileFirst` still names it, so the caller waits for it.
        try store.writeAndSave {
            let profileWrite = try XCTUnwrap(try store.outboxOperations().last)
            profileWrite.nextAttemptAt = now.addingTimeInterval(60)
        }

        XCTAssertEqual(try store.nextOutboxOperation(at: now, gate: .asBefore)?.resource, .recipe)
        XCTAssertEqual(try store.nextOutboxOperation(at: now, gate: .profileFirst)?.resource, .profile)
        XCTAssertEqual(try store.nextOutboxOperation(at: now, gate: .profileOnly)?.resource, .profile)

        let profileID = try XCTUnwrap(try store.profile()?.localID)
        try store.writeAndSave { try store.removeOutboxOperations(for: profileID) }
        XCTAssertEqual(try store.nextOutboxOperation(at: now, gate: .profileFirst)?.resource, .recipe)
        XCTAssertNil(try store.nextOutboxOperation(at: now, gate: .profileOnly))
    }

    /// ADR 0126: in local-only mode a delete still goes, so a rating the person deleted leaves the numbers also where the
    /// server's sharing switch is off and its nightly rule counts answer 1 alone. A person with only answer 1 (or who
    /// unticked box 2 or 3) is local-only. An edit stays held, nothing goes with the delete, and a delete of something the
    /// server never had is never sent.
    func testADeleteGoesInLocalOnlyModeAndAnEditStaysHeld() async throws {
        let server = try FakeSyncServer()
        server.backend.setAgreements(switchOn: false)
        let phone = try device(server: server, store: try AccountStore.inMemory(previewSwitch: .builtIn))
        let answerOne = SharingAnswers(communityNumbers: true, shelfStatistics: false, roasterTalks: false)
        try syncedProfile(phone, answerOne)
        XCTAssertEqual(phone.store.sharingMode(), .localOnly)
        let entry = try StoreFixtures.syncedShelfEntry(in: phone.store)
        let values = try StoreFixtures.brewInput()
        server.backend.seed(brew: id(800), values)
        server.backend.seed(brew: id(801), values)
        var deleted = try StoredBrew(values, serverID: id(800))
        try phone.store.addBrew(&deleted, shelfEntry: entry, syncState: .synced)
        var edited = try StoredBrew(values, serverID: id(801))
        try phone.store.addBrew(&edited, shelfEntry: entry, syncState: .synced)
        // A new recipe made and deleted on the phone: the server never had it.
        let recipeID = try phone.store.addRecipe { StoredRecipe(API.RecipeInput(vocabularyVersion: Vocabulary.version, parameters: try StoreFixtures.parameters())) }
        try phone.store.update(edited) { _ in }
        try phone.store.markDeleted(deleted)
        try phone.store.markDeleted(try XCTUnwrap(try phone.store.recipe(localID: recipeID)))
        try await pull(phone)
        XCTAssertEqual(phone.store.shared.agreements.serverSwitch, .off)

        let result = await phone.engine.drain()

        XCTAssertEqual(result, .idle)
        XCTAssertEqual(uploads(server).filter { !$0.hasPrefix("GET") }, ["DELETE /brews/\(id(800))"], "the delete goes, nothing else")
        XCTAssertEqual(try queue(phone.store), ["update brew"], "the edit stays held")
        XCTAssertEqual(phone.store.outboxGate(), .profileOnly)
    }

    // MARK: - The build switch off

    func testWithTheBuildSwitchOffTheOutboxAndTheWriteAreAsBefore() async throws {
        let phone = try device(preview: false)
        try syncedProfile(phone, .none, version: nil)
        try logCoffee(phone.store)
        // An answer stored while the switch is off (no screen does it; the setter is not gated) changes nothing.
        try phone.store.setSharingAnswers(twoOfThree, version: 1)

        let result = await phone.engine.drain()

        XCTAssertEqual(result, .idle)
        XCTAssertEqual(phone.server.log, ["POST /beans", "POST /shelf", "POST /brews", "POST /recipes", "PUT /profile"])
        let write = try XCTUnwrap(try profileWrites(phone.server).first)
        XCTAssertEqual(write.consent, API.Consent(contributeToAggregates: true, contributeShelfStatistics: true), "the body as before")
        XCTAssertTrue(try phone.store.outboxOperations().isEmpty)
        XCTAssertFalse(phone.store.outboxGate().holdsUploads)
        XCTAssertEqual(phone.store.sharingMode(), .community)
    }

    func testWithTheBuildSwitchOffThePullLeavesTheNewAnswersAlone() async throws {
        let phone = try device(preview: false)
        try phone.store.addSyncedProfile(profileValues(.none))
        // Another phone with the preview wrote all of it.
        _ = try await phone.server.client().putProfile(profileValues(allThree, offers: true, version: 4, aiCoach: true, aiTermsVersion: 2).input)

        try await pull(phone)

        let local = try XCTUnwrap(try phone.store.profile())
        XCTAssertTrue(local.contributeToAggregates, "the older answers are taken as before")
        XCTAssertEqual(local.contributeShelfStatistics, true)
        XCTAssertEqual(local.aiCoach, true)
        XCTAssertNil(local.contributeRoasterTalks)
        XCTAssertNil(local.offers)
        XCTAssertNil(local.agreementsVersion)
        XCTAssertNil(local.aiTermsVersion)
        XCTAssertNil(local.answeredAt)
        XCTAssertNil(local.aiTermsAt)
    }

    // MARK: - Local-only mode

    func testLocalOnlySendsOnlyTheProfileWriteAndKeepsEveryUploadInOrder() async throws {
        let phone = try device()
        try syncedProfile(phone, twoOfThree)
        let logged = try logCoffee(phone.store)
        try phone.store.setOffersAnswer(true, version: 1)

        let result = await phone.engine.drain()

        XCTAssertEqual(result, .idle)
        XCTAssertEqual(phone.server.log, ["PUT /profile"])
        XCTAssertEqual(try queue(phone.store), ["create bean", "create shelf_entry", "create brew", "create recipe"])
        XCTAssertEqual([logged.bean.syncState, logged.entry.syncState, logged.brew.syncState, logged.recipe.syncState], Array(repeating: .pendingCreate, count: 4))
        XCTAssertTrue(phone.server.backend.storedBeans.isEmpty)
        XCTAssertTrue(phone.server.backend.shelfEntries.isEmpty)
        XCTAssertTrue(phone.server.backend.storedBrews.isEmpty)
        XCTAssertTrue(phone.server.backend.storedRecipes.isEmpty)
        XCTAssertEqual(phone.server.backend.storedProfile?.consent.offers, true)
        XCTAssertEqual(phone.store.sharingMode(), .localOnly)

        // Another run sends nothing either.
        let again = await phone.engine.drain()
        XCTAssertEqual(again, .idle)
        XCTAssertEqual(phone.server.log, ["PUT /profile"])
    }

    func testWithoutAProfileNothingGoes() async throws {
        let phone = try device()
        try logCoffee(phone.store)

        let result = await phone.engine.drain()

        XCTAssertEqual(result, .idle)
        XCTAssertTrue(phone.server.log.isEmpty)
        XCTAssertEqual(try phone.store.outboxOperations().count, 4)
    }

    func testTurningAnAnswerOffStopsTheNextRun() async throws {
        let phone = try device()
        try syncedProfile(phone, allThree)
        try phone.store.addRecipe { StoredRecipe(API.RecipeInput(vocabularyVersion: Vocabulary.version, parameters: try StoreFixtures.parameters())) }
        _ = await phone.engine.drain()
        XCTAssertEqual(phone.server.log, ["POST /recipes"])

        try phone.store.setSharingAnswers(twoOfThree, version: 1)
        let held = try logCoffee(phone.store)
        let result = await phone.engine.drain()

        XCTAssertEqual(result, .idle)
        XCTAssertEqual(phone.server.log, ["POST /recipes", "PUT /profile"])
        XCTAssertEqual(try profileWrites(phone.server).last?.consent.contributeRoasterTalks, false)
        XCTAssertEqual(held.recipe.syncState, .pendingCreate)
        XCTAssertEqual(try queue(phone.store), ["create bean", "create shelf_entry", "create brew", "create recipe"])
    }

    func testHeldChangesGoInTheirOrderOnceTheModeIsCommunity() async throws {
        let phone = try device()
        try syncedProfile(phone, twoOfThree)
        let recipeValues = API.RecipeInput(vocabularyVersion: Vocabulary.version, parameters: try StoreFixtures.parameters())
        phone.server.backend.seed(recipe: id(700), recipeValues)
        phone.server.backend.seed(recipe: id(701), recipeValues)
        var edited = StoredRecipe(recipeValues, serverID: id(700))
        try phone.store.addRecipe(&edited, syncState: .synced)
        var removed = StoredRecipe(recipeValues, serverID: id(701))
        try phone.store.addRecipe(&removed, syncState: .synced)
        let logged = try logCoffee(phone.store)
        try phone.store.update(edited) { _ in }
        try phone.store.markDeleted(removed)

        let held = await phone.engine.drain()
        XCTAssertEqual(held, .idle)
        XCTAssertEqual(phone.server.log, ["DELETE /recipes/\(id(701))"], "local-only: only the delete goes, no create or update (ADR 0126)")

        try phone.store.setSharingAnswers(allThree, version: 1)
        let result = await phone.engine.drain()

        XCTAssertEqual(result, .idle)
        XCTAssertEqual(phone.server.log, [
            "DELETE /recipes/\(id(701))",
            "PUT /profile",
            "POST /beans", "POST /shelf", "POST /brews", "POST /recipes",
            "PUT /recipes/\(id(700))",
        ])
        XCTAssertEqual(try profileWrites(phone.server).first?.consent.contributeRoasterTalks, true)
        XCTAssertTrue(try phone.store.outboxOperations().isEmpty)
        XCTAssertEqual([logged.bean.syncState, logged.entry.syncState, logged.brew.syncState, logged.recipe.syncState], Array(repeating: .synced, count: 4))
        XCTAssertEqual(phone.server.backend.storedBrews.count, 1)
        XCTAssertEqual(phone.server.backend.storedBrews.values.first?.shelfEntryId, logged.entry.serverID)
        XCTAssertNil(phone.server.backend.storedRecipes[id(701)])
    }

    func testAFailedProfileWriteKeepsTheAnswerQueuedAndSendsNoUploadMeanwhile() async throws {
        let phone = try device()
        try syncedProfile(phone, twoOfThree)
        try logCoffee(phone.store)
        try phone.store.setSharingAnswers(allThree, version: 1)
        let failures = Counter()
        phone.server.backend.setOverride { request in
            guard request.method == "PUT", request.path == "/profile" else {
                return nil
            }
            switch failures.next() {
            case 0: return StubResponse(status: 503)
            case 1: throw URLError(.notConnectedToInternet)
            default: return nil
            }
        }
        let start = phone.clock.now

        var result = await phone.engine.drain()
        XCTAssertEqual(result, .waiting(until: start.addingTimeInterval(2)))
        XCTAssertEqual(phone.server.log, ["PUT /profile"])
        // Before the wait is over: still nothing.
        result = await phone.engine.drain()
        XCTAssertEqual(result, .waiting(until: start.addingTimeInterval(2)))
        XCTAssertEqual(phone.server.log, ["PUT /profile"])
        // Offline on the next try: the answer stays queued, the uploads with it.
        phone.clock.advance(2)
        result = await phone.engine.drain()
        guard case .waiting = result else {
            return XCTFail("expected a wait, got \(result)")
        }
        XCTAssertEqual(phone.server.log, ["PUT /profile", "PUT /profile"])
        XCTAssertEqual(try queue(phone.store), ["create bean", "create shelf_entry", "create brew", "create recipe", "update profile"])

        phone.clock.advance(600)
        result = await phone.engine.drain()

        XCTAssertEqual(result, .idle)
        XCTAssertEqual(phone.server.log, ["PUT /profile", "PUT /profile", "PUT /profile", "POST /beans", "POST /shelf", "POST /brews", "POST /recipes"])
        XCTAssertEqual(phone.server.backend.storedProfile?.consent.contributeRoasterTalks, true)
    }

    func testInCommunityModeAWaitingAnswerGoesBeforeAnEarlierUpload() async throws {
        let phone = try device()
        try syncedProfile(phone, allThree)
        try phone.store.addRecipe { StoredRecipe(API.RecipeInput(vocabularyVersion: Vocabulary.version, parameters: try StoreFixtures.parameters())) }
        try phone.store.setOffersAnswer(true, version: 1)
        let failures = Counter()
        phone.server.backend.setOverride { request in
            request.path == "/profile" && failures.next() == 0 ? StubResponse(status: 500) : nil
        }

        var result = await phone.engine.drain()
        XCTAssertEqual(result, .waiting(until: phone.clock.now.addingTimeInterval(2)))
        XCTAssertEqual(phone.server.log, ["PUT /profile"], "the failing write holds the upload queued before it")

        phone.clock.advance(2)
        result = await phone.engine.drain()
        XCTAssertEqual(result, .idle)
        XCTAssertEqual(phone.server.log, ["PUT /profile", "PUT /profile", "POST /recipes"])
    }

    func testHeldUploadsSurviveARestartAndGoOnceWithTheirKey() async throws {
        let folder = FileManager.default.temporaryDirectory.appending(path: "LocalOnlySyncTests-\(UUID().uuidString)", directoryHint: .isDirectory)
        folders.append(folder)
        let account = StoreAccountID(stableID: "local-only-restart")
        let server = try FakeSyncServer()
        server.backend.setAgreements(switchOn: true)
        let backend = server.backend
        let posts = Counter()
        backend.setOverride { request in
            guard request.method == "POST", posts.next() == 0 else {
                return nil
            }
            // The server stores the recipe, then the answer is lost.
            _ = try backend.respond(request)
            throw URLError(.networkConnectionLost)
        }

        do {
            let phone = try device(server: server, store: try AccountStore.open(for: account, in: folder, previewSwitch: on))
            try syncedProfile(phone, allThree)
            try phone.store.addRecipe { StoredRecipe(API.RecipeInput(vocabularyVersion: Vocabulary.version, parameters: try StoreFixtures.parameters())) }
            let first = await phone.engine.drain()
            guard case .waiting = first else {
                return XCTFail("expected a wait, got \(first)")
            }
            // The person turns an answer off before the repeat: the app is then ended.
            try phone.store.setSharingAnswers(twoOfThree, version: 1)
        }

        // After the restart the server's switch is not known yet: the answers decide, so the repeat is held.
        let reopened = try AccountStore.open(for: account, in: folder, previewSwitch: on)
        let phone = try device(server: server, store: reopened)
        XCTAssertEqual(reopened.shared.agreements.serverSwitch, .unknown)
        phone.clock.advance(600)
        var result = await phone.engine.drain()
        XCTAssertEqual(result, .idle)
        XCTAssertEqual(server.log, ["POST /recipes", "PUT /profile"])
        let operation = try XCTUnwrap(try reopened.outboxOperations().first)
        XCTAssertTrue(operation.sentWithoutAnswer)
        let key = try XCTUnwrap(operation.idempotencyKey)

        try reopened.setSharingAnswers(allThree, version: 1)
        result = await phone.engine.drain()

        XCTAssertEqual(result, .idle)
        XCTAssertEqual(server.log, ["POST /recipes", "PUT /profile", "PUT /profile", "POST /recipes"])
        let keys = server.requests.filter { $0.method == "POST" }.map { request in request.header("Idempotency-Key") }
        XCTAssertEqual(keys, [key, key])
        XCTAssertEqual(backend.storedRecipes.count, 1, "the repeat is the same recipe")
        XCTAssertTrue(try reopened.outboxOperations().isEmpty)
    }

    /// An existing install that gets this update (ADR 0126): the person signed in before the consent screen existed, has
    /// a profile with no answer and entries still waiting in the outbox. In a store build nothing of it goes, before or
    /// after the first pull, after a restart, whether the server's switch is on or off (prod keeps it off), until the
    /// person's own three answers allow it; only the profile write may go meanwhile.
    func testAnExistingInstallWithoutAnswersUploadsNothingUntilTheThreeAnswers() async throws {
        for switchOn in [false, true] {
            let folder = FileManager.default.temporaryDirectory.appending(path: "LocalOnlySyncTests-\(UUID().uuidString)", directoryHint: .isDirectory)
            folders.append(folder)
            let account = StoreAccountID(stableID: "existing-install-\(switchOn)")
            let server = try FakeSyncServer()
            server.backend.setAgreements(switchOn: switchOn)
            // A profile from before the consent screen: no answer of it stored, here and on the server.
            let never = API.Profile(locale: VocabularyLanguage.fallback, consent: API.Consent(contributeToAggregates: false))
            server.backend.seed(profile: never)

            do {
                let phone = try device(server: server, store: try AccountStore.open(for: account, in: folder, previewSwitch: .builtIn))
                try phone.store.addSyncedProfile(never)
                try logCoffee(phone.store)
                var result = await phone.engine.drain()
                XCTAssertEqual(result, .idle)
                XCTAssertTrue(uploads(server).isEmpty, "switch \(switchOn): not known yet, nothing goes")
                try await pull(phone)
                XCTAssertEqual(phone.store.shared.agreements.serverSwitch, switchOn ? .on : .off)
                XCTAssertEqual(phone.store.sharingMode(), .localOnly, "switch \(switchOn): the server's word opens nothing")
                result = await phone.engine.drain()
                XCTAssertEqual(result, .idle)
                XCTAssertTrue(uploads(server).filter { !$0.hasPrefix("GET") }.isEmpty, "switch \(switchOn): nothing after the pull")
            }

            // The app is ended and started again: still nothing.
            let reopened = try AccountStore.open(for: account, in: folder, previewSwitch: .builtIn)
            let phone = try device(server: server, store: reopened)
            try await pull(phone)
            _ = await phone.engine.drain()
            XCTAssertTrue(uploads(server).filter { !$0.hasPrefix("GET") }.isEmpty, "switch \(switchOn): nothing after a restart")
            XCTAssertEqual(try queue(reopened), ["create bean", "create shelf_entry", "create brew", "create recipe"])

            // Two answers: only the profile write.
            try reopened.setSharingAnswers(twoOfThree, version: ConsentTextVersion.current)
            _ = await phone.engine.drain()
            XCTAssertTrue(uploads(server).filter { !$0.hasPrefix("GET") }.isEmpty, "switch \(switchOn)")
            XCTAssertEqual(server.log.filter { $0 == "PUT /profile" }.count, 1, "switch \(switchOn): the answers reach the server")

            // All three: the profile write first, then the held entries in their order.
            try reopened.setSharingAnswers(allThree, version: ConsentTextVersion.current)
            _ = await phone.engine.drain()
            XCTAssertEqual(server.log.filter { !$0.hasPrefix("GET") }.prefix(2), ["PUT /profile", "PUT /profile"], "switch \(switchOn)")
            XCTAssertEqual(
                uploads(server).filter { !$0.hasPrefix("GET") },
                ["POST /beans", "POST /shelf", "POST /brews", "POST /recipes"],
                "switch \(switchOn)"
            )
        }
    }

    func testTheServersOffNeverOpensTheOutboxOfAPersonWhoAnswered() async throws {
        let folder = FileManager.default.temporaryDirectory.appending(path: "LocalOnlySyncTests-\(UUID().uuidString)", directoryHint: .isDirectory)
        folders.append(folder)
        let account = StoreAccountID(stableID: "local-only-server-off")
        let server = try FakeSyncServer()
        // The server's own read of its switch failed: its answers carry no `agreements`, as when the switch is off.
        server.backend.setAgreements(switchOn: false)

        do {
            let phone = try device(server: server, store: try AccountStore.open(for: account, in: folder, previewSwitch: on))
            try syncedProfile(phone, twoOfThree)
            try logCoffee(phone.store)
            try await pull(phone)
            XCTAssertEqual(phone.store.shared.agreements.serverSwitch, .off)
            XCTAssertEqual(phone.store.sharingMode(), .localOnly)
            let result = await phone.engine.drain()
            XCTAssertEqual(result, .idle)
            XCTAssertFalse(phone.store.outboxGate() == .asBefore)
            XCTAssertTrue(uploads(server).filter { !$0.hasPrefix("GET") }.isEmpty, "nothing the person keeps on the phone goes")
        }

        // After a restart, and another read without `agreements`, still nothing.
        let reopened = try AccountStore.open(for: account, in: folder, previewSwitch: on)
        let phone = try device(server: server, store: reopened)
        try await pull(phone)
        let result = await phone.engine.drain()
        XCTAssertEqual(result, .idle)
        XCTAssertTrue(uploads(server).filter { !$0.hasPrefix("GET") }.isEmpty)
        XCTAssertEqual(try queue(reopened), ["create bean", "create shelf_entry", "create brew", "create recipe"])

        // Only the person's own three answers open it.
        try reopened.setSharingAnswers(allThree, version: 1)
        _ = await phone.engine.drain()
        XCTAssertEqual(uploads(server).filter { !$0.hasPrefix("GET") }, ["POST /beans", "POST /shelf", "POST /brews", "POST /recipes"])
    }

    func testAPullThatBringsAllThreeAnswersFreesTheOutboxAtOnce() async throws {
        let server = try FakeSyncServer()
        server.backend.setAgreements(switchOn: true)
        // Another phone gave all three answers.
        server.backend.seed(profile: profileValues(allThree, offers: false, version: 1))
        let client = server.client()
        let labelPhotoRoot = FileManager.default.temporaryDirectory.appending(path: "LocalOnlySyncTests-\(UUID().uuidString)")
        folders.append(labelPhotoRoot)
        let host = SyncHost(
            makeStore: { _ in
                let store = try AccountStore.inMemory(previewSwitch: LawyerPreviewConsent(isOn: true))
                try store.writeAndSave {
                    let profile = StoredProfile(localeID: VocabularyLanguage.fallback.rawValue, contributeToAggregates: true)
                    profile.contributeShelfStatistics = true
                    profile.contributeRoasterTalks = false
                    profile.agreementsVersion = 1
                    profile.syncState = .synced
                    store.context.insert(profile)
                }
                try store.addRecipe { StoredRecipe(API.RecipeInput(vocabularyVersion: Vocabulary.version, parameters: try StoreFixtures.parameters())) }
                return store
            },
            makeEngine: { _, store in SyncEngine(store: store, client: client) },
            makePuller: { _, store in Puller(store: store, client: client) },
            labelPhotos: LabelPhotoFolders(root: labelPhotoRoot),
            brewPhotos: nil
        )
        defer { host.switchTo(nil) }

        host.switchTo(AccountID(subject: AuthFixtures.subject))
        XCTAssertTrue(host.holdsUploads)

        let deadline = Date().addingTimeInterval(10)
        while !server.log.contains("POST /recipes") {
            guard Date() < deadline else {
                return XCTFail("the held recipe was not sent: \(server.log)")
            }
            try await Task.sleep(for: .milliseconds(10))
        }
        let log = server.log
        XCTAssertLessThan(try XCTUnwrap(log.firstIndex(of: "GET /profile")), try XCTUnwrap(log.firstIndex(of: "POST /recipes")))
        XCTAssertFalse(log.contains("PUT /profile"), "the pull's answers are the server's: nothing to write")
        XCTAssertFalse(host.holdsUploads)
    }

    func testLocalOnlyHoldsTheLabelPhotoQueueUntilTheModeIsCommunity() async throws {
        let server = try FakeSyncServer()
        server.backend.setAgreements(switchOn: true)
        server.backend.seed(profile: profileValues(twoOfThree, offers: false, version: 1))
        let client = server.client()
        let root = FileManager.default.temporaryDirectory.appending(path: "LocalOnlySyncTests-\(UUID().uuidString)")
        folders.append(root)
        let labelFolders = LabelPhotoFolders(root: root)
        let account = AccountID(subject: AuthFixtures.subject)
        let queueFiles = labelFolders.queue(for: account)
        let uploader = RecordingUploader(files: queueFiles)
        let host = SyncHost(
            makeStore: { _ in
                let store = try AccountStore.inMemory(previewSwitch: LawyerPreviewConsent(isOn: true))
                try store.writeAndSave {
                    let profile = StoredProfile(localeID: VocabularyLanguage.fallback.rawValue, contributeToAggregates: true)
                    profile.contributeShelfStatistics = true
                    profile.contributeRoasterTalks = false
                    profile.offers = false
                    profile.agreementsVersion = 1
                    profile.syncState = .synced
                    store.context.insert(profile)
                }
                // A coffee the server already has, with a label photo waiting for its upload.
                var bean = StoredBean(serverID: FakeSyncBackend.id(900), barcode: nil)
                try store.addBean(&bean, syncState: .synced)
                let file = try queueFiles.write(LabelPhotoFixtures.jpeg)
                let beanID = bean.localID
                try store.writeAndSave {
                    store.queueLabelPhoto(fileName: file.lastPathComponent, beanLocalID: beanID)
                }
                return store
            },
            makeEngine: { _, store in SyncEngine(store: store, client: client) },
            makePuller: { _, store in Puller(store: store, client: client) },
            makeLabelPhotoQueue: { account, store, files in
                LabelPhotoQueue(store: store, account: account, files: files, uploader: uploader)
            },
            labelPhotos: labelFolders,
            brewPhotos: nil
        )
        defer { host.switchTo(nil) }

        host.switchTo(account)
        let store = try XCTUnwrap(host.store)
        XCTAssertTrue(host.holdsUploads)
        try await waitUntil("first pull") { host.lastPull != nil }
        // A few more idle slots: still nothing.
        host.requestPull()
        try await waitUntil("second pull") { self.count("GET /profile", in: server) == 2 }
        var runs = await uploader.runs
        XCTAssertEqual(runs, 0, "local-only: no label photo goes up")
        XCTAssertEqual(try store.queuedLabelPhotos().count, 1)
        XCTAssertTrue(host.holdsUploads)

        try store.setSharingAnswers(allThree, version: 1)
        let deadline = Date().addingTimeInterval(10)
        repeat {
            runs = await uploader.runs
            if runs == 1 {
                break
            }
            try await Task.sleep(for: .milliseconds(10))
        } while Date() < deadline
        XCTAssertEqual(runs, 1, "community: the photo goes")
        XCTAssertFalse(host.holdsUploads)
    }

    func testAHeldScanLookUpIsNotSentAndWakesNothing() async throws {
        for preview in [true, false] {
            let server = try FakeSyncServer()
            server.backend.setAgreements(switchOn: true)
            let store = try AccountStore.inMemory(previewSwitch: preview ? on : off)
            let clock = TestClock()
            let sleeps = Locked<[TimeInterval]>([])
            let engine = SyncEngine(
                store: store,
                client: server.client(),
                now: { clock.now },
                jitter: { 1 },
                sleep: { seconds in
                    sleeps.change { list in list.append(seconds) }
                    try await Task.sleep(for: .seconds(3600))
                },
                idleWait: 3600
            )
            let phone = Device(store: store, server: server, engine: engine, puller: Puller(store: store, client: server.client()), clock: clock)
            try syncedProfile(phone, twoOfThree)
            // A coffee scanned while the look-up could not answer: its look-up waits a minute.
            var bean = StoredBean(API.BeanCreate(
                vocabularyVersion: Vocabulary.version,
                barcode: "4006381333931",
                attributes: API.BeanAttributes(process: try StoreFixtures.first(Vocabulary.Process.self))
            ))
            try store.addBean(&bean)
            try store.writeAndSave {
                let lookUp = try XCTUnwrap(try store.outboxOperations().first)
                lookUp.actionRaw = OutboxAction.lookUp.rawValue
                lookUp.nextAttemptAt = clock.now.addingTimeInterval(60)
            }

            engine.start()
            let deadline = Date().addingTimeInterval(10)
            while sleeps.value.isEmpty, Date() < deadline {
                try await Task.sleep(for: .milliseconds(10))
            }
            engine.stop()
            // Held, the look-up wakes nothing: the engine rests as long as it does with nothing to do.
            XCTAssertEqual(sleeps.value.first, preview ? 3600 : 60, "preview \(preview)")

            if preview {
                // Due now, and still held: nothing goes.
                clock.advance(120)
                let again = SyncEngine(store: store, client: server.client(), now: { clock.now }, jitter: { 1 }, sleep: { _ in })
                let result = await again.drain()
                XCTAssertEqual(result, .idle)
                XCTAssertTrue(server.log.isEmpty, "\(server.log)")
                XCTAssertEqual(try queue(store), ["look_up bean"])
            }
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

    private func count(_ line: String, in server: FakeSyncServer) -> Int {
        server.log.filter { $0 == line }.count
    }

    // MARK: - The write

    func testTheWriteCarriesTheAnswersAndTheVersionsAndTakesTheServersDates() async throws {
        let phone = try device()
        try syncedProfile(phone, .none, version: nil)
        try phone.store.setSharingAnswers(SharingAnswers(communityNumbers: true, shelfStatistics: false, roasterTalks: true), version: 2)
        try phone.store.setOffersAnswer(true, version: 2)
        try phone.store.setAITermsAnswer(true, version: 3)

        _ = await phone.engine.drain()

        var writes = try profileWrites(phone.server)
        XCTAssertEqual(writes.count, 1, "one waiting write carries every answer")
        XCTAssertEqual(writes.last?.consent, API.Consent(
            contributeToAggregates: true,
            aiCoach: true,
            contributeShelfStatistics: false,
            contributeRoasterTalks: true,
            offers: true,
            agreementsVersion: 2,
            aiTermsVersion: 3
        ))
        let dates = phone.server.backend.storedAgreementDates
        var local = try XCTUnwrap(try phone.store.profile())
        XCTAssertEqual(local.answeredAt, try XCTUnwrap(dates.answeredAt).date)
        XCTAssertEqual(local.aiTermsAt, try XCTUnwrap(dates.aiTermsAt).date)
        XCTAssertEqual(local.syncState, .synced)

        // A withdrawal of the AI terms sends false with the version it withdraws from; only its date moves.
        try phone.store.setAITermsAnswer(false, version: 3)
        _ = await phone.engine.drain()

        writes = try profileWrites(phone.server)
        XCTAssertEqual(writes.last?.consent.aiCoach, false)
        XCTAssertEqual(writes.last?.consent.aiTermsVersion, 3)
        XCTAssertEqual(writes.last?.consent.contributeRoasterTalks, true, "every write carries the other answers")
        XCTAssertEqual(writes.last?.consent.offers, true)
        let later = phone.server.backend.storedAgreementDates
        XCTAssertEqual(later.answeredAt, dates.answeredAt)
        XCTAssertNotEqual(later.aiTermsAt, dates.aiTermsAt)
        local = try XCTUnwrap(try phone.store.profile())
        XCTAssertEqual(local.aiTermsAt, try XCTUnwrap(later.aiTermsAt).date)
        XCTAssertEqual(local.aiCoach, false)
    }

    func testAWriteOfOtherValuesStillCarriesEveryAnswer() async throws {
        let phone = try device()
        try syncedProfile(phone, allThree, offers: true, version: 1)

        // The locale changes; the server would store a write without the roaster-talks or offers answer as false.
        let profile = try XCTUnwrap(try phone.store.profile())
        try phone.store.update(profile) { $0.localeID = VocabularyLanguage.de.rawValue }
        _ = await phone.engine.drain()

        let write = try XCTUnwrap(try profileWrites(phone.server).last)
        XCTAssertEqual(write.consent.contributeRoasterTalks, true)
        XCTAssertEqual(write.consent.offers, true)
        XCTAssertEqual(write.consent.agreementsVersion, 1)
        XCTAssertNil(write.consent.aiTermsVersion, "never answered: left out, so the server keeps its own")
        XCTAssertEqual(phone.server.backend.storedProfile?.consent.contributeRoasterTalks, true)
        XCTAssertEqual(phone.server.backend.storedProfile?.consent.offers, true)
    }

    func testABadVersionIsRefusedBeforeItReachesTheWrite() throws {
        let store = try AccountStore.inMemory(previewSwitch: on)
        try store.addSyncedProfile(profileValues(.none))
        for version in [0, -1, 1001, Int.max] {
            XCTAssertThrowsError(try store.setSharingAnswers(allThree, version: version)) { error in
                XCTAssertEqual(error as? AgreementTextVersion.OutOfRange, AgreementTextVersion.OutOfRange(version: version))
            }
            XCTAssertThrowsError(try store.setOffersAnswer(true, version: version))
            XCTAssertThrowsError(try store.setAITermsAnswer(true, version: version))
        }
        let profile = try XCTUnwrap(try store.profile())
        XCTAssertFalse(profile.contributeToAggregates)
        XCTAssertNil(profile.offers)
        XCTAssertNil(profile.aiCoach)
        XCTAssertNil(profile.agreementsVersion)
        XCTAssertTrue(try store.outboxOperations().isEmpty)
        XCTAssertNoThrow(try store.setSharingAnswers(allThree, version: 1000))
        XCTAssertNoThrow(try store.setAITermsAnswer(true, version: 1))

        // A number that reached the store some other way is left out of the body, never sent.
        let loose = StoredProfile(localeID: VocabularyLanguage.fallback.rawValue, contributeToAggregates: false)
        loose.agreementsVersion = 0
        loose.aiTermsVersion = 1001
        let body = try loose.apiProfile(carryingAnswers: true)
        XCTAssertNil(body.consent.agreementsVersion)
        XCTAssertNil(body.consent.aiTermsVersion)
    }

    // MARK: - The pull

    func testAPullWithNoWaitingEditTakesTheServersAnswersVersionsAndDates() async throws {
        let phone = try device()
        try syncedProfile(phone, allThree, offers: true, version: 1)
        // Another phone answered a newer text: answer 3 off, offers off, and the AI terms on.
        _ = try await phone.server.client().putProfile(profileValues(twoOfThree, offers: false, version: 2, aiCoach: true, aiTermsVersion: 5).input)
        let dates = phone.server.backend.storedAgreementDates

        let report = try await pull(phone)

        XCTAssertEqual(report.updated, 1)
        let local = try XCTUnwrap(try phone.store.profile())
        XCTAssertEqual(local.contributeRoasterTalks, false)
        XCTAssertEqual(local.offers, false)
        XCTAssertEqual(local.agreementsVersion, 2)
        XCTAssertEqual(local.aiCoach, true)
        XCTAssertEqual(local.aiTermsVersion, 5)
        XCTAssertEqual(local.answeredAt, try XCTUnwrap(dates.answeredAt).date)
        XCTAssertEqual(local.aiTermsAt, try XCTUnwrap(dates.aiTermsAt).date)
        XCTAssertEqual(local.syncState, .synced)
        XCTAssertTrue(try phone.store.outboxOperations().isEmpty, "a pull never writes")
        XCTAssertEqual(phone.store.sharingMode(), .localOnly)

        // The same again changes nothing.
        let again = try await pull(phone)
        XCTAssertEqual(again.updated, 0)
    }

    func testAPullInsertsAProfileWithTheServersAnswers() async throws {
        let phone = try device()
        _ = try await phone.server.client().putProfile(profileValues(allThree, offers: true, version: 3).input)

        try await pull(phone)

        let local = try XCTUnwrap(try phone.store.profile())
        XCTAssertEqual(SharingAnswers(local), allThree)
        XCTAssertEqual(local.offers, true)
        XCTAssertEqual(local.agreementsVersion, 3)
        XCTAssertNotNil(local.answeredAt)
        XCTAssertEqual(phone.store.sharingMode(), .community)
    }

    func testAnEditThatWaitedMeetsTheServerAndTheMorePrivateAnswerWins() async throws {
        let phone = try device()
        try syncedProfile(phone, .none, version: nil)
        // A waiting edit: every answer yes, not sent yet.
        try phone.store.setSharingAnswers(allThree, version: 1)
        try phone.store.setOffersAnswer(true, version: 1)
        try phone.store.setAITermsAnswer(true, version: 1)
        // Meanwhile another phone said no to answer 2, the offers and the AI terms.
        _ = try await phone.server.client().putProfile(profileValues(
            SharingAnswers(communityNumbers: true, shelfStatistics: false, roasterTalks: true),
            offers: false, version: 1, aiCoach: false, aiTermsVersion: 1
        ).input)

        let report = try await pull(phone)

        XCTAssertEqual(report.keptPending, 1)
        var local = try XCTUnwrap(try phone.store.profile())
        XCTAssertEqual(SharingAnswers(local), SharingAnswers(communityNumbers: true, shelfStatistics: false, roasterTalks: true))
        XCTAssertEqual(local.offers, false)
        XCTAssertEqual(local.aiCoach, false)
        XCTAssertEqual(try queue(phone.store), ["update profile"], "the waiting write sends the result")

        _ = await phone.engine.drain()
        let write = try XCTUnwrap(try profileWrites(phone.server).last)
        XCTAssertEqual(write.consent.contributeShelfStatistics, false)
        XCTAssertEqual(write.consent.offers, false)
        XCTAssertEqual(write.consent.aiCoach, false)
        local = try XCTUnwrap(try phone.store.profile())
        XCTAssertEqual(local.syncState, .synced)

        // A "no" that waits is never turned into a yes by the server.
        try phone.store.setSharingAnswers(.none, version: 1)
        _ = try await phone.server.client().putProfile(profileValues(allThree, offers: true, version: 1).input)
        try await pull(phone)
        local = try XCTUnwrap(try phone.store.profile())
        XCTAssertEqual(SharingAnswers(local), .none)
    }

    func testAnEditMadeWhileTheServerWasReadIsKeptAsTheNewer() async throws {
        let phone = try device()
        try syncedProfile(phone, twoOfThree)
        // The server's profile is still the old one; its answer is slow.
        let slow = profileValues(twoOfThree, offers: false, version: 1)
        var answer = slow
        answer.agreements = API.Agreements(agreementsVersion: 1)
        let body = try JSONEncoder().encode(answer)
        phone.server.backend.setOverride { request in
            request.method == "GET" && request.path == "/profile" ? StubResponse(status: 200, body: body, delay: 0.5) : nil
        }

        let pulling = Task { await phone.puller.pull() }
        let deadline = Date().addingTimeInterval(10)
        while !phone.server.log.contains("GET /profile") {
            guard Date() < deadline else {
                return XCTFail("no profile read")
            }
            try await Task.sleep(for: .milliseconds(5))
        }
        // The person gives the third answer while the read is on its way.
        try phone.store.setSharingAnswers(allThree, version: 1)
        let result = await pulling.value

        guard case .completed = result else {
            return XCTFail("pull did not complete: \(result)")
        }
        let local = try XCTUnwrap(try phone.store.profile())
        XCTAssertEqual(SharingAnswers(local), allThree, "the newer answer is not undone by an older read")
        phone.server.backend.setOverride(nil)
        _ = await phone.engine.drain()
        XCTAssertEqual(try profileWrites(phone.server).last?.consent.contributeRoasterTalks, true)
    }

    // MARK: - A profile the server never confirmed

    func testANewProfileMeetsTheServersAnswersPrivatelyAndSendsTheNewerVersion() async throws {
        let phone = try device()
        _ = try await phone.server.client().putProfile(profileValues(twoOfThree, offers: true, version: 2, aiCoach: true, aiTermsVersion: 1).input)
        let dates = phone.server.backend.storedAgreementDates
        // A new phone: the person answered the newer text before the profile reached the server.
        try phone.store.setProfile(API.Profile(locale: VocabularyLanguage.fallback, consent: API.Consent(contributeToAggregates: false)))
        try phone.store.setSharingAnswers(allThree, version: 3)
        try phone.store.setOffersAnswer(false, version: 3)

        _ = await phone.engine.drain()

        XCTAssertEqual(Array(phone.server.log.dropFirst()), ["GET /profile", "PUT /profile"], "after the other phone's write")
        let write = try XCTUnwrap(try profileWrites(phone.server).last)
        XCTAssertEqual(write.consent.contributeToAggregates, true)
        XCTAssertEqual(write.consent.contributeShelfStatistics, true)
        XCTAssertEqual(write.consent.contributeRoasterTalks, false, "a no on either side stays")
        XCTAssertEqual(write.consent.offers, false)
        XCTAssertEqual(write.consent.agreementsVersion, 3, "the newer text")
        XCTAssertEqual(write.consent.aiCoach, true, "never answered here: the other side's word")
        XCTAssertEqual(write.consent.aiTermsVersion, 1)
        let local = try XCTUnwrap(try phone.store.profile())
        XCTAssertEqual(local.syncState, .synced)
        XCTAssertEqual(local.aiTermsAt, try XCTUnwrap(dates.aiTermsAt).date)
        XCTAssertNotEqual(local.answeredAt, try XCTUnwrap(dates.answeredAt).date, "the write moved the date")
    }

    func testANewProfileThatAgreesWithTheServerWritesNothing() async throws {
        let phone = try device()
        _ = try await phone.server.client().putProfile(profileValues(allThree, offers: true, version: 2).input)
        let dates = phone.server.backend.storedAgreementDates
        try phone.store.setProfile(API.Profile(locale: VocabularyLanguage.fallback, consent: API.Consent(contributeToAggregates: true)))
        try phone.store.setSharingAnswers(allThree, version: 2)
        try phone.store.setOffersAnswer(true, version: 2)

        _ = await phone.engine.drain()

        XCTAssertEqual(Array(phone.server.log.dropFirst()), ["GET /profile"], "after the other phone's write")
        let local = try XCTUnwrap(try phone.store.profile())
        XCTAssertEqual(local.syncState, .synced)
        XCTAssertEqual(local.answeredAt, try XCTUnwrap(dates.answeredAt).date)
        XCTAssertTrue(try phone.store.outboxOperations().isEmpty)
    }
}

/// Records the label photo uploads the queue runs; each one completes.
private actor RecordingUploader: LabelPhotoUploading {
    private(set) var runs = 0
    private let files: LabelPhotoFileStore

    init(files: LabelPhotoFileStore) {
        self.files = files
    }

    func run(_ job: LabelPhotoUploadJob) async -> LabelPhotoUploadResult {
        runs += 1
        files.delete(job.file)
        return LabelPhotoUploadResult(outcome: .completed, job: job)
    }
}
