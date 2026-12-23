import SwiftUI
import XCTest
@testable import Cupmark

/// The "Next time" card on the screen of a rated brew (ADR 0078): when it shows and that it asks the coach again every
/// time.
@MainActor
final class RatedBrewNextTimeTests: XCTestCase {
    override func tearDown() async throws {
        CoachAvailability.shared.set(false)
    }

    private func ratedBrew(in store: AccountStore, intensities: [String: String] = ["acidity": "high"]) throws -> StoredBrew {
        let entry = try StoreFixtures.syncedShelfEntry(in: store, roastDate: "2026-11-18")
        var input = try StoreFixtures.brewInput(brewedAt: "2026-11-25T08:00:00.000Z", rated: false)
        input.parameters = API.BrewParameters(
            method: .espresso, doseDg: 180, waterG: 360, waterTemperature: .celsius(93), brewTimeS: 27, grindNormalised: 5
        )
        var brew = try StoredBrew(input, serverID: StoreFixtures.brewID)
        try store.addBrew(&brew, shelfEntry: entry, syncState: .synced)
        try brew.setRating(RatingValues(scores: ["overall": 2.5], intensities: intensities))
        return brew
    }

    private func store() throws -> AccountStore {
        let store = try AccountStore.inMemory()
        try store.addSyncedProfile(API.Profile(locale: .en, consent: API.Consent(contributeToAggregates: false)))
        return store
    }

    func testAPaidPersonSeesTheCardAndTheButtonWhenTheCoachIsAvailable() async throws {
        let store = try store()
        let brew = try ratedBrew(in: store)
        let service = FakeCoachService()
        for state in [API.EntitlementState.trial, .subscribed] {
            let model = RatedBrewNextTimeModel(brew: brew.localID, store: store)
            await model.load(entitlement: Entitlement(state: state), service: service)
            XCTAssertTrue(model.showsCard, "\(state)")
            XCTAssertEqual(model.coach?.showsButton, true, "\(state)")
        }
    }

    func testAFreePersonSeesNothingAndTheCoachIsNotAsked() async throws {
        let store = try store()
        let brew = try ratedBrew(in: store)
        let service = FakeCoachService()
        for state in [API.EntitlementState.free, .expired] {
            let model = RatedBrewNextTimeModel(brew: brew.localID, store: store)
            await model.load(entitlement: Entitlement(state: state), service: service)
            XCTAssertFalse(model.showsCard, "\(state)")
            XCTAssertNil(model.coach, "\(state)")
        }
        XCTAssertEqual(service.statusCalls, 0)
    }

    func testABrewWithNoChangeShowsNoCard() async throws {
        let store = try store()
        let brew = try ratedBrew(in: store, intensities: [:])
        let service = FakeCoachService()
        let model = RatedBrewNextTimeModel(brew: brew.localID, store: store)
        await model.load(entitlement: Entitlement(state: .trial), service: service)
        XCTAssertFalse(model.showsCard)
        XCTAssertNil(model.coach)
        XCTAssertEqual(service.statusCalls, 0)
    }

    func testWhenTheCoachIsNotAvailableTheCardShowsWithoutTheButton() async throws {
        let store = try store()
        let brew = try ratedBrew(in: store)
        let service = FakeCoachService(status: .success(API.CoachStatus(available: false, creditsLeftThisMonth: 0, creditsAllowanceThisMonth: 150)))
        let model = RatedBrewNextTimeModel(brew: brew.localID, store: store)
        await model.load(entitlement: Entitlement(state: .trial), service: service)
        XCTAssertTrue(model.showsCard)
        XCTAssertEqual(model.coach?.showsButton, false)
    }

    func testABrewThatIsNotRatedOrIsGoneShowsNoCard() async throws {
        let store = try store()
        let model = RatedBrewNextTimeModel(brew: UUID(), store: store)
        await model.load(entitlement: Entitlement(state: .trial), service: FakeCoachService())
        XCTAssertFalse(model.showsCard)
    }

    /// Nothing is kept: a second visit starts with no answer, and each ask is a new request (the consent sheet comes
    /// first for a person who has not agreed; the coach card tests cover that sheet).
    func testEveryVisitAsksAgainAndKeepsNoAnswer() async throws {
        let store = try store()
        try store.setAICoachConsent(true)
        let brew = try ratedBrew(in: store)
        let text = "Grind a little finer and the sourness settles."
        let outcome = CoachOutcome.explanation(API.CoachExplanation(
            topic: .preparation, changeIds: [.grindFiner], text: text, language: .en,
            creditsLeftThisMonth: 41, creditsAllowanceThisMonth: 150
        ))
        let service = FakeCoachService(outcomes: [.success(outcome), .success(outcome)])
        for visit in 1...2 {
            let model = RatedBrewNextTimeModel(brew: brew.localID, store: store)
            await model.load(entitlement: Entitlement(state: .trial), service: service)
            let coach = try XCTUnwrap(model.coach)
            XCTAssertEqual(coach.phase, .idle, "visit \(visit) starts without an answer")
            coach.explainTapped()
            XCTAssertFalse(coach.isShowingConsent, "the person agreed before")
            for _ in 0..<200 where coach.phase == .loading || coach.phase == .idle {
                try await Task.sleep(for: .milliseconds(10))
            }
            XCTAssertEqual(coach.phase, .answer(text), "visit \(visit)")
            XCTAssertEqual(service.requests.count, visit, "each ask is a request of its own")
        }
    }
}
