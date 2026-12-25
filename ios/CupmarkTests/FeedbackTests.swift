import XCTest
@testable import Cupmark

/// The feedback screen's rules, model and client call (M4-T27, ADR 0043): validation and the
/// limit, normalisation of what the route refuses, the 429 mapping with `Retry-After`, an offline
/// send, and that the text is cleared only after a success. The vocabulary values come from the
/// generated enums, never typed here.
@MainActor
final class FeedbackTests: XCTestCase {
    // MARK: - Fakes

    private final class FakeSender: FeedbackSending, @unchecked Sendable {
        private let lock = NSLock()
        private var requests: [API.FeedbackRequest] = []
        private var outcome: @Sendable () throws -> FeedbackDelivery

        init(_ outcome: @escaping @Sendable () throws -> FeedbackDelivery = { .sent }) {
            self.outcome = outcome
        }

        var sent: [API.FeedbackRequest] { lock.withLock { requests } }

        func setOutcome(_ outcome: @escaping @Sendable () throws -> FeedbackDelivery) {
            lock.withLock { self.outcome = outcome }
        }

        func sendFeedback(_ request: API.FeedbackRequest) async throws -> FeedbackDelivery {
            let next = lock.withLock { () -> (@Sendable () throws -> FeedbackDelivery) in
                requests.append(request)
                return outcome
            }
            return try next()
        }
    }

    private func makeModel(_ sender: FakeSender = FakeSender()) -> FeedbackModel {
        FeedbackModel(sender: sender, appVersion: "1.2.3")
    }

    // MARK: - Rules

    /// A string from code points, for the noncharacters Swift does not accept in a `\u{...}` literal.
    private func scalars(_ values: [UInt32]) -> String {
        String(String.UnicodeScalarView(values.compactMap(Unicode.Scalar.init)))
    }

    func testLineEndingsAndTabsAreNormalised() {
        XCTAssertEqual(FeedbackRules.prepared("a\r\nb\rc\nd\te"), "a\nb\nc\nd e")
        XCTAssertEqual(FeedbackRules.prepared("a\r\n\r\nb"), "a\n\nb")
        XCTAssertEqual(FeedbackRules.prepared("a\n\rb"), "a\n\nb")
    }

    func testTheMessageIsTrimmedAsTheServerTrims() {
        XCTAssertEqual(FeedbackRules.prepared("  \n\t hello \r\n "), "hello")
        // JavaScript's trim() removes the byte order mark too.
        XCTAssertEqual(FeedbackRules.prepared("\u{FEFF} hello\u{FEFF}"), "hello")
        XCTAssertFalse(FeedbackRules.canSend("\u{FEFF}"))
        XCTAssertEqual(FeedbackRules.prepared("\t\r\n  "), "")
    }

    func testCharactersTheRouteRefusesAreDropped() {
        XCTAssertEqual(FeedbackRules.prepared("a\u{0000}b\u{0007}c\u{0085}d"), "abcd")
        XCTAssertEqual(FeedbackRules.prepared("a\u{2028}b\u{2029}c\u{202E}d\u{2066}e"), "abcde")
        XCTAssertEqual(FeedbackRules.prepared(scalars([0x61, 0xFFFE, 0x62, 0xFDD0, 0x63, 0x1FFFF, 0x64])), "abcd")
        XCTAssertEqual(FeedbackRules.prepared("Käse ☕️ 日本"), "Käse ☕️ 日本")
    }

    func testTheLimitCountsCodePointsOfTheSentText() {
        let atLimit = String(repeating: "a", count: FeedbackRules.maxCharacters)
        XCTAssertTrue(FeedbackRules.canSend(atLimit))
        XCTAssertEqual(FeedbackRules.overLimit(atLimit), 0)
        XCTAssertFalse(FeedbackRules.canSend(atLimit + "a"))
        XCTAssertEqual(FeedbackRules.overLimit(atLimit + "aaa"), 3)
        // Trailing white space is trimmed before it is counted.
        XCTAssertTrue(FeedbackRules.canSend(atLimit + "  \n"))
        // A family emoji is one character to the eye and several code points to the server.
        let family = "\u{1F468}\u{200D}\u{1F469}\u{200D}\u{1F467}"
        XCTAssertEqual(FeedbackRules.count(of: family), 5)
    }

    func testTheLimitIsTheContractsMaxLength() {
        XCTAssertEqual(FeedbackRules.maxCharacters, 1_000)
    }

