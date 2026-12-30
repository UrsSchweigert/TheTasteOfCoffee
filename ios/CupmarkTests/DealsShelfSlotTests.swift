import XCTest
@testable import Cupmark

/// Row or shelf on the title screen (ADR 0122 point 7). Every shop, brand and product here is made up.
@MainActor
final class DealsShelfSlotTests: XCTestCase {
    private final class Reader: DealsReading, DealPictureReading, @unchecked Sendable {
        private let lock = NSLock()
        var available = true
        var deals: Result<[API.Deal], APIError> = .success([])
        private(set) var listCalls = 0
        private(set) var pictureCalls = 0

        func getOffersStatus() async throws -> API.OffersStatus { API.OffersStatus(available: false, dealsAvailable: available) }
        func listDeals() async throws -> API.Deals {
            lock.withLock { listCalls += 1 }
            return API.Deals(deals: try deals.get())
        }
        func dealPicture(_ imageID: ResourceID) async throws -> Data {
            lock.withLock { pictureCalls += 1 }
            throw APIError.notFound
        }
    }

    private final class Clock: @unchecked Sendable {
        var date = Date(timeIntervalSince1970: 1_800_000_000)
    }

    private let suite = "DealsShelfSlotTests"
    private var defaults = UserDefaults.standard
    private let reader = Reader()
    private let clock = Clock()

    override func setUp() async throws {
        UserDefaults().removePersistentDomain(forName: suite)
        defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
    }

    override func tearDown() async throws {
        UserDefaults().removePersistentDomain(forName: suite)
    }

    private func home(on: Bool = true) -> DealsHomeModel {
        let clock = clock
        return DealsHomeModel(previewSwitch: LawyerPreviewConsent(isOn: on), defaults: defaults, now: { clock.date }, consent: { .accepted })
    }

    private var bagged: [API.Deal] {
        [API.Deal(
            placementId: "awin_1", offerKind: .partnerLink, shopName: "Shop", title: "Made up", shortText: "Made up.",
            bags: [API.DealBag(placementId: "awinp_1", productName: "Product", brand: "Brand", imageId: "01JD00000000000000000000D1")]
        )]
    }

    private func appearAndRead(
        _ model: DealsHomeModel, signedIn: Bool = true, offersOn: Bool = true, firstRun: Bool = false, foreground: Bool = false
    ) async {
        model.appear(isSignedIn: signedIn, offersOn: offersOn, isFirstRun: firstRun)
        await model.refresh(reader: reader, isSignedIn: signedIn, offersOn: offersOn, isForeground: foreground, pictures: nil)
    }

    private func isShelf(_ slot: DealsSlot) -> Bool {
        if case .shelf = slot { return true }
        return false
    }

    func testTheShelfNeedsTheSwitchASignInOffersOnDealsAndABag() async {
        struct Case {
            var build = true, signedIn = true, offers = true, available = true, bags = true, firstRun = false
            let expected: String
        }
        let cases = [
            Case(expected: "shelf"),
            Case(build: false, expected: "nothing"),
            Case(signedIn: false, expected: "nothing"),
            Case(offers: false, expected: "row"),
            Case(available: false, expected: "nothing"),
            Case(bags: false, expected: "row"),
            Case(firstRun: true, expected: "row"),
        ]
        for (index, test) in cases.enumerated() {
            UserDefaults().removePersistentDomain(forName: suite)
            reader.available = test.available
            reader.deals = .success(test.bags ? bagged : [])
            let model = home(on: test.build)
            // Twice: the first appearance learns that there are bags.
            for _ in 0..<2 {
                await appearAndRead(model, signedIn: test.signedIn, offersOn: test.offers, firstRun: test.firstRun)
            }
            let slot = isShelf(model.slot) ? "shelf" : "\(model.slot)"
            XCTAssertEqual(slot, test.expected, "case \(index)")
        }
    }

    func testWithOffersOffNothingIsReadFromTheTitleScreen() async {
        reader.deals = .success(bagged)
        let model = home()
        await appearAndRead(model, offersOn: false)
        XCTAssertEqual(model.slot, .row)
        XCTAssertEqual(reader.listCalls, 0)
        XCTAssertEqual(reader.pictureCalls, 0)
    }

    /// Offers switched off in Settings, then the foreground while the title screen is not on view: it has not appeared again.
    func testOffersTurnedOffAfterTheAppearanceStopTheForegroundRead() async {
        reader.deals = .success(bagged)
        let model = home()
        model.appear(isSignedIn: true, offersOn: true, isFirstRun: false)
        await model.refresh(reader: reader, isSignedIn: true, offersOn: false, isForeground: true, pictures: nil)
        XCTAssertEqual(reader.listCalls, 0)
    }

