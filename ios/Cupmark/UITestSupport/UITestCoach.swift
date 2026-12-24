#if DEBUG
import Foundation

/// The stubbed coach routes of a UI-test launch (ADR 0078): `-CupmarkUITestCoach <mode>` makes the stub API answer
/// `GET /coach/status` and `POST /coach/explanations`, so a launch walks the real client, the card and the store. Without
/// the argument both routes answer like every other unknown route (503), which the app reads as "not available right now".
/// Nothing leaves the process. The status needs paid access, as the server's does: a free launch (`-CupmarkUITestEntitlement`)
/// gets 403 `not_entitled`. Every explanation request that reached the stub is noted in the traffic marker as
/// `/coach/explanations#asked`.
///
/// `-CupmarkUITestCoachConsent on` seeds the profile with the person's yes (see `consentArgument`).
///
/// Modes: `available` (the status says available, an answer comes), `not_coffee`, `unavailable` (the status says not
/// available), `offline` (the status answers, the explanation fails like a lost connection), `busy`,
/// `short_window`, `day_limit`, `allowance_used_up`, `not_available` (the status says available, the explanation 503s),
/// `unusable` (502), `bad_text` (an answer text longer than the contract allows, which the app must refuse).
///
/// `status_offline` fails the status read like a lost connection too.
///
/// `POST /coach/ratings` answers 204 in every mode and is noted as `/coach/ratings#<surface>-<rating>-<none or reason>`
/// (never the reason itself).
///
/// `POST /coach/brew_steps` (a question in the brew guide) answers by the same modes: every mode that refuses an explanation
/// refuses the step the same way, `offline` fails it like a lost connection, `not_coffee` answers without text, and the
/// others answer `brewQuestionAnswerText` and use 3 credits. Every request is noted as `/coach/brew_steps#asked`. The guide waits
/// 10 seconds between two requests; a UI test cannot, so `-CupmarkUITestBrewGuideGap <seconds>` shortens the gap.
enum UITestCoach {
    static let argument = "-CupmarkUITestCoach"
    /// The credits left at the start of a launch.
    static let startingCredits = 42
    /// The text of the stub's answer.
    static let shopAnswerText = "The first bag shares the process and the roast of the coffees you rated highest, so it comes first."
    /// The text of the stub's answer to a typed question at a brew step (ADR 0109).
    static let brewQuestionAnswerText = "A slightly finer grind will slow the flow."
    /// Stand-ins for the sealed memory after one and two exchanges.
    static let brewMemories = ["c3R1Yi1tZW1vcnktMQ", "c3R1Yi1tZW1vcnktMg"]
    /// The text of the stub's answer to a follow-up (a question that brought the step's memory back).
    static let brewFollowUpAnswerText = "Then grind one step finer again."
    static let answerText = "A finer grind slows the water down, so it pulls out more sweetness and the sourness settles."

    /// Launch argument: the first rating fails like a lost connection, the next ones are stored
    /// (`-CupmarkUITestRatingOffline once`).
    static let ratingOfflineArgument = "-CupmarkUITestRatingOffline"
    nonisolated(unsafe) private static var hasFailedARating = false

    private static let lock = NSLock()
    nonisolated(unsafe) private static var creditsLeft = startingCredits

    /// Launch argument: the seeded profile already holds the person's yes to the coach (`-CupmarkUITestCoachConsent on`),
    /// so a test of an answer or a limit does not go through the consent sheet. Without it the consent was never set.
    static let consentArgument = "-CupmarkUITestCoachConsent"

    /// The seeded `consent.ai_coach`: true when the launch says so, else never set.
    static func seededConsent(arguments: [String] = ProcessInfo.processInfo.arguments) -> Bool? {
        guard let index = arguments.firstIndex(of: consentArgument), index + 1 < arguments.endIndex, arguments[index + 1] == "on" else {
            return nil
        }
        return true
    }