    func testAnEmptyOrBlankMessageCannotBeSent() {
        XCTAssertFalse(FeedbackRules.canSend(""))
        XCTAssertFalse(FeedbackRules.canSend(" \n\t\r\n "))
        XCTAssertFalse(FeedbackRules.canSend("\u{0007}"))
        XCTAssertTrue(FeedbackRules.canSend("x"))
    }

    func testTheAppVersionMatchesTheContractPattern() {
        XCTAssertEqual(FeedbackRules.appVersion("0.1.0"), "0.1.0")
        XCTAssertEqual(FeedbackRules.appVersion("12"), "12")
        XCTAssertEqual(FeedbackRules.appVersion("1.2.3.4"), "0")
        XCTAssertEqual(FeedbackRules.appVersion("1.2-beta"), "0")
        XCTAssertEqual(FeedbackRules.appVersion("1234"), "0")
        XCTAssertEqual(FeedbackRules.appVersion(""), "0")
        XCTAssertEqual(FeedbackRules.appVersion(nil), "0")
    }

    func testTheRetryWaitRoundsUp() {
        XCTAssertEqual(FeedbackRules.retryWait(seconds: 1), .seconds(60))
        XCTAssertEqual(FeedbackRules.retryWait(seconds: 61), .seconds(120))
        XCTAssertEqual(FeedbackRules.retryWait(seconds: 3_599), .seconds(3_600))
        XCTAssertEqual(FeedbackRules.retryWait(seconds: 3_601), .seconds(7_200))
        XCTAssertEqual(FeedbackRules.retryWait(seconds: 86_400), .seconds(86_400))
        XCTAssertEqual(FeedbackRules.retryWait(seconds: 0), .seconds(60))
    }

    func testTheSatisfactionValuesAreTheVocabularyRange() {
        let range = Vocabulary.Ranges.feedbackSatisfaction
        XCTAssertEqual(FeedbackModel.satisfactionValues.first, Int(range.minimum))
        XCTAssertEqual(FeedbackModel.satisfactionValues.last, Int(range.maximum))
        XCTAssertTrue(FeedbackModel.satisfactionValues.allSatisfy { range.contains(Double($0)) })
    }

    // MARK: - Model

    func testSendIsOffForAnEmptyMessageAndOnceTextIsTyped() async {
        let sender = FakeSender()
        let model = makeModel(sender)
        XCTAssertFalse(model.canSend)
        await model.send()
        XCTAssertTrue(sender.sent.isEmpty, "an empty message sends nothing")
        model.message = "   \n "
        XCTAssertFalse(model.canSend)
        model.message = "Please add a timer sound"
        XCTAssertTrue(model.canSend)
    }

    func testAMessageOverTheLimitIsNotSentAndNotCut() async {
        let sender = FakeSender()
        let model = makeModel(sender)
        model.message = String(repeating: "a", count: FeedbackRules.maxCharacters + 5)
        XCTAssertEqual(model.overLimit, 5)
        XCTAssertFalse(model.canSend)
        await model.send()
        XCTAssertTrue(sender.sent.isEmpty)
        XCTAssertEqual(model.message.count, FeedbackRules.maxCharacters + 5, "the text is never cut")
    }

    func testTheRequestCarriesTheNormalisedMessageThePicksAndTheVersions() async throws {
        let sender = FakeSender()
        let model = makeModel(sender)
        let topic = try XCTUnwrap(Vocabulary.FeedbackTopic.allCases.last)
        model.topic = topic
        model.satisfaction = try XCTUnwrap(FeedbackModel.satisfactionValues.last)
        model.message = " Line one\r\nLine two\tend \r"
        await model.send()
        let request = try XCTUnwrap(sender.sent.first)
        XCTAssertEqual(request.message, "Line one\nLine two end")
        XCTAssertEqual(request.topic, topic)
        XCTAssertEqual(request.satisfaction, FeedbackModel.satisfactionValues.last)
        XCTAssertEqual(request.appVersion, "1.2.3")
        XCTAssertEqual(request.vocabularyVersion, Vocabulary.version)
    }

    func testSatisfactionIsOptional() async throws {
        let sender = FakeSender()
        let model = makeModel(sender)
        XCTAssertNil(model.satisfaction)
        model.message = "Hello"
        await model.send()
        XCTAssertNil(try XCTUnwrap(sender.sent.first).satisfaction)
        XCTAssertFalse(String(decoding: try JSONEncoder().encode(try XCTUnwrap(sender.sent.first)), as: UTF8.self).contains("satisfaction"))
    }

