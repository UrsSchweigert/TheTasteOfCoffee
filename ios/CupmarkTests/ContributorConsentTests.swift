import XCTest
@testable import Cupmark

/// The contributor's consent to publication (ADR 0069 point 4): asked only with the role, needed before anything is
/// sent, withdrawable, and a role taken back hides the contributor parts at the next read.
@MainActor
final class ContributorConsentTests: XCTestCase {
    private var servers: [StubServer] = []

    override func tearDown() async throws {
        servers = []
    }

    nonisolated private static func answer(role: Bool, consent: Bool) throws -> StubResponse {
        let status = API.ContributorStatus(contributorCode: "7KQ2M9XC4D", contributor: role, publicationConsent: consent)
        return StubResponse(status: 200, body: try JSONEncoder().encode(status), headers: ["Content-Type": "application/json"])
    }

    private func model(_ handler: @escaping StubServer.Handler) throws -> (ContributorModel, StubServer) {
        let server = try StubServer(handler: handler)
        servers.append(server)
        let client = APIClient(baseURL: server.baseURL, tokenProvider: FakeTokenProvider(), session: server.makeSession(), imageCache: nil)
        return (ContributorModel(api: client), server)
    }

    func testOnlyTheRoleIsAskedForConsent() async throws {
        let (without, _) = try model { _ in try Self.answer(role: false, consent: false) }
        await without.load()
        XCTAssertFalse(without.asksForConsent)
        XCTAssertFalse(without.maySend)

        let (with, _) = try model { _ in try Self.answer(role: true, consent: false) }
        await with.load()
        XCTAssertTrue(with.asksForConsent)
        XCTAssertFalse(with.maySend, "nothing is sent without the consent")
    }

    func testAgreeingSendsTheConsent() async throws {
        let (model, server) = try model { request in
            try Self.answer(role: true, consent: request.method == "PUT")
        }
        await model.load()
        await model.setConsent(true)

        XCTAssertTrue(model.maySend)
        let put = try XCTUnwrap(server.requests.last)
        XCTAssertEqual(put.path, "/contributor/consent")
        let body = try XCTUnwrap(put.body)
        XCTAssertEqual(try JSONSerialization.jsonObject(with: body) as? [String: Bool], ["publication_consent": true])
    }

    func testWithdrawingSendsFalseAndRepeatsAfterAServerError() async throws {
        let (model, server) = try model { _ in try Self.answer(role: true, consent: true) }
        await model.load()
        server.setHandler { _ in StubResponse(status: 500) }

        await model.setConsent(false)
        XCTAssertEqual(server.requests.filter { $0.method == "PUT" }.count, 2, "asked again once")
        XCTAssertEqual(model.failedConsent, false)
        XCTAssertEqual(model.consentProblem, .failed)

        server.setHandler { _ in try Self.answer(role: true, consent: false) }
        await model.setConsent(false)
        XCTAssertNil(model.failedConsent)
        XCTAssertTrue(model.asksForConsent)
    }

    func testARefusedConsentMeansTheRoleIsGone() async throws {
        let (model, server) = try model { _ in try Self.answer(role: true, consent: false) }
        await model.load()
        server.setHandler { request in
            request.method == "PUT" ? StubResponse(status: 403) : try Self.answer(role: false, consent: false)
        }

        await model.setConsent(true)

        XCTAssertFalse(model.asksForConsent)
        XCTAssertFalse(model.maySend)
        XCTAssertNil(model.failedConsent)
    }

    func testARoleTakenBackHidesTheContributorPartsAtTheNextRead() async throws {
        let (model, server) = try model { _ in try Self.answer(role: true, consent: true) }
        await model.load()
        XCTAssertTrue(model.maySend)

        server.setHandler { _ in try Self.answer(role: false, consent: true) }
        await model.load()

        XCTAssertFalse(model.maySend)
        XCTAssertFalse(model.asksForConsent)
    }
}
