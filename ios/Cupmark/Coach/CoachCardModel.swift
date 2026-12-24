import Foundation
import Observation

/// Whether the coach can be asked, as the last status said. Held in memory for this run of the app only: the paywall
/// names the coach only while it is true. The status is a paid route, so a free person's phone learns it only from an
/// earlier read in the same run (a trial that ended); a phone that never read it names nothing.
final class CoachAvailability: @unchecked Sendable {
    static let shared = CoachAvailability()

    private let lock = NSLock()
    private var available = false

    var isAvailable: Bool {
        lock.lock()
        defer { lock.unlock() }
        return available
    }

    func set(_ value: Bool) {
        lock.lock()
        available = value
        lock.unlock()
    }
}

/// "Explain this" on the "Next time" card (ADR 0078): the button, the consent, the credits and the AI-written answer.
///
/// - The rules choose the changes; this only asks for their explanation. No request is sent before a yes to the consent
///   sheet and none after a no. One request at a time.
/// - The button shows only for paid or trial access while `GET /coach/status` says available. Anything else (a free
///   person, not available, a failed status read) shows nothing, never an error.
/// - The answer is held in `phase` only: never written to the store, the outbox, an export or a log.
/// - Every refusal is one plain sentence (`Notice`); the rules on the card stay.
@MainActor
@Observable
final class CoachCardModel {
    enum Availability: Equatable, Sendable {
        /// Not read yet.
        case unknown
        /// No button: free access, not available, a failed read or a used-up allowance.
        case unavailable
        case available(creditsLeft: Int, allowance: Int)
    }

    /// The one sentence shown for a case that gave no explanation.
    enum Notice: Equatable, Sendable {
        case offline
        case busy
        case tryLater
        case allowanceUsedUp
        case notAvailable
        case unusable
    }

    enum Phase: Equatable, Sendable {
        case idle
        /// The consent sheet is up.
        case consent
        case loading
        /// The coach's text, plain.
        case answer(String)
        /// The topic was not coffee: the card shows its own fixed line.
        case notCoffee
        case notice(Notice)
    }

    private(set) var availability: Availability = .unknown
    private(set) var phase: Phase = .idle
    /// The rating of the answer shown (ADR 0117), one per answer; nil without a text.
    private(set) var coachRating: CoachRatingModel?
    /// The person pressed "Not now" on the AI usage terms (ADR 0114 point 2): the card shows the short note and the fixed
    /// description of what is off, until the next tap on the button. Never set while the build switch is off.
    private(set) var hasDeclinedTerms = false

    /// Waits before the next look at the consent's sync state; a test passes a no-op.
    typealias Pause = @Sendable (Duration) async throws -> Void

    @ObservationIgnored private let service: (any CoachService)?
    @ObservationIgnored private let store: AccountStore?
    @ObservationIgnored private let request: API.CoachExplanationRequest?
    /// The request of "Help me choose" (ADR 0078 addendum of 2026-12-19): the same consent, button, credits and answer, one
    /// request of a different shape. A model has the dial-in request or this one, never both.
    @ObservationIgnored private let shopRequest: API.CoachShopRequest?
    @ObservationIgnored private let pause: Pause
    @ObservationIgnored private var asking: Task<Void, Never>?
    /// How long a fresh consent may take to reach the server before the request goes anyway (it is refused then, and the
    /// card says to wait).
    @ObservationIgnored static let consentSyncWait = Duration.seconds(4)
    @ObservationIgnored static let consentSyncStep = Duration.milliseconds(250)

    init(
        service: (any CoachService)?,
        store: AccountStore?,
        request: API.CoachExplanationRequest?,
        shopRequest: API.CoachShopRequest? = nil,
        pause: @escaping Pause = { try await Task.sleep(for: $0) }
    ) {
        self.service = service
        self.store = store
        self.request = request
        self.shopRequest = shopRequest
        self.pause = pause
    }

    /// There is a request to send: the dial-in's or the shop's.
    private var hasRequest: Bool { request != nil || shopRequest != nil }

    /// The button shows while the coach is available: not under the consent sheet and not after an answer (one request,
    /// one answer; no follow-up).
    var showsButton: Bool {
        guard case .available = availability, hasRequest else {
            return false
        }
        switch phase {
        case .idle, .loading, .notice: return true
        case .consent, .answer, .notCoffee: return false
        }
    }

    /// The button cannot be tapped: a request is on its way.
    var isButtonDisabled: Bool { phase == .loading }

    /// The credits left this month, while the button shows or an answer stands.
    var creditsLeft: Int? {
        if case .available(let left, _) = availability, hasRequest {
            return left
        }
        return nil
    }

    /// The person has begun to use the coach on this card (consent, waiting, an answer or a sentence): the card then does
    /// not close by itself or by a tap on its background.
    var isEngaged: Bool { phase != .idle }

    var isShowingConsent: Bool { phase == .consent }

    /// The sheet the first use shows is the AI usage terms (ADR 0114), not the older consent sheet: the build switch of the
    /// store is on.
    var usesTermsSheet: Bool { store?.previewSwitch.isOn ?? false }

