import CoreGraphics
import UIKit
import XCTest
@testable import Cupmark

/// The bags of the deals (ADR 0122). Every shop, brand and product here is made up.
@MainActor
final class DealBagTests: XCTestCase {
    private final class Reader: DealsReading, DealPictureReading, PlacementEventSending, @unchecked Sendable {
        private let lock = NSLock()
        var deals: [API.Deal] = []
        var picture: Result<Data, APIError> = .failure(.transport(.timedOut))
        /// Failures answered first, one a call.
        var failures: [APIError] = []
        /// How long one picture read takes, and the most reads that were running at once.
        var delay: Duration = .zero
        private(set) var running = 0
        private(set) var mostRunning = 0
        private(set) var pictureCalls: [ResourceID] = []
        private(set) var sent: [API.PlacementEventsRequest] = []

        func getOffersStatus() async throws -> API.OffersStatus { API.OffersStatus(available: false, dealsAvailable: true) }
        func listDeals() async throws -> API.Deals { API.Deals(deals: deals) }
        func dealPicture(_ imageID: ResourceID) async throws -> Data {
            let failure: APIError? = lock.withLock {
                pictureCalls.append(imageID)
                running += 1
                mostRunning = max(mostRunning, running)
                return failures.isEmpty ? nil : failures.removeFirst()
            }
            defer { lock.withLock { running -= 1 } }
            try await Task.sleep(for: delay)
            if let failure {
                throw failure
            }
            return try picture.get()
        }
        func postPlacementEvents(_ request: API.PlacementEventsRequest) async throws {
            lock.withLock { sent.append(request) }
        }
    }

    private let reader = Reader()
    private var folder = FileManager.default.temporaryDirectory
    private let now = Date(timeIntervalSince1970: 1_800_000_000)

    override func setUp() async throws {
        folder = FileManager.default.temporaryDirectory.appending(path: "DealBagTests-\(UUID().uuidString)", directoryHint: .isDirectory)
    }

    override func tearDown() async throws {
        try? FileManager.default.removeItem(at: folder)
    }

    private static func imageID(_ n: Int) -> String {
        "01JD00000000000000000000" + String(format: "%02d", n)
    }

    private func bag(_ n: Int, placement: String? = nil) -> API.DealBag {
        API.DealBag(placementId: placement ?? "awinp_\(n)", productName: "Product \(n)", brand: "Brand", imageId: Self.imageID(n))
    }

    private func deal(_ id: String = "awin_1000001", bags: [API.DealBag]? = nil, validUntil: API.CalendarDate? = nil) -> API.Deal {
        API.Deal(
            placementId: id, offerKind: .partnerLink, validUntil: validUntil, shopName: "Test Bean Shop", title: "Made up",
            shortText: "Made up.", bags: bags
        )
    }

    /// White paper with a red package in the middle.
    private func photo() throws -> Data {
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        let image = UIGraphicsImageRenderer(size: CGSize(width: 100, height: 100), format: format).image { context in
            UIColor.white.setFill()
            context.fill(CGRect(x: 0, y: 0, width: 100, height: 100))
            UIColor.red.setFill()
            context.fill(CGRect(x: 25, y: 10, width: 50, height: 80))
        }
        return try XCTUnwrap(image.jpegData(compressionQuality: 0.9))
    }

    /// A stand-in for Vision: the package is where the red one is in `photo()`, or nothing is found.
    private func vision(finds: Bool) -> PackageVision {
        PackageVision(
            mask: { image in
                guard finds else {
                    return nil
                }
                var mask = PixelImage(width: image.width, height: image.height)
                for y in 0..<image.height {
                    for x in 0..<image.width {
                        let white: Double = (25..<75).contains(x) && (10..<90).contains(y) ? 1 : 0
                        mask.set(x, y, PackageRGB(r: white, g: white, b: white))
                    }
                }
                return mask.cgImage
            },
            textBoxes: { _ in [] },
            documentQuad: { _ in nil }
        )
    }

    private func pictures(finds: Bool = true) -> DealPictures {
        DealPictures(
            reader: reader, vision: vision(finds: finds), cache: CatalogueImageCache(directory: folder), retryDelay: .milliseconds(1)
        )
    }

    func testADealWithoutBagsHasNoShelfAndUnusableBagsAreLeftOut() {
        XCTAssertTrue(DealShelf.bags(of: deal()).isEmpty)
        XCTAssertTrue(DealShelf.bags(of: deal(bags: [])).isEmpty)
        var wrongPicture = bag(3)
        wrongPicture.imageId = "../x"
        let usable = DealShelf.bags(of: deal(bags: [bag(1), bag(2, placement: "awin_2"), wrongPicture, bag(4, placement: "awinp_../x")]))
        XCTAssertEqual(usable.map(\.id), ["awinp_1"])
        XCTAssertEqual(DealShelf.bags(of: deal(bags: (1...14).map { bag($0) })).count, 12)
    }

