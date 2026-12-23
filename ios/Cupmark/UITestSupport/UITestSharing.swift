#if DEBUG
import Foundation

/// The sharing rule (ADR 0102) in UI-test launches. Without `-CupmarkUITestSharing on` the build switch is off, so every
/// other UI test sees the screens as they were. The server's `sharing` answer is a stub, not a request:
/// `-CupmarkUITestSharingServer on` gives the launch's stores the state a pull would have learned, with the opt-out
/// available only for the launch's `subscribed` entitlement (`-CupmarkUITestEntitlement`). `-CupmarkUITestSharingLapse`
/// raises the "subscription ended" notice, and `-CupmarkUITestSharingKeepMarker` keeps the notice marker of an earlier
/// launch (otherwise it is forgotten at the start, so a test never sees the one before it). Nothing is sent.
enum UITestSharing {
    static let buildSwitchArgument = "-CupmarkUITestSharing"
    static let serverArgument = "-CupmarkUITestSharingServer"
    static let lapseArgument = "-CupmarkUITestSharingLapse"
    static let keepMarkerArgument = "-CupmarkUITestSharingKeepMarker"

    /// Whether `name` is followed by `on`.
    private static func isOn(_ name: String, in arguments: [String]) -> Bool {
        guard let index = arguments.firstIndex(of: name), index + 1 < arguments.endIndex else {
            return false
        }
        return arguments[index + 1] == "on"
    }

    /// The build switch of a UI-test launch: nil outside one (the build decides), else on only when asked for.
    static func buildSwitch(arguments: [String]) -> Bool? {
        guard arguments.contains(UITestLaunch.argument) else {
            return nil
        }
        return isOn(buildSwitchArgument, in: arguments)
    }

    /// The stubbed profile answer of the launch, nil while the server switch is "off".
    static func stubbedAnswer(entitlement: Entitlement, arguments: [String]) -> API.Profile? {
        guard isOn(serverArgument, in: arguments) else {
            return nil
        }
        let isSubscribed = entitlement.state == .subscribed
        return API.Profile(
            locale: VocabularyLanguage.current,
            consent: API.Consent(contributeToAggregates: false),
            entitlement: API.Entitlement(state: entitlement.state),
            sharing: API.Sharing(countsInAggregates: true, optOutAvailable: isSubscribed)
        )
    }

    /// Gives `store` what a pull would have learned in this launch. Without the server argument it learns nothing.
    @MainActor
    static func seed(_ store: AccountStore, entitlement: Entitlement, arguments: [String] = ProcessInfo.processInfo.arguments) {
        guard SharingAlwaysOn.live.isOn else {
            return
        }
        if let answer = stubbedAnswer(entitlement: entitlement, arguments: arguments) {
            store.shared.sharing.learn(from: answer)
        }
        if arguments.contains(lapseArgument), store.shared.sharing.isActive {
            store.shared.sharing.markLapse()
        }
    }

    /// Forgets the notice marker at the start of a launch, unless the launch keeps it.
    static func forgetMarker(arguments: [String] = ProcessInfo.processInfo.arguments) {
        guard !arguments.contains(keepMarkerArgument) else {
            return
        }
        SharingNoticeMarker.standard.forget()
    }
}

/// The stubbed network of the sharing flow (ADR 0102): with `-CupmarkUITestSharingNetwork <mode>` the stub API answers
/// `GET` and `PUT /profile` and the three empty lists the pull reads, so a launch walks the real chain (onboarding, the
/// store, the outbox, the engine, the pull) instead of seeding the state.
///
/// - `new`: no profile until the first `PUT` (`GET` is 404), as for a person who has just signed in.
/// - `existing`: a profile from the start.
/// - `old-answers`: a profile from the start whose person said yes to the community numbers and to the shelf statistics
///   before the consent screen existed (no text version).
///
/// The entitlement of the answers is the launch's (`-CupmarkUITestEntitlement`). A person who is subscribed has the
/// opt-out available; whoever is not does not. Every `PUT` is noted in the traffic marker as
/// `/profile#put-opt-out-true`, `#put-opt-out-false` or `#put-opt-out-none`, so a test can say what the write carried, and
/// the same for the shelf statistics flag (`#put-shelf-stats-true`, `-false`, `-none`) and the two coach consents
/// (`#put-ai-coach-…`, `#put-coach-review-…`). The answers carry the flags as the server holds them; a write without the
/// shelf statistics flag answers off, and a write without a coach flag keeps the one held (left out until one was sent).
/// After the first `PUT` that carried an opt-out of `true`, the stub is "lapsed": every later answer says the person is
/// free, counts in the combined numbers and has no opt-out, which is what the server says after a subscription ended.
enum UITestSharingNetwork {
    static let argument = "-CupmarkUITestSharingNetwork"

