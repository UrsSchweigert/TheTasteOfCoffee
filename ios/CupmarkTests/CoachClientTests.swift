import XCTest
@testable import Cupmark

/// The two coach routes through `APIClient` against a stub server (ADR 0078): the request is the contract's, a refusal is
/// an answer read from the `CoachError` body (or from the status when there is none), and only a lost connection throws.
final class CoachClientTests: XCTestCase {
    private func client(_ server: StubServer) -> APIClient {
        APIClient(baseURL: server.baseURL, tokenProvider: FakeTokenProvider(), session: server.makeSession(), imageCache: nil)
    }

    private func request() throws -> API.CoachExplanationRequest {
        API.CoachExplanationRequest(
            vocabularyVersion: Vocabulary.version,
            language: .de,
            parameters: try StoreFixtures.parameters(),
            criteria: [API.CoachCriterionReading(criterion: .sweetness, direction: .tooLow, score: 2)],
            changeIds: [.grindFiner]
        )
    }

    private func body<Value: Encodable>(_ value: Value) throws -> Data {
        try JSONEncoder().encode(value)
    }

    func testTheStatusIsAGetWithTheBearerAndNoBody() async throws {
        let status = API.CoachStatus(available: true, creditsLeftThisMonth: 12, creditsAllowanceThisMonth: 500)
        let server = try StubServer { _ in StubResponse(status: 200, body: try JSONEncoder().encode(status)) }
        let read = try await client(server).coachStatus()
        XCTAssertEqual(read, status)
        let sent = try XCTUnwrap(server.requests.first)
        XCTAssertEqual(sent.method, "GET")
        XCTAssertEqual(sent.path, "/coach/status")
        XCTAssertNil(sent.body)
        XCTAssertNotNil(sent.header("Authorization"))
    }

    func testAPersonWithoutPaidAccessGetsEntitlementRequiredFromTheStatus() async throws {
        let server = try StubServer { _ in StubResponse(status: 403, body: try JSONEncoder().encode(API.CoachError(code: .notEntitled))) }
        do {
            _ = try await client(server).coachStatus()
            XCTFail("expected an error")
        } catch {
            XCTAssertEqual(error as? APIError, .entitlementRequired)
        }
    }

    func testTheExplanationRequestCarriesIdsAndNumbersOnly() async throws {
        let answer = API.CoachExplanation(
            topic: .preparation, changeIds: [.grindFiner], text: "Grind finer.", language: .de,
            creditsLeftThisMonth: 9, creditsAllowanceThisMonth: 150
        )
        let server = try StubServer { _ in StubResponse(status: 200, body: try JSONEncoder().encode(answer)) }
        let outcome = try await client(server).explainDialIn(try request())
        XCTAssertEqual(outcome, .explanation(answer))
        let sent = try XCTUnwrap(server.requests.first)
        XCTAssertEqual(sent.method, "POST")
        XCTAssertEqual(sent.path, "/coach/explanations")
        let object = try XCTUnwrap(JSONSerialization.jsonObject(with: try XCTUnwrap(sent.body)) as? [String: Any])
        let allowed: Set<String> = ["vocabulary_version", "language", "parameters", "criteria", "intensities", "change_ids", "roast_level", "process", "origin", "days_since_roast"]
        XCTAssertTrue(Set(object.keys).isSubset(of: allowed), "\(object.keys)")
        XCTAssertEqual(object["language"] as? String, "de")
        XCTAssertEqual(object["change_ids"] as? [String], ["grind_finer"])
    }

