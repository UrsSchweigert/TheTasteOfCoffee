import Foundation
import Observation

/// The consent of the coach as the guide reads and writes it: the same flag as the card (`consent.ai_coach`). The closures
/// keep the model free of the store, so a test can count the reads and writes.
struct BrewGuideConsentGate: Sendable {
    /// The person has said yes.
    var isGiven: @MainActor @Sendable () -> Bool
    /// Writes the yes (the store queues it like any profile write). False when it could not be written.
    var give: @MainActor @Sendable () -> Bool
    /// The yes has reached the server (the profile is marked sent), so a request is not refused for the consent.
    var isSettled: @MainActor @Sendable () -> Bool
    /// The sheet is the AI usage terms of ADR 0114 (the build switch of the store is on), not the older consent sheet.
    var usesTerms = false

    /// The gate of the stored profile. With the build switch on, the yes is the yes to the current AI usage terms
    /// (`AITermsRule`).
    @MainActor
    static func stored(in store: AccountStore?) -> BrewGuideConsentGate {
        BrewGuideConsentGate(
            isGiven: { store?.isAICoachAgreed() ?? false },
            give: { (try? store?.giveAICoachAnswer()) ?? false },
            isSettled: { ((try? store?.profile()) ?? nil)?.syncState == .synced },
            usesTerms: store?.previewSwitch.isOn ?? false
        )
    }
}

/// The rules for the typed question of one call (ADR 0109): one line of 1 to 300 characters after the ends are trimmed,
/// no control character, no line or paragraph separator and no bidirectional control (the contract's pattern).
enum BrewGuideQuestionText {
    static let maximumLength = 300

    /// A code point the text may not hold: what the server refuses (`questionIsValid` in backend/src/coach/question.ts).
    /// Controls (new lines and tabs too), the line and paragraph separators, the bidirectional controls, invisible format
    /// characters (zero-width space, LRM, RLM, soft hyphen, BOM, word joiner, tag characters) except the zero-width joiner of
    /// emoji sequences, private-use and unassigned code points. A code point newer than the server's Unicode tables can be
    /// refused by the server while the phone accepts it; the step then shows its fixed text.
    static func isRefused(_ scalar: Unicode.Scalar) -> Bool {
        let value = scalar.value
        if value == 0x2028 || value == 0x2029 || (0x202A...0x202E).contains(value) || (0x2066...0x2069).contains(value) {
            return true
        }
        switch scalar.properties.generalCategory {
        case .control, .privateUse, .unassigned:
            return true
        case .format:
            return value != 0x200D
        default:
            return false
        }
    }

    /// The text to send, or nil when it does not fit. The caller keeps nothing of it afterwards.
    static func usable(_ text: String) -> String? {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty, trimmed.unicodeScalars.count <= maximumLength else {
            return nil
        }
        guard !trimmed.unicodeScalars.contains(where: isRefused) else {
            return nil
        }
        return trimmed
    }
}

/// "Help me brew" (ADR 0078 addendum of 2026-12-20): the model that walks the method's tutorial steps and asks the coach
/// to word each one.
///
/// - The app drives the steps and the clock. Next, Back and Done never wait for the coach, and the elapsed seconds come
///   from the app's clock. The coach never starts, stops or changes a timer, a step or an amount.
/// - Each step is asked once, when the person reaches it. A step already answered (Back) shows the kept answer, in memory
///   only; the model sends no more than the brew cap and `steps_left` allow, one request at a time and 10 seconds apart.
///   A step asked sooner waits for the gap, or the person moves on and it is dropped; nothing blocks.
/// - A step with no answer, an error of any kind, the cap, a credit or window refusal, offline, the coach off or not
///   available shows the step's fixed tutorial text at once, with no error. A step with `safety: true` always shows its
///   fixed text as well.
/// - No request goes out before the consent, nor for a person without the coach (a free person, not available).
/// - The request is ids and numbers; the typed question is a parameter of one call and is never a property.
///   Answers are held here in memory and nowhere else: not in the store, the outbox, an export or a log.
@MainActor
@Observable
final class BrewGuideModel {
    /// The least time between the start of two requests (the server's own gap).
    static let requestGap: TimeInterval = 10
    /// The most steps one brew has answered (the contract's cap; the server's stage configuration may be lower).
    static let maximumRequests = 12

