import Foundation
import Observation

/// Sends one feedback message (ADR 0043). `APIClient` is the real sender; tests and the UI-test
/// launch use a client with a stubbed session or a fake of this protocol.
protocol FeedbackSending: Sendable {
    func sendFeedback(_ request: API.FeedbackRequest) async throws -> FeedbackDelivery
}

extension APIClient: FeedbackSending {}

/// The state of the feedback screen (M4-T27). The message, the topic and the satisfaction live
/// only here, in memory: a send goes straight to the API, never through the sync outbox and
/// never into the store, so the text is not kept anywhere (ADR 0043). Nothing is logged.
@MainActor
@Observable
final class FeedbackModel {
    /// What the last tap on Send came to. The text is kept for every case but `sent`.
    enum Status: Equatable {
        case editing
        case sending
        /// 204. The text and the picks are cleared.
        case sent
        /// 429 of the route with a usable `Retry-After` (whole seconds): the daily limit.
        case dailyLimit(retryAfterSeconds: Int)
        /// A 429 that is not known to be the daily limit (no usable `Retry-After`, a throttle, or
        /// the token refresh): a neutral "try again later".
        case tryLater
        /// No connection (a transport failure): refused with a retry message, nothing queued.
        case offline
        /// 400: the route did not accept the message.
        case rejected
        /// 401 after a refresh: the user signs in again.
        case signInRequired
        /// Any other failure (5xx, 503, an unexpected status).
        case failed
    }

    /// The text typed on the screen. The screen binds it; the model never writes it except to
    /// clear it after a send.
    var message = ""
    var topic: Vocabulary.FeedbackTopic
    /// Optional, from vocabulary v5 (`Vocabulary.Ranges.feedbackSatisfaction`); nil is "not set".
    var satisfaction: API.FeedbackSatisfaction?
    private(set) var status: Status = .editing

    private let sender: any FeedbackSending
    private let appVersion: API.AppVersion
    /// Asks Apple's rating dialog after a positive feedback (M4-T58); nil where there is none (previews).
    private let reviewAsker: (any ReviewAsking)?
    private let reviewSetting: ReviewAskSetting
    private let now: @Sendable () -> Date

    /// `topic` is the pick list's first entry until the user picks another (never an id typed here).
    init(
        sender: any FeedbackSending,
        appVersion: API.AppVersion = FeedbackRules.appVersion(
            Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String
        ),
        reviewAsker: (any ReviewAsking)? = nil,
        reviewSetting: ReviewAskSetting = .standard,
        reportsEntry: Bool = false,
        now: @escaping @Sendable () -> Date = { Date.now }
    ) {
        self.sender = sender
        self.appVersion = appVersion
        self.reviewAsker = reviewAsker
        self.reviewSetting = reviewSetting
        self.reportsEntry = reportsEntry
        self.now = now
        self.topic = reportsEntry ? FeedbackModel.entryReportTopic : FeedbackModel.defaultTopic
    }

    /// Opened from "Report a problem with this entry" on a curated coffee's bag screen (ADR 0069 point 9): the topic
    /// starts on `problem` and the screen asks the person to name the coffee, since the request carries no bean id.
    let reportsEntry: Bool

    /// The topic a report of a curated entry starts on: `problem` (vocabulary v5 and later).
    static var entryReportTopic: Vocabulary.FeedbackTopic { .problem }

    /// The topic the screen starts on and goes back to after a send.
    var startTopic: Vocabulary.FeedbackTopic {
        reportsEntry ? FeedbackModel.entryReportTopic : FeedbackModel.defaultTopic
    }

    static var defaultTopic: Vocabulary.FeedbackTopic {
        Vocabulary.FeedbackTopic.allCases.first ?? .other
    }

    /// The satisfaction values to offer, from the vocabulary range (1 to 5 in v5).
    static var satisfactionValues: [API.FeedbackSatisfaction] {
        let range = Vocabulary.Ranges.feedbackSatisfaction
        return (0...range.stepCount).map { step in
            Int((range.minimum + Double(step) * range.multipleOf).rounded())
        }
    }

    /// Code points of the message as it would be sent, for the counter.
    var count: Int { FeedbackRules.count(of: message) }
    var limit: Int { FeedbackRules.maxCharacters }
    var overLimit: Int { FeedbackRules.overLimit(message) }

    var isSending: Bool { status == .sending }

    /// Send is off for an empty (or blank) message, one over the limit, and while a send runs.
    var canSend: Bool { !isSending && FeedbackRules.canSend(message) }

    /// The request for the current input, nil when `canSend` would be false for the text.
    func request() -> API.FeedbackRequest? {
        guard FeedbackRules.canSend(message) else {
            return nil
        }
        return API.FeedbackRequest(
            vocabularyVersion: Vocabulary.version,
            topic: topic,
            satisfaction: satisfaction,
            appVersion: appVersion,
            message: FeedbackRules.prepared(message)
        )
    }

    /// Sends the message. One send at a time. On 204 the message and the picks are cleared;
    /// every other result keeps them so the user can send again.
    func send() async {
        guard canSend, let request = request() else {
            return
        }
        status = .sending
        do {
            switch try await sender.sendFeedback(request) {
            case .sent:
                let wasPositive = ReviewAskRules.isPositive(request.satisfaction, among: FeedbackModel.satisfactionValues)
                message = ""
                satisfaction = nil
                topic = startTopic
                status = .sent
                if wasPositive {
                    askForReview()
                }
            case .dailyLimit(let seconds):
                status = seconds.map { Status.dailyLimit(retryAfterSeconds: $0) } ?? .tryLater
            }
        } catch is CancellationError {
            status = .editing
        } catch {
            status = FeedbackModel.status(for: error)
        }
    }

    /// Asks Apple's rating dialog, at most once in `ReviewAskRules.minimumDaysBetweenAsks` days. The date of the ask stays
    /// on this device (M4-T58). Called only after a send that succeeded with a positive satisfaction.
    private func askForReview() {
        guard let reviewAsker, ReviewAskRules.isDue(lastAsk: reviewSetting.lastAsk, now: now()) else {
            return
        }
        reviewSetting.lastAsk = now()
        reviewAsker.askForReview()
    }

    /// Leaves a result message once the user edits again.
    func messageChanged() {
        switch status {
        case .editing, .sending:
            break
        case .sent, .dailyLimit, .tryLater, .offline, .rejected, .signInRequired, .failed:
            status = .editing
        }
    }

    /// The status a failed send is shown as.
    static func status(for error: any Error) -> Status {
        switch error as? APIError {
        case .transport(let code)?:
            return code == .cancelled ? .editing : .offline
        case .badRequest?:
            return .rejected
        case .unauthorized?:
            return .signInRequired
        case .tooManyRequests?:
            return .tryLater
        default:
            return .failed
        }
    }
}
