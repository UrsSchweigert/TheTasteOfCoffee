import XCTest
@testable import Cupmark

/// Every shown number is on the app's rating scale (M2-T138, ADR 0057): stored scores are converted per brew, by
/// `RatingScale.convert`, before they are shown or averaged. The app bundles v6 since M2-T140, so the shown version is
/// 6 by default; the tests still name it (`RatingScale.$shownVersion.withValue`), and a mix of v5 (1 to 10) and v6
/// (1 to 5) brews gives the numbers of a build that rates in beans, on every screen that shows one. A build that
/// bundled v5 is injected the same way where a test needs one.
///
/// The versions are named, as in `RatingScaleTests`: v5 rates 1 to 10, v6 1 to 5. A v5 score of 8 is 4 on v6.
@MainActor
final class ShownScaleTests: XCTestCase {
    private let tenPointVersion = 5
    private let beanVersion = 6

    /// Runs `body` as a build that shows the bean scale (the bundled one since M2-T140).
    private func asBeanBuild<Result>(_ body: () throws -> Result) rethrows -> Result {
        try RatingScale.$shownVersion.withValue(beanVersion) {
            try body()
        }
    }

    /// Every criterion scored `score`.
    private func values(_ score: Double) -> RatingValues {
        var scores: [String: Double] = [:]
        for criterion in Vocabulary.Criterion.allCases {
            scores[criterion.rawValue] = score
        }
        return RatingValues(scores: scores, buyAgain: true)
    }

    /// A brew of `version` with every criterion `score`, on day `day` of a fixed week, not in a store.
    private func brew(version: Int, score: Double?, day: Int, method: Vocabulary.Method? = nil) throws -> StoredBrew {
        let brewedAt = "2026-11-\(10 + day)T08:00:00.000Z"
        let brew = try StoredBrew(try StoreFixtures.brewInput(brewedAt: brewedAt, rated: false))
        brew.vocabularyVersion = version
        if let method {
            brew.methodID = method.rawValue
        }
        try brew.setRating(score.map { value in values(value) })
        return brew
    }

    /// The same, added to `entry` in `store`.
    @discardableResult
    private func addBrew(_ store: AccountStore, to entry: StoredShelfEntry, version: Int, score: Double?, day: Int) throws -> StoredBrew {
        var stored = try brew(version: version, score: score, day: day)
        try store.addBrew(&stored, shelfEntry: entry)
        return stored
    }

    /// A bag with a v5 brew of 8 and a v6 brew of 3: 4 and 3 on the bean scale, a mean of 3.5 (on the old scale
    /// unconverted it would be 5.5).
    private func mixedBag() throws -> (store: AccountStore, entry: StoredShelfEntry, old: StoredBrew, new: StoredBrew) {
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        let old = try addBrew(store, to: entry, version: tenPointVersion, score: 8, day: 1)
        let new = try addBrew(store, to: entry, version: beanVersion, score: 3, day: 2)
        return (store, entry, old, new)
    }

    // MARK: - The conversion

    func testTheBundledVersionsRatingIsShownAsStored() throws {
        // M2-T140: the app rates in beans; the bundled vocabulary (v7 since M9-T6) has the scale of v6.
        XCTAssertTrue(RatingScale.sameScale(Vocabulary.version, beanVersion), "the app shows scores on the bean scale")
        XCTAssertEqual(RatingScale.shownVersion, Vocabulary.version)
        XCTAssertEqual(RatingScale.shownScale, Vocabulary.Ranges.scale)
        let own = try brew(version: Vocabulary.version, score: 3.5, day: 1)
        XCTAssertEqual(own.shownRating, own.rating, "the bundled version's rating is shown as stored")
        XCTAssertEqual(CoffeeAverageRow.barFraction(of: Vocabulary.Ranges.scale.maximum), 1)
        XCTAssertEqual(RatingFormat.shownScore(3.5, locale: Locale(identifier: "en_US")), RatingFormat.score(3.5, locale: Locale(identifier: "en_US")))
    }

    func testAStoredRatingIsConvertedPerBrewAndNothingStoredChanges() throws {
        let old = try brew(version: tenPointVersion, score: 7.5, day: 1)
        let stored = old.ratingData
        try asBeanBuild {
            XCTAssertEqual(RatingScale.shownScale, RatingScale.of(version: beanVersion))
            XCTAssertEqual(try XCTUnwrap(old.shownRating?.score(for: .overall)), 3.75, accuracy: 0.0001, "never rounded")
            XCTAssertEqual(old.rating?.score(for: .overall), 7.5, "the stored rating is the one the editing code reads")
        }
        XCTAssertEqual(old.ratingData, stored)
        XCTAssertEqual(old.vocabularyVersion, tenPointVersion)
    }

