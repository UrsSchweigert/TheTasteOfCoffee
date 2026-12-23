import XCTest
@testable import Cupmark

/// A coach route for the guide: answers what a test says, in order, and records every request. `hold` makes the next
/// request wait until `release()`.
final class FakeBrewStepService: CoachService, Sendable {
    private struct State: Sendable {
        var outcomes: [Result<CoachBrewOutcome, APIError>]
        var requests: [API.CoachBrewStepRequest] = []
        var continuation: CheckedContinuation<Void, Never>?
        var holds = false
        var statusCalls = 0
        var otherCalls = 0
    }

    private let state: Locked<State>

    init(_ outcomes: [Result<CoachBrewOutcome, APIError>] = []) {
        state = Locked(State(outcomes: outcomes))
    }

    var requests: [API.CoachBrewStepRequest] { state.value.requests }
    var otherCalls: Int { state.value.otherCalls }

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

    func coachStatus() async throws -> API.CoachStatus {
        state.change { $0.statusCalls += 1 }
        return API.CoachStatus(available: true, creditsLeftThisMonth: 42, creditsAllowanceThisMonth: 150)
    }

    func explainDialIn(_ request: API.CoachExplanationRequest) async throws -> CoachOutcome {
        state.change { $0.otherCalls += 1 }
        return .refused(.notAvailable)
    }

    func explainShop(_ request: API.CoachShopRequest) async throws -> CoachShopOutcome {
        state.change { $0.otherCalls += 1 }
        return .refused(.notAvailable)
    }

    func explainBrewStep(_ request: API.CoachBrewStepRequest) async throws -> CoachBrewOutcome {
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
        let next = state.change { value -> Result<CoachBrewOutcome, APIError>? in
            value.outcomes.isEmpty ? nil : value.outcomes.removeFirst()
        }
        return try (next ?? .failure(.invalidResponse)).get()
    }
}

/// The app's clock for a test: `sleep` moves it forward by what was asked, at once.
final class FakeGuideClock: @unchecked Sendable {
    private let lock = NSLock()
    private var date = Date(timeIntervalSince1970: 1_800_000_000)
    private var asked: [Double] = []

    func now() -> Date { lock.withLock { date } }
    func advance(by seconds: Double) { lock.withLock { date = date.addingTimeInterval(seconds) } }
    var sleeps: [Double] { lock.withLock { asked } }

    func sleep(_ duration: Duration) {
        let seconds = Double(duration.components.seconds) + Double(duration.components.attoseconds) / 1e18
        lock.withLock {
            asked.append(seconds)
            date = date.addingTimeInterval(seconds)
        }
    }
}

private final class GateCalls: @unchecked Sendable {
    private let lock = NSLock()
    var given: Bool
    var gives = 0
    var settled: Bool
    init(given: Bool, settled: Bool = true) {
        self.given = given
        self.settled = settled
    }
    var gate: BrewGuideConsentGate {
        BrewGuideConsentGate(
            isGiven: { [self] in lock.withLock { given } },
            give: { [self] in lock.withLock { gives += 1; given = true; return true } },
            isSettled: { [self] in lock.withLock { settled } }
        )
    }
}

@MainActor
final class BrewGuideModelTests: XCTestCase {
    private func espresso() throws -> Vocabulary.Method {
        try XCTUnwrap(Vocabulary.Method(rawValue: "espresso"))
    }

    private func parameters() throws -> API.BrewParameters {
        API.BrewParameters(method: try espresso(), doseDg: 180, waterG: 360, waterTemperature: .celsius(93), brewTimeS: 28, grindNormalised: 4.5)
    }

    private func answer(
        _ text: String? = "Warm the cup first.",
        topic: API.CoachTopic = .preparation,
        stepsLeft: Int = 11,
        credits: Int = 39
    ) -> Result<CoachBrewOutcome, APIError> {
        .success(.step(API.CoachBrewStep(
            topic: topic,
            text: topic == .notCoffee ? nil : text,
            brewSession: "01HZX0000000000000000000A",
            stepsLeft: stepsLeft,
            language: .en,
            creditsLeftThisMonth: credits,
            creditsAllowanceThisMonth: 150
        )))
    }

