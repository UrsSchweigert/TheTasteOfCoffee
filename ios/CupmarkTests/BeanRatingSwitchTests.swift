import XCTest
@testable import Cupmark

/// The switch to vocabulary v6 and rating with beans (M2-T140, ADR 0057): a rating made on the 1 to 10 scale is opened
/// and offered on the bean scale, converted and rounded to the half step with halves up, and nothing stored is
/// rewritten unless the person changes it and saves. Also: the completeness check of pending ratings of every earlier
/// version, which uses the bundled criteria.
///
/// The versions are named, as in `RatingScaleTests`: v5 rates 1 to 10, v6 1 to 5.
@MainActor
final class BeanRatingSwitchTests: XCTestCase {
    private let tenPointVersion = 5
    private let beanVersion = 6

    /// Counts the writes of a rating model's injected `rate` closure. Only the main actor uses it.
    private final class WriteCounter: Sendable {
        private let writes = Locked(0)

        var count: Int { writes.value }

        func increment() {
            writes.change { count in count += 1 }
        }
    }

    /// The scores of the task's cases, one per criterion in vocabulary order: 8, 7.5, 6.5, 1, 10, 1.5, 9, 2.
    private let tenPointScores: [Double] = [8, 7.5, 6.5, 1, 10, 1.5, 9, 2]
    /// The same on the bean scale, converted and rounded to the half step, halves up.
    private let beanScores: [Double] = [4, 4, 3.5, 1, 5, 1, 4.5, 1]

    private func scoreIDs(_ list: [Double]) -> [String: Double] {
        var scores: [String: Double] = [:]
        for (index, criterion) in Vocabulary.Criterion.allCases.enumerated() {
            scores[criterion.rawValue] = list[index]
        }
        return scores
    }

    private func apiRating(_ list: [Double], buyAgain: Bool? = true) throws -> API.Rating {
        let scores = try JSONDecoder().decode(API.Scores.self, from: JSONEncoder().encode(scoreIDs(list)))
        return API.Rating(
            scores: scores,
            intensities: nil,
            flavourNotes: [try StoreFixtures.first(Vocabulary.FlavourNote.self)],
            buyAgain: buyAgain
        )
    }

    private func queue(_ store: AccountStore) throws -> [String] {
        try store.outboxOperations().map { operation in "\(operation.actionRaw) \(operation.resourceRaw)" }
    }

    /// A synced brew of `version` on `entry`, rated `scores` (nil: unrated), brewed `minute` minutes after a fixed time.
    @discardableResult
    private func addBrew(
        _ store: AccountStore,
        to entry: StoredShelfEntry,
        version: Int,
        scores: [Double]?,
        minute: Int,
        serverID: String? = nil
    ) throws -> StoredBrew {
        var input = try StoreFixtures.brewInput(rated: false)
        input.vocabularyVersion = version
        input.rating = try scores.map { list in try apiRating(list) }
        let base = input.brewedAt.millisecondsSince1970
        input.brewedAt = try XCTUnwrap(API.Timestamp(millisecondsSince1970: base + Int64(minute) * 60_000))
        var brew = try StoredBrew(input, serverID: serverID)
        try store.addBrew(&brew, shelfEntry: entry, syncState: .synced)
        return brew
    }

    private func draftScores(_ draft: RatingDraft) -> [Double?] {
        Vocabulary.Criterion.allCases.map { criterion in draft.score(for: criterion) }
    }

    // MARK: - The rule

