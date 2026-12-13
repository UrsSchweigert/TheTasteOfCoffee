import MapKit
import XCTest
@testable import Cupmark

/// The roaster search of "Roasters near you" (M14-T70): the phrases in both languages, the merge of the searches,
/// the places' websites (M14-T71). No network: the merge is pure, and the phrases are read from the app's catalogue.
final class NearbyRoasterSearchTests: XCTestCase {
    private func place(_ id: String, _ name: String = "Place", distance: Double = 100, website: URL? = nil) -> NearbyPlace {
        NearbyPlace(
            id: id, kind: .roaster, name: name, address: "", city: "", coordinate: NearbyCoordinate(latitude: 0, longitude: 0),
            distanceMeters: distance, website: website
        )
    }

    // MARK: Phrases (M14-T70)

    func testTheRoasterPhrasesAreInBothLanguagesWhateverTheAppLanguage() {
        let phrases = NearbyRoasterPhrases.all(bundle: Bundle(for: AppBundleToken.self))
        XCTAssertTrue(phrases.contains("coffee roaster"), "\(phrases)")
        XCTAssertTrue(phrases.contains("roastery"), "\(phrases)")
        XCTAssertTrue(phrases.contains("Kaffeerösterei"), "\(phrases)")
        XCTAssertTrue(phrases.contains("Rösterei"), "\(phrases)")
        XCTAssertEqual(Set(phrases).count, phrases.count, "each phrase once")
    }

    func testNoCatalogueKeyIsEverSentAsAPhrase() {
        // A key a language does not have comes back as the key itself; that must never reach Apple.
        let phrases = NearbyRoasterPhrases.all(bundle: Bundle(for: AppBundleToken.self))
        XCTAssertFalse(phrases.contains { $0.hasPrefix("nearby.") }, "\(phrases)")
        XCTAssertFalse(phrases.contains(""), "\(phrases)")
    }

    // MARK: Merge (M14-T70)

    func testTheMergeKeepsOnePlacePerIdInOrder() throws {
        let first = place("a", "A")
        let second = place("b", "B")
        let merged = try MapKitNearbySearch.merged([
            .success([first]),
            .success([first, second]),
        ]).get()
        XCTAssertEqual(merged.map(\.id), ["a", "b"])
    }

    func testTheMergeFailsOnlyWhenEverySearchFailedAndThenWithTheFirstFailure() {
        XCTAssertEqual(
            MapKitNearbySearch.merged([.failure(.failure(.offline)), .failure(.failure(.throttled))]),
            .failure(.failure(.offline))
        )
    }

    func testAPartlyFailedSearchKeepsWhatTheOthersFound() throws {
        let found = place("a", "A")
        let merged = try MapKitNearbySearch.merged([.failure(.failure(.unavailable)), .success([found])]).get()
        XCTAssertEqual(merged, [found])
    }

    func testAnEmptyAnswerIsNotAFailure() throws {
        XCTAssertEqual(try MapKitNearbySearch.merged([.success([]), .success([])]).get(), [])
    }

    func testOfflineAndThrottlingAreMappedAsBefore() {
        XCTAssertEqual(MapKitNearbySearch.mapped(URLError(.notConnectedToInternet)), .failure(.offline))
        XCTAssertEqual(MapKitNearbySearch.mapped(MKError(.loadingThrottled)), .failure(.throttled))
        XCTAssertNil(MapKitNearbySearch.mapped(MKError(.placemarkNotFound)), "nothing found is an empty list, not a failure")
    }

    // MARK: Websites (M14-T71)

    func testOnlyAnHttpsWebsiteWithAHostIsShown() {
        XCTAssertEqual(NearbyRules.httpsWebsite(URL(string: "https://roastery.example/shop")), URL(string: "https://roastery.example/shop"))
        XCTAssertNil(NearbyRules.httpsWebsite(URL(string: "http://roastery.example")), "http is not followed")
        XCTAssertNil(NearbyRules.httpsWebsite(URL(string: "javascript:alert(1)")))
        XCTAssertNil(NearbyRules.httpsWebsite(URL(string: "https://user:secret@roastery.example")), "no user or password")
        XCTAssertNil(NearbyRules.httpsWebsite(URL(string: "https:///path")), "no host")
        XCTAssertNil(NearbyRules.httpsWebsite(nil))
    }

    func testTheWebsiteShowsItsHostWithoutAWWW() {
        XCTAssertEqual(NearbyRules.websiteHost(URL(string: "https://www.roastery.example/shop")), "roastery.example")
        XCTAssertEqual(NearbyRules.websiteHost(URL(string: "https://roastery.example")), "roastery.example")
        XCTAssertNil(NearbyRules.websiteHost(nil))
    }

    func testAnAppleItemKeepsItsHTTPSWebsiteOnly() {
        let secure = MKMapItem(placemark: MKPlacemark(coordinate: CLLocationCoordinate2D(latitude: 52.5, longitude: 13.4)))
        secure.name = "Secure"
        secure.url = URL(string: "https://roastery.example")
        let plain = MKMapItem(placemark: MKPlacemark(coordinate: CLLocationCoordinate2D(latitude: 52.5, longitude: 13.4)))
        plain.name = "Plain"
        plain.url = URL(string: "http://roastery.example")
        let places = MapKitNearbySearch.places([secure, plain], kind: .roaster, around: NearbyCoordinate(latitude: 52.5, longitude: 13.4))
        XCTAssertEqual(places.map(\.website), [URL(string: "https://roastery.example"), nil])
    }
}
