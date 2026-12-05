import XCTest
@testable import Cupmark

/// The taste reference (M2-T92, ADR 0050): the lookup by the fallback order, the roast tendencies
/// with the species override, the roast scale, the defensive decoding of the bundled file, and the
/// committed file itself. Fixtures are small synthetic files; vocabulary values come from the
/// generated enums.
final class TasteReferenceTests: XCTestCase {
    private var appBundle: Bundle { Bundle(for: AppBundleToken.self) }

    private func bundledData() throws -> Data {
        let url = try XCTUnwrap(appBundle.url(forResource: TasteReferenceSet.resourceName, withExtension: "json"), "taste.v1.json is not bundled")
        return try Data(contentsOf: url)
    }

    private func bundledSet() throws -> TasteReferenceSet {
        try TasteReferenceSet.decode(try bundledData())
    }

    // MARK: - Synthetic files

    private func criteria(_ low: Double) -> [String: Any] {
        var result: [String: Any] = [:]
        for name in ["aroma", "flavour", "aftertaste", "acidity", "body", "balance", "overall"] {
            result[name] = ["p10": low, "median": low + 0.3, "p90": low + 0.8]
        }
        return result
    }

    private func group(_ level: String, species: String, origin: String? = nil, process: String? = nil, n: Int = 20, low: Double = 7.0) -> [String: Any] {
        var entry: [String: Any] = ["level": level, "species": species, "n": n, "criteria": criteria(low)]
        if let origin {
            entry["origin"] = origin
        }
        if let process {
            entry["process"] = process
        }
        return entry
    }

    private var scale: [String: Any] {
        let swatches = ["#B98B54", "#96653A", "#70462A", "#4C2E1C", "#2C1B12"]
        let levels: [[String: Any]] = zip(Vocabulary.RoastLevel.allCases, swatches).map { level, swatch in
            ["id": level.rawValue, "label_id": "roast_scale.\(level.rawValue)", "swatch": swatch]
        }
        return ["source_id": "test", "levels": levels]
    }

    private var tendencies: [String: Any] {
        var byRoast: [String: Any] = [:]
        for level in Vocabulary.RoastLevel.allCases {
            let body: [String: Any] = ["level": "medium", "roast_independent": true]
            let dimensions: [String: Any] = [
                "acidity": ["level": "high", "also": "medium"] as [String: String],
                "body": body,
                "bitterness": ["level": "low"] as [String: String],
            ]
            byRoast[level.rawValue] = dimensions
        }
        return [
            "status": "estimate_pending_expert_review",
            "by_roast": byRoast,
            "species_overrides": ["robusta": ["acidity": ["level": "low"], "bitterness": ["level": "high"]]],
        ]
    }

    private func file(
        kind: String = "reference_taste",
        formatVersion: Int = 1,
        vocabularyVersion: Int = Vocabulary.version,
        groups: [[String: Any]],
        tendencies: [String: Any]? = nil,
        scale: [String: Any]? = nil
    ) throws -> Data {
        var object: [String: Any] = [
            "kind": kind,
            "format_version": formatVersion,
            "vocabulary_version": vocabularyVersion,
            "groups": groups,
        ]
        object["roast_tendencies"] = tendencies ?? self.tendencies
        object["roast_scale"] = scale ?? self.scale
        return try JSONSerialization.data(withJSONObject: object)
    }

    /// Every level for arabica from Ethiopia, washed, plus robusta.
    private func fullSet() throws -> TasteReferenceSet {
        try TasteReferenceSet.decode(try file(groups: [
            group("species_origin_process", species: "arabica", origin: "ethiopia", process: "washed", n: 22, low: 7.5),
            group("species_origin", species: "arabica", origin: "ethiopia", n: 44, low: 7.4),
            group("species_origin", species: "arabica", origin: "kenya", n: 25, low: 7.3),
            group("species_process", species: "arabica", process: "washed", n: 800, low: 7.2),
            group("species_process", species: "arabica", process: "natural", n: 250, low: 7.1),
            group("species", species: "arabica", n: 1300, low: 7.0),
            group("species", species: "robusta", n: 28, low: 7.6),
        ]))
    }