    /// Decided in the task: converted, then onto the half step with halves up (3.75 gives 4, 3.25 gives 3.5).
    func testAnOlderScoreIsConvertedAndRoundedToTheHalfStepHalvesUp() throws {
        // The bundled vocabulary (v7 since M9-T6) rates in beans, as v6 does.
        XCTAssertTrue(RatingScale.sameScale(Vocabulary.version, beanVersion), "the app rates on the bean scale")
        XCTAssertEqual(RatingDraft.scale, RatingScale.of(version: beanVersion))
        let cases: [(Double, Double)] = [(8, 4), (7.5, 4), (6.5, 3.5), (1, 1), (10, 5), (1.5, 1), (2.5, 1.5), (9.5, 5), (5.5, 3)]
        for (score, expected) in cases {
            XCTAssertEqual(RatingDraft.editableScore(score, madeWith: tenPointVersion), expected, "\(score) of 10")
        }
        // Every value of the 1 to 10 scale lands on the bean scale.
        let tenPoint = try XCTUnwrap(RatingScale.of(version: tenPointVersion))
        for step in 0...tenPoint.stepCount {
            let score = tenPoint.minimum + Double(step) * tenPoint.multipleOf
            let edited = try XCTUnwrap(RatingDraft.editableScore(score, madeWith: tenPointVersion))
            XCTAssertTrue(RatingDraft.scale.contains(edited), "\(score) of 10 gives \(edited)")
        }
        // A bean score stays as it is.
        for score in [1, 1.5, 3, 4.5, 5] {
            XCTAssertEqual(RatingDraft.editableScore(score, madeWith: beanVersion), score)
        }
    }

    // MARK: - Opening a rating of the 1 to 10 scale

    func testOpeningAV5RatedBrewShowsBeansAndLeavingItSavesAndSendsNothing() throws {
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        let brew = try addBrew(store, to: entry, version: tenPointVersion, scores: tenPointScores, minute: 0, serverID: StoreFixtures.brewID)
        let bytes = brew.ratingData
        let writes = WriteCounter()

        let model = RatingFormModel(brew: brew.localID, store: store, rate: { store, brew, rating in
            writes.increment()
            try store.rateBrew(brew, rating: rating)
        })

        XCTAssertTrue(model.wasRated)
        XCTAssertFalse(model.isReadOnly)
        XCTAssertEqual(draftScores(model.draft), beanScores)
        XCTAssertFalse(model.hasChanges)
        XCTAssertEqual(model.spokenScoreText(for: .aroma, locale: Locale(identifier: "en_US")), "4.0 of 5")
        // Leaving: the screen opened and nothing was written or queued.
        XCTAssertFalse(store.context.hasChanges)
        XCTAssertTrue(try queue(store).isEmpty)
        // Save without a change: nothing either.
        XCTAssertTrue(model.save())
        XCTAssertEqual(writes.count, 0)
        XCTAssertTrue(try queue(store).isEmpty, "nothing to send")
        XCTAssertEqual(brew.ratingData, bytes, "the stored rating is not rewritten")
        XCTAssertEqual(brew.vocabularyVersion, tenPointVersion)
        XCTAssertEqual(brew.syncState, .synced)
        // A change set back is no change.
        model.setScore(5, for: .aroma)
        model.setScore(4, for: .aroma)
        XCTAssertFalse(model.hasChanges)
        XCTAssertTrue(model.save())
        XCTAssertEqual(writes.count, 0)
        XCTAssertEqual(brew.ratingData, bytes)
    }

    func testChangingAV5RatingAndSavingStoresAllEightOnTheBeanScaleWithVersion6() throws {
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        let brew = try addBrew(store, to: entry, version: tenPointVersion, scores: tenPointScores, minute: 0, serverID: StoreFixtures.brewID)
        let model = RatingFormModel(brew: brew.localID, store: store)

        model.setScore(2.5, for: .overall)
        XCTAssertTrue(model.hasChanges)
        XCTAssertTrue(model.save())

        var expected = beanScores
        if let index = Vocabulary.Criterion.allCases.firstIndex(of: .overall) {
            expected[index] = 2.5
        }
        XCTAssertEqual(brew.vocabularyVersion, Vocabulary.version, "a rating moves the brew to the bundled version")
        XCTAssertEqual(brew.rating?.scores, scoreIDs(expected), "all eight, on the bean scale")
        XCTAssertEqual(brew.rating?.buyAgain, true, "the rest of the rating is kept")
        XCTAssertNoThrow(try brew.checkRatingScale())
        XCTAssertEqual(try queue(store), ["update brew"])
        let input = try brew.apiInput()
        XCTAssertEqual(input.vocabularyVersion, Vocabulary.version)
        XCTAssertEqual(input.rating.map { rating in RatingValues(rating).scores }, scoreIDs(expected))
    }

