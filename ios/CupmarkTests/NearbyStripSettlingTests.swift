#if DEBUG
import XCTest
@testable import Cupmark

/// The strip settles with Apple's answer alone. Diagnosis of the blank "Roasters near you" strip (owner report 2026-12-20): the real `NearbyModel` with Apple's search
/// answering a roastery 7 km away, a position at Unterumbach, the switch on, and a CoffeeDB directory open as for a trial
/// account, in each way the directory can behave. Every name and place is made up except the position and the distance.
@MainActor
final class NearbyStripSettlingTests: XCTestCase {
    private let unterumbach = NearbyCoordinate(latitude: 48.3136, longitude: 11.1661)
    private let fixture = """
    name\tascii_name\tlat\tlon\tpopulation\talternate_names
    =DE
    Munich\t\t48.14\t11.58\t1505005\tMünchen|Muenchen
    Sulzemoos\t\t48.3000\t11.2400\t3000
    """

    private enum Directory {
        case answers([API.RoasterSummary])
        case throwsOnList
        case hangs
        case slowAnswers(milliseconds: Int, roasters: [API.RoasterSummary] = [])
        case tableMissing
        /// The first read is slow and answers a roaster nobody should see (it belongs to a cancelled search); later reads are empty and fast.
        case staleFirst
    }

    private final class Calls: @unchecked Sendable {
        private let lock = NSLock()
        private var count = 0
        func next() -> Int { lock.withLock { count += 1; return count } }
    }

    private struct Apple: NearbyPlaceSearching {
        let place: NearbyPlace
        var delayMilliseconds = 0
        func search(kind: NearbyKind, around: NearbyCoordinate, radiusMeters: Int) async throws -> [NearbyPlace] {
            if delayMilliseconds > 0 { try await Task.sleep(for: .milliseconds(delayMilliseconds)) }
            return kind == .roaster ? [place] : []
        }
    }

    private func roastery() -> NearbyPlace {
        NearbyPlace(
            id: "diag-bayer", kind: .roaster, name: "Kaffee-Rösterei Made Up", address: "Made Up Street 1", city: "Sulzemoos",
            coordinate: NearbyCoordinate(latitude: 48.30, longitude: 11.24), distanceMeters: 7_000, mapItemIdentifier: nil
        )
    }

    private func directory(_ kind: Directory) throws -> NearbyRoasterDirectory {
        let table = try CityTable.parse(fixture)
        let countryID = FakeSyncBackend.id(1)
        let calls = Calls()
        return NearbyRoasterDirectory(
            session: CatalogueSession(),
            locale: Locale(identifier: "de_DE"),
            readCountries: {
                switch kind {
                case .throwsOnList: throw APIError.invalidRequest
                case .hangs: try await Task.sleep(for: .seconds(3600))
                case .slowAnswers(let milliseconds, _): try await Task.sleep(for: .milliseconds(milliseconds))
                default: break
                }
                return API.RoasterCountryList(status: .ok, items: [API.RoasterCountry(countryId: countryID, label: "Germany", countryCode: "de")])
            },
            readRoasters: { _, _ in
                if case .answers(let items) = kind { return API.RoasterPage(items: items) }
                if case .slowAnswers(_, let items) = kind { return API.RoasterPage(items: items) }
                if case .staleFirst = kind, calls.next() == 1 {
                    // Does not honour cancellation, like a read that is already past its last suspension point.
                    let end = ContinuousClock.now.advanced(by: .milliseconds(400))
                    while ContinuousClock.now < end { await Task.yield() }
                    return API.RoasterPage(items: [API.RoasterSummary(roasterId: FakeSyncBackend.id(12), name: "Stale Roaster", city: "München", coffeedbUrl: "https://coffeedb.pro/roasters/made-up-12")])
                }
                return API.RoasterPage(items: [])
            },
            tables: CityTableStore {
                if case .tableMissing = kind { throw CityTableError.unreadable }
                return table
            }
        )
    }

