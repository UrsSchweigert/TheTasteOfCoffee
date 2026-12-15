import SwiftData
import XCTest
@testable import Cupmark

/// Ratings keep their own scale in the store and the outbox (M2-T137, ADR 0057): the generated
/// scale of every published version, the one conversion against the contract's cases, the
/// check that a rating is on the scale of the version it is stored and sent with, the writes
/// that may raise a brew's version, the pull, and pending writes made before an update (also
/// offline, across a restart, and from every earlier store schema).
///
/// The versions are named, not derived: the contract's cases name them too. v5 rates 1 to 10,
/// v6 1 to 5 (the first change of scale). The app bundled v5 until M2-T140 and bundles v6 since;
/// tests that act as a build bundling one or the other inject it (`appVersion`).
@MainActor
final class RatingScaleTests: XCTestCase {
    /// The last version on the 1 to 10 scale.
    private let tenPointVersion = 5
    /// The first version on the 1 to 5 scale (beans).
    private let beanVersion = 6

    private var folders: [URL] = []

    override func tearDownWithError() throws {
        for folder in folders {
            try? FileManager.default.removeItem(at: folder)
        }
        folders = []
        try super.tearDownWithError()
    }

    // MARK: - Fixtures

    private var repositoryRoot: URL {
        URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
    }

    private struct ConversionCase: Decodable {
        let fromVersion: Int
        let toVersion: Int
        let score: Double
        let converted: Double

        enum CodingKeys: String, CodingKey {
            case fromVersion = "from_version"
            case toVersion = "to_version"
            case score
            case converted
        }
    }

    private struct CriteriaFile: Decodable {
        struct Scale: Decodable {
            let minimum: Double
            let maximum: Double
            let multipleOf: Double
        }

        let version: Int
        let status: String
        let scale: Scale
    }

    /// Every criterion of the bundled vocabulary with `value`.
    private func scoreIDs(_ value: Double) -> [String: Double] {
        var scores: [String: Double] = [:]
        for criterion in Vocabulary.Criterion.allCases {
            scores[criterion.rawValue] = value
        }
        return scores
    }

    private func ratingValues(_ value: Double) -> RatingValues {
        RatingValues(scores: scoreIDs(value), buyAgain: true)
    }

    private func apiRating(_ value: Double) throws -> API.Rating {
        let scores = try JSONDecoder().decode(API.Scores.self, from: JSONEncoder().encode(scoreIDs(value)))
        return API.Rating(scores: scores, intensities: nil, flavourNotes: nil, buyAgain: true)
    }

    private func id(_ n: Int) -> String {
        FakeSyncBackend.id(n)
    }

    private func serverBean(_ beanID: String) -> API.Bean {
        API.Bean(
            beanId: beanID,
            vocabularyVersion: tenPointVersion,
            verified: true,
            barcode: nil,
            openFoodFactsMatch: false,
            openFoodFacts: nil,
            pickedAttributes: API.BeanAttributes(),
            operatorAttributes: API.BeanAttributes()
        )
    }

    /// A bean and a shelf entry on the server, and the same, synced, on the device.
    private func syncedShelfEntry(_ store: AccountStore, _ server: FakeSyncServer, beanID: Int = 901, entryID: Int = 902) throws -> StoredShelfEntry {
        let bean = serverBean(id(beanID))
        var values = try StoreFixtures.shelfEntryInput()
        values.beanId = id(beanID)
        server.backend.seed(bean: bean)
        server.backend.seed(shelfEntry: id(entryID), values)
        var local = StoredBean(bean)
        try store.addBean(&local, syncState: .synced)
        var entry = StoredShelfEntry(values, serverID: id(entryID))
        try store.addShelfEntry(&entry, bean: local, syncState: .synced)
        return entry
    }

    /// The values of a brew on `entry` with vocabulary `version`, `minute` minutes after a fixed moment.
    private func brewValues(on entry: StoredShelfEntry, version: Int, rating: API.Rating?, minute: Int = 0) throws -> API.BrewInput {
        var values = try StoreFixtures.brewInput(rated: false)
        values.shelfEntryId = try XCTUnwrap(entry.serverID)
        values.vocabularyVersion = version
        values.rating = rating
        let base = values.brewedAt.millisecondsSince1970
        values.brewedAt = try XCTUnwrap(API.Timestamp(millisecondsSince1970: base + Int64(minute) * 60_000))
        return values
    }

    /// A brew on the server, and the same, synced, on the device.
    private func syncedBrew(
        _ store: AccountStore,
        _ server: FakeSyncServer,
        on entry: StoredShelfEntry,
        brewID: Int,
        version: Int,
        rating: API.Rating?,
        minute: Int
    ) throws -> StoredBrew {
        let values = try brewValues(on: entry, version: version, rating: rating, minute: minute)
        server.backend.seed(brew: id(brewID), values)
        var brew = try StoredBrew(values, serverID: id(brewID))
        try store.addBrew(&brew, shelfEntry: entry, syncState: .synced)
        return brew
    }

    private func engine(_ store: AccountStore, _ server: FakeSyncServer, clock: TestClock) -> SyncEngine {
        SyncEngine(
            store: store,
            client: server.client(tokens: FakeTokenProvider()),
            now: { clock.now },
            jitter: { 1 },
            sleep: { _ in },
            isCurrentAccount: { true }
        )
    }

