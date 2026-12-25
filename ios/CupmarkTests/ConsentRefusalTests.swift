import SwiftData
import XCTest
@testable import Cupmark

/// The server's refusal without all three sharing answers (ADR 0120, contract 0.58.0): a 403 with the body
/// `{"code": "consent_required"}` is its own error; the outbox keeps the operation as it was (not parked, not counted),
/// holds uploads except the profile write and deletes, and reads the profile again; nothing is sent again until a profile
/// answer of the server has all three answers true. The direct writes keep the bean on the phone, a refused label photo
/// stays queued, and a refused community read shows the local-only note, never the subscription offer.
@MainActor
final class ConsentRefusalTests: XCTestCase {
    private let on = LawyerPreviewConsent(isOn: true)
    private let off = LawyerPreviewConsent(isOn: false)
    private let allThree = SharingAnswers(communityNumbers: true, shelfStatistics: true, roasterTalks: true)
    private let twoOfThree = SharingAnswers(communityNumbers: true, shelfStatistics: true, roasterTalks: false)
    private let refusalBody = Data(#"{"code":"consent_required"}"#.utf8)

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

    /// A server with the sharing switch on that refuses as ADR 0120 says.
    private func refusingServer() throws -> FakeSyncServer {
        let server = try FakeSyncServer()
        server.backend.setAgreements(switchOn: true)
        server.backend.setRefusesWithoutConsent(true)
        return server
    }

    private func device(preview: Bool = true, server: FakeSyncServer) throws -> Device {
        let store = try AccountStore.inMemory(previewSwitch: preview ? on : off)
        let clock = TestClock()
        let tokens = FakeTokenProvider()
        let engine = SyncEngine(store: store, client: server.client(tokens: tokens), now: { clock.now }, jitter: { 1 }, sleep: { _ in })
        let puller = Puller(store: store, client: server.client(tokens: tokens))
        return Device(store: store, server: server, engine: engine, puller: puller, clock: clock)
    }

    private func profileValues(_ answers: SharingAnswers, version: Int? = 1) -> API.Profile {
        API.Profile(
            locale: VocabularyLanguage.fallback,
            consent: API.Consent(
                contributeToAggregates: answers.communityNumbers,
                contributeShelfStatistics: answers.shelfStatistics,
                contributeRoasterTalks: answers.roasterTalks,
                offers: false,
                agreementsVersion: version
            ),
            entitlement: API.Entitlement(state: .free)
        )
    }

    /// The phone's profile, synced, with `answers`; the server's is set apart (`server.backend.seed(profile:)`).
    private func phoneProfile(_ store: AccountStore, _ answers: SharingAnswers, version: Int? = 1) throws {
        try store.writeAndSave {
            let profile = StoredProfile(profileValues(answers, version: version))
            profile.contributeRoasterTalks = answers.roasterTalks
            profile.offers = false
            profile.agreementsVersion = version
            profile.syncState = .synced
            store.context.insert(profile)
        }
    }

    /// A bag the server and the phone both have, synced.
    private func syncedBag(_ device: Device) throws -> StoredShelfEntry {
        device.server.backend.seed(bean: try StoreFixtures.bean())
        device.server.backend.seed(shelfEntry: StoreFixtures.shelfEntryID, try StoreFixtures.shelfEntryInput())
        return try StoreFixtures.syncedShelfEntry(in: device.store)
    }

    @discardableResult
    private func addBrew(_ store: AccountStore, to entry: StoredShelfEntry) throws -> StoredBrew {
        var brew = try StoredBrew(try StoreFixtures.brewInput())
        try store.addBrew(&brew, shelfEntry: entry)
        return brew
    }

    /// A coffee scanned on the phone, its bag and a rated brew: three creates queued in this order.
    private func logCoffee(_ store: AccountStore) throws {
        var bean = StoredBean(API.BeanCreate(
            vocabularyVersion: Vocabulary.version,
            barcode: "4006381333931",
            attributes: API.BeanAttributes(process: try StoreFixtures.first(Vocabulary.Process.self))
        ))
        try store.addBean(&bean)
        var entry = StoredShelfEntry(try StoreFixtures.shelfEntryInput())
        try store.addShelfEntry(&entry, bean: bean)
        try addBrew(store, to: entry)
    }

    private func queue(_ store: AccountStore) throws -> [String] {
        try store.outboxOperations().map { operation in "\(operation.actionRaw) \(operation.resourceRaw)" }
    }

    private func count(_ line: String, in server: FakeSyncServer) -> Int {
        server.log.filter { $0 == line }.count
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

    // MARK: - The error

    func testAConsentRefusalIsItsOwnErrorAndEveryOther403StaysEntitlementRequired() {
        XCTAssertEqual(APIError(status: 403, body: refusalBody), .consentRequired)
        XCTAssertEqual(APIError(status: 403, body: Data()), .entitlementRequired, "the paid routes' 403 has no body")
        XCTAssertEqual(APIError(status: 403, body: Data(#"{"code":"something_else"}"#.utf8)), .entitlementRequired)
        XCTAssertEqual(APIError(status: 403, body: Data("not json".utf8)), .entitlementRequired)
        XCTAssertEqual(APIError(status: 400, body: refusalBody), .badRequest, "the code is read on a 403 only")
        XCTAssertFalse(APIError.consentRequired.isRetryable)
        XCTAssertFalse(SyncEngine.mayHaveActed(.consentRequired), "the server wrote nothing")
    }

    func testTheClientThrowsTheRefusalOfARefusedRoute() async throws {
        let server = try refusingServer()
        server.backend.seed(profile: profileValues(twoOfThree))
        let body = API.BeanCreate(vocabularyVersion: Vocabulary.version, attributes: API.BeanAttributes())
        do {
            _ = try await server.client().createBean(body)
            XCTFail("the server refused")
        } catch {
            XCTAssertEqual(error as? APIError, .consentRequired)
        }
    }

    // MARK: - The rules

    func testARefusalHoldsUploadsUntilAProfileAnswerHasAllThree() throws {
        let state = AgreementsSyncState(previewSwitch: off)
        XCTAssertFalse(state.isRefusedByServer)
        state.noteConsentRefusal()
        XCTAssertTrue(state.isRefusedByServer)
        XCTAssertTrue(state.wantsRefusalPull)
        XCTAssertEqual(state.sharingMode(of: nil), .localOnly, "also with the build switch off")
        XCTAssertEqual(state.outboxGate(for: nil), .profileAndDeletes)

        state.learn(from: profileValues(twoOfThree), isRead: true)
        XCTAssertTrue(state.isRefusedByServer, "two answers do not end it")
        state.refusalPullStarted()
        XCTAssertFalse(state.wantsRefusalPull)

        var withoutSwitch = profileValues(allThree)
        withoutSwitch.agreements = nil
        state.learn(from: withoutSwitch, isRead: false)
        XCTAssertFalse(state.isRefusedByServer, "all three end it, whatever the answer says about the switch")
        XCTAssertEqual(state.outboxGate(for: nil), .asBefore)
        XCTAssertEqual(state.sharingMode(of: nil), .community)
    }

    func testARefusalNeverOpensWhatLocalOnlyHolds() {
        for answers in [SharingAnswers.none, twoOfThree, allThree] {
            for server in [AgreementsSyncState.ServerSwitch.unknown, .on, .off] {
                for preview in [on, off] {
                    let base = OutboxGate(answers: answers, previewSwitch: preview, serverSwitch: server, hasAnswered: true)
                    let refused = OutboxGate(answers: answers, previewSwitch: preview, serverSwitch: server, hasAnswered: true, refusedByServer: true)
                    XCTAssertTrue(refused.holdsUploads)
                    XCTAssertEqual(refused, base == .profileOnly ? .profileOnly : .profileAndDeletes)
                }
            }
        }
    }

    func testAfterARefusalOnlyTheProfileWriteAndDeletesGo() throws {
        let store = try AccountStore.inMemory()
        let values = try StoreFixtures.brewInput()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        var kept = try StoredBrew(values, serverID: FakeSyncBackend.id(600))
        try store.addBrew(&kept, shelfEntry: entry, syncState: .synced)
        var emptyBag = StoredShelfEntry(try StoreFixtures.shelfEntryInput(), serverID: FakeSyncBackend.id(601))
        try store.addShelfEntry(&emptyBag, bean: try XCTUnwrap(entry.bean), syncState: .synced)
        // A held upload first, then a brew's delete and a bag's delete.
        try store.addRecipe { StoredRecipe(API.RecipeInput(vocabularyVersion: Vocabulary.version, parameters: try StoreFixtures.parameters())) }
        try store.markDeleted(kept)
        try store.markDeleted(emptyBag)
        try store.setProfile(profileValues(.none))
        let now = Date(timeIntervalSince1970: 1_800_000_000)

        XCTAssertEqual(try store.nextOutboxOperation(at: now, gate: .profileAndDeletes)?.resource, .profile)
        let profileID = try XCTUnwrap(try store.profile()?.localID)
        try store.writeAndSave { try store.removeOutboxOperations(for: profileID) }

        let next = try XCTUnwrap(try store.nextOutboxOperation(at: now, gate: .profileAndDeletes))
        XCTAssertEqual(next.action, .delete)
        XCTAssertEqual(next.resource, .brew)
        XCTAssertEqual(next.localID, kept.localID)
        let deletedBrew = next.localID
        try store.writeAndSave { try store.removeOutboxOperations(for: deletedBrew) }
        XCTAssertNil(try store.nextOutboxOperation(at: now, gate: .profileAndDeletes), "the bag's delete waits behind the held upload")
        XCTAssertEqual(try store.nextOutboxOperation(at: now, gate: .asBefore)?.resource, .recipe, "without the hold, as before")
    }

    /// Marks the create of `localID` as sent without an answer: the server may have made the item.
    private func markCreateSentWithoutAnswer(_ store: AccountStore, _ localID: UUID) throws {
        try store.writeAndSave {
            let create = try XCTUnwrap(try store.outboxOperations(for: localID).first { $0.action == .create })
            create.sentWithoutAnswer = true
        }
    }

    func testADeleteWaitsBehindItsOwnCreateThatMayHaveReachedTheServer() throws {
        let store = try AccountStore.inMemory()
        let now = Date(timeIntervalSince1970: 1_800_000_000)
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        // Another brew the server has, deleted later: its delete may go.
        let values = try StoreFixtures.brewInput()
        var other = try StoredBrew(values, serverID: FakeSyncBackend.id(600))
        try store.addBrew(&other, shelfEntry: entry, syncState: .synced)

        // A brew, a recipe and a bag, each created, sent without an answer, then deleted.
        let brew = try addBrew(store, to: entry)
        try markCreateSentWithoutAnswer(store, brew.localID)
        try store.markDeleted(brew)
        let recipeID = try store.addRecipe { StoredRecipe(API.RecipeInput(vocabularyVersion: Vocabulary.version, parameters: try StoreFixtures.parameters())) }
        try markCreateSentWithoutAnswer(store, recipeID)
        try store.markDeleted(try XCTUnwrap(try store.recipe(localID: recipeID)))
        var bag = StoredShelfEntry(try StoreFixtures.shelfEntryInput())
        try store.addShelfEntry(&bag, bean: try XCTUnwrap(entry.bean))
        try markCreateSentWithoutAnswer(store, bag.localID)
        try store.markDeleted(bag)
        for localID in [brew.localID, recipeID, bag.localID] {
            XCTAssertEqual(try store.outboxOperations(for: localID).compactMap(\.action), [.create, .delete], "the create and the delete are both queued")
        }

        XCTAssertNil(try store.nextOutboxOperation(at: now, gate: .profileAndDeletes), "no delete overtakes its own create")

        try store.markDeleted(other)
        let next = try XCTUnwrap(try store.nextOutboxOperation(at: now, gate: .profileAndDeletes))
        XCTAssertEqual(next.localID, other.localID, "a delete of an item with nothing else queued still goes")
        XCTAssertEqual(next.action, .delete)
    }

    // MARK: - The outbox

    func testOneRefusedRequestKeepsEveryOperationAndNothingIsSentAgain() async throws {
        let server = try refusingServer()
        server.backend.seed(profile: profileValues(twoOfThree))
        let phone = try device(server: server)
        // The phone has not heard yet that an answer was turned off.
        try phoneProfile(phone.store, allThree)
        try logCoffee(phone.store)

        for _ in 0..<3 {
            let result = await phone.engine.drain()
            XCTAssertEqual(result, .idle)
        }

        XCTAssertEqual(server.log, ["POST /beans"], "one refused request, not one per drain")
        XCTAssertEqual(try queue(phone.store), ["create bean", "create shelf_entry", "create brew"])
        for operation in try phone.store.outboxOperations() {
            XCTAssertFalse(operation.parked, "nothing is parked, also not the bag and brew of the refused coffee")
            XCTAssertEqual(operation.attemptCount, 0, "the refusal is not counted")
            XCTAssertFalse(operation.sentWithoutAnswer, "the server said it did nothing")
        }
        XCTAssertEqual(phone.engine.finishedOperations, 0, "nothing counts as sent")
        XCTAssertTrue(phone.store.shared.agreements.isRefusedByServer)
        XCTAssertTrue(phone.store.shared.agreements.wantsRefusalPull)
        XCTAssertTrue(phone.store.outboxGate().holdsUploads)
        XCTAssertEqual(phone.store.sharingMode(), .localOnly)
        XCTAssertTrue(server.backend.storedBeans.isEmpty)
    }

    func testTheHeldCoffeeGoesInItsOrderOnceTheAnswersAreGivenOnThisPhone() async throws {
        let server = try refusingServer()
        server.backend.seed(profile: profileValues(twoOfThree))
        let phone = try device(server: server)
        try phoneProfile(phone.store, allThree)
        try logCoffee(phone.store)
        _ = await phone.engine.drain()
        try await pull(phone)
        XCTAssertEqual(try phone.store.profile()?.contributeRoasterTalks, false, "the pull brought the other phone's answer")
        _ = await phone.engine.drain()
        XCTAssertEqual(count("POST /beans", in: server), 1)

        try phone.store.setSharingAnswers(allThree, version: 1)
        let result = await phone.engine.drain()

        XCTAssertEqual(result, .idle)
        XCTAssertEqual(
            server.log.filter { !$0.hasPrefix("GET") },
            ["POST /beans", "PUT /profile", "POST /beans", "POST /shelf", "POST /brews"],
            "the answers first, then the coffee, its bag and its brew in their order"
        )
        XCTAssertTrue(try phone.store.outboxOperations().isEmpty)
        XCTAssertFalse(phone.store.shared.agreements.isRefusedByServer)
        XCTAssertEqual(server.backend.storedBrews.count, 1)
    }

    func testABrewRefusedAfterASecondPhoneTurnedAnAnswerOffGoesOnceTheAnswersAreOnAgain() async throws {
        let server = try refusingServer()
        server.backend.seed(profile: profileValues(allThree))
        let phone = try device(server: server)
        try phoneProfile(phone.store, allThree)
        let bag = try syncedBag(phone)
        // The second phone turns the roaster-talks answer off.
        _ = try await server.client().putProfile(profileValues(twoOfThree).input)
        let brew = try addBrew(phone.store, to: bag)

        _ = await phone.engine.drain()
        try await pull(phone)
        _ = await phone.engine.drain()
        _ = await phone.engine.drain()

        XCTAssertEqual(count("POST /brews", in: server), 1, "refused once")
        XCTAssertEqual(try queue(phone.store), ["create brew"], "the brew stays queued")
        XCTAssertEqual(try phone.store.brew(localID: brew.localID)?.syncState, .pendingCreate)
        XCTAssertNil(try phone.store.brew(localID: brew.localID)?.syncIssue)
        XCTAssertTrue(server.backend.storedBrews.isEmpty)

        // The second phone turns it on again; this phone hears it at its next pull.
        _ = try await server.client().putProfile(profileValues(allThree).input)
        try await pull(phone)
        XCTAssertFalse(phone.store.shared.agreements.isRefusedByServer)
        let result = await phone.engine.drain()

        XCTAssertEqual(result, .idle)
        XCTAssertEqual(count("POST /brews", in: server), 2)
        XCTAssertTrue(try phone.store.outboxOperations().isEmpty)
        XCTAssertEqual(try phone.store.brew(localID: brew.localID)?.syncState, .synced)
        XCTAssertEqual(server.backend.storedBrews.count, 1)
    }

    func testARefusalWithTheBuildSwitchOffHoldsTooAndADeleteStillGoes() async throws {
        let server = try refusingServer()
        server.backend.seed(profile: profileValues(.none, version: nil))
        let phone = try device(preview: false, server: server)
        try phoneProfile(phone.store, .none, version: nil)
        let bag = try syncedBag(phone)
        let values = try StoreFixtures.brewInput()
        server.backend.seed(brew: FakeSyncBackend.id(600), values)
        var old = try StoredBrew(values, serverID: FakeSyncBackend.id(600))
        try phone.store.addBrew(&old, shelfEntry: bag, syncState: .synced)
        try addBrew(phone.store, to: bag)
        try phone.store.markDeleted(old)

        _ = await phone.engine.drain()
        _ = await phone.engine.drain()

        XCTAssertEqual(server.log, ["POST /brews", "DELETE /brews/\(FakeSyncBackend.id(600))"], "taking data back is never held")
        XCTAssertEqual(try queue(phone.store), ["create brew"])
        XCTAssertNil(server.backend.storedBrews[FakeSyncBackend.id(600)])
    }

    func testAProfileWriteAnsweredWithTheRefusalBacksOffInsteadOfRepeating() async throws {
        let server = try FakeSyncServer()
        let body = refusalBody
        server.backend.setOverride { request in
            request.method == "PUT" ? StubResponse(status: 403, body: body) : nil
        }
        let phone = try device(server: server)
        try phone.store.setProfile(profileValues(allThree))

        let result = await phone.engine.drain()

        guard case .waiting = result else {
            return XCTFail("the write backs off: \(result)")
        }
        XCTAssertEqual(count("PUT /profile", in: server), 1)
        let write = try XCTUnwrap(try phone.store.outboxOperations().first)
        XCTAssertFalse(write.parked)
    }

    func testARefusalAsksForAPullAtTheNextIdleSlot() async throws {
        let server = try refusingServer()
        server.backend.seed(profile: profileValues(allThree))
        server.backend.seed(bean: try StoreFixtures.bean())
        server.backend.seed(shelfEntry: StoreFixtures.shelfEntryID, try StoreFixtures.shelfEntryInput())
        let client = server.client()
        let root = FileManager.default.temporaryDirectory.appending(path: "ConsentRefusalTests-\(UUID().uuidString)")
        folders.append(root)
        let host = SyncHost(
            makeStore: { _ in
                let store = try AccountStore.inMemory(previewSwitch: LawyerPreviewConsent(isOn: true))
                try store.writeAndSave {
                    let profile = StoredProfile(localeID: VocabularyLanguage.fallback.rawValue, contributeToAggregates: true)
                    profile.contributeShelfStatistics = true
                    profile.contributeRoasterTalks = true
                    profile.agreementsVersion = 1
                    profile.syncState = .synced
                    store.context.insert(profile)
                }
                _ = try StoreFixtures.syncedShelfEntry(in: store)
                return store
            },
            makeEngine: { _, store in SyncEngine(store: store, client: client) },
            makePuller: { _, store in Puller(store: store, client: client) },
            drainPullInterval: 0,
            labelPhotos: LabelPhotoFolders(root: root),
            brewPhotos: nil
        )
        defer { host.switchTo(nil) }
        host.switchTo(AccountID(subject: AuthFixtures.subject))
        try await waitUntil { host.lastPull != nil }

        // After the sign-in's pull a second phone turns an answer off; a brew logged then is refused, and the profile is
        // read again by itself.
        _ = try await server.client().putProfile(profileValues(twoOfThree).input)
        let store = try XCTUnwrap(host.store)
        let bag = try XCTUnwrap(try store.shelfEntry(serverID: StoreFixtures.shelfEntryID))
        try addBrew(store, to: bag)
        // Until the pull's merge is saved, not only until its request was seen.
        try await waitUntil { (try? store.profile()?.contributeRoasterTalks) == false }

        let log = server.log
        XCTAssertLessThan(try XCTUnwrap(log.firstIndex(of: "POST /brews")), try XCTUnwrap(log.lastIndex(of: "GET /profile")))
        XCTAssertEqual(count("POST /brews", in: server), 1)
        XCTAssertEqual(count("GET /profile", in: server), 2, "the sign-in's pull and the one the refusal asked for")
        XCTAssertTrue(host.holdsUploads)
    }

    private func waitUntil(_ condition: @escaping () -> Bool, file: StaticString = #filePath, line: UInt = #line) async throws {
        let deadline = Date().addingTimeInterval(10)
        while !condition() {
            guard Date() < deadline else {
                XCTFail("timed out", file: file, line: line)
                return
            }
            try await Task.sleep(for: .milliseconds(10))
        }
    }

    // MARK: - The direct writes

    private func postedBeans(_ server: FakeSyncServer) -> Int {
        count("POST /beans", in: server)
    }

    /// A phone that still believes all three answers are on, against a server whose profile has two.
    private func staleStore(_ server: FakeSyncServer) throws -> AccountStore {
        server.backend.seed(profile: profileValues(twoOfThree))
        let store = try AccountStore.inMemory(previewSwitch: on)
        try phoneProfile(store, allThree)
        XCTAssertEqual(store.sharingMode(), .community)
        return store
    }

    func testTheEntryFormKeepsARefusedBeanOnThePhone() async throws {
        let server = try refusingServer()
        let store = try staleStore(server)
        let model = BeanEntryModel(barcode: nil, client: server.client(), offlineStore: store)
        model.picks.process = try StoreFixtures.first(Vocabulary.Process.self)

        await model.save()

        guard case .savedOffline = model.state else {
            return XCTFail("the bean is saved on the phone: \(model.state)")
        }
        XCTAssertEqual(postedBeans(server), 1)
        XCTAssertEqual(try queue(store), ["create bean"], "the create waits in the outbox")
        XCTAssertEqual(store.sharingMode(), .localOnly, "the next one is not sent")
    }

    func testAConfirmedScanKeepsARefusedBarcodeForLater() async throws {
        let server = try refusingServer()
        let store = try staleStore(server)
        let digits = "4006381333931"
        server.backend.seed(openFoodFacts: API.OpenFoodFactsProduct(name: "Made Up Coffee", brand: "Made Up Roastery"), barcode: digits)
        let model = LookupModel(
            barcode: try XCTUnwrap(CanonicalBarcode(digits)),
            client: server.client(),
            isLocalOnly: { store.sharingMode().isLocalOnly },
            onConsentRefused: { store.noteConsentRefusal() }
        )

        await model.lookUp()
        await model.confirm()

        XCTAssertEqual(model.state, .keptForLater, "the bag can go on the shelf with the barcode kept for later")
        XCTAssertEqual(postedBeans(server), 1)
        XCTAssertTrue(store.shared.agreements.isRefusedByServer)
    }

    func testAPickedCatalogueCoffeeIsKeptOnThePhoneWhenRefused() async throws {
        let server = try refusingServer()
        let store = try staleStore(server)
        let bag = ShelfEntryEditorModel(mode: .addConfirming, store: store)
        let coffee = API.CatalogueCoffeeDetail(
            catalogueCoffeeId: FakeSyncBackend.id(801),
            name: "Made Up Lot",
            available: true,
            vocabularyVersion: Vocabulary.version,
            prefillAttributes: API.BeanAttributes(),
            coffeedbUrl: "https://coffeedb.pro/coffees/00000000-0000-4000-8000-000000000801"
        )
        let model = CatalogueCoffeeConfirmModel(coffee: coffee, bag: bag, client: server.client())

        let localID = await model.save()

        XCTAssertNotNil(localID, "the bag is written")
        XCTAssertEqual(postedBeans(server), 1)
        XCTAssertEqual(try store.outboxOperations().filter { $0.resourceRaw == OutboxResource.bean.rawValue }.count, 1, "the bean's create waits")
        XCTAssertTrue(store.shared.agreements.isRefusedByServer)
    }

    // MARK: - The label photo

    func testARefusedLabelPhotoStart() {
        XCTAssertEqual(LabelPhotoUploader.outcomeOfStart(APIError.consentRequired), .consentRequired)
        XCTAssertEqual(LabelPhotoUploader.outcomeOfStart(APIError.entitlementRequired), .failed, "as before")
    }

    // MARK: - Community reads

    func testARefusedCommunityReadShowsTheLocalOnlyNoteNeverTheOffer() {
        XCTAssertEqual(CommunityState.state(from: APIError.consentRequired), .localOnly)
        XCTAssertEqual(CommunityState.state(from: APIError.entitlementRequired), .locked, "as before")
        XCTAssertEqual(BeanPageState.state(from: APIError.consentRequired), .localOnly)
        XCTAssertEqual(BeanPageState.state(from: APIError.entitlementRequired), .locked)
        XCTAssertEqual(TopRecipesRead.state(from: APIError.consentRequired), .localOnly)
        XCTAssertEqual(TopRecipesRead.state(from: APIError.entitlementRequired), .locked)
        XCTAssertEqual(ExploreRankingsModel.state(for: APIError.consentRequired), .localOnly)
        XCTAssertEqual(ExploreRankingsModel.state(for: APIError.entitlementRequired), .locked)
    }

    func testRefusedCommunityReadsFromTheServer() async throws {
        let server = try refusingServer()
        server.backend.seed(profile: profileValues(twoOfThree))
        let client = server.client()
        let beanID = FakeSyncBackend.id(900)
        let subscribed = Entitlement(state: .subscribed)

        let loader = CommunityLoader(reader: client)
        let shown = await loader.state(forBean: beanID, entitlement: subscribed)
        XCTAssertEqual(shown, .localOnly)

        let page = ExploreBeanModel(beanID: beanID, reader: client, names: ExploreNames())
        await page.load(entitlement: subscribed)
        XCTAssertEqual(page.state, .localOnly)

        let rankings = ExploreRankingsModel(reader: client, names: ExploreNames())
        await rankings.load(entitlement: subscribed)
        XCTAssertEqual(rankings.state, .localOnly)

        let bags = ShelfCommunityModel()
        bags.setPaid(true)
        await bags.load(beanIDs: [beanID], reader: client)
        XCTAssertTrue(bags.isRefusedForConsent)
        XCTAssertFalse(bags.showsRow(hasRatedBag: true), "no row of tags, as in local-only mode")
        XCTAssertTrue(bags.tags.isEmpty)
    }
}