    // MARK: - The fallback order

    func testTheMostSpecificGroupWinsAndEveryLevelFallsBackToTheNextOne() throws {
        let set = try fullSet()
        func level(_ query: TasteReferenceQuery) -> TasteReferenceLevel? {
            set.match(for: query)?.group.level
        }
        XCTAssertEqual(level(TasteReferenceQuery(species: .arabica, origin: .ethiopia, process: .washed)), .speciesOriginProcess)
        // No group for Ethiopia and natural: the species and origin group.
        XCTAssertEqual(level(TasteReferenceQuery(species: .arabica, origin: .ethiopia, process: .natural)), .speciesOrigin)
        // No group for Brazil: the species and process group.
        XCTAssertEqual(level(TasteReferenceQuery(species: .arabica, origin: .brazil, process: .washed)), .speciesProcess)
        XCTAssertEqual(level(TasteReferenceQuery(species: .arabica, origin: .ethiopia)), .speciesOrigin)
        XCTAssertEqual(level(TasteReferenceQuery(species: .arabica, process: .natural)), .speciesProcess)
        // Nothing more specific: the species.
        XCTAssertEqual(level(TasteReferenceQuery(species: .arabica, origin: .brazil, process: .honey)), .species)
        XCTAssertEqual(level(TasteReferenceQuery(species: .arabica)), .species)
        let sop = try XCTUnwrap(set.match(for: TasteReferenceQuery(species: .arabica, origin: .ethiopia, process: .washed)))
        XCTAssertEqual(sop.group.n, 22)
        XCTAssertEqual(sop.group.origin, .ethiopia)
        XCTAssertEqual(sop.group.process, .washed)
    }

    func testAnOriginWithoutAGroupNeverImpliesAnOriginMatch() throws {
        let set = try fullSet()
        // An Indonesian island has no group: the species and process group answers, and says so by its level.
        let island = try XCTUnwrap(set.match(for: TasteReferenceQuery(species: .arabica, origin: .sumatra, process: .washed)))
        XCTAssertEqual(island.group.level, .speciesProcess)
        XCTAssertNil(island.group.origin)
        let bare = try XCTUnwrap(set.match(for: TasteReferenceQuery(species: .arabica, origin: .sumatra)))
        XCTAssertEqual(bare.group.level, .species)
        XCTAssertNil(bare.group.origin)
        XCTAssertNil(bare.group.process)
    }

    func testAnUnpublishedSpeciesGivesNothingAndAnEmptySetSaysNothing() throws {
        let set = try fullSet()
        for species in [Vocabulary.Species.other, .arabicaRobustaBlend, .liberica, .excelsa] {
            let query = TasteReferenceQuery(species: species, origin: .ethiopia, process: .washed, roastLevel: .light)
            XCTAssertNil(set.match(for: query), species.rawValue)
            XCTAssertEqual(set.unavailableSpecies(for: query), species, "the screen says no reference exists for \(species.rawValue)")
        }
        XCTAssertNil(TasteReferenceSet.empty.match(for: TasteReferenceQuery(species: .arabica)))
        XCTAssertNil(TasteReferenceSet.empty.match(for: TasteReferenceQuery()))
        XCTAssertNil(TasteReferenceSet.empty.unavailableSpecies(for: TasteReferenceQuery(species: .liberica)), "an unusable file says nothing")
    }