    private func queue(_ store: AccountStore) throws -> [String] {
        try store.outboxOperations().map { operation in "\(operation.actionRaw) \(operation.resourceRaw)" }
    }

    /// The bodies of the brew writes the server got, as `METHOD path` with the body.
    private func brewBodies(_ server: FakeSyncServer) throws -> [(request: String, body: API.BrewInput)] {
        try server.requests
            .filter { request in (request.method == "POST" || request.method == "PUT") && request.path.hasPrefix("/brews") }
            .map { request in
                ("\(request.method) \(request.path)", try JSONDecoder().decode(API.BrewInput.self, from: XCTUnwrap(request.body)))
            }
    }

    // MARK: - The scales

    func testTheGeneratedScalesAreThoseOfEveryPublishedVersionInContracts() throws {
        let vocabulary = repositoryRoot.appending(path: "contracts/vocabulary", directoryHint: .isDirectory)
        let folders = try FileManager.default.contentsOfDirectory(atPath: vocabulary.path(percentEncoded: false))
        var published: [Int: VocabularyRange] = [:]
        for folder in folders where folder.hasPrefix("v") && Int(folder.dropFirst()) != nil {
            let url = vocabulary.appending(path: "\(folder)/criteria.json")
            let file = try JSONDecoder().decode(CriteriaFile.self, from: Data(contentsOf: url))
            if file.status == "published" {
                published[file.version] = VocabularyRange(minimum: file.scale.minimum, maximum: file.scale.maximum, multipleOf: file.scale.multipleOf)
            }
        }
        XCTAssertFalse(published.isEmpty)
        XCTAssertEqual(Vocabulary.scoreScales, published, "every published version, also those the app does not bundle")
        XCTAssertNotNil(RatingScale.of(version: beanVersion), "v6, the bundled version since M2-T140")
        XCTAssertEqual(RatingScale.of(version: Vocabulary.version), Vocabulary.Ranges.scale, "the bundled version's own scale")
        XCTAssertNil(RatingScale.of(version: (Vocabulary.scoreScales.keys.max() ?? 0) + 1), "a version published after this build is unknown")
        XCTAssertNil(RatingScale.of(version: 0))
        XCTAssertTrue(RatingScale.sameScale(1, tenPointVersion))
        XCTAssertFalse(RatingScale.sameScale(tenPointVersion, beanVersion))
        XCTAssertFalse(RatingScale.sameScale(beanVersion, 99), "an unknown scale is never the same")
    }

    // MARK: - The conversion

    func testEveryCaseOfTheContractFileConverts() throws {
        let url = repositoryRoot.appending(path: "contracts/conversion/score_cases.json")
        let cases = try JSONDecoder().decode([ConversionCase].self, from: Data(contentsOf: url))
        XCTAssertGreaterThanOrEqual(cases.count, 10)
        for item in cases {
            XCTAssertEqual(
                RatingScale.convert(item.score, from: item.fromVersion, to: item.toVersion),
                item.converted,
                "\(item.score) of v\(item.fromVersion) on v\(item.toVersion)"
            )
        }
        // The cases the task names are in the file. They convert onto the latest published version (v7 since M9-T2, which has the v6 scale); the app bundles v6.
        let fromTenPoints = Set(cases.filter { item in item.fromVersion == tenPointVersion && item.toVersion == 7 }.map(\.score))
        XCTAssertTrue(fromTenPoints.isSuperset(of: [1, 1.5, 2, 2.5, 7.5, 8, 10]))
    }

    func testTheConversionNeverGoesBackNeverGuessesAndNeverRounds() {
        XCTAssertNil(RatingScale.convert(4, from: beanVersion, to: tenPointVersion), "nothing converts back")
        XCTAssertNil(RatingScale.convert(8, from: tenPointVersion, to: 99), "an unknown scale is not guessed")
        XCTAssertNil(RatingScale.convert(8, from: 99, to: 99))
        XCTAssertNil(RatingScale.convert(.nan, from: tenPointVersion, to: beanVersion))
        XCTAssertNil(RatingScale.convert(.infinity, from: tenPointVersion, to: beanVersion))
        XCTAssertEqual(RatingScale.convert(7, from: 1, to: tenPointVersion), 7, "the same scale leaves a score as it is")
        XCTAssertEqual(RatingScale.convert(6.5, from: tenPointVersion, to: beanVersion), 3.25, "not rounded to a half step")
    }

