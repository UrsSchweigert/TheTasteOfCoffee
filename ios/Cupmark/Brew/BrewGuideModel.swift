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
    /// refused by the server while the phone accepts it; the step then gets no answer.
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

/// The coach in the one brew guide (ADR 0116): the typed questions a person asks at a step. The screen is the tutorial
/// (`TutorialScreen`), which walks the steps and always shows their fixed text; this model sends nothing when the guide
/// opens or a step changes.
///
/// - Only a person with the coach available (paid or trial) gets anything from it: without that there is no terms row, no
///   sheet, no field and no request.
/// - Without the yes to the AI terms a row opens the sheet; the field shows only after the yes.
/// - No more than the brew cap and `steps_left` allow, one request at a time and 10 seconds apart. A limit or a coach
///   that is off closes the field for the brew. A failed question shows no error.
/// - The request is ids and numbers; the typed question is a parameter of one call and is never a property.
///   Answers are held here in memory and nowhere else: not in the store, the outbox, an export or a log.
/// - A follow-up (ADR 0115) sends the step's sealed memory back unchanged, so the coach knows the earlier questions of the
///   step. The app cannot read or make it. It is held here only, dropped when the step changes, the guide closes or the
///   server refuses the request as invalid (which also drops the brew session), and kept over a trip to the background.
@MainActor
@Observable
final class BrewGuideModel {
    /// The least time between the start of two requests (the server's own gap).
    static let requestGap: TimeInterval = 10
    /// The most requests one brew has (the contract's cap; the server's stage configuration may be lower).
    static let maximumRequests = 12
    /// The questions a person may ask at one step.
    static let questionsPerStep = 3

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
        /// The person has not said yes: a row with a button stands in place of the field.
        case needed
        /// The consent sheet is up.
        case asking
    }

    /// What the typed question of a step got back (kept in memory for that step only; the question is not kept).
    enum QuestionAnswer: Equatable, Sendable {
        case text(String)
        /// Not about coffee: the screen shows its own fixed line.
        case notCoffee
    }

    let content: TutorialContent
    let method: Vocabulary.Method
    let language: VocabularyLanguage

    /// The step on screen.
    private(set) var index = 0
    private(set) var consent: ConsentState = .ready
    private(set) var availability: CoachCardModel.Availability
    /// The latest answer per step index.
    private(set) var questionAnswers: [Int: QuestionAnswer] = [:]
    /// A request is on its way.
    private(set) var isRequesting = false
    /// The yes is written and has not reached the server yet: the field is there, Ask waits.
    private(set) var isSettling = false
    /// An answer with a text was on screen in this visit of the guide; then the guide asks for a rating once when it is
    /// closed (ADR 0117).
    private var hasShownTextAnswer = false
    private var hasAskedRating = false
    /// The questions asked per step index, for the life of the guide.
    private var asked: [Int: Int] = [:]
    private var stepsLeft: Int?
    private var requestsSent = 0
    /// The coach said it is off or used up: no more questions in this brew.
    private var isClosed = false

    @ObservationIgnored private let parameters: API.BrewParameters
    @ObservationIgnored private let requestVocabularyVersion: Int
    @ObservationIgnored private let service: (any CoachService)?
    @ObservationIgnored private let gate: BrewGuideConsentGate
    @ObservationIgnored private let gap: TimeInterval
    @ObservationIgnored private let now: @Sendable () -> Date
    @ObservationIgnored private let sleep: @Sendable (Duration) async throws -> Void
    @ObservationIgnored private let startedAt: Date
    @ObservationIgnored private var brewSession: String?
    /// The sealed memory of the step on screen (ciphertext the server made).
    @ObservationIgnored private var memory: String?
    /// Counts the step changes and the closing, so an answer for a left step leaves no memory behind.
    @ObservationIgnored private var visit = 0
    @ObservationIgnored private var lastRequestAt: Date?
    @ObservationIgnored private var requesting: Task<Void, Never>?
    @ObservationIgnored private var isStarted = false
    @ObservationIgnored private var isStopped = false

    /// - Parameters:
    ///   - availability: what the status said; `.available` only for paid or trial access.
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

    /// The credits left this month, while the field is offered or an answer of the step is on screen: they stay under the
    /// answer when the step's questions are used up (docs/04).
    var creditsLeft: Int? {
        if case .available(let left, _) = availability, offersQuestion || (coachIsOffered && consent == .ready && questionAnswers[index] != nil) {
            return left
        }
        return nil
    }

    var isShowingConsent: Bool { consent == .asking }

    /// The first-use sheet is the AI usage terms (ADR 0114).
    var usesTermsSheet: Bool { gate.usesTerms }

    /// The row that opens the terms stands in place of the field.
    var offersTerms: Bool { coachIsOffered && consent != .ready }

    /// The whole seconds since the guide opened, on the app's clock, within the contract's two hours.
    var elapsedSeconds: Int {
        let seconds = now().timeIntervalSince(startedAt)
        return min(7_200, max(0, Int(seconds.rounded(.down))))
    }

    /// The field is shown on the current step: the coach is on for this brew, the cap leaves room and the step has
    /// questions left.
    var offersQuestion: Bool {
        coachIsOffered && consent == .ready && hasRoom && index < Self.maximumRequests && questionsLeft > 0
    }

    var questionsLeft: Int { max(0, Self.questionsPerStep - (asked[index] ?? 0)) }

    /// Whether the typed question of the current step may be sent now: the field is there, no request is on its way, the
    /// yes has had its moment to reach the server and the gap has passed.
    var canAskQuestion: Bool {
        offersQuestion && !isRequesting && !isSettling && gapRemaining() <= 0
    }

    // MARK: - The guide

    /// Opens the guide. Nothing is sent; without the yes the terms row shows.
    func start() {
        isStarted = true
        isStopped = false
        if coachIsOffered, !gate.isGiven(), consent == .ready {
            consent = .needed
        }
    }

    /// The status was read after the guide had opened.
    func update(availability newValue: CoachCardModel.Availability) {
        guard case .unknown = availability else { return }
        availability = newValue
        if isStarted, !isStopped {
            start()
        }
    }

    /// The step on screen changed (a swipe or a button). Nothing is sent.
    func show(step: Int) {
        guard step != index, step >= 0, step < stepCount else { return }
        index = step
        if case .text? = questionAnswers[step] {
            hasShownTextAnswer = true
        }
        forgetMemory()
    }

    /// The screen went away: a running request is cancelled.
    func stop() {
        isStopped = true
        requesting?.cancel()
        requesting = nil
        isRequesting = false
        forgetMemory()
    }

    private func forgetMemory() {
        memory = nil
        visit += 1
    }

    // MARK: - The rating

    /// The rating to ask for as the guide is closed: once, and only when an answer with a text was shown. Nil otherwise.
    func takeRating() -> CoachRatingModel? {
        guard hasShownTextAnswer, !hasAskedRating, let service else { return nil }
        hasAskedRating = true
        return CoachRatingModel(surface: .brewGuide, method: method, vocabularyVersion: requestVocabularyVersion, service: service)
    }

    // MARK: - The consent

    /// The row's button: the sheet opens.
    func openTerms() {
        guard offersTerms else { return }
        consent = .asking
    }

    /// "Agree": the yes is written (and queued like any profile write), the field shows, and Ask waits until the yes has
    /// had a moment to reach the server.
    func agree() async {
        guard consent == .asking, !isStopped else { return }
        guard gate.give() else {
            // The yes could not be written: the row stays.
            consent = .needed
            return
        }
        consent = .ready
        isSettling = true
        defer { isSettling = false }
        var waited = Duration.zero
        while waited < CoachCardModel.consentSyncWait, !gate.isSettled(), !isStopped {
            do {
                try await sleep(CoachCardModel.consentSyncStep)
            } catch {
                return
            }
            waited += CoachCardModel.consentSyncStep
        }
    }

    /// "Not now": nothing is written or sent; the row stays.
    func decline() {
        guard consent == .asking else { return }
        consent = .needed
    }

    // MARK: - The coach

    /// The coach can be asked at all in this brew: offered (paid or trial, available, a route) and not closed.
    private var coachIsOffered: Bool {
        guard case .available = availability, service != nil, !isClosed else {
            return false
        }
        return (1...Self.maximumRequests).contains(stepCount)
    }

    private var hasRoom: Bool {
        requestsSent < Self.maximumRequests && (stepsLeft ?? Self.maximumRequests) > 0
    }

    private func gapRemaining() -> TimeInterval {
        guard let lastRequestAt else { return 0 }
        return max(0, gap - now().timeIntervalSince(lastRequestAt))
    }

    /// Sends the typed question of the current step as one request. The question is a parameter of this call alone: it
    /// goes into the request and nowhere else, and only the answer is kept (for this step, in memory). Returns whether a
    /// request was sent.
    @discardableResult
    func askQuestion(_ question: String) -> Bool {
        guard canAskQuestion, let usable = BrewGuideQuestionText.usable(question), let service,
              let spec = content.step(at: index) else {
            return false
        }
        let step = index
        let sentAt = visit
        asked[step, default: 0] += 1
        requestsSent += 1
        lastRequestAt = now()
        isRequesting = true
        let request = makeRequest(step: spec, at: step, question: usable)
        requesting = Task { [weak self] in
            let outcome: CoachBrewOutcome?
            do {
                outcome = try await service.explainBrewStep(request)
            } catch {
                // Offline, an expired sign-in, anything else: no answer, no sentence about it.
                outcome = nil
            }
            guard !Task.isCancelled, let self, !self.isStopped else { return }
            self.finish(step: step, visit: sentAt, outcome: outcome)
        }
        return true
    }

    private func makeRequest(step: TutorialStepSpec, at position: Int, question: String) -> API.CoachBrewStepRequest {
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
            question: question,
            memory: memory
        )
    }

    private func finish(step: Int, visit sentAt: Int, outcome: CoachBrewOutcome?) {
        isRequesting = false
        requesting = nil
        switch outcome {
        case .step(let answer):
            // An answer without a block (not about coffee, dropped, the last one) keeps the one before.
            if sentAt == visit, let block = answer.memory {
                memory = block
            }
            brewSession = answer.brewSession
            stepsLeft = answer.stepsLeft
            availability = .available(creditsLeft: answer.creditsLeftThisMonth, allowance: answer.creditsAllowanceThisMonth)
            // Only a real "not coffee" shows the fixed line; an answer that fails the form shows nothing.
            if answer.topic == .notCoffee {
                questionAnswers[step] = .notCoffee
            } else if let text = CoachAnswerText.usable(answer.text) {
                questionAnswers[step] = .text(text)
                if step == index {
                    hasShownTextAnswer = true
                }
            }
        case .refused(let refusal):
            switch refusal {
            case .allowanceUsedUp, .dayLimit, .notAvailable, .notEntitled:
                // The coach is off, paused, capped or used up (the brew cap reads as not available).
                isClosed = true
            case .noConsent, .busy, .shortWindowLimit, .unusableAnswer, .other:
                break
            }
        case .invalidRequest:
            // The server answers 400 with no reason. It may no longer know the brew session (it ran out), so the
            // session is forgotten and the next question starts a new one. The memory is sealed for that session.
            brewSession = nil
            memory = nil
        case nil:
            break
        }
    }
}
