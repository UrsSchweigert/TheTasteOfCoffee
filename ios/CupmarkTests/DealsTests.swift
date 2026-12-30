import XCTest
@testable import Cupmark

/// The "Deals" row and list (ADR 0121 point 6). Every shop and deal here is made up.
@MainActor
final class DealsTests: XCTestCase {
    private final class Reader: DealsReading, PlacementEventSending, @unchecked Sendable {
        private let lock = NSLock()
        var status: Result<Bool, APIError> = .success(true)
        var deals: Result<[API.Deal], APIError> = .success([])
        private(set) var statusCalls = 0
        private(set) var listCalls = 0
        private(set) var sent: [API.PlacementEventsRequest] = []

        func getOffersStatus() async throws -> API.OffersStatus {
            lock.withLock { statusCalls += 1 }
            return API.OffersStatus(available: false, dealsAvailable: try status.get())
        }

        func listDeals() async throws -> API.Deals {
            lock.withLock { listCalls += 1 }
            return API.Deals(deals: try deals.get())
        }

        func postPlacementEvents(_ request: API.PlacementEventsRequest) async throws {
            lock.withLock { sent.append(request) }
        }
    }

    private final class Clock: @unchecked Sendable {
        var date = Date(timeIntervalSince1970: 1_800_000_000)
    }

    private let suite = "DealsTests"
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

    private func home(on: Bool = true, consent: PlacementCountingConsent = .accepted) -> DealsHomeModel {
        let clock = clock
        return DealsHomeModel(
            previewSwitch: LawyerPreviewConsent(isOn: on), defaults: defaults,
            now: { clock.date }, consent: { consent }
        )
    }

    private func deal(_ id: String = "awin_1000001") -> API.Deal {
        API.Deal(placementId: id, offerKind: .partnerLink, shopName: "Test Bean Shop", title: "Made up", shortText: "Made up.")
    }

    private func addedText(title: String, shortText: String) -> String? {
        API.Deal(
            placementId: "awin_1000001", offerKind: .partnerLink, shopName: "Test Bean Shop", title: title, shortText: shortText
        ).addedShortText
    }

    func testAShortTextThatRepeatsTheTitleIsLeftOut() {
        let title = "10% off made-up beans"
        let repeats = [
            title, "10% OFF Made-Up Beans", "  10% off made-up beans \n", "10%  off\u{00A0}made-up\tbeans",
            "10% off made-up beans.", "10% off made-up beans !!", "10% off made-up beans…",
        ]
        for shortText in repeats {
            XCTAssertNil(addedText(title: title, shortText: shortText), shortText)
            XCTAssertNil(addedText(title: shortText, shortText: title), shortText)
        }
        XCTAssertNil(addedText(title: "Große Röstung", shortText: "GROSSE RÖSTUNG"))
        XCTAssertNil(addedText(title: title, shortText: " . "))
    }

    func testAShortTextThatAddsSomethingStaysAsWritten() {
        let title = "10% off made-up beans"
        let additions = [
            "10% off made-up beans this week.", "10% off", "10% off made-up beans (online)", "10 off made-up beans",
            "10% off madeup beans",
        ]
        for shortText in additions {
            XCTAssertEqual(addedText(title: title, shortText: shortText), shortText)
        }
        XCTAssertEqual(addedText(title: "Save 10", shortText: "Save 10%"), "Save 10%")
    }

    func testTheRowShowsWhenTheServerSaysThereAreDealsAndAsksOnceADay() async {
        let model = home()
        await model.load(reader: reader, isSignedIn: true)
        await model.load(reader: reader, isSignedIn: true)
        XCTAssertTrue(model.isRowShown)
        XCTAssertEqual(reader.statusCalls, 1)

        let nextStart = home()
        await nextStart.load(reader: reader, isSignedIn: true)
        XCTAssertTrue(nextStart.isRowShown, "the day's answer holds after a restart")
        XCTAssertEqual(reader.statusCalls, 1)

        clock.date += 86_400
        reader.status = .success(false)
        await nextStart.load(reader: reader, isSignedIn: true)
        XCTAssertFalse(nextStart.isRowShown)
        XCTAssertEqual(reader.statusCalls, 2)
    }