    /// M2-T97: most coffee is arabica, so a bag with no species gets the arabica reference, marked as assumed.
    func testABagWithoutASpeciesGetsTheArabicaReferenceMarkedAsAssumed() throws {
        let set = try fullSet()
        let bare = try XCTUnwrap(set.match(for: TasteReferenceQuery()))
        XCTAssertTrue(bare.assumedArabica)
        XCTAssertEqual(bare.group.species, .arabica)
        XCTAssertEqual(bare.group.level, .species)
        XCTAssertFalse(bare.isStandardRobusta)
        XCTAssertNil(set.unavailableSpecies(for: TasteReferenceQuery()), "no species is not a species without a reference")
        // The species `unknown` behaves like not set (ADR 0050 addendum of 2026-12-01).
        let unknown = try XCTUnwrap(set.match(for: TasteReferenceQuery(species: .unknown, roastLevel: .light)))
        XCTAssertTrue(unknown.assumedArabica)
        XCTAssertEqual(unknown.group.species, .arabica)
        XCTAssertNil(set.unavailableSpecies(for: TasteReferenceQuery(species: .unknown)))
        // The other attributes still narrow the assumed group.
        let narrowed = try XCTUnwrap(set.match(for: TasteReferenceQuery(origin: .ethiopia, process: .washed, roastLevel: .light)))
        XCTAssertTrue(narrowed.assumedArabica)
        XCTAssertEqual(narrowed.group.level, .speciesOriginProcess)
        XCTAssertTrue(narrowed.showsRoastScale)
        // A set species, arabica or not, is never assumed.
        XCTAssertFalse(try XCTUnwrap(set.match(for: TasteReferenceQuery(species: .arabica))).assumedArabica)
        XCTAssertFalse(try XCTUnwrap(set.match(for: TasteReferenceQuery(species: .robusta))).assumedArabica)
        XCTAssertTrue(try XCTUnwrap(set.match(for: TasteReferenceQuery(species: .robusta))).isStandardRobusta)
        // A set with no arabica group has nothing to assume.
        let robustaOnly = try TasteReferenceSet.decode(try file(groups: [group("species", species: "robusta", n: 28)]))
        XCTAssertNil(robustaOnly.match(for: TasteReferenceQuery()))
        XCTAssertNil(robustaOnly.unavailableSpecies(for: TasteReferenceQuery()))
        XCTAssertEqual(robustaOnly.unavailableSpecies(for: TasteReferenceQuery(species: .arabica)), .arabica)
    }

    func testTheNoReferenceLineNamesTheSpecies() {
        let spread = ReferenceSpread(p10: 7.0, median: 7.5, p90: 8.0)
        let assumed = ReferenceText.spoken(spread, locale: Locale(identifier: "en_US"), assumed: true)
        XCTAssertTrue(assumed.contains("assumed"), assumed)
        let english = L10n.referenceUnavailable(species: "Liberica")
        XCTAssertTrue(english.contains("Liberica"), english)
        XCTAssertFalse(english.contains("reference_card"), "the key is in the catalogue: \(english)")
    }

    func testTheRangesHaveNoSweetnessAndKeepTheirNumbers() throws {
        let set = try fullSet()
        let match = try XCTUnwrap(set.match(for: TasteReferenceQuery(species: .arabica, origin: .ethiopia, process: .washed)))
        XCTAssertNil(match.range(for: .sweetness))
        let aroma = try XCTUnwrap(match.range(for: .aroma))
        XCTAssertEqual(aroma.p10, 7.5, accuracy: 0.0001)
        XCTAssertEqual(aroma.median, 7.8, accuracy: 0.0001)
        XCTAssertEqual(aroma.p90, 8.3, accuracy: 0.0001)
        XCTAssertEqual(match.group.ranges.count, 7)
    }

    // MARK: - Roast: scale and tendencies

    func testTheRoastLevelGivesTheScaleAndTheAcidityAndBitternessTendenciesButNotBody() throws {
        let set = try fullSet()
        let match = try XCTUnwrap(set.match(for: TasteReferenceQuery(species: .arabica, origin: .ethiopia, process: .washed, roastLevel: .light)))
        XCTAssertTrue(match.showsRoastScale)
        XCTAssertEqual(match.roastScale.map(\.level), Vocabulary.RoastLevel.allCases)
        XCTAssertEqual(match.tendencyRows.map(\.dimension), [.acidity, .bitterness], "body is roast independent: no row")
        let acidity = try XCTUnwrap(match.tendencies[.acidity])
        XCTAssertEqual(acidity.levels, [.medium, .high], "a span lists its levels lowest first")
        XCTAssertTrue(acidity.spans(.high))
        XCTAssertTrue(acidity.spans(.medium))
        XCTAssertFalse(acidity.spans(.low))
        let bitterness = try XCTUnwrap(match.tendencies[.bitterness])
        XCTAssertEqual(bitterness.levels, [.low])
        XCTAssertNil(match.tendencies[.body])
    }

