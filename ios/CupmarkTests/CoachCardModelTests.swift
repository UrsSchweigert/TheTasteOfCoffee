import XCTest
@testable import Cupmark

/// A coach route that answers what a test says and records what it was asked. `hold` makes the explanation wait until
/// `release()`, so a test can look at the card while a request is in flight.
final class FakeCoachService: CoachService, Sendable {
    private struct State: Sendable {
        var status: Result<API.CoachStatus, APIError>
        var outcomes: [Result<CoachOutcome, APIError>]
        var statusCalls = 0
        var requests: [API.CoachExplanationRequest] = []
        var shopRequests: [API.CoachShopRequest] = []
        var shopOutcomes: [Result<CoachShopOutcome, APIError>] = []
        var continuation: CheckedContinuation<Void, Never>?
        var holds = false
        var ratings: [API.CoachRatingRequest] = []
        var ratingOutcomes: [Result<CoachRatingDelivery, APIError>] = []
    }

    private let state: Locked<State>

    init(
        status: Result<API.CoachStatus, APIError> = .success(API.CoachStatus(available: true, creditsLeftThisMonth: 42, creditsAllowanceThisMonth: 150)),
        outcomes: [Result<CoachOutcome, APIError>] = []
    ) {
        state = Locked(State(status: status, outcomes: outcomes))
    }

    var statusCalls: Int { state.value.statusCalls }
    var requests: [API.CoachExplanationRequest] { state.value.requests }
    var shopRequests: [API.CoachShopRequest] { state.value.shopRequests }

    /// What the next shop requests answer, in order; without one the request fails like an unreadable answer.
    func setShopOutcomes(_ outcomes: [Result<CoachShopOutcome, APIError>]) {
        state.change { $0.shopOutcomes = outcomes }
    }

    func hold() { state.change { $0.holds = true } }

    func release() {
        let waiting = state.change { value -> CheckedContinuation<Void, Never>? in
            value.holds = false
            let continuation = value.continuation
            value.continuation = nil
            return continuation
        }
        waiting?.resume()
    }

    var ratings: [API.CoachRatingRequest] { state.value.ratings }

    /// What the next ratings are answered, in order; without one a rating is stored.
    func setRatingOutcomes(_ outcomes: [Result<CoachRatingDelivery, APIError>]) {
        state.change { $0.ratingOutcomes = outcomes }
    }

    func sendCoachRating(_ request: API.CoachRatingRequest) async throws -> CoachRatingDelivery {
        state.change { $0.ratings.append(request) }
        let next = state.change { value -> Result<CoachRatingDelivery, APIError>? in
            value.ratingOutcomes.isEmpty ? nil : value.ratingOutcomes.removeFirst()
        }
        return try (next ?? .success(.sent)).get()
    }

    func coachStatus() async throws -> API.CoachStatus {
        state.change { $0.statusCalls += 1 }
        return try state.value.status.get()
    }

    func explainDialIn(_ request: API.CoachExplanationRequest) async throws -> CoachOutcome {
        state.change { $0.requests.append(request) }
        await withCheckedContinuation { (continuation: CheckedContinuation<Void, Never>) in
            let goesOn = state.change { value -> Bool in
                guard value.holds else { return true }
                value.continuation = continuation
                return false
            }
            if goesOn {
                continuation.resume()
            }
        }
        let next = state.change { value -> Result<CoachOutcome, APIError>? in
            value.outcomes.isEmpty ? nil : value.outcomes.removeFirst()
        }
        return try (next ?? .failure(.invalidResponse)).get()
    }

    func explainBrewStep(_ request: API.CoachBrewStepRequest) async throws -> CoachBrewOutcome {
        .refused(.notAvailable)
    }

