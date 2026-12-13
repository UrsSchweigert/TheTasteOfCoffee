import XCTest
@testable import Cupmark

/// Coffee houses on "Roasters near you" (M14-T72, owner 2026-12-13): filtered out by default, mixed in nearest first when
/// the switch is on, searched only when asked, and the same list rules (sort, typed filter) apply to them.
@MainActor
final class NearMeCafesTests: XCTestCase {
    private final class Recorder: @unchecked Sendable {
        private let lock = NSLock()
        private var kinds: [NearbyKind] = []
        func add(_ kind: NearbyKind) { lock.lock(); kinds.append(kind); lock.unlock() }
        func count(_ kind: NearbyKind) -> Int { lock.lock(); defer { lock.unlock() }; return kinds.filter { $0 == kind }.count }
    }

    private struct RecordingSearch: NearbyPlaceSearching {
        let places: [NearbyKind: [NearbyPlace]]
        let recorder: Recorder
        func search(kind: NearbyKind, around: NearbyCoordinate, radiusMeters: Int) async throws -> [NearbyPlace] {
            recorder.add(kind)
            return places[kind] ?? []
        }
    }

    private func place(_ kind: NearbyKind, _ name: String, _ distance: Double) -> NearbyPlace {
        NearbyPlace(
            id: name, kind: kind, name: name, address: "", city: "Berlin",
            coordinate: NearbyCoordinate(latitude: 52.52, longitude: 13.405), distanceMeters: distance
        )
    }

    private struct Down: Error {}

    private func model(_ recorder: Recorder, roasters: [NearbyPlace], cafes: [NearbyPlace]) throws -> RoastersNearMeModel {
        let location = FakeNearbyLocation(authorization: .allowed)
        return RoastersNearMeModel(
            makeLocation: { location },
            session: try AccountStore.inMemory().catalogueSession,
            locale: Locale(identifier: "en_GB"),
            distance: .km50,
            // CoffeeDB is down: the list is the Apple places alone, which is all this test needs.
            readCountries: { throw Down() },
            readRoasters: { _, _ in throw Down() },
            search: RecordingSearch(places: [.roaster: roasters, .coffeeShop: cafes], recorder: recorder)
        )
    }

    private func loaded(_ model: RoastersNearMeModel, where condition: (NearMeContent) -> Bool = { _ in true }) async -> NearMeContent? {
        for _ in 0..<400 {
            if case .loaded(let content) = model.phase, condition(content) { return content }
            try? await Task.sleep(for: .milliseconds(5))
        }
        return nil
    }

    func testCafesAreOffByDefaultAndNotSearched() async throws {
        let recorder = Recorder()
        let model = try model(recorder, roasters: [place(.roaster, "Roastery", 2_000)], cafes: [place(.coffeeShop, "Cafe", 300)])
        model.open()
        let content = await loaded(model)
        XCTAssertEqual(content?.within.map(\.name), ["Roastery"])
        XCTAssertFalse(model.includesCafes)
        XCTAssertEqual(recorder.count(.coffeeShop), 0, "no café search while the switch is off")
    }

    func testTheSwitchMixesCafesInNearestFirstAndTakesThemOutAgain() async throws {
        let recorder = Recorder()
        let model = try model(
            recorder,
            roasters: [place(.roaster, "Roastery", 2_000)],
            cafes: [place(.coffeeShop, "Far Cafe", 9_000), place(.coffeeShop, "Near Cafe", 300)]
        )
        model.open()
        _ = await loaded(model)
        model.setIncludesCafes(true)
        let on = await loaded(model) { $0.within.count == 3 }
        XCTAssertEqual(on?.within.map(\.name), ["Near Cafe", "Roastery", "Far Cafe"])
        let kinds = on?.within.compactMap { entry -> NearbyKind? in
            if case .apple(let place) = entry { return place.kind }
            return nil
        }
        XCTAssertEqual(kinds, [.coffeeShop, .roaster, .coffeeShop])
        let searched = recorder.count(.coffeeShop)
        XCTAssertGreaterThan(searched, 0)

        model.setIncludesCafes(false)
        let off = await loaded(model) { $0.within.count == 1 }
        XCTAssertEqual(off?.within.map(\.name), ["Roastery"])
        model.setIncludesCafes(true)
        _ = await loaded(model) { $0.within.count == 3 }
        XCTAssertEqual(recorder.count(.coffeeShop), searched, "a café search is made once per opening")
    }