    func testAnUnknownRoastLevelHasNoScaleAndNoTendenciesButTheRangesStay() throws {
        let set = try fullSet()
        let match = try XCTUnwrap(set.match(for: TasteReferenceQuery(species: .arabica, origin: .ethiopia, process: .washed)))
        XCTAssertNil(match.roastLevel)
        XCTAssertFalse(match.showsRoastScale)
        XCTAssertTrue(match.tendencies.isEmpty)
        XCTAssertTrue(match.tendencyRows.isEmpty)
        XCTAssertNotNil(match.range(for: .aroma))
    }

    func testRobustaIsTheStandardRobustaAndTakesTheSpeciesOverride() throws {
        let set = try fullSet()
        let robusta = try XCTUnwrap(set.match(for: TasteReferenceQuery(species: .robusta, origin: .uganda, process: .natural, roastLevel: .light)))
        XCTAssertTrue(robusta.isStandardRobusta)
        XCTAssertEqual(robusta.group.level, .species, "never an origin or process match")
        XCTAssertEqual(robusta.group.n, 28)
        XCTAssertEqual(robusta.tendencies[.acidity]?.levels, [.low])
        XCTAssertEqual(robusta.tendencies[.bitterness]?.levels, [.high])
        XCTAssertNil(robusta.tendencies[.body])
        let arabica = try XCTUnwrap(set.match(for: TasteReferenceQuery(species: .arabica, roastLevel: .light)))
        XCTAssertFalse(arabica.isStandardRobusta)
    }

    // MARK: - The query

    func testTheQueryReadsTheAttributesOfABeanAndOfThePicks() {
        let rows = [
            BeanAttributeRow(field: .origin, valueID: Vocabulary.Origin.kenya.rawValue, source: .operatorSet),
            BeanAttributeRow(field: .species, valueID: Vocabulary.Species.arabica.rawValue, source: .picked),
            BeanAttributeRow(field: .process, valueID: Vocabulary.Process.washed.rawValue, source: .picked),
            BeanAttributeRow(field: .roastLevel, valueID: Vocabulary.RoastLevel.medium.rawValue, source: .picked),
            BeanAttributeRow(field: .variety, valueID: Vocabulary.Variety.allCases[0].rawValue, source: .picked),
        ]
        let expected = TasteReferenceQuery(species: .arabica, origin: .kenya, process: .washed, roastLevel: .medium)
        XCTAssertEqual(TasteReferenceQuery(rows: rows), expected)
        XCTAssertEqual(TasteReferenceQuery(attributes: API.BeanAttributes(process: .washed, roastLevel: .medium, origin: .kenya, species: .arabica)), expected)
        XCTAssertEqual(TasteReferenceQuery(rows: []), TasteReferenceQuery())
        XCTAssertEqual(TasteReferenceQuery(attributes: API.BeanAttributes()), TasteReferenceQuery())
    }

    // MARK: - Defensive decoding

    func testAFileThatCannotBeUsedIsRefusedAsAWhole() throws {
        XCTAssertThrowsError(try TasteReferenceSet.decode(Data("not json".utf8))) { error in
            XCTAssertEqual(error as? TasteReferenceError, .invalidJSON)
        }
        XCTAssertThrowsError(try TasteReferenceSet.decode(Data("{}".utf8))) { error in
            XCTAssertEqual(error as? TasteReferenceError, .invalidJSON)
        }
        XCTAssertThrowsError(try TasteReferenceSet.decode(try file(kind: "reference_recipes", groups: []))) { error in
            XCTAssertEqual(error as? TasteReferenceError, .unsupportedFormat)
        }
        XCTAssertThrowsError(try TasteReferenceSet.decode(try file(formatVersion: 2, groups: []))) { error in
            XCTAssertEqual(error as? TasteReferenceError, .unsupportedFormat)
        }
        XCTAssertThrowsError(try TasteReferenceSet.decode(try file(vocabularyVersion: Vocabulary.version + 1, groups: []))) { error in
            XCTAssertEqual(error as? TasteReferenceError, .newerVocabulary)
        }
    }