    func explainShop(_ request: API.CoachShopRequest) async throws -> CoachShopOutcome {
        state.change { $0.shopRequests.append(request) }
        await withCheckedContinuation { (continuation: CheckedContinuation<Void, Never>) in
            let goesOn = state.change { value -> Bool in
                guard value.holds else { return true }
                value.continuation = continuation
                return false
            }
            if goesOn {
                continuation.resume()
            }
        }
        let next = state.change { value -> Result<CoachShopOutcome, APIError>? in
            value.shopOutcomes.isEmpty ? nil : value.shopOutcomes.removeFirst()
        }
        return try (next ?? .failure(.invalidResponse)).get()
    }
}

@MainActor
final class CoachCardModelTests: XCTestCase {
    private let secret = "Grind a little finer and the sourness settles."

    override func tearDown() async throws {
        // The status read of a test is the process's memory; the next test starts as a phone that never read it.
        CoachAvailability.shared.set(false)
    }

    private func store(withProfile: Bool = true) throws -> AccountStore {
        let store = try AccountStore.inMemory()
        if withProfile {
            try store.addSyncedProfile(API.Profile(locale: .en, consent: API.Consent(contributeToAggregates: false)))
        }
        return store
    }

    private func request() throws -> API.CoachExplanationRequest {
        API.CoachExplanationRequest(
            vocabularyVersion: Vocabulary.version,
            language: .en,
            parameters: try StoreFixtures.parameters(),
            intensities: [API.CoachIntensityReading(dimension: .acidity, direction: .tooHigh)],
            changeIds: [.grindFiner]
        )
    }

    private func explanation(
        topic: API.CoachTopic = .preparation,
        text: String? = nil,
        left: Int = 41
    ) -> API.CoachExplanation {
        API.CoachExplanation(
            topic: topic,
            changeIds: [.grindFiner],
            text: topic == .notCoffee ? nil : (text ?? secret),
            language: .en,
            creditsLeftThisMonth: left,
            creditsAllowanceThisMonth: 150
        )
    }

    private func makeModel(
        _ service: FakeCoachService,
        store: AccountStore,
        paid: Bool = true,
        consent: Bool = false
    ) async throws -> CoachCardModel {
        if consent {
            try store.setAICoachConsent(true)
        }
        let model = CoachCardModel(service: service, store: store, request: try request(), pause: { _ in })
        await model.loadStatus(hasPaidAccess: paid)
        return model
    }

    private func settle(_ model: CoachCardModel) async {
        for _ in 0..<300 where model.phase == .loading {
            try? await Task.sleep(for: .milliseconds(10))
        }
    }

    // MARK: - Who sees the button

    func testAFreePersonGetsNoRequestAtAll() async throws {
        let service = FakeCoachService()
        let model = try await makeModel(service, store: try store(), paid: false)
        XCTAssertEqual(service.statusCalls, 0, "a free person never reads the status")
        XCTAssertFalse(model.showsButton)
        XCTAssertNil(model.creditsLeft)
    }

    func testAPaidPersonSeesTheButtonAndTheCreditsWhileTheStatusSaysAvailable() async throws {
        let model = try await makeModel(FakeCoachService(), store: try store())
        XCTAssertTrue(model.showsButton)
        XCTAssertEqual(model.creditsLeft, 42)
        XCTAssertEqual(model.availability, .available(creditsLeft: 42, allowance: 150))
        XCTAssertTrue(CoachAvailability.shared.isAvailable)
    }

    func testNotAvailableShowsNoButtonAndNoCredits() async throws {
        let unavailable = API.CoachStatus(available: false, creditsLeftThisMonth: 42, creditsAllowanceThisMonth: 150)
        let model = try await makeModel(FakeCoachService(status: .success(unavailable)), store: try store())
        XCTAssertFalse(model.showsButton)
        XCTAssertNil(model.creditsLeft)
        XCTAssertEqual(model.phase, .idle, "no error wall either")
        XCTAssertFalse(CoachAvailability.shared.isAvailable)
    }