    func testEveryRefusalIsReadFromItsCode() async throws {
        let cases: [(Int, API.CoachError, CoachRefusal)] = [
            (403, API.CoachError(code: .notEntitled), .notEntitled),
            (403, API.CoachError(code: .noConsent), .noConsent),
            (409, API.CoachError(code: .busy, retryAfterSeconds: 7), .busy(retryAfterSeconds: 7)),
            (429, API.CoachError(code: .shortWindowLimit, retryAfterSeconds: 120), .shortWindowLimit(retryAfterSeconds: 120)),
            (429, API.CoachError(code: .dayLimit, retryAfterSeconds: 3_600), .dayLimit(retryAfterSeconds: 3_600)),
            (429, API.CoachError(code: .allowanceUsedUp), .allowanceUsedUp),
            (503, API.CoachError(code: .notAvailable), .notAvailable),
            (502, API.CoachError(code: .unusableAnswer), .unusableAnswer),
            (409, API.CoachError(code: .brewCapReached), .notAvailable),
        ]
        for (status, error, expected) in cases {
            let server = try StubServer { _ in StubResponse(status: status, body: try JSONEncoder().encode(error)) }
            let outcome = try await client(server).explainDialIn(try request())
            XCTAssertEqual(outcome, .refused(expected), "\(status) \(error.code)")
        }
    }

    func testAnAnswerWithoutABodyIsReadByItsStatus() async throws {
        let cases: [(Int, [String: String], CoachRefusal)] = [
            (429, [:], .busy(retryAfterSeconds: nil)),
            (429, ["Retry-After": "30"], .busy(retryAfterSeconds: 30)),
            (409, [:], .busy(retryAfterSeconds: nil)),
            (502, [:], .unusableAnswer),
            (503, [:], .notAvailable),
            (403, [:], .notEntitled),
            (500, [:], .other),
        ]
        for (status, headers, expected) in cases {
            let server = try StubServer { _ in StubResponse(status: status, headers: headers) }
            let outcome = try await client(server).explainDialIn(try request())
            XCTAssertEqual(outcome, .refused(expected), "\(status)")
        }
    }

    func testASuccessBodyThatDoesNotFitIsAnUnusableAnswer() async throws {
        let server = try StubServer { _ in StubResponse(status: 200, body: Data("{\"topic\":\"gossip\"}".utf8)) }
        let outcome = try await client(server).explainDialIn(try request())
        XCTAssertEqual(outcome, .refused(.unusableAnswer))
    }

    func testALostConnectionThrowsATransportError() async throws {
        let server = try StubServer { _ in throw URLError(.notConnectedToInternet) }
        do {
            _ = try await client(server).explainDialIn(try request())
            XCTFail("expected an error")
        } catch {
            XCTAssertEqual(error as? APIError, .transport(.notConnectedToInternet))
        }
    }

    func testTheShopRequestIsAPostToItsOwnRouteAndAnswersInTheSameForm() async throws {
        let request = API.CoachShopRequest(
            vocabularyVersion: Vocabulary.version,
            language: .en,
            candidates: [
                API.CoachShopCandidate(position: 1, rank: 1, fitPercent: 90, process: .washed),
                API.CoachShopCandidate(position: 2, rank: 2, fitPercent: 40, process: .natural),
            ],
            taste: API.CoachShopTaste(ratedBrews: 3, wellRatedBrews: 1)
        )
        let answer = API.CoachShopExplanation(
            topic: .tasting, candidatePositions: [1], text: "The first matches.", language: .en,
            creditsLeftThisMonth: 9, creditsAllowanceThisMonth: 150
        )
        let server = try StubServer { _ in StubResponse(status: 200, body: try JSONEncoder().encode(answer)) }
        let outcome = try await client(server).explainShop(request)
        XCTAssertEqual(outcome, .explanation(answer))
        let sent = try XCTUnwrap(server.requests.first)
        XCTAssertEqual(sent.method, "POST")
        XCTAssertEqual(sent.path, "/coach/shop_explanations")
    }