    func testAnEntryWithAnUnknownIdOrABrokenNumberIsLeftOutAlone() throws {
        var unorderedCriteria = criteria(7.0)
        unorderedCriteria["aroma"] = ["p10": 8.0, "median": 7.0, "p90": 7.5]
        var unknownCriterion = criteria(7.0)
        unknownCriterion["umami"] = ["p10": 7.0, "median": 7.1, "p90": 7.2]
        var outOfScale = criteria(7.0)
        outOfScale["body"] = ["p10": 7.0, "median": 7.1, "p90": 11.0]
        var withSweetness = criteria(7.0)
        withSweetness["sweetness"] = ["p10": 10, "median": 10, "p90": 10]
        let good = group("species", species: "arabica", n: 100)
        var unorderedGroup = group("species_origin", species: "arabica", origin: "kenya")
        unorderedGroup["criteria"] = unorderedCriteria
        var unknownCriterionGroup = group("species_origin", species: "arabica", origin: "ethiopia")
        unknownCriterionGroup["criteria"] = unknownCriterion
        var outOfScaleGroup = group("species_process", species: "arabica", process: "natural")
        outOfScaleGroup["criteria"] = outOfScale
        var sweetnessGroup = group("species_process", species: "arabica", process: "washed")
        sweetnessGroup["criteria"] = withSweetness
        let data = try file(groups: [
            good,
            group("species_origin", species: "arabica", origin: "atlantis"),
            group("species_origin", species: "yeti", origin: "kenya"),
            group("species_process", species: "arabica", process: "fermented_in_a_barrel"),
            group("moon", species: "arabica"),
            // The attributes do not fit the level.
            group("species_origin_process", species: "arabica", origin: "kenya"),
            group("species", species: "robusta", origin: "uganda"),
            group("species_origin", species: "robusta", origin: "uganda", n: 0),
            unorderedGroup,
            unknownCriterionGroup,
            outOfScaleGroup,
            sweetnessGroup,
            // A second group of the same key is dropped.
            group("species", species: "arabica", n: 5),
        ])
        let set = try TasteReferenceSet.decode(data)
        XCTAssertEqual(set.groups.count, 2, "the good group and the one with a sweetness entry")
        XCTAssertEqual(set.skippedEntries, 11)
        let match = try XCTUnwrap(set.match(for: TasteReferenceQuery(species: .arabica, process: .washed)))
        XCTAssertEqual(match.group.level, .speciesProcess)
        XCTAssertNil(match.range(for: .sweetness), "sweetness is never a range")
        XCTAssertEqual(try XCTUnwrap(set.match(for: TasteReferenceQuery(species: .arabica))).group.n, 100)
    }

