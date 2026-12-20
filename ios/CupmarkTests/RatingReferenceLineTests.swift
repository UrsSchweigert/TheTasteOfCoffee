import XCTest
@testable import Cupmark

/// The cupping reference as text under each criterion of the rating (M2-T141, ADR 0057, ADR 0050): converted from
/// the reference file's scale, one decimal in the device locale, hidden until the criterion is set, never for
/// sweetness or a bag without a reference, the assumed arabica said as the card says it, and VoiceOver with the scale.
@MainActor
final class RatingReferenceLineTests: XCTestCase {
    private var appBundle: Bundle { Bundle(for: AppBundleToken.self) }

    private func bundle(_ language: String) throws -> Bundle {
        let path = try XCTUnwrap(appBundle.path(forResource: language, ofType: "lproj"))
        return try XCTUnwrap(Bundle(path: path))
    }

    /// A reference file on the cupper's 1 to 10 scale (vocabulary 5): one arabica group whose aroma has the median
    /// 7.6 and the range 7.2 to 8.0, which is 3.8 (3.6 to 4.0) in beans.
    private func set() throws -> TasteReferenceSet {
        var criteria: [String: Any] = [:]
        for criterion in Vocabulary.Criterion.allCases where criterion != .sweetness {
            criteria[criterion.rawValue] = ["p10": 7.2, "median": 7.6, "p90": 8.0]
        }
        let object: [String: Any] = [
            "kind": "reference_taste", "format_version": 1, "vocabulary_version": 5,
            "groups": [["level": "species", "species": "arabica", "n": 120, "criteria": criteria]],
        ]
        return try TasteReferenceSet.decode(try JSONSerialization.data(withJSONObject: object))
    }

    // MARK: - The text

    func testTheLineIsTheConvertedMedianAndRangeWithOneDecimal() throws {
        let match = try XCTUnwrap(try set().match(for: TasteReferenceQuery(species: .arabica)))
        let spread = try XCTUnwrap(match.range(for: .aroma))
        let line = RatingReferenceLine(spread: spread, assumedArabica: false)
        let english = line.text(locale: Locale(identifier: "en"), bundle: try bundle("en"))
        XCTAssertEqual(english, "Cuppers: 3.8 (3.6 to 4.0)")
        let german = line.text(locale: Locale(identifier: "de"), bundle: try bundle("de"))
        XCTAssertEqual(german, "Cupper: 3,8 (3,6 bis 4,0)")
    }

    func testVoiceOverReadsItAsTheCuppingReferenceWithTheScale() throws {
        let line = RatingReferenceLine(spread: ReferenceSpread(p10: 3.6, median: 3.8, p90: 4.0), assumedArabica: false)
        XCTAssertEqual(line.spoken(locale: Locale(identifier: "en"), bundle: try bundle("en")), "Cupping reference, 3.8 of 5, range 3.6 to 4.0")
        XCTAssertEqual(line.spoken(locale: Locale(identifier: "de"), bundle: try bundle("de")), "Cupping-Referenz, 3,8 von 5, Bereich 3,6 bis 4,0")
    }

    func testTheAssumedArabicaIsSaidInTheTextAndInVoiceOver() throws {
        let line = RatingReferenceLine(spread: ReferenceSpread(p10: 3.6, median: 3.8, p90: 4.0), assumedArabica: true)
        XCTAssertEqual(line.text(locale: Locale(identifier: "en"), bundle: try bundle("en")), "Cuppers (assumed arabica): 3.8 (3.6 to 4.0)")
        XCTAssertEqual(line.text(locale: Locale(identifier: "de"), bundle: try bundle("de")), "Cupper (Arabica angenommen): 3,8 (3,6 bis 4,0)")
        XCTAssertTrue(line.spoken(locale: Locale(identifier: "en"), bundle: try bundle("en")).contains("assumed arabica"))
    }

    func testTheTextNeverSpeaksOfRatersOrTheCommunity() throws {
        for language in ["en", "de"] {
            let line = RatingReferenceLine(spread: ReferenceSpread(p10: 3.6, median: 3.8, p90: 4.0), assumedArabica: false)
            let locale = Locale(identifier: language)
            for text in [line.text(locale: locale, bundle: try bundle(language)), line.spoken(locale: locale, bundle: try bundle(language))] {
                for word in ["raters", "Bewertende", "community", "Community"] {
                    XCTAssertFalse(text.contains(word), "\(language): \(text)")
                }
            }
        }
    }

    // MARK: - The rating's rows

    private func values(_ score: Double) -> RatingValues {
        var scores: [String: Double] = [:]
        for criterion in Vocabulary.Criterion.allCases {
            scores[criterion.rawValue] = score
        }
        return RatingValues(scores: scores)
    }

    private func unratedBrew(in store: AccountStore, entry: StoredShelfEntry) throws -> StoredBrew {
        var brew = try StoredBrew(try StoreFixtures.brewInput(brewedAt: "2026-11-25T08:00:00.000Z", rated: false))
        try store.addBrew(&brew, shelfEntry: entry)
        return brew
    }