    private struct Rig {
        let model: BrewGuideModel
        let service: FakeBrewStepService
        let clock: FakeGuideClock
        let calls: GateCalls
    }

    private func makeRig(
        _ outcomes: [Result<CoachBrewOutcome, APIError>] = [],
        availability: CoachCardModel.Availability = .available(creditsLeft: 42, allowance: 150),
        consent: Bool = true,
        withService: Bool = true
    ) throws -> Rig {
        let service = FakeBrewStepService(outcomes)
        let clock = FakeGuideClock()
        let calls = GateCalls(given: consent)
        let model = BrewGuideModel(
            content: try XCTUnwrap(TutorialContent(methodID: "espresso")),
            method: try espresso(),
            language: .en,
            parameters: try parameters(),
            vocabularyVersion: Vocabulary.version,
            availability: availability,
            service: withService ? service : nil,
            gate: calls.gate,
            now: { clock.now() },
            sleep: { clock.sleep($0) }
        )
        return Rig(model: model, service: service, clock: clock, calls: calls)
    }

    private func eventually(_ message: String = "condition", _ condition: () -> Bool) async throws {
        for _ in 0..<500 where !condition() {
            try await Task.sleep(for: .milliseconds(10))
        }
        XCTAssertTrue(condition(), message)
    }

    /// Lets queued work run, so "nothing was sent" can be asserted.
    private func idle() async throws {
        try await Task.sleep(for: .milliseconds(100))
    }

    // MARK: - Walking

    func testTheStepsAreWalkedForwardAndBackAndDoneEnds() async throws {
        let rig = try makeRig()
        let model = rig.model
        XCTAssertEqual(model.index, 0)
        XCTAssertTrue(model.isFirst)
        model.back()
        XCTAssertEqual(model.index, 0)
        for expected in 1..<model.stepCount {
            model.next()
            XCTAssertEqual(model.index, expected)
        }
        XCTAssertTrue(model.isLast)
        model.next()
        XCTAssertEqual(model.index, model.stepCount - 1, "stays on the last step")
        model.back()
        XCTAssertEqual(model.index, model.stepCount - 2)
        model.done()
        XCTAssertTrue(model.isFinished)
    }

    func testElapsedSecondsComeFromTheAppsClockAndTheRecipeTimeIsTheRecipes() throws {
        let rig = try makeRig()
        XCTAssertEqual(rig.model.elapsedSeconds, 0)
        rig.clock.advance(by: 95.7)
        XCTAssertEqual(rig.model.elapsedSeconds, 95)
        rig.clock.advance(by: 100_000)
        XCTAssertEqual(rig.model.elapsedSeconds, 7_200, "within the contract's two hours")
        XCTAssertEqual(rig.model.targetBrewSeconds, 28)
    }

    func testStepsAndNextNeverWaitForTheCoach() async throws {
        let rig = try makeRig([answer()])
        rig.service.hold()
        rig.model.start()
        try await eventually("the first request left") { rig.service.requests.count == 1 }
        rig.model.next()
        rig.model.next()
        XCTAssertEqual(rig.model.index, 2, "Next works while a request is on its way")
        XCTAssertEqual(rig.model.currentDisplay, BrewGuideModel.StepDisplay(coachText: nil, showsFixedText: true))
        rig.service.release()
    }

    // MARK: - The request

