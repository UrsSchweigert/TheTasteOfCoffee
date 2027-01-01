import XCTest
@testable import Cupmark

/// The "Buy again" card of a bag (ADR 0127). Every shop, barcode and deal here is made up.
@MainActor
final class BagOfferTests: XCTestCase {
    private final class Reader: BagOfferReading, @unchecked Sendable {
        private let lock = NSLock()
        var coffees: Result<[API.OfferCoffee], APIError> = .success([])
        var deals: Result<[API.Deal], APIError> = .success([])
        private(set) var coffeeCalls = 0
        private(set) var dealCalls = 0

        func listOfferCoffees() async throws -> API.OfferCoffees {
            lock.withLock { coffeeCalls += 1 }
            return API.OfferCoffees(coffees: try coffees.get())
        }

        func listDeals() async throws -> API.Deals {
            lock.withLock { dealCalls += 1 }
            return API.Deals(deals: try deals.get())
        }
    }

    private final class Clock: @unchecked Sendable {
        var date = Date(timeIntervalSince1970: 1_800_000_000)
    }

    private let barcode = "4000000123453"
    private let reader = Reader()
    private let clock = Clock()
    private var file = FileManager.default.temporaryDirectory

    override func setUp() async throws {
        file = FileManager.default.temporaryDirectory.appending(path: "BagOfferTests-\(UUID().uuidString).json")
    }

    override func tearDown() async throws {
        try? FileManager.default.removeItem(at: file)
    }

    private func list() -> OfferCoffeesList {
        let clock = clock
        return OfferCoffeesList(file: file, now: { clock.date })
    }

    private func model(_ list: OfferCoffeesList? = nil) -> BagOfferModel {
        let clock = clock
        return BagOfferModel(list: list ?? self.list(), now: { clock.date })
    }

    private func coffee(deal: String? = nil) -> API.OfferCoffee {
        API.OfferCoffee(barcode: barcode, placementId: "awino_3000001", shop: .roastmarket, dealId: deal)
    }

    private func deal(validUntil: API.CalendarDate? = nil) -> API.Deal {
        API.Deal(
            placementId: "awin_1000001", offerKind: .couponCode, code: "TEST10", validUntil: validUntil,
            shopName: "Test Bean Shop", title: "Made up", shortText: "Made up."
        )
    }

    private func load(
        _ model: BagOfferModel, barcode: String? = "4000000123453", state: OffersState = .on, isSignedIn: Bool = true
    ) async {
        await model.load(barcode: barcode, state: state, isSignedIn: isSignedIn, reader: reader)
    }

    func testAMatchingBarcodeShowsTheOffer() async {
        reader.coffees = .success([coffee()])
        let model = model()
        await load(model)
        XCTAssertEqual(model.offer, BagOffer(coffee: coffee(), deal: nil))
        XCTAssertEqual(reader.dealCalls, 0)
    }

    func testAnotherBarcodeShowsNothing() async {
        reader.coffees = .success([coffee()])
        let model = model()
        await load(model, barcode: "4000000999997")
        XCTAssertNil(model.offer)
    }

    func testNothingIsAskedWhenAConditionDoesNotHold() async {
        reader.coffees = .success([coffee()])
        let model = model()
        await load(model, state: .off)
        await load(model, state: .asBefore)
        await load(model, isSignedIn: false)
        await load(model, barcode: nil)
        await load(model, barcode: "400000012345")
        await model.load(barcode: barcode, state: .on, isSignedIn: true, reader: nil)
        XCTAssertNil(model.offer)
        XCTAssertEqual(reader.coffeeCalls, 0)
        XCTAssertEqual(reader.dealCalls, 0)
    }

    func testTheListIsAskedOnceAUTCDayAlsoByAnotherScreen() async {
        reader.coffees = .success([coffee()])
        await load(model())
        await load(model())
        XCTAssertEqual(reader.coffeeCalls, 1)
        clock.date.addTimeInterval(86_400)
        await load(model())
        XCTAssertEqual(reader.coffeeCalls, 2)
    }

    func testScreensAskingTogetherShareOneRequest() async {
        reader.coffees = .success([coffee()])
        let shared = list()
        let reader = self.reader
        async let first = shared.coffees(reader: reader)
        async let second = shared.coffees(reader: reader)
        let answers = await [first, second]
        XCTAssertEqual(answers, [[coffee()], [coffee()]])
        XCTAssertEqual(reader.coffeeCalls, 1)
    }

    func testSwitchingOffersOffDropsTheList() async {
        reader.coffees = .success([coffee()])
        let model = model()
        await load(model)
        XCTAssertTrue(FileManager.default.fileExists(atPath: file.path))
        await load(model, state: .off)
        XCTAssertNil(model.offer)
        XCTAssertFalse(FileManager.default.fileExists(atPath: file.path))
    }

    func testAccountRemovalDropsTheList() async {
        reader.coffees = .success([coffee()])
        await load(model())
        OfferCoffeesList.remove(file)
        XCTAssertFalse(FileManager.default.fileExists(atPath: file.path))
    }

    func testAnErrorShowsNoCardAndANetworkErrorIsTriedAgain() async {
        reader.coffees = .failure(.transport(.notConnectedToInternet))
        let model = model()
        await load(model)
        XCTAssertNil(model.offer)
        reader.coffees = .success([coffee()])
        await load(model)
        XCTAssertNotNil(model.offer)
        XCTAssertEqual(reader.coffeeCalls, 2)
    }

    func testAServerErrorCountsForTheDay() async {
        reader.coffees = .failure(.invalidResponse)
        await load(model())
        await load(model())
        XCTAssertEqual(reader.coffeeCalls, 1)
    }

    func testACurrentDealComesWithTheOffer() async {
        reader.coffees = .success([coffee(deal: "awin_1000001")])
        reader.deals = .success([deal()])
        let model = model()
        await load(model)
        XCTAssertEqual(model.offer?.deal, deal())
    }

    func testAPassedMissingOrUnreadDealIsLeftOut() async {
        reader.coffees = .success([coffee(deal: "awin_1000001")])
        let passed = API.CalendarDate.utcDay(of: clock.date.addingTimeInterval(-3 * 86_400))
        for deals: Result<[API.Deal], APIError> in [.success([deal(validUntil: passed)]), .success([]), .failure(.invalidResponse)] {
            reader.deals = deals
            let model = model()
            await load(model)
            XCTAssertNotNil(model.offer)
            XCTAssertNil(model.offer?.deal)
        }
    }

    func testTheButtonOpensTheCountedRedirect() {
        let url = DealsListModel.shopURL(placement: coffee().placementId, baseURL: URL(string: "https://api.cupmark.test"))
        XCTAssertEqual(url?.absoluteString, "https://api.cupmark.test/go/awino_3000001")
    }

    func testTheShopNameAndTheLabelComeFromTheCatalogue() {
        XCTAssertEqual(BagOfferCard.shopName(.roastmarket), "Roastmarket")
        XCTAssertEqual(OfferCardKind.placement.labelKey, "offers.label.werbung")
    }
}