    func testTheLineIsHiddenUntilTheCriterionIsSetThenShowsTheBagsReference() throws {
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        let brew = try unratedBrew(in: store, entry: entry)
        let model = RatingFormModel(brew: brew.localID, store: store)
        let expected = try XCTUnwrap(RatingReferenceLine.match(for: entry), "the fixture's arabica bag has a reference")

        for criterion in Vocabulary.Criterion.allCases {
            XCTAssertNil(model.referenceLine(for: criterion), "\(criterion.rawValue): shown before it was set")
        }
        model.setScore(3, for: .aroma)
        let line = try XCTUnwrap(model.referenceLine(for: .aroma))
        XCTAssertEqual(line.spread, expected.range(for: .aroma))
        XCTAssertEqual(line.assumedArabica, expected.assumedArabica)
        for criterion in Vocabulary.Criterion.allCases where criterion != .aroma {
            XCTAssertNil(model.referenceLine(for: criterion), "only the row that was set shows its reference")
        }
        // On the bean scale: the reference file's cupper numbers are halved.
        XCTAssertLessThanOrEqual(line.spread.p90, Vocabulary.Ranges.scale.maximum)
    }

    /// M14-T35: the row keeps the room of its reference line before the first tap. What it keeps the room for is
    /// the line it shows afterwards; and where no line will come (sweetness), no room is kept.
    func testTheRoomKeptBeforeTheScoreIsTheLineShownAfterIt() throws {
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        let brew = try unratedBrew(in: store, entry: entry)
        let model = RatingFormModel(brew: brew.localID, store: store)

        let kept = try XCTUnwrap(model.referenceLineOnceScored(for: .aroma), "aroma has a reference: its room is kept")
        XCTAssertNil(model.referenceLine(for: .aroma), "and still nothing is shown before the score")
        XCTAssertNil(model.referenceLineOnceScored(for: .sweetness), "no line will come: no room")
        XCTAssertNil(model.markersOnceScored(for: .aroma), "no other rated brew and no community value: no room for markers")

        model.setScore(3, for: .aroma)
        XCTAssertEqual(model.referenceLine(for: .aroma), kept)
        XCTAssertEqual(model.referenceLineOnceScored(for: .aroma), kept)
        for criterion in Vocabulary.Criterion.allCases {
            if let shown = model.referenceLine(for: criterion) {
                XCTAssertEqual(shown, model.referenceLineOnceScored(for: criterion))
            }
        }
    }

    func testSweetnessShowsNothing() throws {
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        let brew = try unratedBrew(in: store, entry: entry)
        let model = RatingFormModel(brew: brew.localID, store: store)
        model.setScore(3, for: .sweetness)
        XCTAssertNil(model.referenceLine(for: .sweetness))
    }

    func testABrewOpenedWithARatingShowsItsLinesAtOnce() throws {
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        let brew = try unratedBrew(in: store, entry: entry)
        try store.writeAndSave {
            try store.sameItem(brew).setRating(values(4))
        }
        let model = RatingFormModel(brew: brew.localID, store: store)
        XCTAssertNotNil(model.referenceLine(for: .overall))
        XCTAssertNil(model.referenceLine(for: .sweetness))
    }

    func testABagWithoutAReferenceShowsNothing() throws {
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        // The bag's own species has no published group (ADR 0050 addendum): no line.
        try store.writeAndSave {
            try store.sameItem(entry).attributeOverrideIDs = BeanAttributeIDs(species: Vocabulary.Species.liberica.rawValue)
        }
        let brew = try unratedBrew(in: store, entry: entry)
        let model = RatingFormModel(brew: brew.localID, store: store)
        model.setScore(3, for: .aroma)
        XCTAssertNil(model.referenceLine(for: .aroma))
    }

    func testABagWithoutASpeciesShowsTheAssumedArabicaReference() throws {
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        try store.writeAndSave {
            try store.sameItem(entry).attributeOverrideIDs = BeanAttributeIDs(species: Vocabulary.Species.unknown.rawValue)
        }
        let brew = try unratedBrew(in: store, entry: entry)
        let model = RatingFormModel(brew: brew.localID, store: store)
        model.setScore(3, for: .aroma)
        XCTAssertEqual(model.referenceLine(for: .aroma)?.assumedArabica, true)
    }

    func testTheLineIsTheSameForEveryEntitlementAndNeedsNoNetwork() throws {
        // The model has no entitlement and no client: the reference comes from the bundled file only.
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        let brew = try unratedBrew(in: store, entry: entry)
        let model = RatingFormModel(brew: brew.localID, store: store)
        model.setScore(3, for: .aroma)
        let before = model.referenceLine(for: .aroma)
        model.setCommunityValues([.aroma: CommunityValue(mean: 2.0, raters: 12)])
        XCTAssertEqual(model.referenceLine(for: .aroma), before, "community numbers do not change or replace the reference line")
        XCTAssertNotNil(before)
    }
}