    func testABrewOfANewerVersionThanTheShownOneCountsInNoNumber() throws {
        // As a build that bundled v5.
        try RatingScale.$shownVersion.withValue(tenPointVersion) {
            let newer = try brew(version: beanVersion, score: 3, day: 1)
            XCTAssertNil(newer.shownRating, "a v6 score is never shown on the 1 to 10 scale")
            XCTAssertNotNil(newer.rating)
            let row = BrewListRow(newer)
            XCTAssertTrue(row.isRated, "it is still shown as rated")
            XCTAssertNil(row.overall)
        }
    }

    // MARK: - Statistics

    func testStatisticsConvertEveryBrewBeforeAveraging() throws {
        let methods = Vocabulary.Method.allCases
        let first = try XCTUnwrap(methods.first)
        let second = try XCTUnwrap(methods.dropFirst().first)
        let third = try XCTUnwrap(methods.dropFirst(2).first)
        // Unconverted, the first method would win (8, 8, 4: 6.7 against 6, 5, 5: 5.3). Converted it is 4, 4, 4 against
        // 3, 5, 5: 4.33, so the second wins.
        let brews = try asBeanBuild { () throws -> [StatisticsBrew] in
            let stored = [
                try brew(version: tenPointVersion, score: 8, day: 1, method: first),
                try brew(version: tenPointVersion, score: 8, day: 2, method: first),
                try brew(version: beanVersion, score: 4, day: 3, method: first),
                try brew(version: tenPointVersion, score: 6, day: 4, method: second),
                try brew(version: beanVersion, score: 5, day: 5, method: second),
                try brew(version: beanVersion, score: 5, day: 6, method: second),
                // One brew of a third method: below the threshold, however high.
                try brew(version: beanVersion, score: 5, day: 7, method: third),
            ]
            return StatisticsBrew.values(of: stored)
        }
        let calendar = PersonalStatistics.isoWeekCalendar(timeZone: try XCTUnwrap(TimeZone(identifier: "UTC")))
        let now = try XCTUnwrap(ISO8601DateFormatter().date(from: "2026-11-20T08:00:00Z"))
        let statistics = PersonalStatistics.compute(brews, now: now, calendar: calendar)

        let overall = try XCTUnwrap(statistics.tasteProfile.first { mean in mean.criterion == .overall })
        XCTAssertEqual(overall.mean, (4 + 4 + 4 + 3 + 5 + 5 + 5) / 7.0, accuracy: 0.0001)
        XCTAssertTrue(statistics.tasteProfile.allSatisfy { mean in mean.mean <= 5 }, "every mean is on the bean scale")
        XCTAssertEqual(statistics.methodProfiles.map(\.method), [first, second], "the third has one brew")
        let firstProfile = try XCTUnwrap(statistics.methodProfiles.first { profile in profile.method == first })
        XCTAssertEqual(try XCTUnwrap(firstProfile.means.first { mean in mean.criterion == .overall }).mean, 4, accuracy: 0.0001)
        let best = try XCTUnwrap(statistics.bestMethod)
        XCTAssertEqual(best.key, second)
        XCTAssertEqual(best.mean, 13.0 / 3.0, accuracy: 0.0001)

        // A tie after the conversion (4, 4, 4 against 4, 4, 4): more rated brews, then the latest, decide as before.
        let tied = try asBeanBuild { () throws -> [StatisticsBrew] in
            StatisticsBrew.values(of: [
                try brew(version: tenPointVersion, score: 8, day: 1, method: first),
                try brew(version: tenPointVersion, score: 8, day: 2, method: first),
                try brew(version: beanVersion, score: 4, day: 3, method: second),
                try brew(version: beanVersion, score: 4, day: 4, method: second),
            ])
        }
        let tie = try XCTUnwrap(PersonalStatistics.bestMethod(of: tied))
        XCTAssertEqual(tie.mean, 4, accuracy: 0.0001)
        XCTAssertEqual(tie.key, second, "equal mean and count: the latest brew wins")
    }

