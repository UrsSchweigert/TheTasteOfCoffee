#if DEBUG
import MapKit
import XCTest
@testable import Cupmark

/// The nearby section's state machine with the fake position and the fake search (M2-T73b): searching, empty,
/// error, denied, allowed; the prompt once; the radii; the switch.
@MainActor
final class NearbyModelTests: XCTestCase {
    private let suiteName = "cupmark-tests-nearby-model"

    override func setUp() {
        super.setUp()
        UserDefaults.standard.removePersistentDomain(forName: suiteName)
    }

    override func tearDown() {
        UserDefaults.standard.removePersistentDomain(forName: suiteName)
        super.tearDown()
    }

    private func settings() throws -> NearbySettingsModel {
        NearbySettingsModel(settings: NearbySettings(defaults: try XCTUnwrap(UserDefaults(suiteName: suiteName))))
    }

    private func model(
        _ settings: NearbySettingsModel,
        _ location: FakeNearbyLocation,
        _ search: FakeNearbySearch = .fixture
    ) -> NearbyModel {
        NearbyModel(settings: settings, makeLocation: { location }, search: search)
    }

    /// Lets the search task run until `condition` holds.
    private func wait(_ condition: () -> Bool) async {
        for _ in 0..<200 where !condition() {
            await Task.yield()
            try? await Task.sleep(for: .milliseconds(5))
        }
    }

    func testAllowedSearchesAndSortsBothStrips() async throws {
        let nearby = model(try settings(), FakeNearbyLocation(authorization: .allowed))
        nearby.screenAppeared()
        XCTAssertEqual(nearby.section, .strips)
        XCTAssertEqual(nearby.roasters, .searching, "a state while searching")
        await wait { nearby.roasters != .searching && nearby.coffeeShops != .searching }
        guard case .places(let roasters) = nearby.roasters, case .places(let shops) = nearby.coffeeShops else {
            return XCTFail("no places: \(nearby.roasters) \(nearby.coffeeShops)")
        }
        XCTAssertEqual(roasters.map(\.name), ["Fixture Roastery A", "Fixture Roastery C", "Fixture Roastery B"])
        XCTAssertEqual(shops.map(\.name), ["Fixture Cafe A", "Fixture Cafe C", "Fixture Cafe B"])
    }

    func testTheRadiusDecidesWhatIsListed() async throws {
        let choices = try settings()
        choices.selectRoasterRadius(.km10)
        choices.selectCoffeeShopRadius(.m250)
        let nearby = model(choices, FakeNearbyLocation(authorization: .allowed))
        nearby.screenAppeared()
        await wait { nearby.roasters != .searching && nearby.coffeeShops != .searching }
        guard case .places(let roasters) = nearby.roasters, case .places(let shops) = nearby.coffeeShops else {
            return XCTFail("no places")
        }
        XCTAssertEqual(roasters.map(\.name), ["Fixture Roastery A", "Fixture Roastery C"], "20 km is outside 10 km")
        XCTAssertEqual(shops.map(\.name), ["Fixture Cafe A"], "only 150 m is within 250 m")
    }

    func testNothingFoundIsAnEmptyStrip() async throws {
        let nearby = model(try settings(), FakeNearbyLocation(authorization: .allowed), FakeNearbySearch(places: [:], error: nil))
        nearby.screenAppeared()
        await wait { nearby.roasters != .searching }
        XCTAssertEqual(nearby.roasters, .empty)
        XCTAssertEqual(nearby.coffeeShops, .empty)
        XCTAssertFalse(nearby.showsRoasters, "an empty strip is not shown")
        XCTAssertFalse(nearby.showsCoffeeShops)
        XCTAssertFalse(nearby.showsStrips, "with both empty the section shows nothing")
    }

    func testOnlyTheStripWithPlacesIsShown() async throws {
        let nearby = model(try settings(), FakeNearbyLocation(authorization: .allowed), .roastersOnly)
        nearby.screenAppeared()
        XCTAssertTrue(nearby.showsRoasters, "the searching state is shown")
        XCTAssertTrue(nearby.showsCoffeeShops, "the searching state is shown")
        await wait { nearby.roasters != .searching && nearby.coffeeShops != .searching }
        XCTAssertTrue(nearby.showsRoasters)
        XCTAssertEqual(nearby.coffeeShops, .empty)
        XCTAssertFalse(nearby.showsCoffeeShops)
        XCTAssertTrue(nearby.showsStrips)
    }

    func testAnErrorStripStaysShownWithItsRetry() async throws {
        let nearby = model(try settings(), FakeNearbyLocation(authorization: .allowed), FakeNearbySearch(places: [:], error: .failure(.offline)))
        nearby.screenAppeared()
        await wait { nearby.roasters != .searching }
        XCTAssertTrue(nearby.showsRoasters)
        XCTAssertTrue(nearby.showsCoffeeShops)
    }