    func testTheRequestHoldsIdsAndNumbersOnlyAndNothingElse() async throws {
        let rig = try makeRig([answer()])
        rig.clock.advance(by: 12)
        rig.model.start()
        try await eventually { rig.service.requests.count == 1 }
        let request = try XCTUnwrap(rig.service.requests.first)
        let object = try XCTUnwrap(JSONSerialization.jsonObject(with: JSONEncoder().encode(request)) as? [String: Any])
        let allowed: Set<String> = ["vocabulary_version", "language", "method", "step", "step_index", "step_total", "elapsed_seconds", "brew_session", "dose_dg", "water_g", "water_temp_c", "grind_normalised", "brew_time_s", "machine_strength", "machine_amount"]
        XCTAssertTrue(Set(object.keys).isSubset(of: allowed), "\(object.keys)")
        XCTAssertNil(object["question"], "no question is sent unless one is asked")
        XCTAssertNil(object["brew_session"], "the first request starts the session")
        XCTAssertEqual(object["method"] as? String, "espresso")
        XCTAssertEqual(object["step"] as? String, rig.model.content.steps[0].id)
        XCTAssertEqual(object["step_index"] as? Int, 0)
        XCTAssertEqual(object["step_total"] as? Int, rig.model.stepCount)
        XCTAssertEqual(object["elapsed_seconds"] as? Int, 12)
        XCTAssertEqual(object["dose_dg"] as? Int, 180)
        XCTAssertEqual(object["water_g"] as? Int, 360)
        XCTAssertEqual(object["water_temp_c"] as? Int, 93)
        XCTAssertEqual(object["brew_time_s"] as? Int, 28)
        XCTAssertEqual(object["language"] as? String, "en")
    }

    func testTheSessionTheServerGaveGoesWithEveryLaterStep() async throws {
        let rig = try makeRig([answer(), answer()])
        rig.model.start()
        try await eventually { rig.model.answers[0] != nil }
        rig.model.next()
        try await eventually { rig.service.requests.count == 2 }
        XCTAssertEqual(rig.service.requests[1].brewSession, "01HZX0000000000000000000A")
        XCTAssertEqual(rig.service.requests[1].stepIndex, 1)
    }

    // MARK: - Once per step

    func testAStepAnsweredIsNotAskedAgainWhenThePersonGoesBack() async throws {
        let rig = try makeRig([answer("First."), answer("Second.")])
        rig.model.start()
        try await eventually { rig.model.answers[0] == "First." }
        rig.model.next()
        try await eventually { rig.model.answers[1] == "Second." }
        rig.model.back()
        try await idle()
        XCTAssertEqual(rig.service.requests.count, 2, "going back asks nothing")
        XCTAssertEqual(rig.model.currentDisplay.coachText, "First.", "the kept answer shows")
        rig.model.next()
        try await idle()
        XCTAssertEqual(rig.service.requests.count, 2)
    }

    func testTheCreditsFollowTheLatestAnswer() async throws {
        let rig = try makeRig([answer(credits: 37)])
        XCTAssertEqual(rig.model.creditsLeft, 42)
        rig.model.start()
        try await eventually { rig.model.creditsLeft == 37 }
    }

    // MARK: - The gap, one at a time

    func testAStepAskedSoonerThanTenSecondsWaitsForTheGapWithoutBlockingNext() async throws {
        let rig = try makeRig([answer(), answer()])
        rig.model.start()
        try await eventually { rig.model.answers[0] != nil }
        rig.model.next()
        XCTAssertEqual(rig.model.index, 1, "Next is immediate")
        try await eventually { rig.service.requests.count == 2 }
        let waited = try XCTUnwrap(rig.clock.sleeps.last)
        XCTAssertEqual(waited, 10, accuracy: 0.5)
        XCTAssertEqual(rig.service.requests[1].elapsedSeconds, 10, "sent after the gap, on the app's clock")
    }

    func testAStepLeftWhileWaitingForTheGapIsNotAsked() async throws {
        // A sleep that never ends on its own: the person moves on, so the step they leave is dropped.
        let service = FakeBrewStepService([answer(), answer("Third.")])
        let clock = FakeGuideClock()
        let model = BrewGuideModel(
            content: try XCTUnwrap(TutorialContent(methodID: "espresso")),
            method: try espresso(), language: .en, parameters: try parameters(), vocabularyVersion: Vocabulary.version,
            availability: .available(creditsLeft: 42, allowance: 150), service: service,
            gate: GateCalls(given: true).gate,
            now: { clock.now() },
            sleep: { duration in
                clock.sleep(duration)
                try await Task.sleep(for: .milliseconds(150))
            }
        )
        model.start()
        try await eventually { model.answers[0] != nil }
        model.next()
        model.next()
        try await eventually { service.requests.count == 2 }
        XCTAssertEqual(service.requests[1].stepIndex, 2, "the step the person is on, not the one they passed")
        try await idle()
        XCTAssertEqual(service.requests.count, 2)
    }

