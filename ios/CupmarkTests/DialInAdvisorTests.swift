import XCTest
@testable import Cupmark

/// The dial-in rules and the advisor (M12-T21, ADR 0083 point e): rules from the bundled reference file, changes chosen
/// from a rated brew and the earlier brews of the same bean and method.
final class DialInAdvisorTests: XCTestCase {
    private let advisor = DialInAdvisor(rules: .bundled, scale: Vocabulary.Ranges.scale)
    private let start = Date(timeIntervalSince1970: 1_800_000_000)

    private func brew(
        _ method: String = "espresso",
        day: Int = 0,
        grind: Double? = 5,
        temp: Int? = 93,
        time: Int? = 27,
        dose: Int? = 180,
        intensities: [String: String] = [:],
        scores: [String: Double] = [:]
    ) -> DialInBrew {
        DialInBrew(
            methodID: method,
            brewedAt: start.addingTimeInterval(Double(day) * 86_400),
            doseDg: dose,
            waterTempC: temp,
            brewTimeS: time,
            grindNormalised: grind,
            intensities: intensities,
            scores: scores
        )
    }

    // MARK: - The bundled file

    func testTheBundledRulesLoadAndCoverTheMethodsOfTheVocabulary() {
        let rules = DialInRules.bundled
        XCTAssertFalse(rules.isEmpty, "the bundled dial-in file could not be used")
        XCTAssertEqual(Set(rules.rules.keys), Set(Vocabulary.Method.allCases.map(\.rawValue)))
        for (method, list) in rules.rules {
            for rule in list {
                for id in rule.changes {
                    XCTAssertNotNil(rules.changes[id], "\(method): the rule names an unknown change \(id)")
                }
            }
        }
    }

    func testEveryChangeOfTheFileHasAPhraseInBothLanguagesAndNoPhraseIsLeftOver() throws {
        let bundle = Bundle(for: AppBundleToken.self)
        for language in ["en", "de"] {
            let path = try XCTUnwrap(bundle.path(forResource: language, ofType: "lproj"))
            let localised = try XCTUnwrap(Bundle(path: path))
            for id in DialInRules.bundled.changes.keys {
                XCTAssertNotNil(DialInPhrases.phrase(for: id, bundle: localised), "\(id) has no \(language) phrase")
            }
        }
        let url = try XCTUnwrap(bundle.url(forResource: "DialInPhrases", withExtension: "strings", subdirectory: "en.lproj"), "no compiled DialInPhrases table")
        let table = try XCTUnwrap(NSDictionary(contentsOf: url) as? [String: String])
        XCTAssertEqual(Set(table.keys), Set(DialInRules.bundled.changes.keys.map(DialInPhrases.key(for:))))
    }