    /// The gap of a launch: the server's 10 seconds, or the shorter one a UI test asks for (Debug builds only).
    static var launchGap: TimeInterval {
        #if DEBUG
        UITestCoach.guideGap() ?? requestGap
        #else
        requestGap
        #endif
    }

    enum ConsentState: Equatable, Sendable {
        /// The coach is not offered here, or the person said yes.
        case ready
        /// The consent sheet is up.
        case asking
        /// The person said "Not now": the guide goes on with the fixed texts and sends nothing.
        case declined
    }

    /// What the typed question of a step got back (kept in memory for that step only; the question is not kept).
    enum QuestionAnswer: Equatable, Sendable {
        case text(String)
        /// Not about coffee, or no usable text: the screen shows its own fixed line.
        case notCoffee
    }

    /// What a step shows.
    struct StepDisplay: Equatable, Sendable {
        /// The coach's text, or nil.
        let coachText: String?
        /// The step's fixed tutorial text shows: always when there is no coach text, and with it on a safety step.
        let showsFixedText: Bool
    }

    let content: TutorialContent
    let method: Vocabulary.Method
    let language: VocabularyLanguage

    private(set) var index = 0
    private(set) var consent: ConsentState = .ready
    private(set) var availability: CoachCardModel.Availability
    private(set) var isFinished = false
    /// The coach's text per step index.
    private(set) var answers: [Int: String] = [:]
    /// The answer to the typed question per step index.
    private(set) var questionAnswers: [Int: QuestionAnswer] = [:]
    /// A request is on its way.
    private(set) var isRequesting = false

    @ObservationIgnored private let parameters: API.BrewParameters
    @ObservationIgnored private let requestVocabularyVersion: Int
    @ObservationIgnored private let service: (any CoachService)?
    @ObservationIgnored private let gate: BrewGuideConsentGate
    @ObservationIgnored private let gap: TimeInterval
    @ObservationIgnored private let now: @Sendable () -> Date
    @ObservationIgnored private let sleep: @Sendable (Duration) async throws -> Void
    @ObservationIgnored private let startedAt: Date
    @ObservationIgnored private var brewSession: String?
    @ObservationIgnored private var stepsLeft: Int?
    @ObservationIgnored private var requestsSent = 0
    @ObservationIgnored private var attempted: Set<Int> = []
    @ObservationIgnored private var questionAsked: Set<Int> = []
    @ObservationIgnored private var lastRequestAt: Date?
    @ObservationIgnored private var waiting: Task<Void, Never>?
    @ObservationIgnored private var requesting: Task<Void, Never>?
    @ObservationIgnored private var isStopped = false

    /// - Parameters:
    ///   - availability: what the status said when the button was shown; `.available` only for paid or trial access.
    ///   - service: the coach's route; nil asks nothing.
    init(
        content: TutorialContent,
        method: Vocabulary.Method,
        language: VocabularyLanguage,
        parameters: API.BrewParameters,
        vocabularyVersion: Int,
        availability: CoachCardModel.Availability,
        service: (any CoachService)?,
        gate: BrewGuideConsentGate,
        gap: TimeInterval = BrewGuideModel.requestGap,
        now: @escaping @Sendable () -> Date = { Date() },
        sleep: @escaping @Sendable (Duration) async throws -> Void = { try await Task.sleep(for: $0) }
    ) {
        self.content = content
        self.method = method
        self.language = language
        self.parameters = parameters
        self.requestVocabularyVersion = vocabularyVersion
        self.availability = availability
        self.service = service
        self.gate = gate
        self.gap = gap
        self.now = now
        self.sleep = sleep
        self.startedAt = now()
    }

    // MARK: - What the screen reads

    var stepCount: Int { content.stepCount }
    var isFirst: Bool { index <= 0 }
    var isLast: Bool { index >= stepCount - 1 }
    var currentStep: TutorialStepSpec? { content.step(at: index) }

    /// The credits left this month, while the coach is on for this brew.
    var creditsLeft: Int? {
        if case .available(let left, _) = availability, consent != .declined {
            return left
        }
        return nil
    }

    var isShowingConsent: Bool { consent == .asking }