    func testTheShopRoutesRefusalsAndBrokenAnswersReadLikeTheOtherRoute() async throws {
        let request = API.CoachShopRequest(
            vocabularyVersion: Vocabulary.version, language: .en,
            candidates: [API.CoachShopCandidate(position: 1, rank: 1, fitPercent: 1), API.CoachShopCandidate(position: 2, rank: 2, fitPercent: 1)],
            taste: API.CoachShopTaste(ratedBrews: 1, wellRatedBrews: 1)
        )
        let refused = try StubServer { _ in StubResponse(status: 429, body: try JSONEncoder().encode(API.CoachError(code: .allowanceUsedUp))) }
        let limit = try await client(refused).explainShop(request)
        XCTAssertEqual(limit, .refused(.allowanceUsedUp))
        let broken = try StubServer { _ in StubResponse(status: 200, body: Data("{}".utf8)) }
        let unusable = try await client(broken).explainShop(request)
        XCTAssertEqual(unusable, .refused(.unusableAnswer))
        let offline = try StubServer { _ in throw URLError(.notConnectedToInternet) }
        do {
            _ = try await client(offline).explainShop(request)
            XCTFail("expected an error")
        } catch {
            XCTAssertEqual(error as? APIError, .transport(.notConnectedToInternet))
        }
    }

    private func brewStepRequest(question: String? = nil) throws -> API.CoachBrewStepRequest {
        API.CoachBrewStepRequest(
            vocabularyVersion: Vocabulary.version,
            language: .de,
            method: try XCTUnwrap(Vocabulary.Method(rawValue: "espresso")),
            step: "pull_shot",
            stepIndex: 5,
            stepTotal: 7,
            elapsedSeconds: 61,
            brewSession: "01HZX0000000000000000000A",
            doseDg: 180,
            waterG: 360,
            waterTempC: 93,
            grindNormalised: 4.5,
            brewTimeS: 28,
            question: question
        )
    }

    private func brewStepAnswer() -> API.CoachBrewStep {
        API.CoachBrewStep(
            topic: .process, text: "Start the timer with the pump.", brewSession: "01HZX0000000000000000000A",
            stepsLeft: 6, language: .de, creditsLeftThisMonth: 30, creditsAllowanceThisMonth: 150
        )
    }

    func testTheBrewStepRequestIsAPostToItsRouteWithIdsAndNumbersOnly() async throws {
        let answer = brewStepAnswer()
        let server = try StubServer { _ in StubResponse(status: 200, body: try JSONEncoder().encode(answer)) }
        let outcome = try await client(server).explainBrewStep(try brewStepRequest())
        XCTAssertEqual(outcome, .step(answer))
        let sent = try XCTUnwrap(server.requests.first)
        XCTAssertEqual(sent.method, "POST")
        XCTAssertEqual(sent.path, "/coach/brew_steps")
        let object = try XCTUnwrap(JSONSerialization.jsonObject(with: try XCTUnwrap(sent.body)) as? [String: Any])
        let allowed: Set<String> = ["vocabulary_version", "language", "method", "step", "step_index", "step_total", "elapsed_seconds", "brew_session", "dose_dg", "water_g", "water_temp_c", "grind_normalised", "brew_time_s", "machine_strength", "machine_amount"]
        XCTAssertEqual(Set(object.keys), allowed.subtracting(["machine_strength", "machine_amount"]), "exactly the fields set, no question, nothing else")
        XCTAssertNil(object["question"])
        XCTAssertEqual(object["step"] as? String, "pull_shot")
        XCTAssertEqual(object["step_index"] as? Int, 5)
        XCTAssertEqual(object["brew_session"] as? String, "01HZX0000000000000000000A")
    }

    func testTheBrewStepQuestionIsEncodedOnlyWhenThereIsOneAndAddsNoOtherField() async throws {
        let answer = brewStepAnswer()
        let server = try StubServer { _ in StubResponse(status: 200, body: try JSONEncoder().encode(answer)) }
        _ = try await client(server).explainBrewStep(try brewStepRequest())
        _ = try await client(server).explainBrewStep(try brewStepRequest(question: "Wie fein?"))
        let without = try XCTUnwrap(JSONSerialization.jsonObject(with: try XCTUnwrap(server.requests[0].body)) as? [String: Any])
        let with = try XCTUnwrap(JSONSerialization.jsonObject(with: try XCTUnwrap(server.requests[1].body)) as? [String: Any])
        XCTAssertNil(without["question"])
        XCTAssertEqual(with["question"] as? String, "Wie fein?")
        XCTAssertEqual(Set(with.keys).subtracting(["question"]), Set(without.keys), "the question is the only difference")
    }

