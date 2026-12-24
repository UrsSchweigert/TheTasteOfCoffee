import Foundation
import Observation

/// How `POST /coach/ratings` ended when the server answered.
enum CoachRatingDelivery: Equatable, Sendable {
    /// 204: stored.
    case sent
    /// 429 with `Retry-After`: the ratings of this day are used up.
    case dailyLimit
    /// Anything else the route refuses with: closed (503), a throttle or a status the app does not expect.
    case refused
}

/// The rating of one coaching conversation (ADR 0117): helpful or not helpful and, only for not helpful, an optional typed
/// reason. One object per conversation, so each is asked once, and it is held in memory only.
///
/// - Nothing is written to the store, the outbox or a log, and nothing is queued: a request that fails is said so and can
///   be tried again while the screen is open.
/// - The request is the surface, the rating, the method id (How to brew and Explain), the vocabulary version and the
///   reason. No answer, question, bag, recipe or device id.
/// - It is sent in local-only mode too: the rating is for Mokiva Team and never part of community numbers.
@MainActor
@Observable
final class CoachRatingModel: Identifiable {
    enum Failure: Equatable, Sendable {
        case offline
        case dailyLimit
        case other
    }

    enum Phase: Equatable, Sendable {
        /// Not rated yet.
        case asking
        /// Not helpful was chosen; the reason is asked for.
        case reason
        case sending
        case sent
        case failed(Failure)
    }

    private(set) var phase: Phase = .asking
    private(set) var value: API.CoachRatingValue?
    let draft = CoachRatingReasonDraft()

    @ObservationIgnored private let surface: API.CoachSurface
    @ObservationIgnored private let method: Vocabulary.Method?
    @ObservationIgnored private let requestVocabularyVersion: Int
    @ObservationIgnored private let service: any CoachService

    init(surface: API.CoachSurface, method: Vocabulary.Method?, vocabularyVersion: Int, service: any CoachService) {
        self.surface = surface
        self.method = method
        self.requestVocabularyVersion = vocabularyVersion
        self.service = service
    }

    /// A try again is worth it: the daily limit is not.
    var canRetry: Bool {
        if case .failed(let failure) = phase {
            return failure != .dailyLimit
        }
        return false
    }

    func helpful() {
        guard phase == .asking else { return }
        value = .helpful
        submit(reason: nil)
    }

    /// Opens the question for the reason; nothing is sent until that ends.
    func notHelpful() {
        guard phase == .asking else { return }
        value = .notHelpful
        phase = .reason
    }

    /// Sends the typed reason with the rating.
    func send() {
        guard value == .notHelpful, let reason = draft.usable else { return }
        submit(reason: reason)
    }

    /// Sends the rating without a reason.
    func skip() {
        guard value == .notHelpful else { return }
        draft.clear()
        submit(reason: nil)
    }

    /// The same rating once more, after a failure. A reason is not kept for it.
    func retry() {
        guard canRetry else { return }
        submit(reason: nil)
    }

    /// The sheet ended, and nothing typed stays. A "not helpful" that was never tried goes without a reason; after a
    /// failed send nothing more is sent.
    func sheetEnded() {
        draft.clear()
        guard value == .notHelpful, phase == .reason else { return }
        submit(reason: nil)
    }

    private func submit(reason: String?) {
        guard let value, phase != .sending, phase != .sent else { return }
        phase = .sending
        let request = API.CoachRatingRequest(
            vocabularyVersion: requestVocabularyVersion,
            surface: surface,
            rating: value,
            method: method,
            reason: reason
        )
        // Not cancelled when the screen closes: the sheet's end sends the rating.
        Task {
            do {
                switch try await service.sendCoachRating(request) {
                case .sent:
                    draft.clear()
                    phase = .sent
                case .dailyLimit:
                    phase = .failed(.dailyLimit)
                case .refused:
                    phase = .failed(.other)
                }
            } catch let error as APIError {
                if case .transport = error {
                    phase = .failed(.offline)
                } else {
                    phase = .failed(.other)
                }
            } catch {
                phase = .failed(.other)
            }
        }
    }
}
