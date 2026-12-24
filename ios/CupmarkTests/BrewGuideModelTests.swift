import SwiftUI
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
        var ratings: [API.CoachRatingRequest] = []
    }

    private let state: Locked<State>

    var ratings: [API.CoachRatingRequest] { state.value.ratings }

    func sendCoachRating(_ request: API.CoachRatingRequest) async throws -> CoachRatingDelivery {
        state.change { $0.ratings.append(request) }
        return .sent
    }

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
        credits: Int = 39,
        memory: String? = nil
    ) -> Result<CoachBrewOutcome, APIError> {
        .success(.step(API.CoachBrewStep(
            topic: topic,
            text: topic == .notCoffee ? nil : text,
            brewSession: "01HZX0000000000000000000A",
            stepsLeft: stepsLeft,
            language: .en,
            creditsLeftThisMonth: credits,
            creditsAllowanceThisMonth: 150,
            memory: memory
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
        model.start()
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

    /// Asks and waits for the request to end.
    private func ask(_ rig: Rig, _ question: String = "How fine?", file: StaticString = #filePath, line: UInt = #line) async throws {
        rig.clock.advance(by: 10)
        XCTAssertTrue(rig.model.askQuestion(question), "not sent", file: file, line: line)
        try await eventually("the request did not end") { !rig.model.isRequesting }
    }

    // MARK: - Nothing on its own

    func testOpeningAndChangingTheStepSendNothing() async throws {
        let rig = try makeRig([answer()])
        for step in 1..<rig.model.stepCount {
            rig.model.show(step: step)
        }
        rig.model.show(step: 0)
        try await idle()
        XCTAssertTrue(rig.service.requests.isEmpty)
        XCTAssertTrue(rig.model.offersQuestion)
        XCTAssertFalse(rig.model.offersTerms)
        XCTAssertEqual(rig.model.creditsLeft, 42)
    }

    // MARK: - The rating at the end

    func testTheGuideAsksForARatingOnceAfterAnAnswerWithText() async throws {
        let rig = try makeRig([answer()])
        XCTAssertNil(rig.model.takeRating(), "nothing was answered")
        try await ask(rig)
        rig.model.show(step: 1)
        let rating = try XCTUnwrap(rig.model.takeRating())
        XCTAssertNil(rig.model.takeRating(), "once")
        rating.helpful()
        try await eventually("not sent") { rating.phase == .sent }
        let sent = try XCTUnwrap(rig.service.ratings.first)
        XCTAssertEqual(sent.surface, .brewGuide)
        XCTAssertEqual(sent.method, try espresso())
        XCTAssertNil(sent.reason)
        XCTAssertEqual(rig.service.ratings.count, 1)
    }

    func testNoRatingWithoutAnAnswerWithText() async throws {
        let notCoffee = try makeRig([answer(nil, topic: .notCoffee)])
        try await ask(notCoffee)
        XCTAssertNil(notCoffee.model.takeRating())
        let failed = try makeRig([.failure(.transport(.timedOut))])
        try await ask(failed)
        XCTAssertNil(failed.model.takeRating())
        let changingSteps = try makeRig([answer()])
        changingSteps.model.show(step: 1)
        XCTAssertNil(changingSteps.model.takeRating())
    }

    func testAFollowUpThatIsNotCoffeeStillLeavesTheAnswerToRate() async throws {
        let rig = try makeRig([answer(), answer(nil, topic: .notCoffee)])
        try await ask(rig)
        try await ask(rig, "Who won?")
        XCTAssertNotNil(rig.model.takeRating())
    }

    func testAStepOutsideTheTutorialIsIgnored() throws {
        let rig = try makeRig()
        rig.model.show(step: -1)
        rig.model.show(step: rig.model.stepCount)
        XCTAssertEqual(rig.model.index, 0)
    }

    // MARK: - Who gets it

    func testWithoutTheCoachThereIsNoRowNoSheetNoFieldAndNoRequest() async throws {
        for rig in [
            try makeRig(availability: .unavailable, consent: false),
            try makeRig(availability: .unknown, consent: false),
            try makeRig(consent: false, withService: false),
        ] {
            XCTAssertFalse(rig.model.offersTerms)
            XCTAssertFalse(rig.model.offersQuestion)
            XCTAssertNil(rig.model.creditsLeft)
            rig.model.openTerms()
            XCTAssertFalse(rig.model.isShowingConsent)
            XCTAssertFalse(rig.model.askQuestion("Hello?"))
            try await idle()
            XCTAssertTrue(rig.service.requests.isEmpty)
        }
    }

    func testAStatusThatArrivesLaterOffersTheFieldOrTheRow() throws {
        let yes = try makeRig(availability: .unknown)
        yes.model.update(availability: .available(creditsLeft: 5, allowance: 150))
        XCTAssertTrue(yes.model.offersQuestion)
        let no = try makeRig(availability: .unknown, consent: false)
        no.model.update(availability: .available(creditsLeft: 5, allowance: 150))
        XCTAssertTrue(no.model.offersTerms)
        XCTAssertFalse(no.model.offersQuestion)
    }

    // MARK: - The terms

    func testWithoutTheYesTheRowShowsAndTheSheetOpensOnlyByTheButton() async throws {
        let rig = try makeRig(consent: false)
        XCTAssertTrue(rig.model.offersTerms)
        XCTAssertFalse(rig.model.isShowingConsent, "opening the guide opens no sheet")
        XCTAssertFalse(rig.model.offersQuestion)
        rig.model.openTerms()
        XCTAssertTrue(rig.model.isShowingConsent)
        rig.model.decline()
        XCTAssertTrue(rig.model.offersTerms, "Not now leaves the row")
        XCTAssertFalse(rig.model.askQuestion("Hello?"))
        XCTAssertEqual(rig.calls.gives, 0)
        try await idle()
        XCTAssertTrue(rig.service.requests.isEmpty)
    }

    func testTheFieldShowsAfterTheYesAndAskWaitsForItToReachTheServerButNotForever() async throws {
        let rig = try makeRig([answer()], consent: false)
        rig.calls.settled = false
        rig.model.openTerms()
        await rig.model.agree()
        XCTAssertEqual(rig.calls.gives, 1)
        XCTAssertTrue(rig.model.offersQuestion)
        XCTAssertFalse(rig.model.offersTerms)
        XCTAssertEqual(rig.clock.sleeps.reduce(0, +), 4, accuracy: 0.5)
        XCTAssertTrue(rig.model.canAskQuestion)
        XCTAssertTrue(rig.service.requests.isEmpty, "the yes alone sends no request")
    }

    // MARK: - The request

    func testTheRequestHoldsIdsNumbersAndTheTrimmedQuestion() async throws {
        let rig = try makeRig([answer()])
        rig.model.show(step: 2)
        rig.clock.advance(by: 12)
        XCTAssertTrue(rig.model.askQuestion("  Should the grind be finer?  "))
        try await eventually { !rig.model.isRequesting }
        let request = try XCTUnwrap(rig.service.requests.first)
        let object = try XCTUnwrap(JSONSerialization.jsonObject(with: JSONEncoder().encode(request)) as? [String: Any])
        let allowed: Set<String> = ["vocabulary_version", "language", "method", "step", "step_index", "step_total", "elapsed_seconds", "dose_dg", "water_g", "water_temp_c", "grind_normalised", "brew_time_s", "question"]
        XCTAssertTrue(Set(object.keys).isSubset(of: allowed), "\(object.keys)")
        XCTAssertEqual(object["question"] as? String, "Should the grind be finer?")
        XCTAssertEqual(object["method"] as? String, "espresso")
        XCTAssertEqual(object["step"] as? String, rig.model.content.steps[2].id)
        XCTAssertEqual(object["step_index"] as? Int, 2)
        XCTAssertEqual(object["step_total"] as? Int, rig.model.stepCount)
        XCTAssertEqual(object["elapsed_seconds"] as? Int, 12)
        XCTAssertEqual(object["dose_dg"] as? Int, 180)
        XCTAssertEqual(object["water_temp_c"] as? Int, 93)
        XCTAssertEqual(rig.model.questionAnswers[2], .text("Warm the cup first."))
        // Nothing of the question is held in the model: only the answer to it.
        let held = Mirror(reflecting: rig.model).children.map { String(describing: $0.value) }.joined()
        XCTAssertFalse(held.contains("finer?"))
    }

    func testTheSessionTheServerGaveGoesWithEveryLaterQuestion() async throws {
        let rig = try makeRig([answer(), answer()])
        try await ask(rig)
        rig.model.show(step: 1)
        try await ask(rig)
        XCTAssertNil(rig.service.requests[0].brewSession)
        XCTAssertEqual(rig.service.requests[1].brewSession, "01HZX0000000000000000000A")
    }

    func testElapsedSecondsStayWithinTheContractsTwoHours() throws {
        let rig = try makeRig()
        rig.clock.advance(by: 95.7)
        XCTAssertEqual(rig.model.elapsedSeconds, 95)
        rig.clock.advance(by: 100_000)
        XCTAssertEqual(rig.model.elapsedSeconds, 7_200)
    }

    func testTheQuestionIsRefusedWhenItDoesNotFitTheContract() async throws {
        let rig = try makeRig([answer()])
        for bad in ["", "   ", "two\nlines", "tab\there", String(repeating: "a", count: 301), "bidi \u{202E}text", "sep\u{2028}arator",
                    String(repeating: "\u{1F468}\u{200D}\u{1F469}", count: 200)] {
            XCTAssertFalse(rig.model.askQuestion(bad), "\(bad.debugDescription)")
        }
        XCTAssertTrue(rig.service.requests.isEmpty)
        XCTAssertTrue(rig.model.askQuestion(String(repeating: "\u{1F600}", count: 300)))
    }

    // MARK: - One at a time, the gap

    func testOnlyOneRequestIsInFlightAndALateAnswerStaysOnItsStep() async throws {
        let rig = try makeRig([answer("For step zero.")])
        rig.service.hold()
        XCTAssertTrue(rig.model.askQuestion("How fine?"))
        try await eventually { rig.service.requests.count == 1 }
        rig.model.show(step: 1)
        rig.clock.advance(by: 30)
        XCTAssertFalse(rig.model.canAskQuestion, "a request is on its way")
        rig.service.release()
        try await eventually { !rig.model.isRequesting }
        XCTAssertNil(rig.model.questionAnswers[1])
        XCTAssertEqual(rig.model.questionAnswers[0], .text("For step zero."))
    }

    func testAskWaitsTenSecondsAfterTheLastRequest() async throws {
        let rig = try makeRig([answer(), answer()])
        try await ask(rig)
        rig.model.show(step: 1)
        XCTAssertFalse(rig.model.canAskQuestion)
        rig.clock.advance(by: 10)
        XCTAssertTrue(rig.model.canAskQuestion)
    }

    // MARK: - Answers and refusals

    func testNotCoffeeGetsTheFixedLineAndAnAnswerThatFailsTheFormShowsNothing() async throws {
        let rig = try makeRig([answer(nil, topic: .notCoffee), answer(String(repeating: "a", count: 601))])
        try await ask(rig)
        XCTAssertEqual(rig.model.questionAnswers[0], .notCoffee)
        rig.model.show(step: 1)
        try await ask(rig)
        XCTAssertNil(rig.model.questionAnswers[1])
    }

    func testTheCreditsFollowTheLatestAnswer() async throws {
        let rig = try makeRig([answer(credits: 37)])
        try await ask(rig)
        rig.model.show(step: 1)
        XCTAssertEqual(rig.model.creditsLeft, 37)
    }

    func testAFailedQuestionLeavesTheFieldOnTheNextStep() async throws {
        let failures: [Result<CoachBrewOutcome, APIError>] = [
            .failure(.transport(.notConnectedToInternet)), .failure(.invalidResponse),
            .success(.refused(.busy(retryAfterSeconds: 7))), .success(.refused(.shortWindowLimit(retryAfterSeconds: 120))),
            .success(.refused(.noConsent)), .success(.refused(.unusableAnswer)), .success(.refused(.other)),
        ]
        for failure in failures {
            let rig = try makeRig([failure])
            try await ask(rig)
            XCTAssertNil(rig.model.questionAnswers[0], "\(failure)")
            rig.model.show(step: 1)
            XCTAssertTrue(rig.model.offersQuestion, "\(failure)")
        }
    }

    func testACoachThatIsOffOrUsedUpClosesTheFieldForTheBrew() async throws {
        for refusal in [CoachRefusal.notAvailable, .allowanceUsedUp, .notEntitled, .dayLimit(retryAfterSeconds: 60)] {
            let rig = try makeRig([.success(.refused(refusal))])
            try await ask(rig)
            rig.model.show(step: 1)
            XCTAssertFalse(rig.model.offersQuestion, "\(refusal)")
            XCTAssertNil(rig.model.creditsLeft)
        }
    }

    // MARK: - The cap, closing

    func testNoQuestionWhenNoneAreLeftForTheBrew() async throws {
        let rig = try makeRig([answer(stepsLeft: 0)])
        try await ask(rig)
        rig.model.show(step: 1)
        XCTAssertFalse(rig.model.offersQuestion)
        XCTAssertFalse(rig.model.askQuestion("One more?"))
    }

    func testStopDropsARunningRequest() async throws {
        let rig = try makeRig([answer("Never shown.")])
        rig.service.hold()
        XCTAssertTrue(rig.model.askQuestion("How fine?"))
        try await eventually { rig.service.requests.count == 1 }
        rig.model.stop()
        rig.service.release()
        try await idle()
        XCTAssertNil(rig.model.questionAnswers[0])
        XCTAssertEqual(rig.service.otherCalls, 0)
    }

    // MARK: - The memory of a step (ADR 0115)

    func testAFollowUpSendsTheMemoryOfItsStepAndAnAnswerWithoutOneKeepsIt() async throws {
        let rig = try makeRig([answer(memory: "c2VhbGVkMQ"), answer(nil, topic: .notCoffee), answer()])
        try await ask(rig, "First?")
        try await ask(rig, "Second?")
        try await ask(rig, "Third?")
        XCTAssertEqual(rig.service.requests.map(\.memory), [nil, "c2VhbGVkMQ", "c2VhbGVkMQ"])
    }

    func testTheNewestMemoryIsSent() async throws {
        let rig = try makeRig([answer(memory: "c2VhbGVkMQ"), answer(memory: "c2VhbGVkMg"), answer()])
        for question in ["First?", "Second?", "Third?"] {
            try await ask(rig, question)
        }
        XCTAssertEqual(rig.service.requests.map(\.memory), [nil, "c2VhbGVkMQ", "c2VhbGVkMg"])
    }

    func testAStepChangeDropsTheMemoryAlsoAfterReturning() async throws {
        let rig = try makeRig([answer(memory: "c2VhbGVkMQ"), answer(), answer()])
        try await ask(rig)
        rig.model.show(step: 1)
        try await ask(rig)
        rig.model.show(step: 0)
        try await ask(rig)
        XCTAssertEqual(rig.service.requests.map(\.memory), [nil, nil, nil])
    }

    func testAnAnswerArrivingForALeftStepStoresNoMemory() async throws {
        let rig = try makeRig([answer(memory: "c2VhbGVkMQ"), answer()])
        rig.service.hold()
        XCTAssertTrue(rig.model.askQuestion("How fine?"))
        try await eventually { rig.service.requests.count == 1 }
        rig.model.show(step: 1)
        rig.model.show(step: 0)
        rig.service.release()
        try await eventually { !rig.model.isRequesting }
        try await ask(rig)
        XCTAssertNil(rig.service.requests[1].memory)
    }

    func testClosingDropsTheMemory() async throws {
        let rig = try makeRig([answer(memory: "c2VhbGVkMQ"), answer()])
        try await ask(rig)
        rig.model.stop()
        rig.model.start()
        try await ask(rig)
        XCTAssertNil(rig.service.requests[1].memory)
    }

    func testAnInvalidRequestDropsTheMemoryAndStillCountsTheAsk() async throws {
        let rig = try makeRig([answer(memory: "c2VhbGVkMQ"), .success(.invalidRequest), answer()])
        try await ask(rig, "First?")
        try await ask(rig, "Second?")
        try await ask(rig, "Third?")
        XCTAssertEqual(rig.service.requests.map(\.memory), [nil, "c2VhbGVkMQ", nil])
        XCTAssertEqual(rig.model.questionsLeft, 0)
    }

    func testAnInvalidRequestForgetsTheBrewSessionAndTheNextQuestionStartsANewOne() async throws {
        let rig = try makeRig([answer(memory: "c2VhbGVkMQ"), .success(.invalidRequest), answer(), answer()])
        try await ask(rig, "First?")
        rig.model.show(step: 1)
        try await ask(rig, "Second?")
        rig.model.show(step: 2)
        try await ask(rig, "Third?")
        try await ask(rig, "Fourth?")
        XCTAssertEqual(rig.service.requests.map(\.brewSession), [nil, "01HZX0000000000000000000A", nil, "01HZX0000000000000000000A"])
    }

    /// The same for an answer that arrives after the step was left: the session is the brew's, not the step's.
    func testAnInvalidRequestForALeftStepStillForgetsTheBrewSession() async throws {
        let rig = try makeRig([answer(), .success(.invalidRequest), answer()])
        try await ask(rig)
        rig.service.hold()
        rig.clock.advance(by: 10)
        XCTAssertTrue(rig.model.askQuestion("And now?"))
        try await eventually { rig.service.requests.count == 2 }
        rig.model.show(step: 1)
        rig.service.release()
        try await eventually { !rig.model.isRequesting }
        try await ask(rig)
        XCTAssertNil(rig.service.requests[2].brewSession)
    }

    func testTheMemoryIsKeptOverATripToTheBackgroundAndTheTypedQuestionIsNot() async throws {
        let rig = try makeRig([answer(memory: "c2VhbGVkMQ"), answer()])
        try await ask(rig, "First?")
        let draft = BrewQuestionDraft()
        draft.replace(with: "Half typed")
        for phase in [ScenePhase.inactive, .background, .inactive, .active] {
            TutorialScreen.sceneChanged(to: phase, question: draft)
        }
        XCTAssertEqual(draft.text, "")
        XCTAssertEqual(rig.model.questionAnswers[0], .text("Warm the cup first."))
        try await ask(rig, "Second?")
        XCTAssertEqual(rig.service.requests[1].memory, "c2VhbGVkMQ")
    }

    func testThreeAsksPerStepWhateverTheOutcomeAndReturningGivesNoNewOnes() async throws {
        let rig = try makeRig([.failure(.transport(.notConnectedToInternet)), .success(.refused(.unusableAnswer)), answer(), answer()])
        XCTAssertEqual(rig.model.questionsLeft, 3)
        for left in [2, 1, 0] {
            try await ask(rig)
            XCTAssertEqual(rig.model.questionsLeft, left)
        }
        XCTAssertFalse(rig.model.offersQuestion)
        XCTAssertEqual(rig.model.creditsLeft, 39, "the credits stay under the answer")
        rig.model.show(step: 1)
        XCTAssertEqual(rig.model.questionsLeft, 3, "the next step has its own")
        rig.model.show(step: 0)
        rig.clock.advance(by: 10)
        XCTAssertFalse(rig.model.askQuestion("One more?"))
        XCTAssertEqual(rig.service.requests.count, 3)
    }

    func testNoMoreThanTheBrewCapOfRequestsIsEverSent() async throws {
        let rig = try makeRig((0..<20).map { _ in answer() })
        for step in 0..<4 {
            rig.model.show(step: step)
            for _ in 0..<3 {
                try await ask(rig)
            }
        }
        rig.model.show(step: 4)
        rig.clock.advance(by: 10)
        XCTAssertFalse(rig.model.offersQuestion, "the cap is reached")
        XCTAssertFalse(rig.model.askQuestion("One more?"))
        XCTAssertEqual(rig.service.requests.count, BrewGuideModel.maximumRequests)
    }

    /// Nothing of the memory or the answer reaches the store, the outbox or the app's defaults. (The export is the
    /// server's, which never has the block; the model and the client log nothing.)
    func testNothingOfTheMemoryOrTheAnswerIsStoredOrQueued() async throws {
        let marker = "c2VhbGVkbWFya2Vy"
        let store = try AccountStore.inMemory()
        try store.addSyncedProfile(API.Profile(locale: .en, consent: API.Consent(contributeToAggregates: false, aiCoach: true)))
        let service = FakeBrewStepService([answer("Answermarker.", memory: marker), answer()])
        let clock = FakeGuideClock()
        let model = BrewGuideModel(
            content: try XCTUnwrap(TutorialContent(methodID: "espresso")),
            method: try espresso(), language: .en, parameters: try parameters(), vocabularyVersion: Vocabulary.version,
            availability: .available(creditsLeft: 42, allowance: 150), service: service,
            gate: .stored(in: store), now: { clock.now() }, sleep: { clock.sleep($0) }
        )
        model.start()
        for _ in 0..<2 {
            clock.advance(by: 10)
            XCTAssertTrue(model.askQuestion("Questionmarker?"))
            try await eventually { !model.isRequesting }
        }
        XCTAssertEqual(service.requests.last?.memory, marker)
        XCTAssertTrue(try store.outboxOperations().isEmpty, "nothing is queued")
        let defaults = String(describing: UserDefaults.standard.dictionaryRepresentation())
        let profile = String(describing: Mirror(reflecting: try XCTUnwrap(try store.profile())).children.map(\.value))
        for text in [defaults, profile] {
            XCTAssertFalse(text.contains(marker))
            XCTAssertFalse(text.contains("Answermarker"))
            XCTAssertFalse(text.contains("Questionmarker"))
        }
    }
}