    func testAFileOfAnotherFormatGivesNoRules() {
        XCTAssertNil(DialInRules.decode(Data("not json".utf8)))
        XCTAssertNil(DialInRules.decode(Data(#"{"kind":"other","version":1,"vocabulary_version":7,"changes":[],"rules":{}}"#.utf8)))
        XCTAssertNil(DialInRules.decode(Data(#"{"kind":"dialin_rules","version":2,"vocabulary_version":7,"changes":[],"rules":{}}"#.utf8)))
        XCTAssertNil(DialInRules.decode(Data(#"{"kind":"dialin_rules","version":1,"vocabulary_version":999,"changes":[],"rules":{}}"#.utf8)))
    }

    // MARK: - Advice

    func testTooSourGivesFinerThenHotter() {
        let sour = brew(intensities: ["acidity": "high"], scores: ["overall": 2.5])
        XCTAssertEqual(advisor.changes(for: sour), ["grind_finer", "water_hotter"])
    }

    func testTooBitterGivesCoarserThenCooler() {
        let bitter = brew(intensities: ["bitterness": "high"], scores: ["overall": 2.5])
        XCTAssertEqual(advisor.changes(for: bitter), ["grind_coarser", "water_cooler"])
    }

    func testMediumIntensitiesAndAnUnratedBrewGiveNothing() {
        XCTAssertEqual(advisor.changes(for: brew(intensities: ["acidity": "medium", "body": "medium", "bitterness": "medium"])), [])
        XCTAssertEqual(advisor.changes(for: brew()), [])
    }

    func testALowSweetnessScoreIsAProblemOnlyInTheLowestQuarterOfTheScale() {
        XCTAssertEqual(advisor.changes(for: brew(scores: ["sweetness": 2.0])), ["grind_finer", "water_hotter"])
        XCTAssertEqual(advisor.changes(for: brew(scores: ["sweetness": 3.0])), [])
    }

    func testAtMostTwoChangesComeBack() {
        let sour = brew(intensities: ["acidity": "high", "body": "low"], scores: ["overall": 2])
        XCTAssertLessThanOrEqual(advisor.changes(for: sour).count, DialInAdvisor.maximumChanges)
    }

    func testTwoProblemsThatPullOppositeWaysDoNotCancelIntoContradictoryAdvice() {
        // Sour and bitter at once: finer (for sour) and coarser (for bitter) cannot both be advised.
        let both = brew(intensities: ["acidity": "high", "bitterness": "high"], scores: ["overall": 2])
        let changes = advisor.changes(for: both)
        XCTAssertFalse(changes.contains("grind_finer") && changes.contains("grind_coarser"), "\(changes)")
        XCTAssertFalse(changes.contains("water_hotter") && changes.contains("water_cooler"), "\(changes)")
    }

    // MARK: - History

    func testAChangeTriedBeforeAndRatedWorseIsNotRepeated() {
        let first = brew(day: 0, grind: 6, intensities: ["acidity": "high"], scores: ["overall": 3.5])
        // Finer was tried (6 to 5) and the cup got worse.
        let second = brew(day: 1, grind: 5, intensities: ["acidity": "high"], scores: ["overall": 2.5])
        let changes = advisor.changes(for: second, earlier: [first])
        XCTAssertFalse(changes.contains("grind_finer"), "\(changes)")
        XCTAssertEqual(changes, ["water_hotter", "time_longer"])
    }

    func testAChangeRatedTheSameIsNotRatedWorseAndMayBeTriedAgain() {
        let first = brew(day: 0, grind: 6, intensities: ["acidity": "high"], scores: ["overall": 3.0])
        let second = brew(day: 1, grind: 5, intensities: ["acidity": "high"], scores: ["overall": 3.0])
        XCTAssertEqual(advisor.changes(for: second, earlier: [first]).first, "grind_finer")
    }

    func testAnUnratedBrewInBetweenIsSkippedAndTheRatedOnesAreCompared() {
        // A (grind 6, 3.5) then B unrated (grind 5) then C (grind 5, 2.5): finer was tried between A and C and got worse.
        let first = brew(day: 0, grind: 6, scores: ["overall": 3.5])
        let unrated = brew(day: 1, grind: 5)
        let third = brew(day: 2, grind: 5, intensities: ["acidity": "high"], scores: ["overall": 2.5])
        let changes = advisor.changes(for: third, earlier: [first, unrated])
        XCTAssertFalse(changes.contains("grind_finer"), "\(changes)")
    }

    func testAChangeThatHelpedMayBeTriedAgain() {
        let first = brew(day: 0, grind: 6, intensities: ["acidity": "high"], scores: ["overall": 2.0])
        let second = brew(day: 1, grind: 5, intensities: ["acidity": "high"], scores: ["overall": 3.0])
        XCTAssertEqual(advisor.changes(for: second, earlier: [first]).first, "grind_finer")
    }

    func testWithNoEarlierBrewTheReferenceOrderIsUsed() {
        let sour = brew(intensities: ["acidity": "high"])
        XCTAssertEqual(advisor.changes(for: sour, earlier: []), advisor.changes(for: sour))
        XCTAssertEqual(advisor.changes(for: sour).first, DialInRules.bundled.rules["espresso"]?.first { $0.criterion == "acidity" && $0.direction == .tooHigh }?.changes.first)
    }

    func testBrewsOfAnotherMethodAndTheBrewItselfAreIgnored() {
        let sour = brew(day: 1, grind: 5, intensities: ["acidity": "high"], scores: ["overall": 2.0])
        let otherMethod = brew("v60", day: 0, grind: 6, intensities: ["acidity": "high"], scores: ["overall": 4.0])
        XCTAssertEqual(advisor.changes(for: sour, earlier: [otherMethod, sour]), advisor.changes(for: sour))
    }

    func testAnUnratedEarlierBrewIsNoEvidence() {
        let first = brew(day: 0, grind: 6)
        let second = brew(day: 1, grind: 5, intensities: ["acidity": "high"], scores: ["overall": 2.0])
        XCTAssertEqual(advisor.changes(for: second, earlier: [first]).first, "grind_finer")
    }

    // MARK: - Methods

    func testAMethodWithoutRulesGivesNone() {
        for method in ["fully_automatic", "pod_machine", "no_such_method"] {
            XCTAssertEqual(advisor.changes(for: brew(method, intensities: ["acidity": "high"], scores: ["sweetness": 1])), [], method)
        }
    }

    func testAMachineMethodNeverGetsAGrindChangeEvenFromAFileThatHasOne() throws {
        let data = Data(#"""
        {"kind":"dialin_rules","version":1,"vocabulary_version":7,
         "changes":[{"id":"grind_finer","field":"grind_normalised","effect":"decrease"},{"id":"water_hotter","field":"water_temp_c","effect":"increase"}],
         "rules":{"fully_automatic":[{"criterion":"acidity","direction":"too_high","changes":["grind_finer","water_hotter"]}],
                  "pod_machine":[{"criterion":"acidity","direction":"too_high","changes":["grind_finer","water_hotter"]}]}}
        """#.utf8)
        let rules = try XCTUnwrap(DialInRules.decode(data))
        let strict = DialInAdvisor(rules: rules, scale: Vocabulary.Ranges.scale)
        XCTAssertEqual(strict.changes(for: brew("fully_automatic", intensities: ["acidity": "high"])), ["water_hotter"])
        XCTAssertEqual(strict.changes(for: brew("pod_machine", intensities: ["acidity": "high"])), [], "a pod machine has no water temperature either")
    }

    func testAChangeForAFieldTheMethodLacksIsLeftOut() throws {
        // Cold brew has no water temperature.
        let sour = brew("cold_brew", temp: nil, intensities: ["acidity": "high"])
        let changes = advisor.changes(for: sour)
        XCTAssertFalse(changes.contains("water_hotter"))
        XCTAssertFalse(changes.contains("water_cooler"))
    }

    // MARK: - Nothing is written

    @MainActor
    func testAStoredBrewIsReadNotChanged() throws {
        let stored = StoredBrew(brewedAtMilliseconds: 1_800_000_000_000, methodID: "espresso")
        stored.grindNormalised = 5
        try stored.setRating(RatingValues(scores: ["overall": 2.5, "sweetness": 2], intensities: ["acidity": "high"]))
        let before = stored.ratingData
        let adapted = DialInBrew(stored)
        XCTAssertEqual(adapted.intensities["acidity"], "high")
        XCTAssertEqual(adapted.grindNormalised, 5)
        _ = advisor.changes(for: adapted)
        XCTAssertEqual(stored.ratingData, before)
        XCTAssertEqual(stored.syncStateRaw, SyncState.pendingCreate.rawValue)
    }
}