    /// The first-use sheet is the AI usage terms (ADR 0114), and after "Not now" the screen says what is off.
    var usesTermsSheet: Bool { gate.usesTerms }

    /// The person said "Not now" to the terms: no coach words and no question field for this brew, and the screen shows
    /// the short note and the fixed description.
    var hasDeclinedTerms: Bool { gate.usesTerms && consent == .declined }

    /// The whole seconds since the guide opened, on the app's clock, within the contract's two hours.
    var elapsedSeconds: Int {
        let seconds = now().timeIntervalSince(startedAt)
        return min(7_200, max(0, Int(seconds.rounded(.down))))
    }

    /// The brew's own target time from the recipe, when the method has one (the timer is the app's; the coach never
    /// changes it).
    var targetBrewSeconds: Int? { parameters.brewTimeS }

    func display(at step: Int) -> StepDisplay {
        let safety = content.step(at: step)?.safety ?? false
        let text = answers[step]
        return StepDisplay(coachText: text, showsFixedText: text == nil || safety)
    }

    var currentDisplay: StepDisplay { display(at: index) }

    // MARK: - Walking the steps

    /// Opens the guide: without the consent the sheet comes first (nothing is sent), else the first step is asked.
    func start() {
        guard !isStopped else { return }
        guard coachIsOffered else {
            return
        }
        if gate.isGiven() {
            scheduleAsk()
        } else {
            consent = .asking
        }
    }

    func next() {
        guard !isLast, !isStopped else { return }
        index += 1
        scheduleAsk()
    }

    func back() {
        guard !isFirst, !isStopped else { return }
        index -= 1
        scheduleAsk()
    }

    /// Done: the guide ends and every waiting or running request is dropped. Nothing was saved.
    func done() {
        isFinished = true
        stop()
    }

    /// The screen went away: requests are cancelled and nothing more is asked.
    func stop() {
        isStopped = true
        waiting?.cancel()
        waiting = nil
        requesting?.cancel()
        requesting = nil
        isRequesting = false
    }

    // MARK: - The consent

    /// "Agree": the yes is written (and queued like any profile write), then the step is asked once the yes has had a
    /// moment to reach the server.
    func agree() async {
        guard consent == .asking, !isStopped else { return }
        guard gate.give() else {
            // The yes could not be written: no coach for this brew, the fixed texts stay.
            consent = .declined
            return
        }
        consent = .ready
        var waited = Duration.zero
        while waited < CoachCardModel.consentSyncWait, !gate.isSettled(), !isStopped {
            do {
                try await sleep(CoachCardModel.consentSyncStep)
            } catch {
                return
            }
            waited += CoachCardModel.consentSyncStep
        }
        scheduleAsk()
    }

    /// "Not now": nothing is written or sent; the brew goes on with the fixed texts.
    func decline() {
        guard consent == .asking else { return }
        consent = .declined
    }

    // MARK: - The coach

    /// The coach can be asked at all in this brew: offered (paid or trial, available, a route) and not stopped.
    private var coachIsOffered: Bool {
        guard case .available = availability, service != nil, consent != .declined, !isStopped else {
            return false
        }
        return (1...Self.maximumRequests).contains(stepCount)
    }

    private var hasRoom: Bool {
        requestsSent < Self.maximumRequests && (stepsLeft ?? Self.maximumRequests) > 0
    }

    private func canAsk(_ step: Int) -> Bool {
        coachIsOffered && consent == .ready && hasRoom && step < Self.maximumRequests
            && !attempted.contains(step) && answers[step] == nil
    }

    private func gapRemaining() -> TimeInterval {
        guard let lastRequestAt else { return 0 }
        return max(0, gap - now().timeIntervalSince(lastRequestAt))
    }

    /// Asks for the current step when it is due: now, after the gap, or when the running request ends. A step the person
    /// left while waiting is not asked; the step they are on is.
    private func scheduleAsk() {
        waiting?.cancel()
        waiting = nil
        guard canAsk(index), !isRequesting else { return }
        let remaining = gapRemaining()
        if remaining > 0 {
            let pause = sleep
            waiting = Task { [weak self] in
                do {
                    try await pause(.seconds(remaining))
                } catch {
                    return
                }
                self?.waiting = nil
                self?.scheduleAsk()
            }
            return
        }
        send(step: index, question: nil)
    }