    func testAPlaceFoundInBothSearchesIsInTheCloserStripOnly() async throws {
        let nearby = model(try settings(), FakeNearbyLocation(authorization: .allowed), .duplicates)
        nearby.screenAppeared()
        await wait { nearby.roasters != .searching && nearby.coffeeShops != .searching }
        guard case .places(let roasters) = nearby.roasters, case .places(let shops) = nearby.coffeeShops else {
            return XCTFail("no places: \(nearby.roasters) \(nearby.coffeeShops)")
        }
        XCTAssertEqual(roasters.map(\.name), ["Tie Place", "Solo Roastery"])
        XCTAssertEqual(shops.map(\.name), ["Solo Cafe", "twin place"])
    }

    func testThePermissionTileAndTheHiddenSectionShowNoStrips() throws {
        let denied = model(try settings(), FakeNearbyLocation(authorization: .denied))
        denied.screenAppeared()
        XCTAssertFalse(denied.showsStrips, "the permission tile is not a strip")
    }

    func testASearchErrorIsAnErrorStripAndIsTriedAgain() async throws {
        let nearby = model(try settings(), FakeNearbyLocation(authorization: .allowed), FakeNearbySearch(places: [:], error: .failure(.throttled)))
        nearby.screenAppeared()
        await wait { nearby.roasters != .searching }
        XCTAssertEqual(nearby.roasters, .failed(.throttled))
        XCTAssertEqual(nearby.coffeeShops, .failed(.throttled))
        nearby.screenAppeared()
        XCTAssertEqual(nearby.roasters, .searching, "a failed search is made again when asked")
        await wait { nearby.roasters != .searching }
    }

    func testNoPositionIsAnErrorStrip() async throws {
        let nearby = model(try settings(), FakeNearbyLocation(authorization: .allowed, coordinate: nil))
        nearby.screenAppeared()
        await wait { nearby.roasters != .searching }
        XCTAssertEqual(nearby.roasters, .failed(.unavailable))
    }

    func testDeniedShowsThePermissionTileAndNeverAsksOrSearches() throws {
        let location = FakeNearbyLocation(authorization: .denied)
        let nearby = model(try settings(), location)
        nearby.screenAppeared()
        XCTAssertEqual(nearby.section, .needsPermission(.denied))
        XCTAssertEqual(location.requestCount, 0)
        XCTAssertEqual(nearby.roasters, .searching, "no search was made")
    }

    /// M14-T8: the first showing asks nothing and reads no position; the tile's button asks, and the answer
    /// starts the search.
    func testThePromptComesOnlyFromTheButtonAndTheAnswerStartsTheSearch() async throws {
        let choices = try settings()
        let location = FakeNearbyLocation(authorization: .notDetermined, grantsOnRequest: true)
        let nearby = model(choices, location)
        nearby.screenAppeared()
        nearby.screenAppeared()
        XCTAssertEqual(location.requestCount, 0, "no prompt at the first showing, or at a later one")
        XCTAssertFalse(choices.hasAskedForLocation)
        XCTAssertEqual(nearby.section, .needsPermission(.notDetermined))
        XCTAssertEqual(location.positionCount, 0, "no position is read before the tap")

        nearby.requestAuthorization()
        XCTAssertEqual(location.requestCount, 1)
        XCTAssertTrue(choices.hasAskedForLocation)
        XCTAssertEqual(nearby.section, .strips, "the answer came at once")
        await wait { nearby.roasters != .searching }
        XCTAssertNotEqual(nearby.roasters, .searching)
        XCTAssertEqual(location.positionCount, 1)
    }

    func testTheButtonAsksNothingOnceTheStatusIsKnown() throws {
        for authorization in [NearbyAuthorization.denied, .allowed] {
            let choices = try settings()
            let location = FakeNearbyLocation(authorization: authorization)
            let nearby = model(choices, location)
            nearby.screenAppeared()
            nearby.requestAuthorization()
            XCTAssertEqual(location.requestCount, 0)
            XCTAssertFalse(choices.hasAskedForLocation)
        }
    }

    func testAnUndeterminedStatusIsNotAskedAgainAfterTheFirstTime() throws {
        let choices = try settings()
        choices.hasAskedForLocation = true
        let location = FakeNearbyLocation(authorization: .notDetermined)
        let nearby = model(choices, location)
        nearby.screenAppeared()
        nearby.screenAppeared()
        XCTAssertEqual(location.requestCount, 0, "no nagging")
        XCTAssertEqual(nearby.section, .needsPermission(.notDetermined))
        nearby.requestAuthorization()
        XCTAssertEqual(location.requestCount, 1, "only the button asks")
    }