    func testABrokenTendencyOrSwatchIsLeftOutAlone() throws {
        let brokenTendencies: [String: Any] = [
            "by_roast": [
                "light": [
                    "acidity": ["level": "high"],
                    "bitterness": ["level": "low", "also": "high"],
                ],
                "toasted": ["acidity": ["level": "high"]],
                "dark": ["acidity": ["level": "sparkling"], "bitterness": ["level": "high"]],
            ],
            "species_overrides": ["robusta": ["acidity": ["level": "low"]]],
        ]
        let brokenScale: [String: Any] = [
            "levels": [
                ["id": "light", "label_id": "roast_scale.light", "swatch": "#B98B54"],
                ["id": "medium", "label_id": "roast_scale.medium", "swatch": "brown"],
                ["id": "dark", "label_id": "roast_scale.dark", "swatch": "#+12345"],
                ["id": "burnt", "label_id": "roast_scale.burnt", "swatch": "#000000"],
            ],
        ]
        let set = try TasteReferenceSet.decode(try file(
            groups: [group("species", species: "arabica"), group("species", species: "robusta")],
            tendencies: brokenTendencies,
            scale: brokenScale
        ))
        XCTAssertEqual(set.roastScale.map(\.level), [.light])
        let light = try XCTUnwrap(set.match(for: TasteReferenceQuery(species: .arabica, roastLevel: .light)))
        XCTAssertEqual(light.tendencies.count, 1, "the span of low to high is not adjacent")
        XCTAssertEqual(light.tendencies[.acidity]?.levels, [.high])
        let dark = try XCTUnwrap(set.match(for: TasteReferenceQuery(species: .arabica, roastLevel: .dark)))
        XCTAssertEqual(dark.tendencies.count, 1)
        XCTAssertEqual(dark.tendencies[.bitterness]?.levels, [.high])
        XCTAssertFalse(dark.showsRoastScale, "dark has no valid swatch here")
        XCTAssertGreaterThanOrEqual(set.skippedEntries, 6)
    }

    func testAFileWithoutTendenciesOrAScaleStillGivesTheRanges() throws {
        var object: [String: Any] = [
            "kind": "reference_taste", "format_version": 1, "vocabulary_version": Vocabulary.version,
            "groups": [group("species", species: "arabica")],
        ]
        let set = try TasteReferenceSet.decode(try JSONSerialization.data(withJSONObject: object))
        let match = try XCTUnwrap(set.match(for: TasteReferenceQuery(species: .arabica, roastLevel: .light)))
        XCTAssertTrue(match.tendencies.isEmpty)
        XCTAssertFalse(match.showsRoastScale)
        XCTAssertNotNil(match.range(for: .aroma))
        object["roast_tendencies"] = "nonsense"
        object["roast_scale"] = 7
        let lenient = try TasteReferenceSet.decode(try JSONSerialization.data(withJSONObject: object))
        XCTAssertEqual(lenient.groups.count, 1)
    }