    func testAFailedStatusReadShowsNothing() async throws {
        for failure in [APIError.entitlementRequired, .transport(.notConnectedToInternet), .serviceUnavailable, .undecodable] {
            let model = try await makeModel(FakeCoachService(status: .failure(failure)), store: try store())
            XCTAssertFalse(model.showsButton, "\(failure)")
            XCTAssertEqual(model.phase, .idle, "\(failure)")
        }
    }

    func testABrewTheCoachCannotDescribeHasNoButton() async throws {
        let model = CoachCardModel(service: FakeCoachService(), store: try store(), request: nil, pause: { _ in })
        await model.loadStatus(hasPaidAccess: true)
        XCTAssertFalse(model.showsButton)
    }

    // MARK: - The consent

    func testTheFirstTapShowsTheConsentSheetAndSendsNothing() async throws {
        let service = FakeCoachService()
        let model = try await makeModel(service, store: try store())
        model.explainTapped()
        XCTAssertTrue(model.isShowingConsent)
        XCTAssertTrue(model.isEngaged)
        XCTAssertTrue(service.requests.isEmpty, "no request before a yes")
    }

    func testANoSendsNothingAndStoresNothing() async throws {
        let store = try store()
        let before = try StoreSnapshot.live(store)
        let service = FakeCoachService()
        let model = try await makeModel(service, store: store)
        model.explainTapped()
        model.decline()
        XCTAssertEqual(model.phase, .idle)
        XCTAssertTrue(service.requests.isEmpty, "none after a no")
        StoreSnapshot.assertEqual(try StoreSnapshot.live(store), before, "a no writes nothing")
        XCTAssertEqual(try store.profile()?.aiCoach, nil, "the consent was never set")
    }

    func testAYesWritesTheConsentThenAsksOnce() async throws {
        let store = try store()
        let service = FakeCoachService(outcomes: [.success(.explanation(explanation()))])
        let model = try await makeModel(service, store: store)
        model.explainTapped()
        model.agree()
        XCTAssertEqual(try store.profile()?.aiCoach, true, "the person's own yes is on the profile")
        XCTAssertEqual(try store.profile()?.syncState, .pendingUpdate, "and queued like any profile write")
        await settle(model)
        XCTAssertEqual(service.requests.count, 1)
        XCTAssertEqual(model.phase, .answer(secret))
        XCTAssertEqual(model.creditsLeft, 41, "the credits come from the answer")
    }

    func testAfterAYesTheNextTapAsksAtOnce() async throws {
        let service = FakeCoachService(outcomes: [.success(.explanation(explanation()))])
        let model = try await makeModel(service, store: try store(), consent: true)
        model.explainTapped()
        XCTAssertFalse(model.isShowingConsent, "the sheet shows once")
        XCTAssertEqual(model.phase, .loading)
        await settle(model)
        XCTAssertEqual(service.requests.count, 1)
    }

    func testAYesWithoutAProfileAsksNothing() async throws {
        let service = FakeCoachService()
        let model = try await makeModel(service, store: try store(withProfile: false))
        model.explainTapped()
        model.agree()
        XCTAssertEqual(model.phase, .notice(.notAvailable))
        XCTAssertTrue(service.requests.isEmpty)
    }

    // MARK: - One at a time

    func testTheButtonIsDisabledWhileARequestIsInFlightAndASecondTapAsksNothing() async throws {
        let service = FakeCoachService(outcomes: [.success(.explanation(explanation()))])
        service.hold()
        let model = try await makeModel(service, store: try store(), consent: true)
        model.explainTapped()
        XCTAssertTrue(model.isButtonDisabled)
        XCTAssertEqual(model.phase, .loading)
        model.explainTapped()
        model.explainTapped()
        for _ in 0..<100 where service.requests.isEmpty {
            try? await Task.sleep(for: .milliseconds(10))
        }
        XCTAssertEqual(service.requests.count, 1)
        service.release()
        await settle(model)
        XCTAssertFalse(model.isButtonDisabled)
        XCTAssertEqual(service.requests.count, 1, "still one request")
    }

