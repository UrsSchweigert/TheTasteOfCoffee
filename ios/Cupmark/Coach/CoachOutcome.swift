import Foundation

// What the coach routes answer, in the app's own terms (ADR 0078 and its addendum of 2026-12-09). The server's refusals
// are codes of a fixed list (`API.CoachErrorCode`); none carries text and none says which global reason made the coach
// unavailable. The answer's text is read from the response only and is never stored: not in the store, the outbox, an
// export or a log.

/// Why a request got no explanation. Every case is one plain sentence on the card; the rules stay.
enum CoachRefusal: Equatable, Sendable {
    /// No paid access (the trial counts as paid).
    case notEntitled
    /// The server does not hold the person's coach consent (yet).
    case noConsent
    /// A request is still in flight, or the last one started less than 10 seconds ago.
    case busy(retryAfterSeconds: Int?)
    /// The 3-minute credit limit.
    case shortWindowLimit(retryAfterSeconds: Int?)
    /// The credit limit of a UTC day.
    case dayLimit(retryAfterSeconds: Int?)
    /// The month allowance is used up.
    case allowanceUsedUp
    /// Switched off, cap reached or paused: the server never says which.
    case notAvailable
    /// The answer did not fit the fixed form, or the model call failed.
    case unusableAnswer
    /// A status the contract does not list for the route.
    case other

    /// The refusal for an answer that was not 200. `error` is the `CoachError` body when there was one; an answer without
    /// it is read by its status: a 429 without a body is the gateway's throttle, which the contract says is "busy".
    init(status: Int, error: API.CoachError?, retryAfterHeader: Int?) {
        let wait = error?.retryAfterSeconds ?? retryAfterHeader
        if let error {
            switch error.code {
            case .notEntitled: self = .notEntitled
            case .noConsent: self = .noConsent
            case .busy: self = .busy(retryAfterSeconds: wait)
            case .shortWindowLimit: self = .shortWindowLimit(retryAfterSeconds: wait)
            case .dayLimit: self = .dayLimit(retryAfterSeconds: wait)
            case .allowanceUsedUp: self = .allowanceUsedUp
            case .notAvailable: self = .notAvailable
            case .unusableAnswer: self = .unusableAnswer
            // The per-brew cap of the brew route: the brew goes on with the fixed step texts, so it reads like "not available".
            case .brewCapReached: self = .notAvailable
            }
            return
        }
        switch status {
        case 403: self = .notEntitled
        case 409, 429: self = .busy(retryAfterSeconds: wait)
        case 502: self = .unusableAnswer
        case 503: self = .notAvailable
        default: self = .other
        }
    }
}

/// How `POST /coach/explanations` ended when the server answered.
enum CoachOutcome: Equatable, Sendable {
    case explanation(API.CoachExplanation)
    case refused(CoachRefusal)
}

/// How `POST /coach/shop_explanations` ended when the server answered.
enum CoachShopOutcome: Equatable, Sendable {
    case explanation(API.CoachShopExplanation)
    case refused(CoachRefusal)

    /// The same answer in the shape the card reads (topic, text, credits). The positions the answer talks about are not
    /// read by the card, so they are left out.
    var asOutcome: CoachOutcome {
        switch self {
        case .explanation(let explanation):
            .explanation(API.CoachExplanation(
                topic: explanation.topic,
                changeIds: [],
                text: explanation.text,
                language: explanation.language,
                creditsLeftThisMonth: explanation.creditsLeftThisMonth,
                creditsAllowanceThisMonth: explanation.creditsAllowanceThisMonth
            ))
        case .refused(let refusal):
            .refused(refusal)
        }
    }
}

/// How `POST /coach/brew_steps` ended when the server answered (a typed question in "How to brew", ADR 0116). The
/// per-brew cap (`brew_cap_reached`) is read as `.refused(.notAvailable)`: the brew goes on with the fixed step texts.
enum CoachBrewOutcome: Equatable, Sendable {
    case step(API.CoachBrewStep)
    case refused(CoachRefusal)
    /// A 400: the server did not take the request (for a follow-up, a sealed memory it can no longer open, ADR 0115).
    case invalidRequest
}

/// What the coach's route may be asked, so the card and the Settings row are tested with a fake. `APIClient` is the real
/// one. Errors thrown are `APIError`s: `transport` for no network.
protocol CoachService: Sendable {
    func coachStatus() async throws -> API.CoachStatus
    func explainDialIn(_ request: API.CoachExplanationRequest) async throws -> CoachOutcome
    func explainShop(_ request: API.CoachShopRequest) async throws -> CoachShopOutcome
    /// One step of a guided brew. The request is ids and numbers, and the typed question of one call.
    func explainBrewStep(_ request: API.CoachBrewStepRequest) async throws -> CoachBrewOutcome
    /// The rating of one coaching conversation, with the typed reason of one call (ADR 0117).
    func sendCoachRating(_ request: API.CoachRatingRequest) async throws -> CoachRatingDelivery
}

extension APIClient: CoachService {}

/// The rules for an answer's text, whatever the server sends: the contract says 1 to 600 characters of plain text.
enum CoachAnswerText {
    static let maximumLength = 600

    /// The text to show, or nil when it is empty, longer than the contract allows or holds a control character. Held in
    /// memory only; the caller never stores it.
    static func usable(_ text: String?) -> String? {
        guard let text else {
            return nil
        }
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty, trimmed.count <= maximumLength,
              !trimmed.unicodeScalars.contains(where: { $0.properties.generalCategory == .control }) else {
            return nil
        }
        return trimmed
    }
}