    func testTheDealsTakeTurnsUpToTwelveBags() {
        let first = deal("awin_1", bags: (1...9).map { bag($0) })
        let second = deal("awin_2", bags: (21...29).map { bag($0) })
        let third = deal("awin_3", bags: [bag(31)])
        let turns = DealShelf.turns([first, second, deal("awin_4"), third])
        XCTAssertEqual(turns.count, 12)
        XCTAssertEqual(turns.prefix(5).map(\.id), ["awinp_1", "awinp_21", "awinp_31", "awinp_2", "awinp_22"])
    }

    func testADealWhoseLastDayHasPassedIsNotShown() async throws {
        let today = try XCTUnwrap(API.CalendarDate.utcDay(of: now))
        let yesterday = try XCTUnwrap(API.CalendarDate.utcDay(of: now.addingTimeInterval(-86_400)))
        XCTAssertTrue(DealShelf.isCurrent(deal(validUntil: today), at: now))
        XCTAssertTrue(DealShelf.isCurrent(deal(), at: now))
        XCTAssertFalse(DealShelf.isCurrent(deal(validUntil: yesterday), at: now))
        reader.deals = [deal("awin_1", validUntil: yesterday), deal("awin_2", validUntil: today)]
        let clock = now
        let model = DealsListModel(batcher: nil, now: { clock })
        await model.load(reader: reader, offers: .on)
        XCTAssertEqual(model.state, .loaded([reader.deals[1]]))
    }

    func testAPictureIsReadFromOurAPIOnly() async throws {
        let jpeg = try photo()
        let server = try StubServer { _ in StubResponse(status: 200, body: jpeg) }
        let client = APIClient(baseURL: server.baseURL, tokenProvider: FakeTokenProvider(), session: server.makeSession(), imageCache: nil)
        let id = try XCTUnwrap(ResourceID(Self.imageID(1)))
        let data = try await client.dealPicture(id)
        XCTAssertEqual(data, jpeg)
        let request = try XCTUnwrap(server.requests.first)
        XCTAssertEqual(request.url.host(), server.baseURL.host())
        XCTAssertTrue(request.url.path().hasSuffix("/deals/pictures/\(Self.imageID(1))"), request.url.path())
        XCTAssertNotNil(request.header("Authorization"))
        XCTAssertFalse(request.allowsConstrainedNetworkAccess)
    }

    func testAPictureIsCutOutElseACardAndIsKeptByItsId() async throws {
        reader.picture = .success(try photo())
        let cut = pictures()
        await cut.load(Self.imageID(1))
        await cut.load(Self.imageID(1))
        guard case .cutOut(let image)? = cut.pictures[Self.imageID(1)] else {
            return XCTFail("not cut out")
        }
        XCTAssertEqual(image.width, 50, accuracy: 2)
        XCTAssertEqual(image.height, 80, accuracy: 2)

        let again = pictures(finds: false)
        await again.load(Self.imageID(1))
        guard case .card? = again.pictures[Self.imageID(1)] else {
            return XCTFail("not a card")
        }
        XCTAssertEqual(reader.pictureCalls.count, 1, "the second opening reads the caches folder")
    }

    func testAFailedPictureIsMarkedAndTriedAgain() async throws {
        let store = pictures()
        await store.load(Self.imageID(1))
        guard case .failed? = store.pictures[Self.imageID(1)] else {
            return XCTFail("not failed")
        }
        reader.picture = .success(try photo())
        await store.load(Self.imageID(1))
        guard case .cutOut? = store.pictures[Self.imageID(1)] else {
            return XCTFail("not loaded on the second try")
        }
    }

    func testAThrottledOrFailingServerIsAskedOnceMore() async throws {
        reader.picture = .success(try photo())
        for (n, error) in [APIError.tooManyRequests, .serviceUnavailable, .server(status: 500)].enumerated() {
            reader.failures = [error]
            let store = pictures()
            await store.load(Self.imageID(n))
            guard case .cutOut? = store.pictures[Self.imageID(n)] else {
                return XCTFail("not loaded after \(error)")
            }
        }
        XCTAssertEqual(reader.pictureCalls.count, 6)

        reader.failures = [.tooManyRequests, .tooManyRequests]
        let store = pictures()
        await store.load(Self.imageID(9))
        guard case .failed? = store.pictures[Self.imageID(9)] else {
            return XCTFail("not failed after two refusals")
        }
        XCTAssertEqual(reader.pictureCalls.count, 8, "once more, not again and again")
    }

    func testAMissingPictureIsFinal() async throws {
        reader.failures = [.notFound]
        reader.picture = .success(try photo())
        let store = pictures()
        await store.load(Self.imageID(1))
        await store.load(Self.imageID(1))
        guard case .failed? = store.pictures[Self.imageID(1)] else {
            return XCTFail("not failed")
        }
        XCTAssertEqual(reader.pictureCalls.count, 1)
    }