    // MARK: - The answer

    func testTheAnswerHasNoButtonAfterIt() async throws {
        let model = try await makeModel(FakeCoachService(outcomes: [.success(.explanation(explanation()))]), store: try store(), consent: true)
        model.explainTapped()
        await settle(model)
        XCTAssertFalse(model.showsButton, "one request, one answer; no follow-up")
        XCTAssertEqual(model.creditsLeft, 41, "the credits stay under the answer")
    }

    func testNotCoffeeShowsOnlyTheFixedLine() async throws {
        let service = FakeCoachService(outcomes: [.success(.explanation(explanation(topic: .notCoffee)))])
        let model = try await makeModel(service, store: try store(), consent: true)
        model.explainTapped()
        await settle(model)
        XCTAssertEqual(model.phase, .notCoffee)
    }

    func testOnlyAnAnswerWithATextAsksForARating() async throws {
        let answered = FakeCoachService(outcomes: [.success(.explanation(explanation()))])
        let model = try await makeModel(answered, store: try store(), consent: true)
        XCTAssertNil(model.coachRating)
        model.explainTapped()
        await settle(model)
        let rating = try XCTUnwrap(model.coachRating)
        rating.helpful()
        for _ in 0..<300 where rating.phase != .sent {
            try await Task.sleep(for: .milliseconds(10))
        }
        XCTAssertEqual(rating.phase, .sent)
        XCTAssertEqual(answered.ratings.map(\.surface), [.explain])
        XCTAssertEqual(answered.ratings.first?.method, try request().parameters.method)

        for outcome: Result<CoachOutcome, APIError> in [.success(.explanation(explanation(topic: .notCoffee))), .success(.refused(.notAvailable))] {
            let service = FakeCoachService(outcomes: [outcome])
            let other = try await makeModel(service, store: try store(), consent: true)
            other.explainTapped()
            await settle(other)
            XCTAssertNil(other.coachRating)
        }
    }

    func testAnUnusableTextIsRefused() async throws {
        let texts: [String?] = [nil, "", "   ", String(repeating: "a", count: 601), "one\u{0007}two"]
        for text in texts {
            var answer = explanation()
            answer.text = text
            let model = try await makeModel(FakeCoachService(outcomes: [.success(.explanation(answer))]), store: try store(), consent: true)
            model.explainTapped()
            await settle(model)
            XCTAssertEqual(model.phase, .notice(.unusable), "\(String(describing: text))")
        }
    }

    func testTheAnswerIsHeldInMemoryOnly() async throws {
        let store = try store()
        let model = try await makeModel(FakeCoachService(outcomes: [.success(.explanation(explanation()))]), store: store, consent: true)
        let before = try StoreSnapshot.live(store)
        let queued = try store.outboxOperations().count
        model.explainTapped()
        await settle(model)
        XCTAssertEqual(model.phase, .answer(secret))
        StoreSnapshot.assertEqual(try StoreSnapshot.live(store), before, "an answer writes nothing")
        XCTAssertEqual(try store.outboxOperations().count, queued, "and queues nothing")
        let dump = try StoreSnapshot.live(store).values.flatMap { $0.values }.joined(separator: " ")
        XCTAssertFalse(dump.contains(secret), "the text is nowhere in the store or the outbox")
    }

    // MARK: - Each case is one plain sentence

    private func outcomePhase(after outcome: Result<CoachOutcome, APIError>) async throws -> (CoachCardModel, CoachCardModel.Phase) {
        let model = try await makeModel(FakeCoachService(outcomes: [outcome]), store: try store(), consent: true)
        model.explainTapped()
        await settle(model)
        return (model, model.phase)
    }