    func testAPlaceThatIsBothAFoundRoasterAndACafeStaysOnce() async throws {
        let recorder = Recorder()
        let both = place(.roaster, "Both", 500)
        let model = try model(recorder, roasters: [both], cafes: [place(.coffeeShop, "Both", 500)])
        model.open()
        _ = await loaded(model)
        model.setIncludesCafes(true)
        try await Task.sleep(for: .milliseconds(100))
        let content = await loaded(model)
        XCTAssertEqual(content?.within.count, 1)
    }

    /// A café search that fails the first `failures` times and then answers (M14-T80). A nil `cafes` answer fails always.
    private final class FlakySearch: NearbyPlaceSearching, @unchecked Sendable {
        private let lock = NSLock()
        private var cafeCalls = 0
        private var radii: [Int] = []
        let roasters: [NearbyPlace]
        let cafes: [NearbyPlace]
        let failures: Int
        init(roasters: [NearbyPlace], cafes: [NearbyPlace], failures: Int) {
            self.roasters = roasters
            self.cafes = cafes
            self.failures = failures
        }
        var cafeSearchCount: Int { lock.lock(); defer { lock.unlock() }; return cafeCalls }
        var cafeRadii: [Int] { lock.lock(); defer { lock.unlock() }; return radii }
        func search(kind: NearbyKind, around: NearbyCoordinate, radiusMeters: Int) async throws -> [NearbyPlace] {
            guard kind == .coffeeShop else { return roasters }
            let fails = lock.withLock { () -> Bool in
                cafeCalls += 1
                radii.append(radiusMeters)
                return cafeCalls <= failures
            }
            if fails { throw NearbySearchError.failure(.throttled) }
            return cafes
        }
    }

    private func model(_ search: NearbyPlaceSearching) throws -> RoastersNearMeModel {
        let location = FakeNearbyLocation(authorization: .allowed)
        return RoastersNearMeModel(
            makeLocation: { location },
            session: try AccountStore.inMemory().catalogueSession,
            locale: Locale(identifier: "en_GB"),
            distance: .km50,
            readCountries: { throw Down() },
            readRoasters: { _, _ in throw Down() },
            search: search
        )
    }

    private func waitFor(_ condition: () -> Bool) async -> Bool {
        for _ in 0..<400 {
            if condition() { return true }
            try? await Task.sleep(for: .milliseconds(5))
        }
        return false
    }

    /// The bug of build 127 (M14-T80): a failed café search was swallowed and kept, so the switch never changed the list
    /// again. Now the failure is named under the switch, is not kept, and the next switch on searches again and lists them.
    func testAFailedCafeSearchIsShownAndTriedAgainOnTheNextSwitch() async throws {
        let search = FlakySearch(roasters: [place(.roaster, "Roastery", 2_000)], cafes: [place(.coffeeShop, "Cafe", 300)], failures: 1)
        let model = try model(search)
        model.open()
        _ = await loaded(model)
        XCTAssertNil(model.cafeNote)

        model.setIncludesCafes(true)
        let failedShown = await waitFor { model.cafeNote == .failed }
        XCTAssertTrue(failedShown, "the failure is shown under the switch")
        XCTAssertEqual(search.cafeSearchCount, 1)
        if case .loaded(let content) = model.phase {
            XCTAssertEqual(content.within.map(\.name), ["Roastery"], "the roasters stay listed")
        } else {
            XCTFail("the list stays loaded")
        }

        model.setIncludesCafes(false)
        XCTAssertNil(model.cafeNote, "switching off clears the line")
        model.setIncludesCafes(true)
        let on = await loaded(model) { $0.within.count == 2 }
        XCTAssertEqual(on?.within.map(\.name), ["Cafe", "Roastery"], "the second switch on lists the cafés")
        XCTAssertEqual(search.cafeSearchCount, 2, "the failed search was not kept")
        XCTAssertNil(model.cafeNote)
    }