    func testTheBestBeanIsRankedOnConvertedScores() throws {
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        var other = StoredBean(API.Bean(
            beanId: FakeSyncBackend.id(907), vocabularyVersion: tenPointVersion, verified: true, barcode: nil,
            openFoodFactsMatch: false, openFoodFacts: nil,
            pickedAttributes: API.BeanAttributes(), operatorAttributes: API.BeanAttributes()
        ))
        try store.addBean(&other, syncState: .synced)
        var otherEntry = StoredShelfEntry(try StoreFixtures.shelfEntryInput(), serverID: FakeSyncBackend.id(908))
        try store.addShelfEntry(&otherEntry, bean: other, syncState: .synced)
        // The fixture bean: 9 and 9 of 10 (4.5 and 4.5). The other: 5 and 4 of 5. Unconverted the other would lose.
        try addBrew(store, to: entry, version: tenPointVersion, score: 9, day: 1)
        try addBrew(store, to: entry, version: tenPointVersion, score: 9, day: 2)
        try addBrew(store, to: otherEntry, version: beanVersion, score: 5, day: 3)
        try addBrew(store, to: otherEntry, version: beanVersion, score: 5, day: 4)
        let suite = "shown-scale-tests"
        let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
        defaults.removePersistentDomain(forName: suite)
        defer { defaults.removePersistentDomain(forName: suite) }
        let model = StatisticsModel(store: store, setting: StatisticsMethodSetting(defaults: defaults))

        let best = try asBeanBuild { () throws -> BestBean? in
            model.reload()
            return model.statistics?.bestBean
        }

        let winner = try XCTUnwrap(best)
        XCTAssertEqual(winner.bean.id, other.localID)
        XCTAssertEqual(winner.score.mean, 5, accuracy: 0.0001)
    }

    // MARK: - One coffee

    func testMyBrewsOfThisCoffeeTheOverallAtTheTopAndTheBagScreen() throws {
        let bag = try mixedBag()
        let model = asBeanBuild { ShelfEntryEditorModel(mode: .edit(bag.entry.localID), store: bag.store) }
        XCTAssertEqual(model.averages.ratedBrews, 2)
        XCTAssertEqual(try XCTUnwrap(model.averages.summaryOverall), 3.5, accuracy: 0.0001)
        let rows = model.averages.rows
        XCTAssertTrue(rows.allSatisfy { row in abs(row.mean - 3.5) < 0.0001 })
        // Both brews have the fixture's method: its breakdown is converted too.
        let method = try XCTUnwrap(model.averages.methods.first)
        XCTAssertEqual(try XCTUnwrap(method.rows.first { row in row.criterion == .overall }).mean, 3.5, accuracy: 0.0001)

        // Bars end at the bean scale's top; VoiceOver says "of 5".
        asBeanBuild {
            XCTAssertEqual(CoffeeAverageRow.barFraction(of: 3.5), 0.7, accuracy: 0.0001)
            XCTAssertEqual(CoffeeAverageRow.barFraction(of: 5), 1, accuracy: 0.0001)
            XCTAssertEqual(RatingFormat.spokenShownScore(3.5, locale: Locale(identifier: "en_US"), bundle: languageBundle("en")), "3.5 of 5")
            XCTAssertEqual(RatingFormat.spokenShownScore(3.5, locale: Locale(identifier: "de_DE"), bundle: languageBundle("de")), "3,5 von 5")
        }
    }

    func testTheAverageOnTheRatingScreen() throws {
        let bag = try mixedBag()
        let current = try addBrew(bag.store, to: bag.entry, version: tenPointVersion, score: nil, day: 3)
        let criterion = try StoreFixtures.first(Vocabulary.Criterion.self)
        let model = asBeanBuild { RatingFormModel(brew: current.localID, store: bag.store) }
        // Before the score nothing is shown, and the room the row keeps is for the markers that come (M14-T35).
        XCTAssertNil(model.markers(for: criterion))
        let kept = try XCTUnwrap(model.markersOnceScored(for: criterion))
        model.setScore(3, for: criterion)
        let markers = try XCTUnwrap(model.markers(for: criterion))
        XCTAssertEqual(markers, kept)
        XCTAssertEqual(try XCTUnwrap(markers.own), 3.5, accuracy: 0.0001)
        let rules = BeanRatingRules(scale: RatingDraft.scale)
        XCTAssertEqual(rules.fraction(of: 3.5), 0.7, accuracy: 0.0001, "the end of three and a half beans of five")
    }

    func testTheBrewList() throws {
        let bag = try mixedBag()
        let list = BrewListModel(shelfEntry: bag.entry.localID, store: bag.store)
        asBeanBuild { list.reload() }
        let byID = Dictionary(uniqueKeysWithValues: list.rows.map { row in (row.id, row) })
        XCTAssertEqual(byID[bag.old.localID]?.overall, 4)
        XCTAssertEqual(byID[bag.new.localID]?.overall, 3)
        XCTAssertEqual(try XCTUnwrap(byID[bag.old.localID]?.coffeeAverageOverall), 3.5, accuracy: 0.0001, "avg 3.5")
        asBeanBuild {
            XCTAssertEqual(RatingFormat.shownScore(4, locale: Locale(identifier: "en_US")), "4.0")
        }
    }

    // MARK: - The shelf

