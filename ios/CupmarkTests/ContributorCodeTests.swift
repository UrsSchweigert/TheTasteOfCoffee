import XCTest
@testable import Cupmark

/// "Help build the coffee database" (ADR 0060, ADR 0069 point 4): the code is read from `GET /contributor` when its
/// screen is shown, held in memory only, and a failure says so.
@MainActor
final class ContributorCodeTests: XCTestCase {
    private var servers: [StubServer] = []

    override func tearDown() async throws {
        servers = []
    }

    nonisolated private static func answer(_ status: API.ContributorStatus) throws -> StubResponse {
        StubResponse(status: 200, body: try JSONEncoder().encode(status), headers: ["Content-Type": "application/json"])
    }

    private func client(_ handler: @escaping StubServer.Handler) throws -> (APIClient, StubServer) {
        let server = try StubServer(handler: handler)
        servers.append(server)
        return (APIClient(baseURL: server.baseURL, tokenProvider: FakeTokenProvider(), session: server.makeSession(), imageCache: nil), server)
    }

    func testTheCodeIsReadFromTheContributorRoute() async throws {
        let status = API.ContributorStatus(contributorCode: "7KQ2M9XC4D", contributor: false, publicationConsent: false)
        let (client, server) = try client { _ in try Self.answer(status) }
        let model = ContributorModel(api: client)
        XCTAssertEqual(model.state, .loading)

        await model.load()

        XCTAssertEqual(model.status, status)
        XCTAssertEqual(server.requests.map(\.path), ["/contributor"])
        XCTAssertEqual(server.requests.first?.method, "GET")
    }

    func testTheCodeIsNotStored() async throws {
        let code = "7KQ2M9XC4D"
        let (client, _) = try client { _ in
            try Self.answer(API.ContributorStatus(contributorCode: code, contributor: false, publicationConsent: false))
        }
        let model = ContributorModel(api: client)
        await model.load()

        let defaults = UserDefaults.standard.dictionaryRepresentation().values.map { "\($0)" }
        XCTAssertFalse(defaults.contains { $0.contains(code) })
        XCTAssertNil(ContributorModel(api: client).status, "a new screen knows nothing until it asks")
    }

    func testEachFailureSaysWhatItIs() async throws {
        let cases: [(Int, ContributorProblem)] = [(404, .notAvailable), (401, .signInRequired), (429, .tooManyRequests), (500, .failed)]
        for (status, problem) in cases {
            let (client, _) = try client { _ in StubResponse(status: status) }
            let model = ContributorModel(api: client)
            await model.load()
            XCTAssertEqual(model.state, .failed(problem), "status \(status)")
        }
        let (offline, _) = try client { _ in throw URLError(.notConnectedToInternet) }
        let model = ContributorModel(api: offline)
        await model.load()
        XCTAssertEqual(model.state, .failed(.failed))
    }

    func testTryAgainReadsTheCode() async throws {
        let (client, server) = try client { _ in StubResponse(status: 500) }
        let model = ContributorModel(api: client)
        await model.load()
        server.setHandler { _ in
            try Self.answer(API.ContributorStatus(contributorCode: "7KQ2M9XC4D", contributor: false, publicationConsent: false))
        }
        await model.load()
        XCTAssertEqual(model.status?.contributorCode, "7KQ2M9XC4D")
    }

    /// The first `GET /contributor` makes the code, so only the contributor screen may ask (ADR 0069 point 4).
    func testNothingElseAsksForTheCode() throws {
        let sources = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent().appendingPathComponent("Cupmark")
        let files = try XCTUnwrap(FileManager.default.enumerator(at: sources, includingPropertiesForKeys: nil))
        var callers: Set<String> = []
        for case let file as URL in files where file.pathExtension == "swift" && !file.path.contains("/Generated/") {
            if try String(contentsOf: file, encoding: .utf8).contains(".getContributor()") {
                callers.insert(file.lastPathComponent)
            }
        }
        XCTAssertEqual(callers, ["ContributorModel.swift"])
    }
}