    func testOnlyOneRequestIsInFlightAndALateAnswerStaysOnItsStep() async throws {
        let rig = try makeRig([answer("For step zero."), answer("For step one.")])
        rig.service.hold()
        rig.model.start()
        try await eventually { rig.service.requests.count == 1 }
        rig.model.next()
        try await idle()
        XCTAssertEqual(rig.service.requests.count, 1, "no second request while the first is in flight")
        rig.service.release()
        try await eventually { rig.model.answers[0] == "For step zero." }
        XCTAssertEqual(rig.model.index, 1)
        XCTAssertNotEqual(rig.model.currentDisplay.coachText, "For step zero.", "the late answer is not shown on another step")
        XCTAssertEqual(rig.model.display(at: 0).coachText, "For step zero.")
        try await eventually { rig.model.answers[1] == "For step one." }
    }

    // MARK: - Fixed text and safety

    func testASafetyStepShowsItsFixedTextWithTheCoachText() async throws {
        let rig = try makeRig([answer("Coach words.")])
        rig.model.start()
        try await eventually { rig.model.answers[0] != nil }
        XCTAssertTrue(try XCTUnwrap(rig.model.currentStep).safety)
        XCTAssertEqual(rig.model.currentDisplay, BrewGuideModel.StepDisplay(coachText: "Coach words.", showsFixedText: true))
    }

    func testAnOrdinaryStepShowsTheCoachTextInPlaceOfTheFixedText() async throws {
        let rig = try makeRig([answer("First."), answer("Second.")])
        rig.model.start()
        try await eventually { rig.model.answers[0] != nil }
        rig.model.next()
        try await eventually { rig.model.answers[1] != nil }
        XCTAssertFalse(try XCTUnwrap(rig.model.currentStep).safety)
        XCTAssertEqual(rig.model.currentDisplay, BrewGuideModel.StepDisplay(coachText: "Second.", showsFixedText: false))
    }

    func testEveryFailureShowsTheFixedTextAtOnce() async throws {
        let failures: [(String, Result<CoachBrewOutcome, APIError>)] = [
            ("offline", .failure(.transport(.notConnectedToInternet))),
            ("unreadable", .failure(.invalidResponse)),
            ("not available", .success(.refused(.notAvailable))),
            ("cap", .success(.refused(.notAvailable))),
            ("busy", .success(.refused(.busy(retryAfterSeconds: 7)))),
            ("short window", .success(.refused(.shortWindowLimit(retryAfterSeconds: 120)))),
            ("day limit", .success(.refused(.dayLimit(retryAfterSeconds: 3_600)))),
            ("month used up", .success(.refused(.allowanceUsedUp))),
            ("no consent", .success(.refused(.noConsent))),
            ("not entitled", .success(.refused(.notEntitled))),
            ("unusable", .success(.refused(.unusableAnswer))),
            ("other", .success(.refused(.other))),
            ("not coffee", answer(nil, topic: .notCoffee)),
            ("empty text", answer("   ")),
            ("too long", answer(String(repeating: "a", count: 601))),
        ]
        for (name, failure) in failures {
            let rig = try makeRig([failure])
            rig.model.start()
            XCTAssertEqual(rig.model.currentDisplay, BrewGuideModel.StepDisplay(coachText: nil, showsFixedText: true), name)
            try await eventually(name) { rig.service.requests.count == 1 && !rig.model.isRequesting }
            XCTAssertEqual(rig.model.currentDisplay, BrewGuideModel.StepDisplay(coachText: nil, showsFixedText: true), name)
            rig.model.next()
            XCTAssertEqual(rig.model.index, 1, "\(name): Next still works")
        }
    }

    func testARefusedCoachIsNotAskedAgainForTheRestOfTheBrewWhenItIsOffOrUsedUp() async throws {
        for refusal in [CoachRefusal.notAvailable, .allowanceUsedUp, .notEntitled] {
            let rig = try makeRig([.success(.refused(refusal)), answer()])
            rig.model.start()
            try await eventually { !rig.model.isRequesting && rig.service.requests.count == 1 }
            rig.model.next()
            try await idle()
            XCTAssertEqual(rig.service.requests.count, 1, "\(refusal)")
            XCTAssertNil(rig.model.creditsLeft)
        }
    }

