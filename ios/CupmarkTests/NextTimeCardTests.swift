import XCTest
@testable import Cupmark

/// The "Next time" block of the result card (M12-T22): who sees what, what is read from the store, and that nothing is
/// written.
@MainActor
final class NextTimeCardTests: XCTestCase {
    private let phrases: (String) -> String? = { $0 }

    func testAPersonInTheTrialOrWithASubscriptionSeesTheChanges() {
        for state in [API.EntitlementState.trial, .subscribed] {
            XCTAssertEqual(
                NextTimeState.state(changes: ["grind_finer", "water_hotter"], entitlement: Entitlement(state: state), phrase: phrases),
                .changes(["grind_finer", "water_hotter"]),
                "\(state)"
            )
        }
    }

    func testAFreePersonSeesOneLineThatOpensThePaywall() {
        for state in [API.EntitlementState.free, .expired] {
            XCTAssertEqual(NextTimeState.state(changes: ["grind_finer"], entitlement: Entitlement(state: state), phrase: phrases), .locked, "\(state)")
        }
    }

    func testNothingShowsWithoutAdviceOrBeforeTheEntitlementIsKnown() {
        XCTAssertEqual(NextTimeState.state(changes: [], entitlement: Entitlement(state: .trial), phrase: phrases), .hidden)
        XCTAssertEqual(NextTimeState.state(changes: [], entitlement: .free, phrase: phrases), .hidden, "a free person is not shown a feature with nothing to say")
        XCTAssertEqual(NextTimeState.state(changes: ["grind_finer"], entitlement: nil, phrase: phrases), .hidden)
    }

    func testAChangeWithoutAPhraseIsLeftOut() {
        let only: (String) -> String? = { $0 == "grind_finer" ? "Grind finer" : nil }
        XCTAssertEqual(NextTimeState.state(changes: ["grind_finer", "mystery"], entitlement: Entitlement(state: .trial), phrase: only), .changes(["grind_finer"]))
        XCTAssertEqual(NextTimeState.state(changes: ["mystery"], entitlement: Entitlement(state: .trial), phrase: only), .hidden)
    }

    func testTheCardWithAdviceStaysLongerButNotWithVoiceOver() {
        XCTAssertEqual(RatingResultClosing.automatic(voiceOver: false), .seconds(5), "without advice nothing changes")
        XCTAssertEqual(RatingResultClosing.automatic(voiceOver: false, withAdvice: true), .seconds(10))
        XCTAssertNil(RatingResultClosing.automatic(voiceOver: true, withAdvice: true))
    }

    func testTheChangesAreReadFromTheStoreAndNothingIsWritten() throws {
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        var brew = try StoredBrew(try StoreFixtures.brewInput(brewedAt: "2026-11-25T08:00:00.000Z", rated: false), serverID: StoreFixtures.brewID)
        try store.addBrew(&brew, shelfEntry: entry, syncState: .synced)
        try brew.setRating(RatingValues(scores: ["overall": 2.5], intensities: ["acidity": "high"]))
        let queued = try store.outboxOperations().count
        let ratingBefore = brew.ratingData

        let changes = RatingResult.nextTimeChanges(for: brew, store: store)
        let expected = DialInRules.bundled.rules[brew.methodID]?.first { $0.criterion == "acidity" && $0.direction == .tooHigh }?.changes.first
        if let expected, let method = Vocabulary.Method(rawValue: brew.methodID), let field = DialInRules.bundled.changes[expected]?.field, method.allows(field) {
            XCTAssertEqual(changes.first, expected)
        }
        XCTAssertLessThanOrEqual(changes.count, 2)
        XCTAssertEqual(brew.ratingData, ratingBefore, "the saved rating is untouched")
        XCTAssertEqual(try store.outboxOperations().count, queued, "reading queues nothing")
    }

    func testAnEarlierBrewOfAnotherMethodIsNotUsed() throws {
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        var brew = try StoredBrew(try StoreFixtures.brewInput(brewedAt: "2026-11-25T08:00:00.000Z", rated: false), serverID: StoreFixtures.brewID)
        try store.addBrew(&brew, shelfEntry: entry, syncState: .synced)
        try store.writeAndSave {
            try store.sameItem(brew).setRating(RatingValues(scores: ["overall": 2.5], intensities: ["acidity": "high"]))
        }
        let alone = RatingResult.nextTimeChanges(for: brew, store: store)
        var other = try StoredBrew(try StoreFixtures.brewInput(brewedAt: "2026-11-24T08:00:00.000Z", rated: false), serverID: StoreFixtures.brewID)
        other.methodID = brew.methodID == "v60" ? "chemex" : "v60"
        try store.addBrew(&other, shelfEntry: entry, syncState: .synced)
        XCTAssertEqual(RatingResult.nextTimeChanges(for: brew, store: store), alone)
    }
}

/// The timer of the result card knows whether advice shows (the entitlement is read before the wait starts).
@MainActor
final class ResultCardTimerTests: XCTestCase {
    private func wait(changes: [String], entitlement: Entitlement, voiceOver: Bool = false) async -> (waited: [Duration], closed: Int, seen: Entitlement?) {
        var waited: [Duration] = []
        var closed = 0
        var seen: Entitlement?
        await RatingResultClosing.runCard(
            changes: changes,
            loadEntitlement: { entitlement },
            onEntitlement: { seen = $0 },
            voiceOver: voiceOver,
            phrase: { $0 },
            sleep: { waited.append($0) },
            close: { closed += 1 }
        )
        return (waited, closed, seen)
    }

    func testTheCardWithAdviceWaitsTenSecondsForATrialAndAFreePerson() async {
        for state in [API.EntitlementState.trial, .subscribed, .free] {
            let run = await wait(changes: ["grind_finer"], entitlement: Entitlement(state: state))
            XCTAssertEqual(run.waited, [.seconds(10)], "\(state)")
            XCTAssertEqual(run.closed, 1)
            XCTAssertEqual(run.seen?.state, state)
        }
    }

    func testTheCardWithoutAdviceWaitsFiveSeconds() async {
        let run = await wait(changes: [], entitlement: Entitlement(state: .trial))
        XCTAssertEqual(run.waited, [.seconds(5)])
    }

    func testVoiceOverNeverClosesIt() async {
        let run = await wait(changes: ["grind_finer"], entitlement: Entitlement(state: .trial), voiceOver: true)
        XCTAssertTrue(run.waited.isEmpty)
        XCTAssertEqual(run.closed, 0)
    }
}