    private struct State {
        var hasProfile = false
        var optOut = false
        var isLapsed = false
        /// What the server holds for `contribute_shelf_statistics`: a write without it stores false, as the real server does.
        var shelfStatistics = false
        /// What the server holds for `ai_coach`, nil until a write carried it: a write without it keeps the value, as the
        /// real server does.
        var aiCoach: Bool?
        /// What the server holds for `coach_review`, nil until a write carried it, kept the same way.
        var coachReview: Bool?
        /// What the server holds for the lawyer preview's answers (ADR 0112, 0113): the community answer (the profile's
        /// `contribute_to_aggregates`), the roaster-talks answer, the offers answer and the text version. A write without
        /// one stores false, as the real server does; the version is kept as sent.
        var community = false
        var roasterTalks = false
        var offers = false
        var agreementsVersion: Int?
    }

    private static let lock = NSLock()
    nonisolated(unsafe) private static var state: State?

    private static func mode(arguments: [String]) -> String? {
        guard let index = arguments.firstIndex(of: argument), index + 1 < arguments.endIndex else {
            return nil
        }
        return arguments[index + 1]
    }

    /// Forgets what the stub learned (a launch starts a new process; the unit tests start over with this).
    static func reset() {
        lock.lock()
        state = nil
        lock.unlock()
    }

    /// Whether this launch answers the sharing routes.
    static func isOn(arguments: [String] = ProcessInfo.processInfo.arguments) -> Bool {
        mode(arguments: arguments) != nil
    }

    /// The entitlement of the launch, free when none is named.
    private static func entitlement(arguments: [String]) -> API.EntitlementState {
        guard let index = arguments.firstIndex(of: UITestLaunch.entitlementArgument), index + 1 < arguments.endIndex else {
            return .free
        }
        return API.EntitlementState(rawValue: arguments[index + 1]) ?? .free
    }

    private static func profileBody(_ state: State, arguments: [String]) -> Data {
        let subscribed = !state.isLapsed && entitlement(arguments: arguments) == .subscribed
        // With the lawyer preview's build switch on the stub answers as the server does while its sharing switch is on:
        // the answers as stored and an `agreements` object (without the superseded `sharing` object).
        let preview = UITestLawyerPreview.isOn(arguments: arguments)
        let profile = API.Profile(
            locale: VocabularyLanguage.current,
            consent: API.Consent(
                contributeToAggregates: preview ? state.community : false,
                aiCoach: state.aiCoach,
                coachReview: state.coachReview,
                sharingOptOut: subscribed && !preview ? state.optOut : nil,
                contributeShelfStatistics: state.shelfStatistics,
                contributeRoasterTalks: preview ? state.roasterTalks : nil,
                offers: preview ? state.offers : nil,
                agreementsVersion: preview ? state.agreementsVersion : nil
            ),
            entitlement: API.Entitlement(state: state.isLapsed ? .free : entitlement(arguments: arguments)),
            sharing: preview ? nil : API.Sharing(countsInAggregates: !(subscribed && state.optOut), optOutAvailable: subscribed),
            agreements: preview ? API.Agreements(agreementsVersion: state.agreementsVersion) : nil
        )
        return (try? JSONEncoder().encode(profile)) ?? Data()
    }

