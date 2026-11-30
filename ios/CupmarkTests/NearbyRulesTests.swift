import XCTest
@testable import Cupmark

/// The pure rules of the nearby strips (M2-T73b): distance, order, limits, the text of a distance, the state of
/// the section, and the radius ids.
final class NearbyRulesTests: XCTestCase {
    private func place(_ name: String, _ distance: Double, id: String? = nil, kind: NearbyKind = .coffeeShop) -> NearbyPlace {
        NearbyPlace(
            id: id ?? name, kind: kind, name: name, address: "", coordinate: NearbyCoordinate(latitude: 0, longitude: 0), distanceMeters: distance
        )
    }

    func testTheDistanceBetweenTwoPositions() {
        let berlin = NearbyCoordinate(latitude: 52.52, longitude: 13.405)
        XCTAssertEqual(NearbyRules.distance(from: berlin, to: berlin), 0, accuracy: 0.001)
        // One degree of latitude is about 111.2 km.
        let north = NearbyCoordinate(latitude: 53.52, longitude: 13.405)
        XCTAssertEqual(NearbyRules.distance(from: berlin, to: north), 111_195, accuracy: 200)
    }

    func testPlacesAreSortedByDistanceAndLimitedToTheRadius() {
        let result = NearbyRules.arranged([place("C", 900), place("A", 100), place("far", 1500), place("B", 400)], radiusMeters: 1000)
        XCTAssertEqual(result.map(\.name), ["A", "B", "C"])
    }

    func testAPlaceExactlyAtTheRadiusStaysAndTiesAreStable() {
        let result = NearbyRules.arranged([place("b", 500, id: "2"), place("a", 500, id: "1"), place("edge", 1000)], radiusMeters: 1000)
        XCTAssertEqual(result.map(\.name), ["a", "b", "edge"])
    }

    func testAtMostTheLimitAndNoNamelessPlace() {
        let many = (0..<40).map { place("P\($0)", Double($0)) } + [place("  ", 0.5)]
        let result = NearbyRules.arranged(many, radiusMeters: 1000)
        XCTAssertEqual(result.count, NearbyRules.maximumPlaces)
        XCTAssertFalse(result.contains { $0.name.trimmingCharacters(in: .whitespaces).isEmpty })
        XCTAssertEqual(NearbyRules.arranged(many, radiusMeters: 1000, limit: 3).count, 3)
        XCTAssertEqual(NearbyRules.arranged(many, radiusMeters: 1000, limit: 0).count, 0)
    }

    func testADuplicatePlaceIsListedOnce() {
        let result = NearbyRules.arranged([place("A", 100, id: "same"), place("A", 100, id: "same"), place("B", 200)], radiusMeters: 1000)
        XCTAssertEqual(result.map(\.name), ["A", "B"])
    }

    func testTheRoundingNeverShowsAThousandMetres() {
        let nbsp = "\u{00A0}"
        XCTAssertEqual(NearbyRules.distanceText(meters: 999, locale: Locale(identifier: "de_DE")), "1,0\(nbsp)km")
        XCTAssertEqual(NearbyRules.distanceText(meters: 994, locale: Locale(identifier: "de_DE")), "990\(nbsp)m")
        XCTAssertEqual(NearbyRules.distanceText(meters: 161, locale: Locale(identifier: "en_US")), "0.1\(nbsp)mi", "529 ft is a tenth of a mile, not 530 ft")
    }

    func testDistanceTextInMetricAndImperial() {
        let nbsp = "\u{00A0}"
        let german = Locale(identifier: "de_DE")
        let american = Locale(identifier: "en_US")
        XCTAssertEqual(NearbyRules.distanceText(meters: 347, locale: german), "350\(nbsp)m")
        XCTAssertEqual(NearbyRules.distanceText(meters: 1234, locale: german), "1,2\(nbsp)km")
        XCTAssertEqual(NearbyRules.distanceText(meters: 12_400, locale: german), "12\(nbsp)km")
        XCTAssertEqual(NearbyRules.distanceText(meters: 1234, locale: Locale(identifier: "en_GB")), "0.8\(nbsp)mi")
        XCTAssertEqual(NearbyRules.distanceText(meters: 100, locale: american), "330\(nbsp)ft")
        XCTAssertEqual(NearbyRules.distanceText(meters: 1000, locale: american), "0.6\(nbsp)mi")
        XCTAssertEqual(NearbyRules.distanceText(meters: -5, locale: german), "0\(nbsp)m")
    }

    func testTheAccessibilityLabelHasNameAddressAndDistance() {
        var tile = place("Fixture Cafe", 150)
        tile = NearbyPlace(id: tile.id, kind: .coffeeShop, name: "Fixture Cafe", address: "Street 1", coordinate: tile.coordinate, distanceMeters: 150)
        XCTAssertEqual(NearbyRules.accessibilityLabel(tile, locale: Locale(identifier: "de_DE")), "Fixture Cafe, Street 1, 150\u{00A0}m")
    }

    func testTheSectionStates() {
        XCTAssertEqual(NearbySectionState.make(isShown: false, authorization: .allowed), .hidden)
        XCTAssertEqual(NearbySectionState.make(isShown: false, authorization: .denied), .hidden)
        XCTAssertEqual(NearbySectionState.make(isShown: true, authorization: .allowed), .strips)
        XCTAssertEqual(NearbySectionState.make(isShown: true, authorization: .denied), .needsPermission(.denied))
        XCTAssertEqual(NearbySectionState.make(isShown: true, authorization: .notDetermined), .needsPermission(.notDetermined))
    }

