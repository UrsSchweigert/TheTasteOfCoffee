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
