import XCTest
@testable import Cupmark

/// The sort and the typed filter of "Roasters near you" (M14-T72, ADR 0097). Pure: the filter is never stored or sent,
/// and these tests check only what it keeps and in which order.
final class NearMeListOptionsTests: XCTestCase {
    private func apple(_ name: String, city: String = "", distance: Double) -> NearbyRoasterEntry {
        .apple(NearbyPlace(
            id: "\(name)-\(distance)", kind: .roaster, name: name, address: "", city: city,
            coordinate: NearbyCoordinate(latitude: 0, longitude: 0), distanceMeters: distance
        ))
    }

    private func row(_ id: String, _ name: String, city: String?) -> NearMeRow {
        NearMeRow(
            roaster: API.RoasterSummary(roasterId: id, name: name, city: city, coffeedbUrl: "https://coffeedb.pro/roasters/\(id)"),
            country: RoasterCountryRow(countryID: "1", name: "DE", countryCode: "DE"),
            city: city,
            distanceMeters: nil
        )
    }

    // MARK: Filter

    func testTheFilterIsClippedToFortyCharacters() {
        let long = String(repeating: "x", count: 60)
        XCTAssertEqual(NearMeListOptions.clipped(long).count, 40)
        XCTAssertEqual(NearMeListOptions.clipped("Berlin"), "Berlin")
        XCTAssertEqual(NearMeListOptions.clipped(""), "")
    }

    func testAnEmptyFilterKeepsEveryRow() {
        let entries = [apple("Alpha", distance: 1), apple("Beta", distance: 2)]
        XCTAssertEqual(NearMeListOptions.arrange(entries, sort: .distance, query: "").count, 2)
        XCTAssertEqual(NearMeListOptions.arrange(entries, sort: .distance, query: "   ").count, 2, "a blank filter is no filter")
    }

    func testTheFilterMatchesNameAndTownWithCaseAndDiacriticsFolded() {
        let roastery = apple("Kaffee Rösterei Nord", city: "Hamburg", distance: 10)
        XCTAssertTrue(NearMeListOptions.matches(roastery, query: "ROSTEREI"))
        XCTAssertTrue(NearMeListOptions.matches(roastery, query: "rösterei"))
        XCTAssertTrue(NearMeListOptions.matches(roastery, query: "hamb"), "the town counts")
        XCTAssertFalse(NearMeListOptions.matches(roastery, query: "berlin"))
        XCTAssertTrue(NearMeListOptions.matches(roastery, query: "  nord  "), "white space around the filter is ignored")
    }

    func testTheFilterKeepsOnlyTheRowsOnTheScreen() {
        let entries = [apple("Alpha Roasters", distance: 5), apple("Beta Coffee", distance: 1), apple("Gamma Roasters", distance: 9)]
        let kept = NearMeListOptions.arrange(entries, sort: .distance, query: "roasters")
        XCTAssertEqual(kept.map(\.name), ["Alpha Roasters", "Gamma Roasters"])
    }

    func testTheCoffeeDBRowsWithoutADistanceAreFilteredToo() {
        let rows = [row("R1", "Alpha Roastery", city: "Ulm"), row("R2", "Beta Roastery", city: nil)]
        XCTAssertEqual(NearMeListOptions.filter(rows, query: "ulm").map(\.id), ["R1"])
        XCTAssertEqual(NearMeListOptions.filter(rows, query: "").count, 2)
    }

    // MARK: Sort

    func testTheDefaultOrderIsNearestFirst() {
        let entries = [apple("Charlie", distance: 300), apple("Alpha", distance: 100), apple("Bravo", distance: 200)]
        XCTAssertEqual(NearMeListOptions.arrange(entries, sort: .distance, query: "").map(\.name), ["Alpha", "Bravo", "Charlie"])
    }

    func testSortByNameIsAToZFoldedAndIgnoresDistance() {
        let entries = [apple("charlie", distance: 100), apple("Älpha", distance: 900), apple("Bravo", distance: 200)]
        XCTAssertEqual(NearMeListOptions.arrange(entries, sort: .name, query: "").map(\.name), ["Älpha", "Bravo", "charlie"])
    }

    func testTheSortKeepsTheFilter() {
        let entries = [apple("Charlie Roasters", distance: 100), apple("Alpha Roasters", distance: 900), apple("Bravo Coffee", distance: 200)]
        XCTAssertEqual(NearMeListOptions.arrange(entries, sort: .name, query: "roasters").map(\.name), ["Alpha Roasters", "Charlie Roasters"])
    }

    func testTheSortOptionsAreTheTwoChoices() {
        XCTAssertEqual(NearMeSort.allCases, [.distance, .name])
    }
}