    func testChangingOnlyBuyAgainAlsoStoresTheScoresOnTheBeanScale() throws {
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        let brew = try addBrew(store, to: entry, version: tenPointVersion, scores: tenPointScores, minute: 0, serverID: StoreFixtures.brewID)
        let model = RatingFormModel(brew: brew.localID, store: store)

        model.draft.buyAgain = false
        XCTAssertTrue(model.save())

        XCTAssertEqual(brew.vocabularyVersion, Vocabulary.version, "a rating moves the brew to the bundled version")
        XCTAssertEqual(brew.rating?.scores, scoreIDs(beanScores))
        XCTAssertEqual(brew.rating?.buyAgain, false)
        XCTAssertEqual(try queue(store), ["update brew"])
    }

    // MARK: - "Start from the last rating"

    func testTheLastRatingOfAV5BrewIsOfferedAsValidBeans() throws {
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        let earlier = try addBrew(store, to: entry, version: tenPointVersion, scores: tenPointScores, minute: 0, serverID: StoreFixtures.brewID)
        let earlierBytes = earlier.ratingData
        let current = try addBrew(store, to: entry, version: beanVersion, scores: nil, minute: 5)

        XCTAssertEqual(RatingFormModel.latestEarlierRating(of: current)?.scores, scoreIDs(beanScores))
        let model = RatingFormModel(brew: current.localID, store: store)
        XCTAssertTrue(model.offersLastRating)
        XCTAssertEqual(model.lastRatingSource, .sameBag)
        let offered = try XCTUnwrap(model.lastRating)
        XCTAssertEqual(offered.scores, scoreIDs(beanScores))
        XCTAssertNoThrow(try RatingScale.validate(offered.scores, version: beanVersion), "valid v6 values")
        XCTAssertEqual(offered.buyAgain, true)
        XCTAssertEqual(offered.flavourNotes, [try StoreFixtures.first(Vocabulary.FlavourNote.self).rawValue])

        model.useLastRating()
        XCTAssertEqual(draftScores(model.draft), beanScores)
        XCTAssertTrue(model.canSave)
        XCTAssertTrue(model.save())
        XCTAssertEqual(current.rating?.scores, scoreIDs(beanScores))
        XCTAssertEqual(current.vocabularyVersion, Vocabulary.version)
        XCTAssertEqual(earlier.ratingData, earlierBytes, "the offered rating is a copy")
        XCTAssertEqual(earlier.vocabularyVersion, tenPointVersion)
    }

    func testTheOtherSourcesOfTheOfferAreConvertedTooAndANewerRatingIsNotOffered() throws {
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        let sameBean = try XCTUnwrap(entry.bean)
        var otherBag = StoredShelfEntry(try StoreFixtures.shelfEntryInput(), serverID: "01JD00000000000000000SHEF2")
        try store.addShelfEntry(&otherBag, bean: sameBean, syncState: .synced)
        // The same coffee on another bag, rated on the 1 to 10 scale.
        try addBrew(store, to: otherBag, version: tenPointVersion, scores: tenPointScores, minute: 0)
        let current = try addBrew(store, to: entry, version: beanVersion, scores: nil, minute: 5)

        let model = RatingFormModel(brew: current.localID, store: store)
        XCTAssertEqual(model.lastRatingSource, .sameBean)
        XCTAssertEqual(model.lastRating?.scores, scoreIDs(beanScores))

        // A repeated brew on the 1 to 10 scale.
        let repeatStore = try AccountStore.inMemory()
        let repeatEntry = try StoreFixtures.syncedShelfEntry(in: repeatStore)
        let repeated = try addBrew(repeatStore, to: repeatEntry, version: tenPointVersion, scores: tenPointScores, minute: 0)
        let repeatedOffer = try XCTUnwrap(RatingFormModel.offerableRating(of: repeated))
        XCTAssertEqual(repeatedOffer.scores, scoreIDs(beanScores))

        // A rating of a version this build does not know cannot be converted, so it is not offered.
        let newerStore = try AccountStore.inMemory()
        let newerEntry = try StoreFixtures.syncedShelfEntry(in: newerStore)
        let unknownVersion = (Vocabulary.scoreScales.keys.max() ?? beanVersion) + 1
        let newer = try addBrew(newerStore, to: newerEntry, version: unknownVersion, scores: [4, 4, 4, 4, 4, 4, 4, 4], minute: 0)
        let after = try addBrew(newerStore, to: newerEntry, version: beanVersion, scores: nil, minute: 5)
        XCTAssertNil(RatingFormModel.offerableRating(of: newer))
        XCTAssertNil(RatingFormModel.latestEarlierRating(of: after))
        XCTAssertFalse(RatingFormModel(brew: after.localID, store: newerStore).offersLastRating)
    }