    func testAConvertedRatingIsACopyAndNothingStoredChanges() throws {
        let store = try AccountStore.inMemory()
        let server = try FakeSyncServer()
        let entry = try syncedShelfEntry(store, server)
        let brew = try syncedBrew(store, server, on: entry, brewID: 1, version: tenPointVersion, rating: try StoreFixtures.rating(), minute: 0)
        let storedBytes = brew.ratingData
        let stored = try XCTUnwrap(brew.rating)

        let converted = try XCTUnwrap(stored.converted(from: brew.vocabularyVersion, to: beanVersion))

        for (id, score) in stored.scores {
            XCTAssertEqual(converted.scores[id], RatingScale.convert(score, from: tenPointVersion, to: beanVersion), id)
        }
        XCTAssertEqual(converted.intensities, stored.intensities, "only scores have a scale")
        XCTAssertEqual(converted.flavourNotes, stored.flavourNotes)
        XCTAssertEqual(converted.buyAgain, stored.buyAgain)
        XCTAssertEqual(brew.ratingData, storedBytes, "the stored rating is not rewritten")
        XCTAssertEqual(brew.vocabularyVersion, tenPointVersion)
        XCTAssertFalse(store.context.hasChanges, "nothing to save")
        XCTAssertTrue(try store.outboxOperations().isEmpty, "nothing to send")
        XCTAssertNil(stored.converted(from: beanVersion, to: tenPointVersion))
    }

    // MARK: - Validation against the version sent with

    func testAScoreIsCheckedAgainstTheScaleOfItsVersion() throws {
        XCTAssertNoThrow(try RatingScale.validate(scoreIDs(8), version: tenPointVersion))
        XCTAssertNoThrow(try RatingScale.validate(scoreIDs(4.5), version: beanVersion))
        XCTAssertNoThrow(try RatingScale.validate(scoreIDs(1), version: beanVersion))
        XCTAssertThrowsError(try RatingScale.validate(["aroma": 8], version: beanVersion)) { error in
            XCTAssertEqual(error as? LocalStoreError, .scoreOffScale(id: "aroma", version: beanVersion))
        }
        XCTAssertThrowsError(try RatingScale.validate(scoreIDs(4.25), version: beanVersion), "off the half steps")
        XCTAssertThrowsError(try RatingScale.validate(scoreIDs(0.5), version: tenPointVersion))
        XCTAssertThrowsError(try RatingScale.validate(scoreIDs(4), version: 99)) { error in
            XCTAssertEqual(error as? LocalStoreError, .unknownScoreScale(version: 99))
        }
        XCTAssertThrowsError(try ratingValues(8).apiRating(vocabularyVersion: beanVersion))
        XCTAssertNoThrow(try ratingValues(8).apiRating(vocabularyVersion: beanVersion, checksScale: false), "only the pull's comparison skips it")
    }