    func testALimitOrABusyAnswerOnlyCostsThatStep() async throws {
        let rig = try makeRig([.success(.refused(.busy(retryAfterSeconds: 5))), answer("Second.")])
        rig.model.start()
        try await eventually { !rig.model.isRequesting && rig.service.requests.count == 1 }
        rig.model.next()
        try await eventually { rig.model.answers[1] == "Second." }
    }

    // MARK: - The cap

    func testNoRequestIsSentWhenTheAnswerSaidNoStepsAreLeft() async throws {
        let rig = try makeRig([answer(stepsLeft: 0), answer()])
        rig.model.start()
        try await eventually { rig.model.answers[0] != nil }
        rig.model.next()
        try await idle()
        XCTAssertEqual(rig.service.requests.count, 1)
        XCTAssertEqual(rig.model.index, 1)
        XCTAssertEqual(rig.model.currentDisplay, BrewGuideModel.StepDisplay(coachText: nil, showsFixedText: true))
    }

    func testNoMoreThanTheBrewCapOfRequestsIsEverSent() async throws {
        // Every step is asked once (7 for espresso); typed questions use the same cap of 12.
        let rig = try makeRig((0..<30).map { _ in answer(stepsLeft: 11) })
        rig.model.start()
        try await eventually { rig.model.answers[0] != nil }
        for step in 1..<rig.model.stepCount {
            rig.model.next()
            try await eventually { rig.model.answers[step] != nil }
        }
        XCTAssertEqual(rig.service.requests.count, rig.model.stepCount)
        // Five questions on five steps bring the count to 12.
        let questionSteps = BrewGuideModel.maximumRequests - rig.model.stepCount
        for offset in 0..<questionSteps {
            let step = rig.model.stepCount - 1 - offset
            while rig.model.index > step { rig.model.back() }
            rig.clock.advance(by: 10)
            XCTAssertTrue(rig.model.askQuestion("How fine?"), "question \(offset)")
            try await eventually { rig.model.questionAnswers[step] != nil }
        }
        XCTAssertEqual(rig.service.requests.count, BrewGuideModel.maximumRequests)
        rig.model.back()
        rig.clock.advance(by: 10)
        XCTAssertFalse(rig.model.canAskQuestion, "the cap is reached")
        XCTAssertFalse(rig.model.askQuestion("One more?"))
        XCTAssertEqual(rig.service.requests.count, BrewGuideModel.maximumRequests)
    }

    // MARK: - Consent, free access, no route

    func testNoRequestBeforeTheConsentAndTheSheetComesFirst() async throws {
        let rig = try makeRig(consent: false)
        rig.model.start()
        XCTAssertTrue(rig.model.isShowingConsent)
        try await idle()
        XCTAssertEqual(rig.service.requests.count, 0)
        rig.model.next()
        try await idle()
        XCTAssertEqual(rig.service.requests.count, 0, "Next does not ask before the consent either")
        XCTAssertEqual(rig.calls.gives, 0)
    }

    func testAgreeingWritesTheConsentOnceAndThenAsksTheCurrentStep() async throws {
        let rig = try makeRig([answer()], consent: false)
        rig.model.start()
        await rig.model.agree()
        XCTAssertEqual(rig.calls.gives, 1)
        XCTAssertFalse(rig.model.isShowingConsent)
        try await eventually { rig.service.requests.count == 1 }
    }

    func testAgreeingWaitsForTheConsentToReachTheServerButNotForever() async throws {
        let rig = try makeRig([answer()], consent: false)
        rig.calls.settled = false
        rig.model.start()
        await rig.model.agree()
        XCTAssertFalse(rig.clock.sleeps.isEmpty, "it waited")
        let total = rig.clock.sleeps.reduce(0, +)
        XCTAssertEqual(total, 4, accuracy: 0.5)
        try await eventually { rig.service.requests.count == 1 }
    }