    func testThePromptIsDueOnlyOnceAndOnlyWhenSwitchedOnAndUndetermined() {
        XCTAssertTrue(NearbySectionState.shouldAsk(isShown: true, authorization: .notDetermined, alreadyAsked: false))
        XCTAssertFalse(NearbySectionState.shouldAsk(isShown: true, authorization: .notDetermined, alreadyAsked: true))
        XCTAssertFalse(NearbySectionState.shouldAsk(isShown: false, authorization: .notDetermined, alreadyAsked: false))
        XCTAssertFalse(NearbySectionState.shouldAsk(isShown: true, authorization: .denied, alreadyAsked: false))
        XCTAssertFalse(NearbySectionState.shouldAsk(isShown: true, authorization: .allowed, alreadyAsked: false))
    }

    func testAStripFromAResult() {
        XCTAssertEqual(NearbyStripContent.make(.success([]), radiusMeters: 1000), .empty)
        XCTAssertEqual(NearbyStripContent.make(.success([place("far", 5000)]), radiusMeters: 1000), .empty)
        XCTAssertEqual(NearbyStripContent.make(.success([place("near", 10)]), radiusMeters: 1000), .places([place("near", 10)]))
        XCTAssertEqual(NearbyStripContent.make(.failure(.failure(.offline)), radiusMeters: 1000), .failed(.offline))
        XCTAssertEqual(NearbyStripContent.make(.failure(.failure(.throttled)), radiusMeters: 1000), .failed(.throttled))
    }

    func testTheSearchPhraseIsInTheCatalogueInBothLanguages() throws {
        var phrases: [String] = []
        for language in VocabularyLanguage.allCases {
            let path = try XCTUnwrap(Bundle(for: AppBundleToken.self).path(forResource: language.rawValue, ofType: "lproj"))
            let bundle = try XCTUnwrap(Bundle(path: path))
            let phrase = L10n.nearbyRoasterPhrase(bundle: bundle)
            XCTAssertFalse(phrase.isEmpty, language.rawValue)
            phrases.append(phrase)
        }
        XCTAssertEqual(Set(phrases).count, phrases.count, "a language is not translated")
    }
}

/// The two radius pickers' storage (M2-T73b): vocabulary ids, defaults from `is_default`, device only.
@MainActor
final class NearbySettingsTests: XCTestCase {
    private let suiteName = "cupmark-tests-nearby"

    override func setUp() {
        super.setUp()
        UserDefaults.standard.removePersistentDomain(forName: suiteName)
    }

    override func tearDown() {
        UserDefaults.standard.removePersistentDomain(forName: suiteName)
        super.tearDown()
    }

    private func settings() -> NearbySettings {
        guard let defaults = UserDefaults(suiteName: suiteName) else {
            preconditionFailure("The test suite of UserDefaults could not be made.")
        }
        return NearbySettings(defaults: defaults)
    }

    func testTheDefaultsAreTheEntriesMarkedDefault() {
        let fresh = settings()
        XCTAssertEqual(fresh.roasterRadius, .km50)
        XCTAssertEqual(fresh.coffeeShopRadius, .m1000)
        XCTAssertEqual(fresh.roasterRadius.meters, 50_000)
        XCTAssertEqual(fresh.coffeeShopRadius.meters, 1000)
        XCTAssertTrue(fresh.isShown)
        XCTAssertFalse(fresh.hasAskedForLocation)
        XCTAssertEqual(Vocabulary.RoasterRadius.allCases.filter(\.isDefault).count, 1)
        XCTAssertEqual(Vocabulary.CoffeeShopRadius.allCases.filter(\.isDefault).count, 1)
    }

    func testEveryRadiusIdIsKeptAndReadBack() {
        let store = settings()
        for radius in Vocabulary.RoasterRadius.allCases {
            store.roasterRadius = radius
            XCTAssertEqual(settings().roasterRadius, radius)
        }
        for radius in Vocabulary.CoffeeShopRadius.allCases {
            store.coffeeShopRadius = radius
            XCTAssertEqual(settings().coffeeShopRadius, radius)
        }
    }

    func testAnUnknownKeptIdGivesTheDefault() throws {
        let defaults = try XCTUnwrap(UserDefaults(suiteName: suiteName))
        defaults.set("km_7", forKey: NearbySettings.roasterKey)
        defaults.set("", forKey: NearbySettings.coffeeShopKey)
        XCTAssertEqual(NearbySettings(defaults: defaults).roasterRadius, .km50)
        XCTAssertEqual(NearbySettings(defaults: defaults).coffeeShopRadius, .m1000)
    }

    func testWhatIsKeptIsTheVocabularyIdAndTheSwitch() throws {
        let store = settings()
        store.roasterRadius = .km25
        store.isShown = false
        let defaults = try XCTUnwrap(UserDefaults(suiteName: suiteName))
        XCTAssertEqual(defaults.string(forKey: NearbySettings.roasterKey), "km_25")
        XCTAssertFalse(settings().isShown)
    }

    func testTheModelWritesThroughAndReadsWhatIsKept() {
        let model = NearbySettingsModel(settings: settings())
        model.selectRoasterRadius(.km100)
        model.selectCoffeeShopRadius(.m250)
        model.setShown(false)
        XCTAssertEqual(model.roasterRadius, .km100)
        let again = NearbySettingsModel(settings: settings())
        XCTAssertEqual(again.roasterRadius, .km100)
        XCTAssertEqual(again.coffeeShopRadius, .m250)
        XCTAssertFalse(again.isShown)
    }
}