    func testAtMostThreePicturesAreAskedAtATime() async throws {
        reader.picture = .success(try photo())
        reader.delay = .milliseconds(40)
        let store = pictures()
        let ids = (1...12).map { Self.imageID($0) }
        await withTaskGroup(of: Void.self) { group in
            for id in ids {
                group.addTask { await store.load(id) }
            }
        }
        XCTAssertEqual(reader.pictureCalls.count, 12)
        XCTAssertEqual(reader.mostRunning, 3)
        XCTAssertEqual(store.pictures.count, 12)
    }

    func testPicturesNoLongerListedAreRemoved() async throws {
        reader.picture = .success(try photo())
        let cache = CatalogueImageCache(directory: folder)
        let store = DealPictures(reader: reader, vision: vision(finds: true), cache: cache)
        await store.load(Self.imageID(1))
        await store.load(Self.imageID(2))
        reader.deals = [deal(bags: [bag(2)])]
        let model = DealsListModel(batcher: nil, pictures: store)
        await model.load(reader: reader, offers: .on)
        XCTAssertNil(store.pictures[Self.imageID(1)])
        XCTAssertNotNil(store.pictures[Self.imageID(2)])
        let files = try FileManager.default.contentsOfDirectory(atPath: folder.path(percentEncoded: false))
        XCTAssertEqual(files, ["\(Self.imageID(2)).jpg"])
    }

    func testSignOutRemoveLocalDataAndAccountDeletionClearTheKeptPictures() async throws {
        let cache = CatalogueImageCache(directory: folder)
        let id = try XCTUnwrap(ResourceID(Self.imageID(1)))
        await cache.store(try photo(), for: id)
        let local = AccountLocalData(
            storesDirectory: folder.appending(path: "Stores"),
            labelPhotos: LabelPhotoFolders(root: folder.appending(path: "Labels")),
            brewPhotos: BrewPhotoFolders(root: folder.appending(path: "Brews")),
            catalogueImages: nil, catalogueBagLooks: nil, dealPictures: folder,
            forgetEntitlement: {}, forgetPlacementEvents: {}, forgetSharingNotice: {}, forgetFreshnessReminders: {}
        )
        local.removeCaches()
        XCTAssertFalse(FileManager.default.fileExists(atPath: folder.path(percentEncoded: false)), "account deletion")

        final class Count: @unchecked Sendable {
            var value = 0
        }
        let calls = Count()
        let remover = LocalDataRemover(
            storesDirectory: folder.appending(path: "Stores"),
            labelPhotos: LabelPhotoFolders(root: folder.appending(path: "Labels")),
            brewPhotos: BrewPhotoFolders(root: folder.appending(path: "Brews")),
            forgetPlacementEvents: {}, forgetSharingNotice: {}, cancelFreshnessReminders: {},
            forgetDealPictures: { calls.value += 1 }
        )
        let account = try XCTUnwrap(AccountID(rawValue: String(repeating: "a", count: 64)))
        try remover.removeOtherAccounts(keeping: account)
        XCTAssertEqual(calls.value, 1, "remove local data")

        let auth = AuthModel(
            hostedUI: try AuthFixtures.devHostedUI(),
            session: AuthSession(endpoint: FakeTokenEndpoint(), store: FakeCredentialStore()),
            authenticator: FakeWebAuthenticator(respond: FakeWebAuthenticator.returningCode("code-1")),
            forgetEntitlement: {}, forgetCatalogueBagLooks: {}, forgetDealPictures: { calls.value += 1 },
            forgetFreshnessReminders: {}
        )
        await auth.signOut()
        XCTAssertEqual(calls.value, 2, "sign-out")
    }

    func testEventsUseTheDealsIdAndNeverABags() async throws {
        let base = try XCTUnwrap(URL(string: "https://api.cupmark.test"))
        let name = "DealBagTests-\(UUID().uuidString)"
        let defaults = try XCTUnwrap(UserDefaults(suiteName: name))
        addTeardownBlock { defaults.removePersistentDomain(forName: name) }
        let batcher = PlacementEventBatcher(client: reader, defaults: defaults, consent: { .accepted })
        let model = DealsListModel(batcher: batcher)
        let item = try XCTUnwrap(DealShelf.bags(of: deal(bags: [bag(1)])).first)
        model.shown(item.deal)
        XCTAssertEqual(batcher.held.events.map(\.event), [.shown], "opening a bag's detail counts nothing")
        XCTAssertEqual(model.tappedProduct(item, baseURL: base)?.absoluteString, "https://api.cupmark.test/go/awinp_1")
        XCTAssertEqual(batcher.held.events.map(\.event), [.shown, .tapped])
        XCTAssertEqual(Set(batcher.held.events.map(\.placementID)), ["awin_1000001"])
    }
}