    func testDecliningSendsAndWritesNothingAndTheGuideGoesOn() async throws {
        let rig = try makeRig(consent: false)
        rig.model.start()
        rig.model.decline()
        XCTAssertEqual(rig.model.consent, .declined)
        rig.model.next()
        rig.model.back()
        try await idle()
        XCTAssertEqual(rig.service.requests.count, 0)
        XCTAssertEqual(rig.calls.gives, 0)
        XCTAssertNil(rig.model.creditsLeft)
        XCTAssertEqual(rig.model.currentDisplay.showsFixedText, true)
    }

    func testTheFirstBrewOfAFreePersonHasNoCoachRequest() async throws {
        let rig = try makeRig(availability: .unavailable)
        rig.model.start()
        rig.model.next()
        rig.model.next()
        try await idle()
        XCTAssertEqual(rig.service.requests.count, 0)
        XCTAssertFalse(rig.model.isShowingConsent, "no consent sheet for a person without the coach")
        XCTAssertNil(rig.model.creditsLeft)
    }

    func testAnUnreadStatusAndAMissingRouteSendNothing() async throws {
        for rig in [try makeRig(availability: .unknown), try makeRig(withService: false)] {
            rig.model.start()
            rig.model.next()
            try await idle()
            XCTAssertEqual(rig.service.requests.count, 0)
        }
    }

    func testTheGuideCallsOnlyTheBrewStepRoute() async throws {
        let rig = try makeRig([answer(), answer()])
        rig.model.start()
        try await eventually { rig.model.answers[0] != nil }
        XCTAssertEqual(rig.service.otherCalls, 0)
    }

    func testDoneAndStopDropARunningRequest() async throws {
        let rig = try makeRig([answer("Never shown.")])
        rig.service.hold()
        rig.model.start()
        try await eventually { rig.service.requests.count == 1 }
        rig.model.done()
        rig.service.release()
        try await idle()
        XCTAssertNil(rig.model.answers[0], "an answer after the guide closed is dropped")
        rig.model.next()
        XCTAssertEqual(rig.model.index, 0)
    }

    // MARK: - The typed question (a parameter of one call)

    func testTheQuestionGoesIntoOneRequestAndIsNotKept() async throws {
        let rig = try makeRig([answer("Step text."), answer("About the grind.")])
        rig.model.start()
        try await eventually { rig.model.answers[0] != nil }
        XCTAssertFalse(rig.model.canAskQuestion, "the 10 second gap has not passed")
        rig.clock.advance(by: 10)
        let question = "  Should the grind be finer?  "
        XCTAssertTrue(rig.model.askQuestion(question))
        try await eventually { rig.model.questionAnswers[0] != nil }
        XCTAssertEqual(rig.service.requests.count, 2)
        XCTAssertEqual(rig.service.requests[1].question, "Should the grind be finer?", "trimmed")
        XCTAssertNil(rig.service.requests[0].question)
        XCTAssertEqual(rig.model.questionAnswers[0], .text("About the grind."))
        XCTAssertEqual(rig.model.answers[0], "Step text.", "the step's own answer is not replaced")
        // Nothing of the question is held in the model: only the answer to it.
        let held = Mirror(reflecting: rig.model).children.map { String(describing: $0.value) }.joined()
        XCTAssertFalse(held.contains("finer?"))
        XCTAssertFalse(String(describing: rig.model.questionAnswers).contains("finer?"))
        // One question per step.
        rig.clock.advance(by: 10)
        XCTAssertFalse(rig.model.askQuestion("Another one?"))
    }

    func testTheQuestionIsRefusedWhenItDoesNotFitTheContract() async throws {
        let rig = try makeRig([answer()])
        rig.model.start()
        try await eventually { rig.model.answers[0] != nil }
        rig.clock.advance(by: 10)
        for bad in ["", "   ", "two\nlines", "tab\there", String(repeating: "a", count: 301), "bidi \u{202E}text", "sep\u{2028}arator"] {
            XCTAssertFalse(rig.model.askQuestion(bad), "\(bad.debugDescription)")
        }
        XCTAssertEqual(rig.service.requests.count, 1)
        XCTAssertTrue(rig.model.askQuestion(String(repeating: "ä", count: 300)))
    }