    func testAV6RatingWithAScoreOf8NeverReachesTheOutbox() throws {
        let store = try AccountStore.inMemory()
        let server = try FakeSyncServer()
        let entry = try syncedShelfEntry(store, server)
        // Scores only the 1 to 10 scale has, so moving the brew to v6 as it is puts it off its scale.
        let rated = try syncedBrew(store, server, on: entry, brewID: 1, version: tenPointVersion, rating: try apiRating(8), minute: 0)
        let ratedBytes = rated.ratingData

        // The rating write of a build that bundles v6, with a score on the old scale.
        XCTAssertThrowsError(try store.rateBrew(rated, rating: ratingValues(8), appVersion: beanVersion)) { error in
            XCTAssertEqual(error as? LocalStoreError, .scoreOffScale(id: Vocabulary.Criterion.allCases.map(\.rawValue).sorted().first ?? "", version: beanVersion))
        }
        XCTAssertEqual(rated.ratingData, ratedBytes)
        XCTAssertEqual(rated.vocabularyVersion, tenPointVersion)
        XCTAssertEqual(rated.syncState, .synced)

        // A new brew made with v6 and a score of 8.
        var made = try StoredBrew(try brewValues(on: entry, version: beanVersion, rating: try apiRating(8), minute: 5))
        let madeID = made.localID
        XCTAssertThrowsError(try store.addBrew(&made, shelfEntry: entry))
        XCTAssertNil(try store.brew(localID: madeID), "the create is undone")

        // A brew changed to v6 and queued as an edit.
        XCTAssertThrowsError(try store.update(rated) { brew in brew.vocabularyVersion = beanVersion })
        XCTAssertEqual(rated.vocabularyVersion, tenPointVersion, "the edit is undone")
        let ratedID = rated.localID
        let stored = try ModelContext(store.container).fetch(FetchDescriptor<StoredBrew>(predicate: #Predicate<StoredBrew> { brew in brew.localID == ratedID }))
        XCTAssertEqual(stored.map(\.vocabularyVersion), [tenPointVersion], "the edit is undone on disk")
        XCTAssertEqual(rated.syncState, .synced)

        XCTAssertTrue(try queue(store).isEmpty)
        XCTAssertFalse(store.context.hasChanges)
    }

    func testARatingOffItsScaleThatIsQueuedAnywayIsParkedAndNeverSent() async throws {
        let store = try AccountStore.inMemory()
        let server = try FakeSyncServer()
        let entry = try syncedShelfEntry(store, server)
        let brew = try syncedBrew(store, server, on: entry, brewID: 1, version: tenPointVersion, rating: try apiRating(8), minute: 0)
        // Past every write's check (no write does this): v6 with a score of 8, and an update.
        try store.writeAndSave {
            let same = try store.sameItem(brew)
            same.vocabularyVersion = beanVersion
            same.syncState = .pendingUpdate
            _ = try store.enqueue(.update, .brew, localID: same.localID)
        }
        XCTAssertThrowsError(try brew.apiInput())

        let result = await engine(store, server, clock: TestClock()).drain()

        XCTAssertEqual(result, .idle)
        XCTAssertTrue(try brewBodies(server).isEmpty, "never sent")
        let operation = try XCTUnwrap(try store.outboxOperations().first)
        XCTAssertTrue(operation.parked)
        XCTAssertEqual(operation.parkReason, .notSendable)
    }

    // MARK: - The writes that raise a brew's version

    func testARatingOnTheNewScaleMovesTheBrewToTheNewVersionAndIsSentWithIt() async throws {
        let store = try AccountStore.inMemory()
        let server = try FakeSyncServer()
        let entry = try syncedShelfEntry(store, server)
        let brew = try syncedBrew(store, server, on: entry, brewID: 1, version: tenPointVersion, rating: try StoreFixtures.rating(), minute: 0)

        try store.rateBrew(brew, rating: ratingValues(4), appVersion: beanVersion)

        XCTAssertEqual(brew.vocabularyVersion, beanVersion, "the write replaces the whole rating with scores on the new scale")
        XCTAssertEqual(brew.rating, ratingValues(4), "stored as given, not converted")
        XCTAssertEqual(try queue(store), ["update brew"])
        let result = await engine(store, server, clock: TestClock()).drain()
        XCTAssertEqual(result, .idle)
        let sent = try XCTUnwrap(try brewBodies(server).last)
        XCTAssertEqual(sent.request, "PUT /brews/\(id(1))")
        XCTAssertEqual(sent.body.vocabularyVersion, beanVersion)
        XCTAssertEqual(sent.body.rating.map { rating in RatingValues(rating) }?.scores, scoreIDs(4))
    }

    func testRatingABrewOfANewerVersionThanTheAppIsRefused() throws {
        let store = try AccountStore.inMemory()
        let server = try FakeSyncServer()
        let entry = try syncedShelfEntry(store, server)
        let brew = try syncedBrew(store, server, on: entry, brewID: 1, version: beanVersion, rating: try apiRating(4), minute: 0)
        let bytes = brew.ratingData

        XCTAssertThrowsError(try store.rateBrew(brew, rating: ratingValues(8), appVersion: tenPointVersion)) { error in
            XCTAssertEqual(error as? LocalStoreError, .newerVocabulary(version: beanVersion))
        }
        XCTAssertThrowsError(try store.rateBrew(brew, rating: ratingValues(4.5), appVersion: tenPointVersion), "a value on both scales too")
        XCTAssertEqual(brew.ratingData, bytes)
        XCTAssertEqual(brew.vocabularyVersion, beanVersion)
        XCTAssertTrue(try queue(store).isEmpty)
    }

    private var grinderWithScale: Vocabulary.Grinder {
        get throws {
            try XCTUnwrap(Vocabulary.Grinder.allCases.first { grinder in grinder.scale != nil })
        }
    }

    /// A rated brew of vocabulary `version` (1 or 2, before the grinder fields).
    private func ratedOldBrew(version: Int) throws -> StoredBrew {
        let brew = StoredBrew(vocabularyVersion: version, brewedAtMilliseconds: 1_000, methodID: try StoreFixtures.first(Vocabulary.Method.self).rawValue)
        brew.doseDg = 180
        try brew.setRating(RatingValues(try StoreFixtures.rating()))
        return brew
    }

    func testAnEditGainingAV3OnlyFieldNeverMovesARatedV1OrV2BrewToAnotherScale() throws {
        for version in [1, 2] {
            let brew = try ratedOldBrew(version: version)
            let before = try brew.apiParameters()
            let bytes = brew.ratingData
            var edit = before
            edit.grinder = try grinderWithScale
            edit.grindSetting = try grinderWithScale.scale?.middle

            XCTAssertThrowsError(try brew.setEditedParameters(edit, appVersion: beanVersion), "v\(version)") { error in
                XCTAssertEqual(error as? LocalStoreError, .ratingScaleWouldChange(from: version, to: beanVersion))
            }
            XCTAssertEqual(brew.vocabularyVersion, version, "nothing changed")
            XCTAssertEqual(try brew.apiParameters(), before)
            XCTAssertEqual(brew.ratingData, bytes)

            // On a build whose scale is the brew's (v5), the edit moves it as before.
            try brew.setEditedParameters(edit, appVersion: tenPointVersion)
            XCTAssertEqual(brew.vocabularyVersion, tenPointVersion, "v\(version)")
            XCTAssertEqual(brew.ratingData, bytes, "the rating is untouched")
            XCTAssertNoThrow(try brew.checkRatingScale())
        }
    }

    func testAnEditOfAnUnratedOldBrewOrOfABrewThatKeepsItsVersionIsNotRefused() throws {
        let unrated = StoredBrew(vocabularyVersion: 1, brewedAtMilliseconds: 1_000, methodID: try StoreFixtures.first(Vocabulary.Method.self).rawValue)
        var edit = try unrated.apiParameters()
        edit.grinder = try grinderWithScale
        try unrated.setEditedParameters(edit, appVersion: beanVersion)
        XCTAssertEqual(unrated.vocabularyVersion, beanVersion, "no rating to read on the wrong scale")

        // A rated brew whose edit needs no newer version keeps its version and its rating.
        let rated = try ratedOldBrew(version: 1)
        var dose = try rated.apiParameters()
        dose.doseDg = 200
        try rated.setEditedParameters(dose, appVersion: beanVersion)
        XCTAssertEqual(rated.vocabularyVersion, 1)
        XCTAssertEqual(rated.doseDg, 200)

        let v3 = StoredBrew(vocabularyVersion: 3, brewedAtMilliseconds: 1_000, methodID: try StoreFixtures.first(Vocabulary.Method.self).rawValue)
        try v3.setRating(RatingValues(try StoreFixtures.rating()))
        var grinder = try v3.apiParameters()
        grinder.grinder = try grinderWithScale
        try v3.setEditedParameters(grinder, appVersion: beanVersion)
        XCTAssertEqual(v3.vocabularyVersion, 3, "a v3 brew already has the grinder fields")
        XCTAssertNoThrow(try v3.checkRatingScale())
    }

    // MARK: - Pending writes made before an update

    /// A pending create and a pending update of v5 ratings, queued and not sent while offline,
    /// then the app ends and comes back as a build that bundles v6 (injected): both go out with
    /// `vocabulary_version` 5 and their values unchanged; only the rating made after the update
    /// goes with 6.
    func testPendingV5RatingsQueuedBeforeAnUpdateAreSentWithVersion5AndTheirValues() async throws {
        let folder = FileManager.default.temporaryDirectory.appending(path: "RatingScaleTests-\(UUID().uuidString)", directoryHint: .isDirectory)
        folders.append(folder)
        let account = StoreAccountID(stableID: "rating-scale-account")
        let server = try FakeSyncServer()
        let clock = TestClock()
        let created: UUID
        let updated: UUID
        let later: UUID
        let createdRating = RatingValues(try StoreFixtures.rating())
        let updatedRating = ratingValues(7.5)

        do {
            let store = try AccountStore.open(for: account, in: folder)
            let entry = try syncedShelfEntry(store, server)
            var new = try StoredBrew(try brewValues(on: entry, version: tenPointVersion, rating: try StoreFixtures.rating(), minute: 1))
            try store.addBrew(&new, shelfEntry: entry)
            let edited = try syncedBrew(store, server, on: entry, brewID: 1, version: tenPointVersion, rating: try apiRating(6), minute: 2)
            try store.rateBrew(edited, rating: updatedRating, appVersion: tenPointVersion)
            let other = try syncedBrew(store, server, on: entry, brewID: 2, version: tenPointVersion, rating: nil, minute: 3)
            created = new.localID
            updated = edited.localID
            later = other.localID
            XCTAssertEqual(try queue(store), ["create brew", "update brew"])

            // Offline: nothing gets through, everything stays queued.
            server.backend.setOverride { _ in throw URLError(.notConnectedToInternet) }
            let offline = await engine(store, server, clock: clock).drain()
            guard case .waiting = offline else {
                return XCTFail("offline: \(offline)")
            }
            XCTAssertEqual(try queue(store), ["create brew", "update brew"])
        }

        // The app ends and starts again as a build that bundles v6.
        server.backend.setOverride(nil)
        clock.advance(86_400)
        let store = try AccountStore.open(for: account, in: folder)
        XCTAssertEqual(try queue(store), ["create brew", "update brew"])
        XCTAssertEqual(try store.brew(localID: created)?.rating, createdRating)
        XCTAssertEqual(try store.brew(localID: updated)?.rating, updatedRating)
        let other = try XCTUnwrap(try store.brew(localID: later))
        try store.rateBrew(other, rating: ratingValues(4), appVersion: beanVersion)

        let result = await engine(store, server, clock: clock).drain()

        XCTAssertEqual(result, .idle)
        XCTAssertTrue(try store.outboxOperations().isEmpty)
        let sent = try brewBodies(server)
        let post = try XCTUnwrap(sent.last { item in item.request == "POST /brews" })
        XCTAssertEqual(post.body.vocabularyVersion, tenPointVersion)
        XCTAssertEqual(post.body.rating.map { rating in RatingValues(rating) }, createdRating)
        let put = try XCTUnwrap(sent.last { item in item.request == "PUT /brews/\(id(1))" })
        XCTAssertEqual(put.body.vocabularyVersion, tenPointVersion)
        XCTAssertEqual(put.body.rating.map { rating in RatingValues(rating) }, updatedRating)
        let after = try XCTUnwrap(sent.last { item in item.request == "PUT /brews/\(id(2))" })
        XCTAssertEqual(after.body.vocabularyVersion, beanVersion)
        XCTAssertEqual(after.body.rating.map { rating in RatingValues(rating) }?.scores, scoreIDs(4))
        // Every attempt, offline ones included, carried the stored version.
        for item in sent where item.request != "PUT /brews/\(id(2))" {
            XCTAssertEqual(item.body.vocabularyVersion, tenPointVersion, item.request)
        }
        // And the device still has them as they were made.
        XCTAssertEqual(try store.brew(localID: created)?.rating, createdRating)
        XCTAssertEqual(try store.brew(localID: created)?.vocabularyVersion, tenPointVersion)
        XCTAssertEqual(try store.brew(localID: updated)?.rating, updatedRating)
        XCTAssertEqual(try store.brew(localID: updated)?.vocabularyVersion, tenPointVersion)
    }

    // MARK: - The pull

    func testPulledRatingsAreStoredAsReceivedAndANewerBrewStaysReadOnly() async throws {
        let store = try AccountStore.inMemory()
        let server = try FakeSyncServer()
        let entry = try syncedShelfEntry(store, server)
        let unknownVersion = (Vocabulary.scoreScales.keys.max() ?? 0) + 1
        let tenPoint = try brewValues(on: entry, version: tenPointVersion, rating: try apiRating(8), minute: 1)
        let beans = try brewValues(on: entry, version: beanVersion, rating: try apiRating(4.5), minute: 2)
        let unknown = try brewValues(on: entry, version: unknownVersion, rating: try apiRating(42), minute: 3)
        server.backend.seed(brew: id(1), tenPoint)
        server.backend.seed(brew: id(2), beans)
        server.backend.seed(brew: id(3), unknown)

        let first = await Puller(store: store, client: server.client()).pull()
        guard case .completed(let report) = first else {
            return XCTFail("pull: \(first)")
        }
        XCTAssertEqual(report.inserted, 3)

        for (brewID, values) in [(1, tenPoint), (2, beans), (3, unknown)] {
            let brew = try XCTUnwrap(try store.brew(serverID: id(brewID)))
            XCTAssertEqual(brew.vocabularyVersion, values.vocabularyVersion, "brew \(brewID)")
            XCTAssertEqual(brew.rating, values.rating.map { rating in RatingValues(rating) }, "brew \(brewID): stored as received")
            XCTAssertEqual(brew.syncState, .synced)
            XCTAssertEqual(
                RatingFormModel(brew: brew.localID, store: store).isReadOnly,
                values.vocabularyVersion > Vocabulary.version,
                "brew \(brewID): read-only only when newer than the bundled version"
            )
        }
        XCTAssertTrue(try store.outboxOperations().isEmpty)

        // Pulled again, nothing is taken again: not even the brew whose scale this build does not know.
        let second = await Puller(store: store, client: server.client()).pull()
        guard case .completed(let again) = second else {
            return XCTFail("pull: \(second)")
        }
        XCTAssertEqual(again.updated, 0)
        XCTAssertEqual(again.inserted, 0)

        // The brew of the unknown version cannot be rated or sent from here.
        let newer = try XCTUnwrap(try store.brew(serverID: id(3)))
        XCTAssertThrowsError(try store.rateBrew(newer, rating: ratingValues(4)))
        XCTAssertThrowsError(try newer.apiInput())
        XCTAssertTrue(try store.outboxOperations().isEmpty)
    }

    // MARK: - Every earlier store schema

    /// What every old store gets: a synced bean and shelf entry, a rated brew waiting for its
    /// create and a rated, synced brew waiting for its update, both of vocabulary `version`.
    private struct OldStoreSeed {
        let beanServerID: String
        let entryServerID: String
        let createdID = UUID()
        let updatedID = UUID()
        let updatedServerID: String
        let version: Int
        let methodID: String
        let purchaseDate: API.CalendarDate
        let createdRating: Data
        let updatedRating: Data
    }

    private func writeOldStore(_ schema: Schema, account: AccountID, folder: URL, write: (ModelContext) throws -> Void) throws {
        let configuration = ModelConfiguration(
            try StoreLocation.fileStem(for: account),
            schema: schema,
            url: try StoreLocation.fileURL(for: account, in: folder),
            allowsSave: true,
            cloudKitDatabase: .none
        )
        let container = try ModelContainer(for: schema, configurations: configuration)
        let context = ModelContext(container)
        context.autosaveEnabled = false
        try write(context)
        try context.save()
    }

    private func outbox(_ context: ModelContext, _ seed: OldStoreSeed) {
        context.insert(CupmarkSchemaV1.OutboxOperation(sequence: 1, resourceRaw: "brew", actionRaw: "create", localID: seed.createdID))
        context.insert(CupmarkSchemaV1.OutboxOperation(sequence: 2, resourceRaw: "brew", actionRaw: "update", localID: seed.updatedID))
    }

    private func seedOldStore(schemaVersion: Int, _ seed: OldStoreSeed, account: AccountID, folder: URL) throws {
        let created = SyncState.pendingCreate.rawValue
        let updated = SyncState.pendingUpdate.rawValue
        let synced = SyncState.synced.rawValue
        switch schemaVersion {
        case 1, 2:
            let schema = schemaVersion == 1 ? Schema(versionedSchema: CupmarkSchemaV1.self) : Schema(versionedSchema: CupmarkSchemaV2.self)
            try writeOldStore(schema, account: account, folder: folder) { context in
                let bean = CupmarkSchemaV1.StoredBean(serverID: seed.beanServerID, vocabularyVersion: seed.version)
                bean.syncStateRaw = synced
                let entry = CupmarkSchemaV1.StoredShelfEntry(serverID: seed.entryServerID, vocabularyVersion: seed.version, purchaseDate: seed.purchaseDate)
                entry.syncStateRaw = synced
                let first = CupmarkSchemaV1.StoredBrew(localID: seed.createdID, vocabularyVersion: seed.version, brewedAtMilliseconds: 1_000, methodID: seed.methodID)
                first.ratingData = seed.createdRating
                first.syncStateRaw = created
                let second = CupmarkSchemaV1.StoredBrew(localID: seed.updatedID, serverID: seed.updatedServerID, vocabularyVersion: seed.version, brewedAtMilliseconds: 2_000, methodID: seed.methodID)
                second.ratingData = seed.updatedRating
                second.syncStateRaw = updated
                for model in [bean, entry, first, second] as [any PersistentModel] {
                    context.insert(model)
                }
                entry.bean = bean
                first.shelfEntry = entry
                second.shelfEntry = entry
                outbox(context, seed)
            }
        case 3, 4:
            let schema = schemaVersion == 3 ? Schema(versionedSchema: CupmarkSchemaV3.self) : Schema(versionedSchema: CupmarkSchemaV4.self)
            try writeOldStore(schema, account: account, folder: folder) { context in
                let bean = CupmarkSchemaV3.StoredBean(serverID: seed.beanServerID, vocabularyVersion: seed.version)
                bean.syncStateRaw = synced
                let entry = CupmarkSchemaV3.StoredShelfEntry(serverID: seed.entryServerID, vocabularyVersion: seed.version, purchaseDate: seed.purchaseDate)
                entry.syncStateRaw = synced
                let first = CupmarkSchemaV3.StoredBrew(localID: seed.createdID, vocabularyVersion: seed.version, brewedAtMilliseconds: 1_000, methodID: seed.methodID)
                first.ratingData = seed.createdRating
                first.syncStateRaw = created
                let second = CupmarkSchemaV3.StoredBrew(localID: seed.updatedID, serverID: seed.updatedServerID, vocabularyVersion: seed.version, brewedAtMilliseconds: 2_000, methodID: seed.methodID)
                second.ratingData = seed.updatedRating
                second.syncStateRaw = updated
                for model in [bean, entry, first, second] as [any PersistentModel] {
                    context.insert(model)
                }
                entry.bean = bean
                first.shelfEntry = entry
                second.shelfEntry = entry
                outbox(context, seed)
            }
        case 5:
            try writeOldStore(Schema(versionedSchema: CupmarkSchemaV5.self), account: account, folder: folder) { context in
                let bean = CupmarkSchemaV5.StoredBean(serverID: seed.beanServerID, vocabularyVersion: seed.version)
                bean.syncStateRaw = synced
                let entry = CupmarkSchemaV5.StoredShelfEntry(serverID: seed.entryServerID, vocabularyVersion: seed.version, purchaseDate: seed.purchaseDate)
                entry.syncStateRaw = synced
                let first = CupmarkSchemaV5.StoredBrew(localID: seed.createdID, vocabularyVersion: seed.version, brewedAtMilliseconds: 1_000, methodID: seed.methodID)
                first.ratingData = seed.createdRating
                first.syncStateRaw = created
                let second = CupmarkSchemaV5.StoredBrew(localID: seed.updatedID, serverID: seed.updatedServerID, vocabularyVersion: seed.version, brewedAtMilliseconds: 2_000, methodID: seed.methodID)
                second.ratingData = seed.updatedRating
                second.syncStateRaw = updated
                for model in [bean, entry, first, second] as [any PersistentModel] {
                    context.insert(model)
                }
                entry.bean = bean
                first.shelfEntry = entry
                second.shelfEntry = entry
                outbox(context, seed)
            }
        case 6:
            try writeOldStore(Schema(versionedSchema: CupmarkSchemaV6.self), account: account, folder: folder) { context in
                let bean = CupmarkSchemaV6.StoredBean(serverID: seed.beanServerID, vocabularyVersion: seed.version)
                bean.syncStateRaw = synced
                let entry = CupmarkSchemaV6.StoredShelfEntry(serverID: seed.entryServerID, vocabularyVersion: seed.version, purchaseDate: seed.purchaseDate)
                entry.syncStateRaw = synced
                let first = CupmarkSchemaV6.StoredBrew(localID: seed.createdID, vocabularyVersion: seed.version, brewedAtMilliseconds: 1_000, methodID: seed.methodID)
                first.ratingData = seed.createdRating
                first.syncStateRaw = created
                let second = CupmarkSchemaV6.StoredBrew(localID: seed.updatedID, serverID: seed.updatedServerID, vocabularyVersion: seed.version, brewedAtMilliseconds: 2_000, methodID: seed.methodID)
                second.ratingData = seed.updatedRating
                second.syncStateRaw = updated
                for model in [bean, entry, first, second] as [any PersistentModel] {
                    context.insert(model)
                }
                entry.bean = bean
                first.shelfEntry = entry
                second.shelfEntry = entry
                outbox(context, seed)
            }
        default:
            let schema = schemaVersion == 7 ? Schema(versionedSchema: CupmarkSchemaV7.self) : Schema(versionedSchema: CupmarkSchemaV8.self)
            try writeOldStore(schema, account: account, folder: folder) { context in
                let bean = CupmarkSchemaV7.StoredBean(serverID: seed.beanServerID, vocabularyVersion: seed.version)
                bean.syncStateRaw = synced
                let entry = CupmarkSchemaV7.StoredShelfEntry(serverID: seed.entryServerID, vocabularyVersion: seed.version, purchaseDate: seed.purchaseDate)
                entry.syncStateRaw = synced
                let first = CupmarkSchemaV7.StoredBrew(localID: seed.createdID, vocabularyVersion: seed.version, brewedAtMilliseconds: 1_000, methodID: seed.methodID)
                first.ratingData = seed.createdRating
                first.syncStateRaw = created
                let second = CupmarkSchemaV7.StoredBrew(localID: seed.updatedID, serverID: seed.updatedServerID, vocabularyVersion: seed.version, brewedAtMilliseconds: 2_000, methodID: seed.methodID)
                second.ratingData = seed.updatedRating
                second.syncStateRaw = updated
                for model in [bean, entry, first, second] as [any PersistentModel] {
                    context.insert(model)
                }
                entry.bean = bean
                first.shelfEntry = entry
                second.shelfEntry = entry
                outbox(context, seed)
            }
        }
    }

    /// A store of every earlier schema (1 to 8) with pending rated brews of the vocabulary that
    /// build had opens with the current schema, keeps every rating byte for byte with its
    /// version, and sends both with that version and the stored values, also after the app
    /// bundles v6 (injected: a rating made then goes out with 6).
    func testRatingsOfEveryEarlierStoreSchemaKeepTheirScaleAndAreSentWithTheirVersion() async throws {
        // The vocabulary version a build of each schema version could have written.
        let vocabularyBySchema: [Int: Int] = [1: 1, 2: 2, 3: 3, 4: 3, 5: 4, 6: 5, 7: 5, 8: 5]
        let createdRating = RatingValues(try StoreFixtures.rating())
        let updatedRating = ratingValues(9.5)
        for schemaVersion in 1...8 {
            let folder = FileManager.default.temporaryDirectory.appending(path: "RatingScaleTests-\(UUID().uuidString)", directoryHint: .isDirectory)
            folders.append(folder)
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            let account = AccountID(subject: AuthFixtures.subject)
            let server = try FakeSyncServer()
            let version = try XCTUnwrap(vocabularyBySchema[schemaVersion])
            let shelfValues = try StoreFixtures.shelfEntryInput()
            server.backend.seed(bean: serverBean(id(901)))
            var entryValues = shelfValues
            entryValues.beanId = id(901)
            server.backend.seed(shelfEntry: id(902), entryValues)
            let seed = OldStoreSeed(
                beanServerID: id(901),
                entryServerID: id(902),
                updatedServerID: id(1),
                version: version,
                methodID: try StoreFixtures.first(Vocabulary.Method.self).rawValue,
                purchaseDate: shelfValues.purchaseDate,
                createdRating: try RatingValues.encoded(createdRating),
                updatedRating: try RatingValues.encoded(updatedRating)
            )
            try seedOldStore(schemaVersion: schemaVersion, seed, account: account, folder: folder)
            // The server has the synced brew as it was before its pending update.
            var serverBrew = try StoreFixtures.brewInput(rated: true)
            serverBrew.vocabularyVersion = version
            serverBrew.shelfEntryId = id(902)
            server.backend.seed(brew: id(1), serverBrew)

            let store = try AccountStore.open(for: account, in: folder)

            let created = try XCTUnwrap(try store.brew(localID: seed.createdID), "schema \(schemaVersion)")
            let updated = try XCTUnwrap(try store.brew(localID: seed.updatedID), "schema \(schemaVersion)")
            XCTAssertEqual(created.ratingData, seed.createdRating, "schema \(schemaVersion): not rewritten")
            XCTAssertEqual(updated.ratingData, seed.updatedRating, "schema \(schemaVersion): not rewritten")
            XCTAssertEqual([created.vocabularyVersion, updated.vocabularyVersion], [version, version], "schema \(schemaVersion)")
            XCTAssertEqual(try queue(store), ["create brew", "update brew"], "schema \(schemaVersion)")
            XCTAssertNoThrow(try created.checkRatingScale(), "schema \(schemaVersion)")

            let result = await engine(store, server, clock: TestClock()).drain()

            XCTAssertEqual(result, .idle, "schema \(schemaVersion)")
            let sent = try brewBodies(server)
            XCTAssertEqual(sent.map(\.request), ["POST /brews", "PUT /brews/\(id(1))"], "schema \(schemaVersion)")
            XCTAssertEqual(sent.map(\.body.vocabularyVersion), [version, version], "schema \(schemaVersion)")
            XCTAssertEqual(sent.map { item in item.body.rating.map { rating in RatingValues(rating) } }, [createdRating, updatedRating], "schema \(schemaVersion)")
            XCTAssertEqual(created.rating, createdRating, "schema \(schemaVersion)")
            XCTAssertEqual(updated.rating, updatedRating, "schema \(schemaVersion)")
            XCTAssertEqual([created.vocabularyVersion, updated.vocabularyVersion], [version, version], "schema \(schemaVersion)")
        }
    }
}