    static func mode(arguments: [String] = ProcessInfo.processInfo.arguments) -> String? {
        guard let index = arguments.firstIndex(of: argument), index + 1 < arguments.endIndex else {
            return nil
        }
        return arguments[index + 1]
    }

    private static func entitlement(arguments: [String]) -> API.EntitlementState {
        guard let index = arguments.firstIndex(of: UITestLaunch.entitlementArgument), index + 1 < arguments.endIndex else {
            return .free
        }
        return API.EntitlementState(rawValue: arguments[index + 1]) ?? .free
    }

    /// Whether the explanation request fails like a lost connection (the `offline` mode).
    static func failsOffline(method: String, path: String, arguments: [String] = ProcessInfo.processInfo.arguments) -> Bool {
        if mode(arguments: arguments) == "status_offline", path == "/coach/status" {
            return true
        }
        if method == "POST", path == "/coach/ratings", arguments.contains(ratingOfflineArgument) {
            lock.lock()
            defer { lock.unlock() }
            let fails = !hasFailedARating
            hasFailedARating = true
            return fails
        }
        return mode(arguments: arguments) == "offline" && method == "POST" && (path == "/coach/explanations" || path == "/coach/shop_explanations" || path == "/coach/brew_steps")
    }

    /// The shortened gap between two guide requests of a launch (`-CupmarkUITestBrewGuideGap <seconds>`), or nil.
    static func guideGap(arguments: [String] = ProcessInfo.processInfo.arguments) -> TimeInterval? {
        guard let index = arguments.firstIndex(of: "-CupmarkUITestBrewGuideGap"), index + 1 < arguments.endIndex else {
            return nil
        }
        return TimeInterval(arguments[index + 1])
    }

    private static func json<Value: Encodable>(_ value: Value, status: Int = 200) -> (status: Int, body: Data) {
        (status, (try? JSONEncoder().encode(value)) ?? Data())
    }

    private static func refusal(_ code: API.CoachErrorCode, status: Int, retryAfter: Int? = nil) -> (status: Int, body: Data) {
        json(API.CoachError(code: code, retryAfterSeconds: retryAfter), status: status)
    }