    func testAMissingResourceGivesAnEmptySet() throws {
        let folder = FileManager.default.temporaryDirectory.appending(path: "CupmarkEmptyBundle-\(UUID().uuidString).bundle", directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: folder) }
        let bundle = try XCTUnwrap(Bundle(url: folder))
        let set = TasteReferenceSet.load(from: bundle)
        XCTAssertTrue(set.isEmpty)
        XCTAssertNil(set.match(for: TasteReferenceQuery(species: .arabica)))
    }

    // MARK: - The committed file

    func testTheBundledFileDecodesWithoutLosingAnEntry() throws {
        let raw = try XCTUnwrap(JSONSerialization.jsonObject(with: try bundledData()) as? [String: Any])
        let rawGroups = try XCTUnwrap(raw["groups"] as? [[String: Any]])
        let set = try bundledSet()
        XCTAssertGreaterThanOrEqual(rawGroups.count, 30)
        XCTAssertEqual(set.groups.count, rawGroups.count, "every group of the committed file is usable")
        XCTAssertEqual(set.skippedEntries, 0)
        // Its numbers are on the scale of its own version, v5 (1 to 10), and are converted when read (M2-T138); the app
        // bundles v6 since M2-T140. Never a newer version than the app's.
        let version = try XCTUnwrap(raw["vocabulary_version"] as? Int)
        XCTAssertLessThanOrEqual(version, Vocabulary.version, "a newer vocabulary needs a newer app")
        XCTAssertEqual(version, 5)
        XCTAssertEqual(set.roastScale.map(\.level), Vocabulary.RoastLevel.allCases, "five steps in order")
        let floor = try XCTUnwrap(raw["min_group_n"] as? Int)
        for group in set.groups {
            XCTAssertGreaterThanOrEqual(group.n, floor)
            XCTAssertNil(group.ranges[.sweetness])
            XCTAssertEqual(group.ranges.count, 7, "seven criteria, no sweetness")
        }
    }

    /// M2-T97 (the owner's arabica, light roast bean showed no reference): the file really is in the app bundle and
    /// loads through the path the screens use, and a bare species and roast level matches the species group.
    func testTheAppBundleLoadsTheReferenceAndArabicaWithALightRoastMatchesTheSpeciesGroup() throws {
        let loaded = TasteReferenceSet.load(from: appBundle)
        XCTAssertFalse(loaded.isEmpty, "the bundled taste reference loads in the app")
        XCTAssertEqual(loaded.skippedEntries, 0)
        XCTAssertFalse(TasteReferenceSet.bundled.isEmpty, "the set the screens read is not empty")
        let match = try XCTUnwrap(TasteReferenceSet.bundled.match(for: TasteReferenceQuery(species: .arabica, roastLevel: .light)))
        XCTAssertEqual(match.group.level, .species)
        XCTAssertFalse(match.assumedArabica)
        XCTAssertTrue(match.showsRoastScale)
        XCTAssertEqual(match.tendencyRows.map(\.dimension), [.acidity, .bitterness])
        XCTAssertEqual(match.group.ranges.count, 7)
    }

    func testTheBundledFileAnswersTheCasesOfTheOwnersRequest() throws {
        let set = try bundledSet()
        // A species-level group exists for both published species.
        XCTAssertNotNil(set.match(for: TasteReferenceQuery(species: .arabica)))
        let robusta = try XCTUnwrap(set.match(for: TasteReferenceQuery(species: .robusta, origin: .ethiopia, process: .washed, roastLevel: .medium)))
        XCTAssertEqual(robusta.group.level, .species)
        XCTAssertTrue(robusta.isStandardRobusta)
        XCTAssertEqual(robusta.tendencies[.acidity]?.levels, [.low])
        XCTAssertEqual(robusta.tendencies[.bitterness]?.levels, [.high])
        XCTAssertNil(robusta.tendencies[.body])
        // An Indonesian island has no group of its own.
        let island = try XCTUnwrap(set.match(for: TasteReferenceQuery(species: .arabica, origin: .sumatra, process: .washed, roastLevel: .dark)))
        XCTAssertEqual(island.group.level, .speciesProcess)
        XCTAssertNil(island.group.origin)
        // Roast: body is never a tendency; acidity falls and bitterness rises from light to dark.
        let light = try XCTUnwrap(set.match(for: TasteReferenceQuery(species: .arabica, roastLevel: .light)))
        let dark = try XCTUnwrap(set.match(for: TasteReferenceQuery(species: .arabica, roastLevel: .dark)))
        XCTAssertEqual(light.tendencyRows.map(\.dimension), [.acidity, .bitterness])
        XCTAssertEqual(dark.tendencyRows.map(\.dimension), [.acidity, .bitterness])
        XCTAssertEqual(light.tendencies[.acidity]?.levels, [.high])
        XCTAssertEqual(dark.tendencies[.bitterness]?.levels, [.high])
        for species in [Vocabulary.Species.other, .arabicaRobustaBlend, .liberica, .excelsa] {
            XCTAssertNil(set.match(for: TasteReferenceQuery(species: species, roastLevel: .light)), species.rawValue)
        }
    }

    // MARK: - The words of the numbers

    func testTheRangeIsWrittenInTheDeviceDecimals() {
        let spread = ReferenceSpread(p10: 7.0, median: 7.5, p90: 8.0)
        let english = ReferenceText.spoken(spread, locale: Locale(identifier: "en_US"))
        XCTAssertTrue(english.contains("7.0"), english)
        XCTAssertTrue(english.contains("8.0"), english)
        let german = ReferenceText.spoken(spread, locale: Locale(identifier: "de_DE"))
        XCTAssertTrue(german.contains("7,0"), german)
        XCTAssertTrue(german.contains("8,0"), german)
        let plain = ReferenceText.range(spread, locale: Locale(identifier: "de_DE"))
        XCTAssertTrue(plain.contains("7,0"), plain)
        XCTAssertFalse(plain.contains("."), plain)
    }
}