    func testTheBrewStepRouteReadsRefusalsLikeTheOtherRoutesAndTheCapAsNotAvailable() async throws {
        let cases: [(Int, API.CoachError, CoachRefusal)] = [
            (409, API.CoachError(code: .brewCapReached), .notAvailable),
            (409, API.CoachError(code: .busy, retryAfterSeconds: 7), .busy(retryAfterSeconds: 7)),
            (429, API.CoachError(code: .shortWindowLimit, retryAfterSeconds: 90), .shortWindowLimit(retryAfterSeconds: 90)),
            (429, API.CoachError(code: .dayLimit, retryAfterSeconds: 3_600), .dayLimit(retryAfterSeconds: 3_600)),
            (429, API.CoachError(code: .allowanceUsedUp), .allowanceUsedUp),
            (403, API.CoachError(code: .noConsent), .noConsent),
            (503, API.CoachError(code: .notAvailable), .notAvailable),
            (502, API.CoachError(code: .unusableAnswer), .unusableAnswer),
        ]
        for (status, error, expected) in cases {
            let server = try StubServer { _ in StubResponse(status: status, body: try JSONEncoder().encode(error)) }
            let outcome = try await client(server).explainBrewStep(try brewStepRequest())
            XCTAssertEqual(outcome, .refused(expected), "\(status) \(error.code)")
        }
        let broken = try StubServer { _ in StubResponse(status: 200, body: Data("{}".utf8)) }
        let unusable = try await client(broken).explainBrewStep(try brewStepRequest())
        XCTAssertEqual(unusable, .refused(.unusableAnswer))
        let offline = try StubServer { _ in throw URLError(.notConnectedToInternet) }
        do {
            _ = try await client(offline).explainBrewStep(try brewStepRequest())
            XCTFail("expected an error")
        } catch {
            XCTAssertEqual(error as? APIError, .transport(.notConnectedToInternet))
        }
    }

    func testTheBrewStepMemoryGoesAndComesAsItIsAndA400IsAnInvalidRequest() async throws {
        var changed = brewStepAnswer()
        changed.memory = "c2VhbGVkMg"
        let answer = changed
        let server = try StubServer { _ in StubResponse(status: 200, body: try JSONEncoder().encode(answer)) }
        var request = try brewStepRequest(question: "Wie fein?")
        request.memory = "c2VhbGVkMQ"
        let outcome = try await client(server).explainBrewStep(request)
        XCTAssertEqual(outcome, .step(answer))
        let sent = try XCTUnwrap(server.requests.first?.body)
        let object = try XCTUnwrap(JSONSerialization.jsonObject(with: sent) as? [String: Any])
        XCTAssertEqual(object["memory"] as? String, "c2VhbGVkMQ")
        let refusing = try StubServer { _ in StubResponse(status: 400, body: Data()) }
        let refused = try await client(refusing).explainBrewStep(request)
        XCTAssertEqual(refused, .invalidRequest)
    }

    func testTheTextRulesFollowTheContract() {
        XCTAssertEqual(CoachAnswerText.usable("  Grind finer. "), "Grind finer.")
        XCTAssertNil(CoachAnswerText.usable(nil))
        XCTAssertNil(CoachAnswerText.usable(" "))
        XCTAssertNotNil(CoachAnswerText.usable(String(repeating: "a", count: 600)))
        XCTAssertNil(CoachAnswerText.usable(String(repeating: "a", count: 601)))
        XCTAssertNil(CoachAnswerText.usable("two\nlines"))
    }
}
