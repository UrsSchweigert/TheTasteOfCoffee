import XCTest
@testable import Cupmark

/// A contributor's submission (ADR 0069 point 4): its body holds ids, vocabulary ids and the two typed texts only; it is
/// sent once, online; its photos follow and are the only thing retried. Every record is made up.
@MainActor
final class ContributionSubmissionTests: XCTestCase {
    private var servers: [StubServer] = []
    private var folders: [URL] = []

    override func tearDown() async throws {
        servers = []
        for folder in folders {
            try? FileManager.default.removeItem(at: folder)
        }
        folders = []
    }

    nonisolated private static let contributionID = "01JD00000000000000000000N1"
    nonisolated private static let beanID = "01JD00000000000000000000B1"

    nonisolated private static func json<T: Encodable>(_ value: T, status: Int = 200) throws -> StubResponse {
        StubResponse(status: status, body: try JSONEncoder().encode(value), headers: ["Content-Type": "application/json"])
    }

    nonisolated private static func created() throws -> StubResponse {
        let at = try XCTUnwrap(API.Timestamp(millisecondsSince1970: 0))
        return try json(API.Contribution(contributionId: contributionID, state: .pending, createdAt: at, photoIds: []), status: 201)
    }

    private func makeModel(
        target: ContributionTarget? = nil,
        transport: StubPresignedPostTransport = StubPresignedPostTransport(),
        onConsentRefused: @escaping @MainActor () -> Void = {},
        _ handler: @escaping StubServer.Handler
    ) throws -> (ContributionModel, StubServer) {
        let server = try StubServer(handler: handler)
        servers.append(server)
        let client = APIClient(baseURL: server.baseURL, tokenProvider: FakeTokenProvider(), session: server.makeSession(), imageCache: nil)
        let folder = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString, directoryHint: .isDirectory)
        folders.append(folder)
        let files = LabelPhotoFileStore(directory: folder)
        let uploader = LabelPhotoUploader(
            api: ContributionPhotoAPI(client: client),
            transport: transport,
            files: files,
            isCurrentAccount: { _ in true },
            now: { LabelPhotoFixtures.now }
        )
        let model = ContributionModel(
            target: try target ?? .bean(XCTUnwrap(ResourceID(Self.beanID)), title: "Made-up"),
            api: client,
            account: LabelPhotoFixtures.account,
            uploader: uploader,
            files: files,
            onConsentRefused: onConsentRefused
        )
        return (model, server)
    }

    private func photo() -> PreparedLabelPhoto {
        PreparedLabelPhoto(
            photo: EncodedLabelPhoto(data: LabelPhotoFixtures.jpeg, pixelWidth: 10, pixelHeight: 10, quality: 0.8),
            preview: nil
        )
    }

    private func body(_ request: RecordedRequest) throws -> [String: Any] {
        try XCTUnwrap(JSONSerialization.jsonObject(with: XCTUnwrap(request.body)) as? [String: Any])
    }

    func testTheBodyHoldsTheTwoTypedTextsAndIdsOnly() async throws {
        let (model, server) = try makeModel { _ in try Self.created() }
        model.name = "  Made-up Lot "
        model.maker = "Made-up Roastery"
        model.picks.origin = Vocabulary.Origin.allCases.first

        await model.send()

        XCTAssertEqual(model.state, .sent)
        let sent = try body(XCTUnwrap(server.requests.first))
        XCTAssertEqual(Set(sent.keys), ["vocabulary_version", "bean_id", "name", "maker", "attributes"])
        XCTAssertEqual(sent["name"] as? String, "Made-up Lot")
        XCTAssertEqual(sent["maker"] as? String, "Made-up Roastery")
        XCTAssertEqual(sent["bean_id"] as? String, Self.beanID)
        XCTAssertEqual(sent["attributes"] as? [String: String], ["origin": Vocabulary.Origin.allCases.first?.rawValue ?? ""])
    }

    func testAPickedMakerIsSentByIdInsteadOfATypedOne() async throws {
        let (model, server) = try makeModel(target: .barcode(try XCTUnwrap(CanonicalBarcode("4006381333931")))) { _ in try Self.created() }
        model.maker = "typed and then replaced"
        model.pickedMaker = API.CuratedMaker(makerId: "01JD00000000000000000000M1", name: "Listed")

        await model.send()

        let sent = try body(XCTUnwrap(server.requests.first))
        XCTAssertEqual(Set(sent.keys), ["vocabulary_version", "barcode", "maker_id", "attributes"])
        XCTAssertEqual(sent["barcode"] as? String, "4006381333931")
    }

    func testNothingToSendAndTextOverTheLimitAreNotSent() async throws {
        let (model, server) = try makeModel { _ in try Self.created() }
        model.add(photo())
        XCTAssertFalse(model.canSend, "photos alone are no submission")
        model.name = String(repeating: "a", count: 81)
        XCTAssertFalse(model.canSend)
        await model.send()
        XCTAssertTrue(server.requests.isEmpty)
    }

    func testAtMostThreePhotos() throws {
        let (model, _) = try makeModel { _ in try Self.created() }
        for _ in 0..<4 {
            model.add(photo())
        }
        XCTAssertEqual(model.photos.count, 3)
    }

    func testEachRefusalKeepsWhatWasEntered() async throws {
        let cases: [(Int, ContributionModel.Failure)] = [
            (400, .rejected), (403, .roleGone), (404, .notFound), (409, .conflict), (429, .tryTomorrow), (500, .failed),
        ]
        for (status, failure) in cases {
            let (model, _) = try makeModel { _ in StubResponse(status: status) }
            model.name = "Made-up Lot"
            await model.send()
            XCTAssertEqual(model.state, .failed(failure), "status \(status)")
            XCTAssertEqual(model.name, "Made-up Lot")
        }
    }

    func testARefusedBodyIsNotSentAgainAndAChangedOneIs() async throws {
        let (model, server) = try makeModel { _ in StubResponse(status: 400) }
        model.name = "Made-up Lot"
        await model.send()
        XCTAssertFalse(model.canSend)
        model.name = "Another Lot"
        XCTAssertTrue(model.canSend)
        XCTAssertEqual(server.requests.count, 1)
    }

    func testOfflineSaysSoAndKeepsTheEntryAndIsNotRepeated() async throws {
        let (model, server) = try makeModel { _ in throw URLError(.notConnectedToInternet) }
        model.name = "Made-up Lot"
        model.add(photo())
        await model.send()
        XCTAssertEqual(model.state, .failed(.offline))
        XCTAssertEqual(model.photos.count, 1)
        XCTAssertEqual(server.requests.count, 1, "the create is not idempotent: never repeated on its own")
        XCTAssertTrue(model.canSend)
    }

    func testThePhotosFollowTheSubmissionThroughTheContributionRoutes() async throws {
        let upload = try LabelPhotoFixtures.upload(1)
        let (model, server) = try makeModel(transport: StubPresignedPostTransport([.success(204)])) { request in
            if request.path == "/contributions" {
                return try Self.created()
            }
            if request.path.hasSuffix("/photos") {
                return try Self.json(upload, status: 201)
            }
            return StubResponse(status: 204)
        }
        model.name = "Made-up Lot"
        model.add(photo())

        await model.send()

        XCTAssertEqual(model.photos.map(\.status), [.uploaded])
        XCTAssertEqual(server.requests.map(\.path), [
            "/contributions",
            "/contributions/\(Self.contributionID)/photos",
            "/label_photos/\(upload.photoId)/complete",
        ])
    }

    func testAPhotoWithoutTheSharingAnswersIsKeptAndOnlyThePhotoIsRetried() async throws {
        let upload = try LabelPhotoFixtures.upload(1)
        var refusals = 0
        let handler: StubServer.Handler = { request in
            if request.path == "/contributions" {
                return try Self.created()
            }
            if request.path.hasSuffix("/photos") {
                return try Self.json(upload, status: 201)
            }
            return try Self.json(API.ConsentError(code: .consentRequired), status: 403)
        }
        let (model, server) = try makeModel(
            transport: StubPresignedPostTransport([.success(204)]),
            onConsentRefused: { refusals += 1 },
            handler
        )
        model.name = "Made-up Lot"
        model.add(photo())
        await model.send()

        XCTAssertEqual(model.state, .sent, "the submission exists without its photo")
        XCTAssertEqual(model.photos.map(\.status), [.needsSharingAnswers])
        XCTAssertTrue(model.hasPhotosToRetry)
        XCTAssertEqual(refusals, 1)

        server.setHandler { _ in StubResponse(status: 204) }
        await model.uploadPhotos()
        XCTAssertEqual(model.photos.map(\.status), [.uploaded])
        XCTAssertEqual(server.requests.filter { $0.path == "/contributions" }.count, 1)
        XCTAssertEqual(server.requests.filter { $0.path.hasSuffix("/photos") }.count, 1, "the upload resumes where it stopped")
    }

    func testARoleTakenBackEndsThePhoto() async throws {
        let (model, _) = try makeModel { request in
            request.path == "/contributions" ? try Self.created() : StubResponse(status: 403)
        }
        model.name = "Made-up Lot"
        model.add(photo())
        await model.send()
        XCTAssertEqual(model.photos.map(\.status), [.refused])
        XCTAssertFalse(model.hasPhotosToRetry)
    }

#if DEBUG
    func testTheShelfOffersItsBagsWithAServerBean() throws {
        let shelf = ShelfModel(store: try UITestFixtures.seed(withProfile: true).store)
        shelf.reload()
        let choices = ContributionBagScreen.choices(shelf.currentRows)
        XCTAssertFalse(choices.isEmpty)
        XCTAssertTrue(choices.allSatisfy { $0.beanServerID != nil && !$0.bean.isCatalogueCoffee })
    }
#endif

    func testAContributionPhotoIsAtMost1600PixelsLong() {
        XCTAssertEqual(LabelPhotoEncoder.Limits.contribution.maxPixelSize, 1600)
    }
}