    /// On, off, on: the answered search is kept, the cafés come back without a new search, and off takes them out.
    func testOnOffOnKeepsAnAnsweredSearch() async throws {
        let search = FlakySearch(roasters: [place(.roaster, "Roastery", 2_000)], cafes: [place(.coffeeShop, "Cafe", 300)], failures: 0)
        let model = try model(search)
        model.open()
        _ = await loaded(model)
        model.setIncludesCafes(true)
        let first = await loaded(model) { $0.within.count == 2 }
        XCTAssertNotNil(first)
        model.setIncludesCafes(false)
        let off = await loaded(model) { $0.within.count == 1 }
        XCTAssertEqual(off?.within.map(\.name), ["Roastery"])
        model.setIncludesCafes(true)
        let again = await loaded(model) { $0.within.count == 2 }
        XCTAssertEqual(again?.within.map(\.name), ["Cafe", "Roastery"])
        XCTAssertEqual(search.cafeSearchCount, 1, "one answered café search per opening")
        XCTAssertNil(model.cafeNote)
    }

    /// No café within the distance: the list is unchanged and the line says so.
    func testNoCafeFoundSaysSo() async throws {
        let search = FlakySearch(roasters: [place(.roaster, "Roastery", 2_000)], cafes: [place(.coffeeShop, "Far Cafe", 70_000)], failures: 0)
        let model = try model(search)
        model.open()
        _ = await loaded(model)
        model.setIncludesCafes(true)
        let noneShown = await waitFor { model.cafeNote == .noneFound }
        XCTAssertTrue(noneShown)
        if case .loaded(let content) = model.phase {
            XCTAssertEqual(content.within.map(\.name), ["Roastery"])
        }
        model.setIncludesCafes(false)
        XCTAssertNil(model.cafeNote)
    }

    /// One café search serves both distances, asked once for the larger; the 100 km list shows the café at 70 km.
    func testOneCafeSearchServesBothDistances() async throws {
        let search = FlakySearch(roasters: [place(.roaster, "Roastery", 2_000)], cafes: [place(.coffeeShop, "Far Cafe", 70_000)], failures: 0)
        let model = try model(search)
        model.open()
        _ = await loaded(model)
        model.setIncludesCafes(true)
        _ = await waitFor { model.cafeNote == .noneFound }
        model.select(distance: .km100)
        let wide = await loaded(model) { $0.within.count == 2 }
        XCTAssertEqual(wide?.within.map(\.name), ["Roastery", "Far Cafe"])
        XCTAssertNil(model.cafeNote)
        XCTAssertEqual(search.cafeSearchCount, 1)
        XCTAssertEqual(search.cafeRadii, [100_000])
    }

    /// Apple's points-of-interest request takes at most 2 km: the café search never asks for more (M14-T80).
    func testThePointsOfInterestRadiusIsKeptWithinAppleMaximum() {
        XCTAssertEqual(MapKitNearbySearch.pointsOfInterestRadius(50_000), 2_000)
        XCTAssertEqual(MapKitNearbySearch.pointsOfInterestRadius(100_000), 2_000)
        XCTAssertEqual(MapKitNearbySearch.pointsOfInterestRadius(1_000), 1_000)
        XCTAssertEqual(MapKitNearbySearch.pointsOfInterestRadius(0), 1)
    }

    /// The log names a failure by one word only.
    func testTheLogWordOfAFailure() {
        XCTAssertEqual(RoastersNearMeModel.outcomeWord(NearbySearchError.failure(.throttled)), "throttled")
        XCTAssertEqual(RoastersNearMeModel.outcomeWord(NearbySearchError.failure(.offline)), "offline")
        XCTAssertEqual(RoastersNearMeModel.outcomeWord(NearbySearchError.failure(.unavailable)), "unavailable")
        XCTAssertEqual(RoastersNearMeModel.outcomeWord(Down()), "other")
    }

    func testTheListRulesApplyToCafes() {
        let cafe = NearbyRoasterEntry.apple(place(.coffeeShop, "Zebra Cafe", 100))
        let roastery = NearbyRoasterEntry.apple(place(.roaster, "Alpha Roastery", 900))
        XCTAssertEqual(NearMeListOptions.arrange([roastery, cafe], sort: .distance, query: "").map(\.name), ["Zebra Cafe", "Alpha Roastery"])
        XCTAssertEqual(NearMeListOptions.arrange([cafe, roastery], sort: .name, query: "").map(\.name), ["Alpha Roastery", "Zebra Cafe"])
        XCTAssertEqual(NearMeListOptions.arrange([cafe, roastery], sort: .name, query: "zebra").map(\.name), ["Zebra Cafe"])
    }

    func testAddingNothingChangesNothing() {
        let content = NearMeContent(within: [.apple(place(.roaster, "R", 1))], unrecognised: [], isIncomplete: false)
        XCTAssertEqual(content.adding([]), content)
    }
}
