import UIKit
import XCTest
@testable import Cupmark

/// The size caps of the tutorial reads and the thumbnail (M10-T22, M10-T23): a larger answer is an error and what is
/// shown stays.
final class TutorialCapsTests: XCTestCase {
    private let photo = "01J0000000000000000000000A"

    /// The stub server must outlive the client, so it is kept here.
    private var servers: [StubServer] = []

    private func client(_ body: Data, status: Int = 200) throws -> APIClient {
        let server = try StubServer { _ in StubResponse(status: status, body: body) }
        servers.append(server)
        return APIClient(baseURL: server.baseURL, tokenProvider: FakeTokenProvider(), session: server.makeSession(), imageCache: nil)
    }

    func testATutorialsAnswerOverTheCapIsAnError() async throws {
        let big = Data(repeating: 0x20, count: APIClient.maximumTutorialsBytes + 1)
        let tutorials = try client(big)
        do {
            _ = try await tutorials.tutorials(ifNoneMatch: nil)
            XCTFail("an oversized answer must be refused")
        } catch {
            XCTAssertEqual(error as? APIError, .invalidResponse)
        }
    }

    func testAPictureOverTheCapIsAnErrorAndASmallOneIsKept() async throws {
        let id = try XCTUnwrap(ResourceID(photo))
        var big = Data([0xFF, 0xD8, 0xFF])
        big.append(Data(repeating: 0, count: APIClient.maximumTutorialPictureBytes))
        do {
            _ = try await client(big).tutorialPicture(id)
            XCTFail("an oversized picture must be refused")
        } catch {
            XCTAssertEqual(error as? APIError, .invalidResponse)
        }
        let small = Data([0xFF, 0xD8, 0xFF, 0xE0, 0x01])
        let kept = try await client(small).tutorialPicture(id)
        XCTAssertEqual(kept, small)
    }

    func testThePictureStoreAlsoRefusesAnOversizedPicture() async throws {
        struct Big: TutorialPictureFetching {
            func tutorialPicture(_ pictureID: ResourceID) async throws -> Data {
                var data = Data([0xFF, 0xD8, 0xFF])
                data.append(Data(repeating: 0, count: TutorialPictureStore.maximumBytes))
                return data
            }
        }
        let directory = FileManager.default.temporaryDirectory.appending(path: "caps-\(UUID().uuidString)", directoryHint: .isDirectory)
        defer { try? FileManager.default.removeItem(at: directory) }
        let store = TutorialPictureStore(client: Big(), directory: directory)
        let image = await store.image(for: photo)
        XCTAssertNil(image)
        let ids = await store.cachedIDs()
        XCTAssertTrue(ids.isEmpty)
    }

    func testThePictureIsDecodedAtCardSize() throws {
        let size = CGSize(width: 3000, height: 2000)
        let renderer = UIGraphicsImageRenderer(size: size, format: { let f = UIGraphicsImageRendererFormat(); f.scale = 1; return f }())
        let jpeg = renderer.jpegData(withCompressionQuality: 0.8) { context in
            UIColor.brown.setFill()
            context.fill(CGRect(origin: .zero, size: size))
        }
        let image = try XCTUnwrap(TutorialPictureDecoding.thumbnail(from: jpeg))
        let longest = max(image.size.width * image.scale, image.size.height * image.scale)
        XCTAssertLessThanOrEqual(longest, CGFloat(TutorialPictureDecoding.maximumPixelSize))
        XCTAssertNil(TutorialPictureDecoding.thumbnail(from: Data("not an image".utf8)))
    }
}
