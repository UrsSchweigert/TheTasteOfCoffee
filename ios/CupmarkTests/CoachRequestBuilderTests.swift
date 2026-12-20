import XCTest
@testable import Cupmark

/// What "Explain this" sends (ADR 0078 point 4): ids and bounded numbers only, built from the saved brew and the changes
/// the rules chose.
@MainActor
final class CoachRequestBuilderTests: XCTestCase {
    private func espressoBrew(in store: AccountStore, intensities: [String: String] = ["acidity": "high"], roastDate: String? = "2026-11-18") throws -> StoredBrew {
        let entry = try StoreFixtures.syncedShelfEntry(in: store, roastDate: roastDate)
        var input = try StoreFixtures.brewInput(brewedAt: "2026-11-25T08:00:00.000Z", rated: false)
        input.parameters = API.BrewParameters(
            method: .espresso,
            doseDg: 180,
            waterG: 360,
            waterTemperature: .celsius(93),
            brewTimeS: 27,
            grindNormalised: 5
        )
        var brew = try StoredBrew(input, serverID: StoreFixtures.brewID)
        try store.addBrew(&brew, shelfEntry: entry, syncState: .synced)
        try brew.setRating(RatingValues(scores: ["overall": 2.5], intensities: intensities))
        return brew
    }

    func testTheRequestHoldsTheChangesTheReadingsAndTheNumbers() throws {
        let store = try AccountStore.inMemory()
        let brew = try espressoBrew(in: store)
        let changes = RatingResult.nextTimeChanges(for: brew, store: store)
        XCTAssertFalse(changes.isEmpty)
        let request = try XCTUnwrap(CoachRequestBuilder.request(for: brew, changes: changes, language: .de))
        XCTAssertEqual(request.changeIds.map(\.rawValue), changes)
        XCTAssertEqual(request.language, .de)
        XCTAssertEqual(request.vocabularyVersion, RatingScale.shownVersion)
        XCTAssertEqual(request.parameters.method, .espresso)
        XCTAssertEqual(request.parameters.doseDg, 180)
        XCTAssertEqual(request.intensities, [API.CoachIntensityReading(dimension: .acidity, direction: .tooHigh)])
        XCTAssertNil(request.criteria, "acidity was rated through its intensity")
        XCTAssertEqual(request.daysSinceRoast, 7, "whole days, never the date")
        XCTAssertNotNil(request.roastLevel ?? request.process ?? request.origin, "the bean's ids travel when known")
    }

    func testEveryChangeIsAllowedByTheReferenceRulesForTheReadings() throws {
        let store = try AccountStore.inMemory()
        let brew = try espressoBrew(in: store)
        let changes = RatingResult.nextTimeChanges(for: brew, store: store)
        let request = try XCTUnwrap(CoachRequestBuilder.request(for: brew, changes: changes))
        let rules = try XCTUnwrap(DialInRules.bundled.rules[request.parameters.method.rawValue])
        var allowed = Set<String>()
        for reading in request.intensities ?? [] {
            for rule in rules where rule.criterion == reading.dimension.rawValue && rule.direction.rawValue == reading.direction.rawValue {
                allowed.formUnion(rule.changes)
            }
        }
        for reading in request.criteria ?? [] {
            for rule in rules where rule.criterion == reading.criterion.rawValue && rule.direction.rawValue == reading.direction.rawValue {
                allowed.formUnion(rule.changes)
            }
        }
        for change in request.changeIds {
            XCTAssertTrue(allowed.contains(change.rawValue), "\(change) is not allowed for the readings")
        }
    }

    func testAPlainCriterionCarriesItsOwnScore() throws {
        let store = try AccountStore.inMemory()
        let brew = try espressoBrew(in: store, intensities: [:])
        try brew.setRating(RatingValues(scores: ["overall": 2.5, "sweetness": 1.5]))
        let changes = RatingResult.nextTimeChanges(for: brew, store: store)
        let request = try XCTUnwrap(CoachRequestBuilder.request(for: brew, changes: changes))
        XCTAssertEqual(request.criteria?.first?.criterion, .sweetness)
        XCTAssertEqual(request.criteria?.first?.direction, .tooLow)
        XCTAssertEqual(request.criteria?.first?.score, 1.5)
    }

    func testNothingElseOfTheBrewIsInTheRequest() throws {
        let store = try AccountStore.inMemory()
        let brew = try espressoBrew(in: store)
        let changes = RatingResult.nextTimeChanges(for: brew, store: store)
        let request = try XCTUnwrap(CoachRequestBuilder.request(for: brew, changes: changes))
        let data = try JSONEncoder().encode(request)
        let text = try XCTUnwrap(String(data: data, encoding: .utf8))
        let object = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
        let allowed: Set<String> = ["vocabulary_version", "language", "parameters", "criteria", "intensities", "change_ids", "roast_level", "process", "origin", "days_since_roast"]
        XCTAssertTrue(Set(object.keys).isSubset(of: allowed), "\(object.keys)")
        for forbidden in [brew.localID.uuidString, StoreFixtures.brewID, StoreFixtures.beanID, StoreFixtures.shelfEntryID, "2026-11-25", "2026-11-18", "Bohne", "Röster", "4006381333931"] {
            XCTAssertFalse(text.contains(forbidden), "\(forbidden) is in the request")
        }
    }

    func testNoRequestWithoutChangesOrForAChangeTheContractDoesNotKnow() throws {
        let store = try AccountStore.inMemory()
        let brew = try espressoBrew(in: store)
        XCTAssertNil(CoachRequestBuilder.request(for: brew, changes: []))
        XCTAssertNil(CoachRequestBuilder.request(for: brew, changes: ["grind_finer", "mystery"]))
    }

    func testNoRequestForABrewThatShowsNoProblem() throws {
        let store = try AccountStore.inMemory()
        let brew = try espressoBrew(in: store, intensities: ["acidity": "medium"])
        XCTAssertNil(CoachRequestBuilder.request(for: brew, changes: ["grind_finer"]))
    }

    func testDaysSinceRoastIsLeftOutWithoutARoastDate() throws {
        let store = try AccountStore.inMemory()
        let brew = try espressoBrew(in: store, roastDate: nil)
        let changes = RatingResult.nextTimeChanges(for: brew, store: store)
        let request = try XCTUnwrap(CoachRequestBuilder.request(for: brew, changes: changes))
        XCTAssertNil(request.daysSinceRoast)
    }

    func testTheResultOfASavedRatingCarriesTheRequest() throws {
        let store = try AccountStore.inMemory()
        let brew = try espressoBrew(in: store)
        let result = try XCTUnwrap(RatingResult.of(brew: brew.localID, store: store))
        XCTAssertFalse(result.nextTime.isEmpty)
        XCTAssertEqual(result.coachRequest?.changeIds.map(\.rawValue), result.nextTime)
    }
}