    private func model(_ kind: Directory, apple: Apple, deadline: Duration = NearbyModel.catalogueDeadline) throws -> (NearbyModel) {
        try makeModel(kind, apple: apple, deadline: deadline).model
    }

    private func makeModel(_ kind: Directory, apple: Apple, deadline: Duration) throws -> (model: NearbyModel, settings: NearbySettingsModel) {
        let suite = "cupmark-diag-\(UUID().uuidString)"
        let settings = NearbySettingsModel(settings: NearbySettings(defaults: try XCTUnwrap(UserDefaults(suiteName: suite))))
        settings.setShown(true)
        let position = unterumbach
        let model = NearbyModel(settings: settings, makeLocation: { FakeNearbyLocation(authorization: .allowed, coordinate: position) }, search: apple, catalogueDeadline: deadline)
        model.catalogue = try directory(kind)
        model.screenAppeared()
        return (model, settings)
    }

    private func wait(_ seconds: Double = 2, _ condition: @MainActor () -> Bool) async {
        for _ in 0..<Int(seconds * 100) where !condition() {
            try? await Task.sleep(for: .milliseconds(10))
        }
    }

    private func assertShowsTheRoastery(_ model: NearbyModel, _ label: String, file: StaticString = #filePath, line: UInt = #line) {
        XCTAssertEqual(model.section, .strips, label, file: file, line: line)
        XCTAssertTrue(model.showsRoasters, label, file: file, line: line)
        XCTAssertEqual(model.roasterEntries.map(\.name), ["Kaffee-Rösterei Made Up"], label, file: file, line: line)
        XCTAssertFalse(model.isSearching, "\(label): the search must settle, or the Home gate keeps the strip on its invisible placeholder", file: file, line: line)
        XCTAssertTrue(model.isSettled, label, file: file, line: line)
    }

    func testCatalogueAnswersEmptyAppleRoasteryIsShown() async throws {
        let nearby = try model(.answers([]), apple: Apple(place: roastery()))
        await wait { nearby.isSettled && nearby.section == .strips && !nearby.isSearching }
        assertShowsTheRoastery(nearby, "catalogue empty")
    }

    func testCatalogueAnswersWithRoastersAppleRoasteryIsShown() async throws {
        let other = API.RoasterSummary(roasterId: FakeSyncBackend.id(11), name: "Other Roaster", city: "München", coffeedbUrl: "https://coffeedb.pro/roasters/made-up-11")
        let nearby = try model(.answers([other]), apple: Apple(place: roastery()))
        await wait { !nearby.isSearching && nearby.roasterEntries.count == 2 }
        XCTAssertTrue(nearby.showsRoasters)
        XCTAssertTrue(nearby.roasterEntries.map(\.name).contains("Kaffee-Rösterei Made Up"))
        XCTAssertFalse(nearby.isSearching)
    }

    func testCatalogueReadFailsAppleRoasteryIsShown() async throws {
        let nearby = try model(.throwsOnList, apple: Apple(place: roastery()))
        await wait { !nearby.isSearching && !nearby.roasterEntries.isEmpty }
        assertShowsTheRoastery(nearby, "catalogue throws")
    }

    func testCityTableMissingAppleRoasteryIsShown() async throws {
        let nearby = try model(.tableMissing, apple: Apple(place: roastery()))
        await wait { !nearby.isSearching && !nearby.roasterEntries.isEmpty }
        assertShowsTheRoastery(nearby, "no city table")
    }

    func testAppleAnswersLateAfterTheCatalogue() async throws {
        let nearby = try model(.answers([]), apple: Apple(place: roastery(), delayMilliseconds: 300))
        await wait { !nearby.isSearching && !nearby.roasterEntries.isEmpty }
        assertShowsTheRoastery(nearby, "Apple late")
    }