    /// Whether the typed question of the current step may be sent now: the step's own request is done, no request is on
    /// its way, the gap has passed, the cap and the steps left allow it, and this step has not asked one yet.
    var canAskQuestion: Bool {
        coachIsOffered && consent == .ready && hasRoom && attempted.contains(index) && !isRequesting
            && gapRemaining() <= 0 && !questionAsked.contains(index)
    }

    /// The question field is shown on the current step: the coach is on for this brew, the cap leaves room and this step
    /// has not asked a question yet (one question per step; the field closes after its answer).
    var offersQuestion: Bool {
        coachIsOffered && consent == .ready && hasRoom && index < Self.maximumRequests && !questionAsked.contains(index)
    }

    /// Sends the typed question of the current step as one request. The question is a parameter of this call alone: it
    /// goes into the request and nowhere else, and only the answer is kept (for this step, in memory). Returns whether a
    /// request was sent.
    @discardableResult
    func askQuestion(_ question: String) -> Bool {
        guard canAskQuestion, let usable = BrewGuideQuestionText.usable(question) else {
            return false
        }
        questionAsked.insert(index)
        send(step: index, question: usable)
        return true
    }

    private func send(step: Int, question: String?) {
        guard let service, let spec = content.step(at: step) else { return }
        attempted.insert(step)
        requestsSent += 1
        lastRequestAt = now()
        isRequesting = true
        let request = makeRequest(step: spec, at: step, question: question)
        requesting = Task { [weak self] in
            let outcome: CoachBrewOutcome?
            do {
                outcome = try await service.explainBrewStep(request)
            } catch {
                // Offline, an expired sign-in, anything else: no text for this step, no sentence about it.
                outcome = nil
            }
            guard !Task.isCancelled, let self, !self.isStopped else { return }
            self.finish(step: step, outcome: outcome, wasQuestion: question != nil)
        }
    }

    private func makeRequest(step: TutorialStepSpec, at position: Int, question: String?) -> API.CoachBrewStepRequest {
        var celsius: API.WaterTempC?
        if case .celsius(let value)? = parameters.waterTemperature {
            celsius = value
        }
        return API.CoachBrewStepRequest(
            vocabularyVersion: requestVocabularyVersion,
            language: language,
            method: method,
            step: step.id,
            stepIndex: position,
            stepTotal: stepCount,
            elapsedSeconds: elapsedSeconds,
            brewSession: brewSession,
            doseDg: parameters.doseDg,
            waterG: parameters.waterG,
            waterTempC: celsius,
            grindNormalised: parameters.grindNormalised,
            brewTimeS: parameters.brewTimeS,
            machineStrength: parameters.machineStrength,
            machineAmount: parameters.machineAmount,
            question: question
        )
    }

    private func finish(step: Int, outcome: CoachBrewOutcome?, wasQuestion: Bool) {
        isRequesting = false
        requesting = nil
        switch outcome {
        case .step(let answer):
            brewSession = answer.brewSession
            stepsLeft = answer.stepsLeft
            availability = .available(creditsLeft: answer.creditsLeftThisMonth, allowance: answer.creditsAllowanceThisMonth)
            let text = answer.topic == .notCoffee ? nil : CoachAnswerText.usable(answer.text)
            if wasQuestion {
                // Only a real "not coffee" shows the fixed line; an answer that fails the form shows nothing.
                if answer.topic == .notCoffee {
                    questionAnswers[step] = .notCoffee
                } else if let text {
                    questionAnswers[step] = .text(text)
                }
            } else if let text {
                answers[step] = text
            }
        case .refused(let refusal):
            if wasQuestion {
                // A refused question is a failed step: the fixed text stays and the coach stays on for the brew.
                break
            }
            switch refusal {
            case .allowanceUsedUp, .notAvailable, .notEntitled, .other:
                // The coach is off, paused, capped or used up: the rest of the brew shows the fixed texts.
                availability = .unavailable
            case .noConsent, .busy, .shortWindowLimit, .dayLimit, .unusableAnswer:
                break
            }
        case nil:
            break
        }
        scheduleAsk()
    }
}