    func testNothingIsAskedWithTheBuildSwitchOffOrWithoutASignIn() async {
        let off = home(on: false)
        await off.load(reader: reader, isSignedIn: true)
        await off.sendEvents(client: reader)
        XCTAssertFalse(off.isRowShown)

        let signedOut = home()
        await signedOut.load(reader: reader, isSignedIn: false)
        XCTAssertFalse(signedOut.isRowShown)
        await signedOut.load(reader: nil, isSignedIn: true)
        XCTAssertFalse(signedOut.isRowShown)

        XCTAssertEqual(reader.statusCalls, 0)
        XCTAssertTrue(reader.sent.isEmpty)
    }

    func testAnErrorHidesTheRowAndALostConnectionIsAskedAgain() async {
        let model = home()
        reader.status = .failure(.transport(.notConnectedToInternet))
        await model.load(reader: reader, isSignedIn: true)
        XCTAssertFalse(model.isRowShown)
        reader.status = .failure(.server(status: 500))
        await model.load(reader: reader, isSignedIn: true)
        XCTAssertFalse(model.isRowShown)
        reader.status = .success(true)
        await model.load(reader: reader, isSignedIn: true)
        XCTAssertFalse(model.isRowShown, "a server's answer counts for the day")
        XCTAssertEqual(reader.statusCalls, 2)
    }

    func testTheListIsReadOncePerOpening() async {
        reader.deals = .success([deal(), deal("Not an id")])
        let model = DealsListModel(batcher: nil)
        await model.load(reader: reader, offers: .on)
        await model.load(reader: reader, offers: .on)
        XCTAssertEqual(model.state, .loaded([deal()]))
        XCTAssertEqual(reader.listCalls, 1)
    }

    func testAnEmptyAnswerAFailureAndOffersOff() async {
        let empty = DealsListModel(batcher: nil)
        await empty.load(reader: reader, offers: .on)
        XCTAssertEqual(empty.state, .empty)

        reader.deals = .failure(.server(status: 500))
        let failed = DealsListModel(batcher: nil)
        await failed.load(reader: reader, offers: .on)
        XCTAssertEqual(failed.state, .failed)

        let off = DealsListModel(batcher: nil)
        await off.load(reader: reader, offers: .off)
        XCTAssertEqual(off.state, .empty)
        XCTAssertEqual(reader.listCalls, 2, "nothing is asked with offers off")
    }

    func testOpenShopGoesThroughTheRedirectAndNothingElse() throws {
        let base = try XCTUnwrap(URL(string: "https://api.cupmark.test/v1"))
        let model = DealsListModel(batcher: nil)
        XCTAssertEqual(model.tapped(deal(), baseURL: base)?.absoluteString, "https://api.cupmark.test/v1/go/awin_1000001")
        XCTAssertNil(model.tapped(deal("../x"), baseURL: base))
        XCTAssertNil(model.tapped(deal(), baseURL: nil))
    }

    func testShownAndTappedAreSentOnlyWithTheCountingConsent() async throws {
        let base = try XCTUnwrap(URL(string: "https://api.cupmark.test"))
        for consent in [PlacementCountingConsent.notAsked, .declined] {
            let model = home(consent: consent)
            let list = DealsListModel(batcher: model.batcher(client: reader))
            list.shown(deal())
            _ = list.tapped(deal(), baseURL: base)
            await model.sendEvents(client: reader)
        }
        XCTAssertTrue(reader.sent.isEmpty)

        let model = home()
        let list = DealsListModel(batcher: model.batcher(client: reader))
        list.shown(deal())
        list.shown(deal())
        _ = list.tapped(deal(), baseURL: base)
        await model.sendEvents(client: reader)
        XCTAssertEqual(reader.sent.flatMap(\.items).map(\.event), [.shown, .tapped])
        XCTAssertEqual(reader.sent.flatMap(\.items).map(\.placementId), ["awin_1000001", "awin_1000001"])
    }

    func testTheAppItselfCountsNothingYet() {
        XCTAssertEqual(PlacementCountingConsent.app, .notAsked)
    }
}