    // MARK: - The completeness check of pending ratings

    private var repositoryRoot: URL {
        URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
    }

    private struct CriteriaFile: Decodable {
        struct Criterion: Decodable {
            let id: String
        }

        let version: Int
        let status: String
        let criteria: [Criterion]
    }

    /// A new shelf entry (made as `ShelfEntryEditorModel` makes one) and a new recipe (saved from a brew's parameters)
    /// carry the bundled version (6 at M2-T140, 7 since M9-T6), and so does the recipe's queued body.
    func testANewShelfEntryAndANewRecipeCarryTheBundledVersion() throws {
        let entry = StoredShelfEntry(purchaseDate: try XCTUnwrap(API.CalendarDate("2026-12-01")))
        XCTAssertEqual(entry.vocabularyVersion, Vocabulary.version)

        let store = try AccountStore.inMemory()
        let recipe = try store.saveRecipe(try StoreFixtures.parameters())
        XCTAssertEqual(recipe.vocabularyVersion, Vocabulary.version)
        XCTAssertEqual(try recipe.apiInput().vocabularyVersion, Vocabulary.version)
    }

    /// `RatingValues.apiRating` checks that all eight criteria are scored against the bundled criteria (v6). That is
    /// right for a pending rating of v1 to v5 too: every published version has the same eight criteria, which this
    /// test reads from contracts/vocabulary. A pending rating of each version passes with its own scale and fails
    /// with a criterion missing.
    func testTheBundledCriteriaAreThoseOfEveryPublishedVersionSoPendingOlderRatingsAreCheckedRight() throws {
        let vocabulary = repositoryRoot.appending(path: "contracts/vocabulary", directoryHint: .isDirectory)
        let folders = try FileManager.default.contentsOfDirectory(atPath: vocabulary.path(percentEncoded: false))
        var versions: [Int] = []
        let bundled = Vocabulary.Criterion.allCases.map(\.rawValue)
        for folder in folders where folder.hasPrefix("v") && Int(folder.dropFirst()) != nil {
            let url = vocabulary.appending(path: "\(folder)/criteria.json")
            let file = try JSONDecoder().decode(CriteriaFile.self, from: Data(contentsOf: url))
            guard file.status == "published" else {
                continue
            }
            versions.append(file.version)
            XCTAssertEqual(file.criteria.map(\.id), bundled, "v\(file.version) has the bundled criteria")
        }
        // Every published version of the repository, v7 (M9-T2) included, though the app bundles v6.
        XCTAssertEqual(Set(versions), Set(1...7))

        for version in versions.sorted() {
            let scale = try XCTUnwrap(RatingScale.of(version: version))
            // The top of each version's scale: 10 up to v5, 5 from v6.
            let complete = RatingValues(scores: scoreIDs(Array(repeating: scale.maximum, count: bundled.count)))
            let rating = try complete.apiRating(vocabularyVersion: version)
            XCTAssertEqual(RatingValues(rating).scores, complete.scores, "v\(version)")
            for criterion in Vocabulary.Criterion.allCases {
                var partial = complete
                partial.scores[criterion.rawValue] = nil
                XCTAssertThrowsError(try partial.apiRating(vocabularyVersion: version), "v\(version) without \(criterion.rawValue)") { error in
                    XCTAssertEqual(error as? LocalStoreError, .incompleteRating(missing: [criterion]))
                }
            }
        }
        // A v5 rating with a score of 8 is complete and on its scale; the same as v6 is not.
        let tenPoint = RatingValues(scores: scoreIDs(tenPointScores))
        XCTAssertNoThrow(try tenPoint.apiRating(vocabularyVersion: tenPointVersion))
        XCTAssertThrowsError(try tenPoint.apiRating(vocabularyVersion: beanVersion))
    }
}