    func testAQuestionThatIsNotAboutCoffeeGetsTheFixedLineNotModelText() async throws {
        let rig = try makeRig([answer(), answer(nil, topic: .notCoffee)])
        rig.model.start()
        try await eventually { rig.model.answers[0] != nil }
        rig.clock.advance(by: 10)
        XCTAssertTrue(rig.model.askQuestion("What is the capital of France?"))
        try await eventually { rig.model.questionAnswers[0] != nil }
        XCTAssertEqual(rig.model.questionAnswers[0], .notCoffee)
    }

    func testNoQuestionIsSentWithoutTheCoach() async throws {
        let rig = try makeRig(availability: .unavailable)
        rig.model.start()
        XCTAssertFalse(rig.model.askQuestion("Hello?"))
        XCTAssertEqual(rig.service.requests.count, 0)
    }

    func testTheFieldIsOfferedOnlyWhileTheStepMayAskAQuestion() async throws {
        let rig = try makeRig([answer("Step text."), answer("About the grind.")])
        XCTAssertFalse(rig.model.canAskQuestion)
        rig.model.start()
        try await eventually { rig.model.answers[0] != nil }
        XCTAssertTrue(rig.model.offersQuestion)
        rig.clock.advance(by: 10)
        XCTAssertTrue(rig.model.askQuestion("Finer?"))
        XCTAssertFalse(rig.model.offersQuestion, "one question per step")
        XCTAssertFalse(rig.model.canAskQuestion, "a request is on its way")
        try await eventually { rig.model.questionAnswers[0] != nil }
        let off = try makeRig(availability: .unavailable)
        off.model.start()
        XCTAssertFalse(off.model.offersQuestion)
    }

    func testTheCountsTheEmojiOfTheQuestionAsCodePoints() async throws {
        let rig = try makeRig([answer()])
        rig.model.start()
        try await eventually { rig.model.answers[0] != nil }
        rig.clock.advance(by: 10)
        XCTAssertFalse(rig.model.askQuestion(String(repeating: "\u{1F468}\u{200D}\u{1F469}", count: 200)), "600 code points")
        XCTAssertTrue(rig.model.askQuestion(String(repeating: "\u{1F600}", count: 300)))
    }

    func testARefusedQuestionLeavesTheFixedTextAndTheCoachOn() async throws {
        for refusal in [CoachRefusal.allowanceUsedUp, .notAvailable, .notEntitled, .other, .unusableAnswer, .busy(retryAfterSeconds: nil)] {
            let rig = try makeRig([answer("Step text."), .success(.refused(refusal)), answer("Next step.")])
            rig.model.start()
            try await eventually { rig.model.answers[0] != nil }
            rig.clock.advance(by: 10)
            XCTAssertTrue(rig.model.askQuestion("Finer?"))
            try await eventually { !rig.model.isRequesting }
            XCTAssertNil(rig.model.questionAnswers[0], "\(refusal)")
            XCTAssertEqual(rig.model.answers[0], "Step text.", "\(refusal)")
            XCTAssertEqual(rig.model.currentDisplay.coachText, "Step text.")
            if case .available = rig.model.availability {} else { XCTFail("the coach went off after a refused question: \(refusal)") }
            XCTAssertFalse(rig.model.offersQuestion, "the field closes, no retry at this step")
            rig.clock.advance(by: 10)
            rig.model.next()
            try await eventually { rig.model.answers[1] != nil }
        }
    }

    func testAnAnswerThatFailsTheFormShowsNothingNotTheNotCoffeeLine() async throws {
        let rig = try makeRig([answer(), answer(String(repeating: "a", count: 601))])
        rig.model.start()
        try await eventually { rig.model.answers[0] != nil }
        rig.clock.advance(by: 10)
        XCTAssertTrue(rig.model.askQuestion("Finer?"))
        try await eventually { !rig.model.isRequesting }
        XCTAssertNil(rig.model.questionAnswers[0])
    }
}