    /// The answer of the stub for a coach route, nil for any other route or without the argument.
    static func answer(method: String, path: String, body: () -> Data?, arguments: [String] = ProcessInfo.processInfo.arguments) -> (status: Int, body: Data)? {
        guard let mode = mode(arguments: arguments), path.hasPrefix("/coach/") else {
            return nil
        }
        let state = entitlement(arguments: arguments)
        let paid = state == .trial || state == .subscribed
        let allowance = state == .subscribed ? 500 : 150
        lock.lock()
        defer { lock.unlock() }
        switch (method, path) {
        case ("GET", "/coach/status"):
            guard paid else {
                return refusal(.notEntitled, status: 403)
            }
            return json(API.CoachStatus(available: mode != "unavailable", creditsLeftThisMonth: creditsLeft, creditsAllowanceThisMonth: allowance))
        case ("POST", "/coach/explanations"):
            UITestTraffic.note("/coach/explanations#asked")
            guard paid else {
                return refusal(.notEntitled, status: 403)
            }
            let request = body().flatMap { try? JSONDecoder().decode(API.CoachExplanationRequest.self, from: $0) }
            switch mode {
            case "busy": return refusal(.busy, status: 409, retryAfter: 10)
            case "short_window": return refusal(.shortWindowLimit, status: 429, retryAfter: 120)
            case "day_limit": return refusal(.dayLimit, status: 429, retryAfter: 3_600)
            case "allowance_used_up": return refusal(.allowanceUsedUp, status: 429)
            case "not_available", "unavailable": return refusal(.notAvailable, status: 503)
            case "unusable": return refusal(.unusableAnswer, status: 502)
            default: break
            }
            creditsLeft = max(0, creditsLeft - 1)
            let text: String? = switch mode {
            case "not_coffee": nil
            case "bad_text": String(repeating: "a", count: 601)
            default: answerText
            }
            return json(API.CoachExplanation(
                topic: mode == "not_coffee" ? .notCoffee : .preparation,
                changeIds: request?.changeIds ?? [],
                text: text,
                language: request?.language ?? .en,
                creditsLeftThisMonth: creditsLeft,
                creditsAllowanceThisMonth: allowance
            ))
        case ("POST", "/coach/shop_explanations"):
            UITestTraffic.note("/coach/shop_explanations#asked")
            guard paid else {
                return refusal(.notEntitled, status: 403)
            }
            let request = body().flatMap { try? JSONDecoder().decode(API.CoachShopRequest.self, from: $0) }
            switch mode {
            case "busy": return refusal(.busy, status: 409, retryAfter: 10)
            case "short_window": return refusal(.shortWindowLimit, status: 429, retryAfter: 120)
            case "day_limit": return refusal(.dayLimit, status: 429, retryAfter: 3_600)
            case "allowance_used_up": return refusal(.allowanceUsedUp, status: 429)
            case "not_available", "unavailable": return refusal(.notAvailable, status: 503)
            case "unusable": return refusal(.unusableAnswer, status: 502)
            default: break
            }
            creditsLeft = max(0, creditsLeft - 1)
            return json(API.CoachShopExplanation(
                topic: mode == "not_coffee" ? .notCoffee : .tasting,
                candidatePositions: request?.candidates.map(\.position) ?? [],
                text: mode == "not_coffee" ? nil : shopAnswerText,
                language: request?.language ?? .en,
                creditsLeftThisMonth: creditsLeft,
                creditsAllowanceThisMonth: allowance
            ))
        case ("POST", "/coach/brew_steps"):
            UITestTraffic.note("/coach/brew_steps#asked")
            guard paid else {
                return refusal(.notEntitled, status: 403)
            }
            let request = body().flatMap { try? JSONDecoder().decode(API.CoachBrewStepRequest.self, from: $0) }
            switch mode {
            case "busy": return refusal(.busy, status: 409, retryAfter: 10)
            case "short_window": return refusal(.shortWindowLimit, status: 429, retryAfter: 120)
            case "day_limit": return refusal(.dayLimit, status: 429, retryAfter: 3_600)
            case "allowance_used_up": return refusal(.allowanceUsedUp, status: 429)
            case "not_available", "unavailable": return refusal(.notAvailable, status: 503)
            case "brew_cap": return refusal(.brewCapReached, status: 409)
            case "unusable": return refusal(.unusableAnswer, status: 502)
            default: break
            }
            creditsLeft = max(0, creditsLeft - 3)
            // The cap is 12 requests a brew: what is left after this step's own request.
            let left = max(0, 12 - (request?.stepIndex ?? 0) - 1)
            return json(API.CoachBrewStep(
                topic: mode == "not_coffee" ? .notCoffee : .process,
                text: mode == "not_coffee" ? nil : (mode == "bad_text" ? String(repeating: "a", count: 601) : (request?.memory == nil ? brewQuestionAnswerText : brewFollowUpAnswerText)),
                brewSession: "01HZX0000000000000000000A",
                stepsLeft: min(12, left),
                language: request?.language ?? .en,
                creditsLeftThisMonth: creditsLeft,
                creditsAllowanceThisMonth: allowance,
                // As the server: a block after the first and the second exchange, none after the third.
                memory: mode == "not_coffee" || request?.memory == brewMemories[1] ? nil : brewMemories[request?.memory == nil ? 0 : 1]
            ))
        case ("POST", "/coach/ratings"):
            // Read as plain JSON: the marker names the surface, the choice and whether words came, never the words.
            let sent = body().flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] } ?? [:]
            let surface = sent["surface"] as? String ?? "unreadable"
            let value = sent["rating"] as? String ?? "unreadable"
            UITestTraffic.note("/coach/ratings#\(surface)-\(value)-\(sent["reason"] == nil ? "none" : "reason")")
            return (204, Data())
        default:
            return nil
        }
    }
}
#endif