    func testEachRefusalIsOneSentenceAndTheRulesStay() async throws {
        let cases: [(CoachRefusal, CoachCardModel.Notice, Bool)] = [
            (.busy(retryAfterSeconds: 10), .busy, true),
            (.noConsent, .busy, true),
            (.shortWindowLimit(retryAfterSeconds: 120), .tryLater, true),
            (.dayLimit(retryAfterSeconds: 3_600), .tryLater, true),
            (.allowanceUsedUp, .allowanceUsedUp, false),
            (.notAvailable, .notAvailable, false),
            (.notEntitled, .notAvailable, false),
            (.unusableAnswer, .unusable, true),
            (.other, .notAvailable, false),
        ]
        for (refusal, notice, keepsButton) in cases {
            let (model, phase) = try await outcomePhase(after: .success(.refused(refusal)))
            XCTAssertEqual(phase, .notice(notice), "\(refusal)")
            XCTAssertEqual(model.showsButton, keepsButton, "\(refusal)")
        }
    }

    func testOfflineIsOneSentenceAndAskingAgainIsPossible() async throws {
        let (model, phase) = try await outcomePhase(after: .failure(.transport(.notConnectedToInternet)))
        XCTAssertEqual(phase, .notice(.offline))
        XCTAssertTrue(model.showsButton)
        XCTAssertFalse(model.isButtonDisabled)
    }

    func testAnyOtherFailureIsTheNotAvailableSentence() async throws {
        let (_, phase) = try await outcomePhase(after: .failure(.unauthorized))
        XCTAssertEqual(phase, .notice(.notAvailable))
    }

    func testAFreshYesWaitsForTheProfileWriteBeforeAsking() async throws {
        let store = try store()
        let waits = Locked(0)
        let service = FakeCoachService(outcomes: [.success(.explanation(explanation()))])
        let model = CoachCardModel(service: service, store: store, request: try request(), pause: { _ in
            waits.change { $0 += 1 }
        })
        await model.loadStatus(hasPaidAccess: true)
        model.explainTapped()
        model.agree()
        await settle(model)
        XCTAssertGreaterThan(waits.value, 0, "the request waits for the queued profile write")
        XCTAssertEqual(service.requests.count, 1, "and goes anyway after the wait")
    }

    func testAConsentAlreadySentAsksWithoutWaiting() async throws {
        let store = try store()
        try store.setAICoachConsent(true)
        try store.writeAndSave { try store.profile()?.syncState = .synced }
        let waits = Locked(0)
        let model = CoachCardModel(service: FakeCoachService(outcomes: [.success(.explanation(explanation()))]), store: store, request: try request(), pause: { _ in
            waits.change { $0 += 1 }
        })
        await model.loadStatus(hasPaidAccess: true)
        model.explainTapped()
        await settle(model)
        XCTAssertEqual(waits.value, 0)
    }

    func testTheCreditsAreWordedWithThePluralOfTheLanguage() throws {
        let appBundle = Bundle(for: AppBundleToken.self)
        for (language, one, other, ofLine) in [
            ("en", "1 coaching credit left this month", "42 coaching credits left this month", "42 of 150 coaching credits left this month"),
            ("de", "1 Coaching-Punkt diesen Monat übrig", "42 Coaching-Punkte diesen Monat übrig", "42 von 150 Coaching-Punkten diesen Monat übrig"),
        ] {
            let path = try XCTUnwrap(appBundle.path(forResource: language, ofType: "lproj"))
            let bundle = try XCTUnwrap(Bundle(path: path))
            XCTAssertEqual(bundle.localizedString(forKey: "coach.credits_left.one", value: nil, table: nil), one)
            XCTAssertEqual(L10n.coachCreditsLeftOther("42", bundle: bundle), other)
            XCTAssertEqual(L10n.coachCreditsLeftOther("0", bundle: bundle), other.replacingOccurrences(of: "42", with: "0"), "zero reads as the plural")
            XCTAssertEqual(L10n.coachSettingsCredits("42", of: "150", bundle: bundle), ofLine)
        }
    }
}