    /// The catalogue never answers (a stalled request, the system's timeout is 60 s): Apple's roastery must still be
    /// shown, and the search must settle after a deadline, whatever the catalogue does.
    /// Regression: the strip must not wait for CoffeeDB (`isSearching` follows Apple alone), although `catalogueState` stays `.pending`.
    func testCatalogueNeverAnswersTheSearchStillSettlesWithApplesRoastery() async throws {
        let nearby = try model(.hangs, apple: Apple(place: roastery()))
        await wait(3) { !nearby.isSearching }
        XCTAssertEqual(nearby.roasterEntries.map(\.name), ["Kaffee-Rösterei Made Up"], "Apple's entries are in the model")
        XCTAssertFalse(nearby.isSearching, "isSearching stays true while the catalogue hangs; Home keeps the strip on its invisible placeholder")
        XCTAssertTrue(nearby.isSettled)
    }

    /// The catalogue answers after 2.5 s: Home's gate opens at 1.5 s, and the strip is already settled with Apple's roastery.
    func testSlowCatalogueDoesNotHoldApplesRoasteryBackPast1500Milliseconds() async throws {
        let nearby = try model(.slowAnswers(milliseconds: 2500), apple: Apple(place: roastery()))
        try await Task.sleep(for: .milliseconds(1600))
        XCTAssertTrue(nearby.isSettled, "isSearching=\(nearby.isSearching)")
        XCTAssertEqual(nearby.roasterEntries.map(\.name), ["Kaffee-Rösterei Made Up"])
    }

    /// The CoffeeDB tiles join once the slow read is in.
    func testTheCatalogueTilesJoinWhenTheSlowReadArrives() async throws {
        let other = API.RoasterSummary(roasterId: FakeSyncBackend.id(11), name: "Other Roaster", city: "München", coffeedbUrl: "https://coffeedb.pro/roasters/made-up-11")
        let nearby = try model(.slowAnswers(milliseconds: 300, roasters: [other]), apple: Apple(place: roastery()))
        await wait(1) { !nearby.isSearching && !nearby.roasterEntries.isEmpty }
        XCTAssertEqual(nearby.roasterEntries.map(\.name), ["Kaffee-Rösterei Made Up"], "Apple's first")
        await wait { nearby.roasterEntries.count == 2 }
        XCTAssertEqual(Set(nearby.roasterEntries.map(\.name)), ["Kaffee-Rösterei Made Up", "Other Roaster"])
    }

    /// The deadline (a short one injected): a read that never answers is cancelled and counts as failed; the strip stays Apple's.
    func testTheDeadlineCancelsAHangingReadAndTheStripStaysApples() async throws {
        let nearby = try model(.hangs, apple: Apple(place: roastery()), deadline: .milliseconds(150))
        try await Task.sleep(for: .milliseconds(400))
        assertShowsTheRoastery(nearby, "after the deadline")
        XCTAssertEqual(NearbyModel.catalogueDeadline, .seconds(10))
    }

    /// A cancelled search's CoffeeDB read that still comes back cannot put its roasters into the newer search.
    func testACancelledSearchCannotWriteIntoANewerOne() async throws {
        let made = try makeModel(.staleFirst, apple: Apple(place: roastery()), deadline: .seconds(10))
        let nearby = made.model
        await wait { !nearby.isSearching }
        made.settings.selectRoasterRadius(.km10)
        nearby.screenAppeared()
        try await Task.sleep(for: .milliseconds(800))
        XCTAssertFalse(nearby.roasterEntries.map(\.name).contains("Stale Roaster"))
        assertShowsTheRoastery(nearby, "newer search")
    }

    /// The end of a search always moves `settledCount`, which the title screen watches because `isSettled` can be true before and after.
    func testTheEndOfASearchMovesTheSettledCount() async throws {
        let nearby = try model(.answers([]), apple: Apple(place: roastery()))
        XCTAssertEqual(nearby.settledCount, 0)
        await wait { nearby.settledCount == 1 }
        XCTAssertEqual(nearby.settledCount, 1)
    }
}
#endif