    func testSwitchedOffShowsNothingAndNeverAsks() throws {
        let choices = try settings()
        choices.setShown(false)
        let location = FakeNearbyLocation(authorization: .notDetermined)
        let nearby = model(choices, location)
        nearby.screenAppeared()
        XCTAssertEqual(nearby.section, .hidden)
        XCTAssertEqual(location.requestCount, 0)
        XCTAssertFalse(choices.hasAskedForLocation)
        nearby.requestAuthorization()
        XCTAssertEqual(location.requestCount, 0, "a switched-off section asks nothing")
        choices.setShown(true)
        nearby.screenAppeared()
        XCTAssertEqual(location.requestCount, 0, "switched on again: still only the button asks")
        XCTAssertEqual(nearby.section, .needsPermission(.notDetermined))
    }

    func testAChangedRadiusSearchesAgainAndAnUnchangedScreenDoesNot() async throws {
        let choices = try settings()
        let nearby = model(choices, FakeNearbyLocation(authorization: .allowed))
        nearby.screenAppeared()
        await wait { nearby.roasters != .searching }
        nearby.screenAppeared()
        XCTAssertNotEqual(nearby.roasters, .searching, "same choices, recent search: nothing to do")
        choices.selectRoasterRadius(.km10)
        nearby.screenAppeared()
        XCTAssertEqual(nearby.roasters, .searching)
        await wait { nearby.roasters != .searching }
    }

    /// M14-T48: the search that is made again because the last one got old keeps the tiles on screen until the new
    /// answer is in, so the strip never falls back to "searching" and the screen does not jump. The model says when
    /// its answer is in (`isSettled`), which the title screen's loading gate waits for.
    func testARefreshKeepsTheStripsShownUntilTheNewAnswerIsIn() async throws {
        var clock = Date(timeIntervalSince1970: 1_000_000)
        let nearby = NearbyModel(
            settings: try settings(),
            makeLocation: { FakeNearbyLocation(authorization: .allowed) },
            search: FakeNearbySearch.fixture,
            now: { clock }
        )
        nearby.screenAppeared()
        XCTAssertFalse(nearby.isSettled, "the search is out")
        await wait { nearby.isSettled }
        XCTAssertTrue(nearby.isSettled)
        let shown = nearby.roasters
        guard case .places = shown else {
            return XCTFail("no places: \(shown)")
        }
        let entries = nearby.roasterEntries
        clock = clock.addingTimeInterval(NearbyModel.refreshInterval + 1)
        nearby.screenAppeared()
        XCTAssertFalse(nearby.isSettled, "a new search is out")
        XCTAssertEqual(nearby.roasters, shown, "the tiles stay while the refresh runs")
        XCTAssertEqual(nearby.roasterEntries, entries)
        await wait { nearby.isSettled }
        XCTAssertEqual(nearby.roasters, shown, "the same answer changes nothing")
    }

    func testWithoutStripsTheSectionIsSettledAtOnce() throws {
        let nearby = model(try settings(), FakeNearbyLocation(authorization: .denied))
        nearby.screenAppeared()
        XCTAssertTrue(nearby.isSettled, "the permission tile is local")
    }

    func testAStatusReportedBeforeTheScreenAppearedDoesNotAskOrSearch() throws {
        // The onboarding gate builds the title screen (and so its model) before it is shown; a status that
        // is reported then must not show the prompt over onboarding.
        let choices = try settings()
        let location = FakeNearbyLocation(authorization: .notDetermined)
        let nearby = model(choices, location)
        location.onAuthorizationChange?(.notDetermined)
        XCTAssertEqual(location.requestCount, 0)
        XCTAssertFalse(choices.hasAskedForLocation)
        XCTAssertEqual(nearby.section, .hidden)
        nearby.screenAppeared()
        XCTAssertEqual(location.requestCount, 0, "nor at the first showing (M14-T8)")
        XCTAssertEqual(nearby.section, .needsPermission(.notDetermined))
    }

    func testTheFailureMapOfMapKit() {
        XCTAssertNil(MapKitNearbySearch.mapped(MKError(.placemarkNotFound)))
        XCTAssertEqual(MapKitNearbySearch.mapped(MKError(.loadingThrottled)), .failure(.throttled))
        XCTAssertEqual(MapKitNearbySearch.mapped(URLError(.notConnectedToInternet)), .failure(.offline))
        XCTAssertEqual(MapKitNearbySearch.mapped(MKError(.serverFailure)), .failure(.unavailable))
        let wrapped = NSError(domain: MKErrorDomain, code: Int(MKError.Code.serverFailure.rawValue), userInfo: [NSUnderlyingErrorKey: URLError(.notConnectedToInternet)])
        XCTAssertEqual(MapKitNearbySearch.mapped(wrapped), .failure(.offline), "the network error under MapKit's own")
    }
}
#endif