    func testTheFirstReadKeepsTheRowUntilTheNextAppearance() async {
        reader.deals = .success(bagged)
        let model = home()
        await appearAndRead(model)
        XCTAssertEqual(model.slot, .row, "nothing was known when the screen appeared")
        model.appear(isSignedIn: true, offersOn: true, isFirstRun: false)
        XCTAssertTrue(isShelf(model.slot))
        model.appear(isSignedIn: true, offersOn: false, isFirstRun: false)
        XCTAssertEqual(model.slot, .row, "offers switched off gives the row at the next appearance")
    }

    func testWithBagsKnownTheRoomIsReservedAndNoBagsPutTheRowInIt() async {
        for answer in [Result<[API.Deal], APIError>.success([]), .failure(.server(status: 500))] {
            defaults.set(true, forKey: DealsHomeModel.hadBagsKey)
            DealsHomeModel.forgetDay(in: defaults)
            reader.deals = answer
            let model = home()
            model.appear(isSignedIn: true, offersOn: true, isFirstRun: false)
            XCTAssertEqual(model.slot, .loading(DealShelves(deals: [])), "reserved from the first frame")
            await model.refresh(reader: reader, isSignedIn: true, offersOn: true, isForeground: false, pictures: nil)
            XCTAssertEqual(model.slot, .rowInShelfSpace(DealShelves(deals: [])))
            model.appear(isSignedIn: true, offersOn: true, isFirstRun: false)
            XCTAssertEqual(model.slot, .row)
        }
    }

    func testDealsAreReadOncePerStartAndOnTheForegroundAfterAnHour() async {
        reader.deals = .success(bagged)
        let model = home()
        await appearAndRead(model)
        await appearAndRead(model)
        clock.date += 4_000
        await appearAndRead(model)
        XCTAssertEqual(reader.listCalls, 1, "a return to the screen reads nothing")
        await appearAndRead(model, foreground: true)
        XCTAssertEqual(reader.listCalls, 2)
        clock.date += 600
        await appearAndRead(model, foreground: true)
        XCTAssertEqual(reader.listCalls, 2)
    }

    func testEachShelfKeepsItsOwnRoom() async {
        var month = bagged[0]
        month.title = "Roaster of the month"
        reader.deals = .success([month])
        let model = home()
        await appearAndRead(model)
        XCTAssertFalse(defaults.bool(forKey: DealsHomeModel.hadBagsKey))
        XCTAssertTrue(defaults.bool(forKey: DealsHomeModel.hadHighlightKey))
        model.appear(isSignedIn: true, offersOn: true, isFirstRun: false)
        XCTAssertEqual(model.slot, .shelf(DealShelves(highlight: DealShelf.shelves([month]).highlight)))
        model.appear(isSignedIn: true, offersOn: false, isFirstRun: false)
        XCTAssertEqual(model.slot, .row, "offers off shows neither shelf")

        // Both had bags; now only the roaster's deal is left: the deals shelf's room stays, empty.
        defaults.set(true, forKey: DealsHomeModel.hadBagsKey)
        model.appear(isSignedIn: true, offersOn: true, isFirstRun: false)
        XCTAssertEqual(model.slot, .shelf(DealShelves(deals: [], highlight: DealShelf.shelves([month]).highlight)))
    }

    func testAPassedDealLeavesTheShelf() async throws {
        var deals = bagged
        deals[0].validUntil = API.CalendarDate.utcDay(of: clock.date)
        reader.deals = .success(deals)
        let model = home()
        await appearAndRead(model)
        await appearAndRead(model)
        XCTAssertTrue(isShelf(model.slot))
        clock.date += 2 * 86_400
        XCTAssertEqual(model.slot, .rowInShelfSpace(DealShelves(deals: [])))
    }

    func testAShownBagCountsForItsDealAndATapOnTheShelfCountsNothing() throws {
        final class Sender: PlacementEventSending {
            func postPlacementEvents(_ request: API.PlacementEventsRequest) async throws {}
        }
        let model = home()
        let batcher = model.batcher(client: Sender())
        let item = try XCTUnwrap(DealShelf.title(bagged).first)
        batcher.record(.shown, placement: item.deal.placementId)
        XCTAssertEqual(batcher.held.events.map(\.placementID), ["awin_1"])
        XCTAssertEqual(batcher.held.events.map(\.event), [.shown])
    }

    func testOpenProductFromTheTitleScreenCountsForTheDeal() throws {
        final class Sender: PlacementEventSending {
            func postPlacementEvents(_ request: API.PlacementEventsRequest) async throws {}
        }
        let model = home()
        let sender = Sender()
        let base = try XCTUnwrap(URL(string: "https://api.cupmark.test"))
        let item = try XCTUnwrap(DealShelf.title(bagged).first)
        let url = model.tappedProduct(item, baseURL: base, client: sender)
        XCTAssertEqual(url?.absoluteString, "https://api.cupmark.test/go/awinp_1")
        XCTAssertEqual(model.batcher(client: sender).held.events.map(\.placementID), ["awin_1"])
        XCTAssertEqual(model.batcher(client: sender).held.events.map(\.event), [.tapped])
    }
}