    func testASuccessClearsTheTextAndThePicksAndSaysSo() async throws {
        let model = makeModel()
        model.topic = try XCTUnwrap(Vocabulary.FeedbackTopic.allCases.last)
        model.satisfaction = FeedbackModel.satisfactionValues.first
        model.message = "Thanks for the app"
        await model.send()
        XCTAssertEqual(model.status, .sent)
        XCTAssertEqual(model.message, "")
        XCTAssertNil(model.satisfaction)
        XCTAssertEqual(model.topic, FeedbackModel.defaultTopic)
        XCTAssertFalse(model.canSend, "nothing to send until the user types again")
        model.messageChanged()
        XCTAssertEqual(model.status, .editing, "typing again leaves the result message")
    }

    /// "Report a problem with this entry" on a curated coffee's bag screen (ADR 0069 point 9): the topic starts on
    /// `problem` and goes back to it after a send; the request carries only the picks and the typed message.
    func testAReportOfACuratedEntryStartsOnProblemAndReturnsToIt() async throws {
        XCTAssertFalse(makeModel().reportsEntry)
        XCTAssertNotEqual(FeedbackModel.defaultTopic, .problem, "a plain feedback does not start on problem")
        let sender = FakeSender()
        let model = FeedbackModel(sender: sender, appVersion: "1.2.3", reportsEntry: true)
        XCTAssertTrue(model.reportsEntry)
        XCTAssertEqual(model.topic, .problem)

        model.message = "Test Lot by Test Roasters: the roast level is wrong"
        await model.send()

        XCTAssertEqual(model.status, .sent)
        let request = try XCTUnwrap(sender.sent.first)
        XCTAssertEqual(request.topic, .problem)
        XCTAssertEqual(model.topic, .problem, "a second report starts on problem again")
        let body = try XCTUnwrap(try JSONSerialization.jsonObject(with: try JSONEncoder().encode(request)) as? [String: Any])
        XCTAssertEqual(Set(body.keys), ["vocabulary_version", "topic", "app_version", "message"])
    }

    func testTheDailyLimitKeepsTheTextAndReadsRetryAfter() async {
        let sender = FakeSender { .dailyLimit(retryAfterSeconds: 7_200) }
        let model = makeModel(sender)
        model.message = "A wish"
        await model.send()
        XCTAssertEqual(model.status, .dailyLimit(retryAfterSeconds: 7_200))
        XCTAssertEqual(model.message, "A wish")
        XCTAssertTrue(model.canSend, "the user may try again")

        // A 429 without a usable Retry-After is not shown as the daily limit.
        sender.setOutcome { .dailyLimit(retryAfterSeconds: nil) }
        await model.send()
        XCTAssertEqual(model.status, .tryLater)
    }

    func testAnOfflineSendIsRefusedAndKeepsTheTextInMemoryOnly() async {
        let sender = FakeSender { throw APIError.transport(.notConnectedToInternet) }
        let model = makeModel(sender)
        model.message = "A wish"
        await model.send()
        XCTAssertEqual(model.status, .offline)
        XCTAssertEqual(model.message, "A wish")
        XCTAssertEqual(sender.sent.count, 1)
        // Retry works once the connection is back.
        sender.setOutcome { .sent }
        await model.send()
        XCTAssertEqual(model.status, .sent)
        XCTAssertEqual(model.message, "")
    }

    func testFailuresMapToTheirOwnStatuses() {
        XCTAssertEqual(FeedbackModel.status(for: APIError.transport(.timedOut)), .offline)
        XCTAssertEqual(FeedbackModel.status(for: APIError.transport(.cancelled)), .editing)
        XCTAssertEqual(FeedbackModel.status(for: APIError.badRequest), .rejected)
        XCTAssertEqual(FeedbackModel.status(for: APIError.unauthorized), .signInRequired)
        XCTAssertEqual(FeedbackModel.status(for: APIError.tooManyRequests), .tryLater, "a throttle or the token refresh is neutral")
        XCTAssertEqual(FeedbackModel.status(for: APIError.serviceUnavailable), .failed)
        XCTAssertEqual(FeedbackModel.status(for: APIError.server(status: 500)), .failed)
        XCTAssertEqual(FeedbackModel.status(for: APIError.unexpectedStatus(418)), .failed)
    }

    func testAFailedSendKeepsTheText() async {
        let sender = FakeSender { throw APIError.server(status: 500) }
        let model = makeModel(sender)
        model.message = "Keep me"
        await model.send()
        XCTAssertEqual(model.status, .failed)
        XCTAssertEqual(model.message, "Keep me")
    }