    // MARK: - Status

    /// Reads the status once the entitlement is known. Without paid access nothing is asked at all.
    func loadStatus(hasPaidAccess: Bool) async {
        guard hasPaidAccess, hasRequest, let service else {
            availability = .unavailable
            return
        }
        do {
            let status = try await service.coachStatus()
            CoachAvailability.shared.set(status.available)
            availability = status.available
                ? .available(creditsLeft: status.creditsLeftThisMonth, allowance: status.creditsAllowanceThisMonth)
                : .unavailable
        } catch is CancellationError {
            return
        } catch {
            availability = .unavailable
        }
    }

    // MARK: - The button

    /// The tap on "Explain this". The first one shows the consent sheet; once the person has agreed it asks at once.
    func explainTapped() {
        guard case .available = availability, hasRequest, phase != .loading, phase != .consent else {
            return
        }
        hasDeclinedTerms = false
        if hasConsent {
            ask(afterConsent: false)
        } else {
            phase = .consent
        }
    }

    /// "Agree and explain": the consent is the person's own, written to the stored profile (and queued like any profile
    /// write), then the one request goes out.
    func agree() {
        guard phase == .consent else {
            return
        }
        let saved = (try? store?.giveAICoachAnswer()) ?? false
        guard saved else {
            phase = .notice(.notAvailable)
            return
        }
        ask(afterConsent: true)
    }

    /// "Not now": nothing is written and nothing is sent; the next tap asks again.
    func decline() {
        guard phase == .consent else {
            return
        }
        hasDeclinedTerms = usesTermsSheet
        phase = .idle
    }

    /// The screen went away: a request on its way is cancelled.
    func stop() {
        asking?.cancel()
        asking = nil
    }

    /// The person's yes (`AITermsRule`): with the build switch on, a yes to the current AI usage terms.
    private var hasConsent: Bool {
        store?.isAICoachAgreed() ?? false
    }

    private func ask(afterConsent: Bool) {
        guard phase != .loading, hasRequest, let service else {
            return
        }
        phase = .loading
        asking = Task { [weak self] in
            if afterConsent {
                await self?.waitForConsentToSync()
            }
            guard !Task.isCancelled else { return }
            do {
                let outcome: CoachOutcome
                if let shopRequest = self?.shopRequest {
                    outcome = try await service.explainShop(shopRequest).asOutcome
                } else if let request = self?.request {
                    outcome = try await service.explainDialIn(request)
                } else {
                    return
                }
                guard !Task.isCancelled else { return }
                self?.finish(outcome)
            } catch is CancellationError {
                self?.phase = .idle
            } catch let error as APIError {
                if case .transport = error {
                    self?.phase = .notice(.offline)
                } else {
                    self?.phase = .notice(.notAvailable)
                }
            } catch {
                self?.phase = .notice(.notAvailable)
            }
            self?.asking = nil
        }
    }

    /// The server refuses a request without the consent, so a fresh yes goes first: the profile write is queued by the
    /// store and sent by the outbox, and this waits (a few seconds at most) until the profile is marked sent.
    private func waitForConsentToSync() async {
        var waited = Duration.zero
        while waited < Self.consentSyncWait {
            guard let profile = (try? store?.profile()) ?? nil, profile.syncState != .synced else {
                return
            }
            do {
                try await pause(Self.consentSyncStep)
            } catch {
                return
            }
            waited += Self.consentSyncStep
        }
    }

    private func makeRating() -> CoachRatingModel? {
        guard let service else { return nil }
        if let shopRequest {
            return CoachRatingModel(surface: .shop, method: nil, vocabularyVersion: shopRequest.vocabularyVersion, service: service)
        }
        return request.map {
            CoachRatingModel(surface: .explain, method: $0.parameters.method, vocabularyVersion: $0.vocabularyVersion, service: service)
        }
    }

    private func finish(_ outcome: CoachOutcome) {
        switch outcome {
        case .explanation(let explanation):
            availability = .available(creditsLeft: explanation.creditsLeftThisMonth, allowance: explanation.creditsAllowanceThisMonth)
            if explanation.topic == .notCoffee {
                phase = .notCoffee
            } else if let text = CoachAnswerText.usable(explanation.text) {
                phase = .answer(text)
                coachRating = makeRating()
            } else {
                phase = .notice(.unusable)
            }
        case .refused(let refusal):
            switch refusal {
            case .busy, .noConsent:
                // A consent that has not reached the server yet is refused as well: wait a moment, then ask again.
                phase = .notice(.busy)
            case .shortWindowLimit, .dayLimit:
                phase = .notice(.tryLater)
            case .allowanceUsedUp:
                availability = .unavailable
                phase = .notice(.allowanceUsedUp)
            case .notAvailable, .notEntitled, .other:
                availability = .unavailable
                phase = .notice(.notAvailable)
            case .unusableAnswer:
                phase = .notice(.unusable)
            }
        }
    }
}