    /// The answer of the stub for a route of this feature, nil for any other route (the stub's other rules go on).
    /// `body` is the request body, read only for `PUT /profile`.
    static func answer(method: String, path: String, body: () -> Data?, arguments: [String] = ProcessInfo.processInfo.arguments) -> (status: Int, body: Data)? {
        guard let launchMode = mode(arguments: arguments) else {
            return nil
        }
        if method == "GET", ["/shelf", "/brews", "/recipes"].contains(path) {
            let page: Data?
            switch path {
            case "/shelf": page = try? JSONEncoder().encode(API.ShelfEntryPage(items: []))
            case "/brews": page = try? JSONEncoder().encode(API.BrewPage(items: []))
            default: page = try? JSONEncoder().encode(API.RecipePage(items: []))
            }
            return (200, page ?? Data())
        }
        guard path == "/profile" else {
            return nil
        }
        lock.lock()
        defer { lock.unlock() }
        let answeredBefore = launchMode == "old-answers"
        var current = state ?? State(
            hasProfile: launchMode == "existing" || answeredBefore,
            shelfStatistics: answeredBefore,
            community: answeredBefore
        )
        switch method {
        case "GET":
            state = current
            return current.hasProfile ? (200, profileBody(current, arguments: arguments)) : (404, Data())
        case "PUT":
            let sent = body().flatMap { try? JSONDecoder().decode(API.ProfileInput.self, from: $0) }
            let optOut = sent?.consent.sharingOptOut
            UITestTraffic.note("/profile#put-opt-out-\(optOut.map { $0 ? "true" : "false" } ?? "none")")
            let shelfStatistics = sent?.consent.contributeShelfStatistics
            UITestTraffic.note("/profile#put-shelf-stats-\(shelfStatistics.map { $0 ? "true" : "false" } ?? "none")")
            // As the server does (ADR 0086 point 4): an omitted flag is stored as off.
            current.shelfStatistics = shelfStatistics ?? false
            let aiCoach = sent?.consent.aiCoach
            let coachReview = sent?.consent.coachReview
            UITestTraffic.note("/profile#put-ai-coach-\(aiCoach.map { $0 ? "true" : "false" } ?? "none")")
            UITestTraffic.note("/profile#put-coach-review-\(coachReview.map { $0 ? "true" : "false" } ?? "none")")
            // As the server does (ADR 0078 point 10): an omitted coach flag keeps the value held.
            current.aiCoach = aiCoach ?? current.aiCoach
            current.coachReview = coachReview ?? current.coachReview
            if UITestLawyerPreview.isOn(arguments: arguments), let consent = sent?.consent {
                // The lawyer preview's answers, as the server stores them: a write without one stores false.
                current.community = consent.contributeToAggregates
                current.roasterTalks = consent.contributeRoasterTalks ?? false
                current.offers = consent.offers ?? false
                current.agreementsVersion = consent.agreementsVersion ?? current.agreementsVersion
                let mark = { (value: Bool) in value ? "1" : "0" }
                UITestTraffic.note("/profile#put-answers-\(mark(consent.contributeToAggregates))\(mark(consent.contributeShelfStatistics ?? false))\(mark(consent.contributeRoasterTalks ?? false))")
                UITestTraffic.note("/profile#put-offers-\(mark(consent.offers ?? false))")
            }
            current.hasProfile = true
            current.optOut = optOut ?? current.optOut
            let answer = (status: 200, body: profileBody(current, arguments: arguments))
            // The answer to the write that carried an opt-out is still the subscriber's; the next one says "lapsed".
            if optOut == true {
                current.isLapsed = true
            }
            state = current
            return answer
        default:
            return nil
        }
    }

    /// The body of a request as a URL session hands it to a protocol: a stream, rarely bytes.
    static func bodyData(of request: URLRequest) -> Data? {
        if let data = request.httpBody {
            return data
        }
        guard let stream = request.httpBodyStream else {
            return nil
        }
        stream.open()
        defer { stream.close() }
        var data = Data()
        var buffer = [UInt8](repeating: 0, count: 4096)
        while stream.hasBytesAvailable {
            let count = stream.read(&buffer, maxLength: buffer.count)
            guard count > 0 else { break }
            data.append(buffer, count: count)
        }
        return data
    }
}
#endif