    func testTheTitleScreenTheShelfScoreAndTheBagChoice() throws {
        let bag = try mixedBag()
        let shelf = ShelfModel(store: bag.store)
        asBeanBuild { shelf.reload() }
        let row = try XCTUnwrap(shelf.rows.first { row in row.id == bag.entry.localID })
        // The title screen's bag and the bag choice screen both draw `HomeBagScore.text` of this average.
        let average = try XCTUnwrap(row.averages.bag)
        XCTAssertEqual(average.mean, 3.5, accuracy: 0.0001)
        XCTAssertEqual(average.ratedBrews, 2)
        XCTAssertEqual(HomeBagScore.text(average, locale: Locale(identifier: "en_US")), "3.5")
        XCTAssertEqual(try XCTUnwrap(asBeanBuild { try bag.store.shelfAverages(of: [bag.entry])[bag.entry.localID]?.bag }).mean, 3.5, accuracy: 0.0001)
    }

    func testTheBrewPhotoViewer() throws {
        let root = BrewPhotoFixtures.temporaryDirectory()
        defer { try? FileManager.default.removeItem(at: root) }
        let files = BrewPhotoFolders(root: root.appending(path: "BrewPhotos", directoryHint: .isDirectory)).files(for: AccountID(subject: "shown-scale-tests"))
        let store = try AccountStore.inMemory(brewPhotoFiles: files)
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        let old = try addBrew(store, to: entry, version: tenPointVersion, score: 7, day: 1)
        let photo = try store.addBrewPhoto(to: old, jpeg: try BrewPhotoFixtures.photo(), createdAt: BrewPhotoFixtures.at(minute: 1))
        let appBundle = Bundle(for: AppBundleToken.self)
        let model = BrewPhotoViewerModel(
            store: store,
            photo: photo.localID,
            vocabulary: try VocabularyStore.load(from: appBundle),
            language: .en,
            locale: Locale(identifier: "en_US"),
            calendar: try StoreFixtures.calendar("UTC"),
            bundle: languageBundle("en")
        )

        asBeanBuild { model.reload() }

        let score = try XCTUnwrap(model.content?.details.first { detail in detail.field == .score })
        XCTAssertEqual(score.value, "3.5")
        XCTAssertEqual(score.spokenValue, "3.5 of 5")
    }

    // MARK: - The cupping reference and the community

    func testTheCuppingReferenceIsConvertedFromItsFilesVersion() throws {
        let set = TasteReferenceSet.bundled
        let match = try XCTUnwrap(set.match(for: TasteReferenceQuery(species: .arabica)))
        XCTAssertEqual(match.referenceVersion, tenPointVersion, "the bundled file is made for v5")
        let criterion = try XCTUnwrap(Vocabulary.Criterion.allCases.first { criterion in match.group.ranges[criterion] != nil })
        let published = try XCTUnwrap(match.group.ranges[criterion])
        XCTAssertEqual(
            RatingScale.$shownVersion.withValue(tenPointVersion) { match.range(for: criterion) },
            published,
            "a build that bundled v5 showed the file's numbers as they are"
        )

        let converted = try XCTUnwrap(match.range(for: criterion), "the bundled v6 converts them")
        XCTAssertEqual(asBeanBuild { match.range(for: criterion) }, converted)
        XCTAssertEqual(converted.median, published.median / 2, accuracy: 0.0001)
        XCTAssertEqual(converted.p10, max(1, published.p10 / 2), accuracy: 0.0001)
        XCTAssertEqual(converted.p90, published.p90 / 2, accuracy: 0.0001)
        XCTAssertNil(asBeanBuild { match.range(for: .sweetness) }, "sweetness still has none")
        // The proposal's case: a median of 7.6 shows 3.8.
        let spread = ReferenceSpread(p10: 7, median: 7.6, p90: 8.2)
        XCTAssertEqual(try XCTUnwrap(spread.converted(from: tenPointVersion, to: beanVersion)).median, 3.8, accuracy: 0.0001)
    }

    func testCommunityValuesAreNotConverted() throws {
        let bag = try mixedBag()
        let community: [Vocabulary.Criterion: CommunityValue] = [.overall: CommunityValue(mean: 3.9, raters: 7)]
        let averages = try asBeanBuild { () throws -> CoffeeAverages in
            StatisticsRules.coffeeAverages(of: StatisticsBrew.values(of: bag.entry.brews), shelfEntry: bag.entry.localID, community: community)
        }
        let overall = try XCTUnwrap(averages.overall)
        XCTAssertEqual(overall.community, CommunityValue(mean: 3.9, raters: 7), "the server's value as sent")
        XCTAssertEqual(overall.mean, 3.5, accuracy: 0.0001)
    }

    // MARK: - Helpers

    private func languageBundle(_ language: String) -> Bundle {
        let appBundle = Bundle(for: AppBundleToken.self)
        guard let path = appBundle.path(forResource: language, ofType: "lproj"), let bundle = Bundle(path: path) else {
            return appBundle
        }
        return bundle
    }
}