    func testACancelledSendLeavesTheTextAndNoMessage() async {
        let sender = FakeSender { throw CancellationError() }
        let model = makeModel(sender)
        model.message = "Keep me"
        await model.send()
        XCTAssertEqual(model.status, .editing)
        XCTAssertEqual(model.message, "Keep me")
    }

    // MARK: - Client

    private func makeClient(_ server: StubServer) -> APIClient {
        APIClient(baseURL: server.baseURL, tokenProvider: FakeTokenProvider(), session: server.makeSession(), imageCache: nil)
    }

    private func sampleRequest() throws -> API.FeedbackRequest {
        API.FeedbackRequest(
            vocabularyVersion: Vocabulary.version,
            topic: try XCTUnwrap(Vocabulary.FeedbackTopic.allCases.first),
            satisfaction: nil,
            appVersion: "1.2.3",
            message: "Hello\nworld"
        )
    }

    func testTheClientSendsTheMessageAndReadsA204AsSent() async throws {
        let server = try StubServer { _ in StubResponse(status: 204) }
        let request = try sampleRequest()
        let delivery = try await makeClient(server).sendFeedback(request)
        XCTAssertEqual(delivery, .sent)
        let recorded = try XCTUnwrap(server.requests.first)
        XCTAssertEqual(recorded.method, "POST")
        XCTAssertEqual(recorded.path, "/feedback")
        // Compared as JSON values: JSONEncoder does not write the keys in a stable order.
        let sentBody = try XCTUnwrap(recorded.body)
        let sentObject = try JSONSerialization.jsonObject(with: sentBody)
        let expectedObject = try JSONSerialization.jsonObject(with: try JSONEncoder().encode(request))
        XCTAssertEqual(sentObject as? NSDictionary, expectedObject as? NSDictionary)
        XCTAssertEqual((sentObject as? [String: Any])?["message"] as? String, "Hello\nworld")
        XCTAssertEqual(server.requests.count, 1)
    }

    func testA429ReadsRetryAfterSeconds() async throws {
        let server = try StubServer { _ in StubResponse(status: 429, headers: ["Retry-After": "3600"]) }
        let delivery = try await makeClient(server).sendFeedback(try sampleRequest())
        XCTAssertEqual(delivery, .dailyLimit(retryAfterSeconds: 3_600))
    }

    func testA429WithoutAUsableRetryAfterIsTheLimitWithoutASeconds() async throws {
        for header in [nil, "", "0", "-5", "90000", "abc", "Wed, 21 Oct 2026 07:28:00 GMT", "1.5"] {
            let headers = header.map { ["Retry-After": $0] } ?? [:]
            let server = try StubServer { _ in StubResponse(status: 429, headers: headers) }
            let delivery = try await makeClient(server).sendFeedback(try sampleRequest())
            XCTAssertEqual(delivery, .dailyLimit(retryAfterSeconds: nil), "Retry-After \(header ?? "missing")")
        }
    }

    func testTheClientsOtherStatusesThrowTheirErrors() async throws {
        let cases: [(Int, APIError)] = [(400, .badRequest), (401, .unauthorized), (503, .serviceUnavailable), (500, .server(status: 500)), (200, .unexpectedStatus(200))]
        for (status, expected) in cases {
            let server = try StubServer { _ in StubResponse(status: status) }
            do {
                _ = try await makeClient(server).sendFeedback(try sampleRequest())
                XCTFail("status \(status) did not throw")
            } catch let error as APIError {
                XCTAssertEqual(error, expected)
            }
        }
    }

    func testAnOfflineClientThrowsATransportError() async throws {
        let server = try StubServer { _ in throw URLError(.notConnectedToInternet) }
        do {
            _ = try await makeClient(server).sendFeedback(try sampleRequest())
            XCTFail("an offline send must throw")
        } catch let error as APIError {
            XCTAssertEqual(error, .transport(.notConnectedToInternet))
            XCTAssertEqual(FeedbackModel.status(for: error), .offline)
        }
    }

    func testRetryAfterParsing() {
        XCTAssertEqual(APIClient.retryAfterSeconds(from: "1"), 1)
        XCTAssertEqual(APIClient.retryAfterSeconds(from: " 86400 "), 86_400)
        XCTAssertNil(APIClient.retryAfterSeconds(from: "86401"))
        XCTAssertNil(APIClient.retryAfterSeconds(from: nil))
        XCTAssertNil(APIClient.retryAfterSeconds(from: "+5"))
    }
}
