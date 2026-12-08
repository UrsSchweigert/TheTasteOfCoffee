import XCTest
@testable import Cupmark

/// The pure rules of the nearby strips (M2-T73b): distance, order, limits, the text of a distance, the state of
/// the section, and the radius ids.
final class NearbyRulesTests: XCTestCase {
    private func place(_ name: String, _ distance: Double, id: String? = nil, kind: NearbyKind = .coffeeShop) -> NearbyPlace {
        NearbyPlace(
            id: id ?? name, kind: kind, name: name, address: "", city: "", coordinate: NearbyCoordinate(latitude: 0, longitude: 0), distanceMeters: distance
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
        tile = NearbyPlace(id: tile.id, kind: .coffeeShop, name: "Fixture Cafe", address: "Street 1", city: "Berlin", coordinate: tile.coordinate, distanceMeters: 150)
        XCTAssertEqual(NearbyRules.accessibilityLabel(tile, locale: Locale(identifier: "de_DE")), "Fixture Cafe, Berlin, Street 1, 150\u{00A0}m")
        // The tile shows name and city only, but VoiceOver keeps the distance; an empty city or address is left out.
        let bare = NearbyPlace(id: "x", kind: .roaster, name: "Bare", address: "", city: "", coordinate: tile.coordinate, distanceMeters: 150)
        XCTAssertEqual(NearbyRules.accessibilityLabel(bare, locale: Locale(identifier: "de_DE")), "Bare, 150\u{00A0}m")
    }

    // MARK: Background of a tile (M2-T89)

    /// Expected values computed by an independent implementation (Python: NFD without combining marks, lower case, split and
    /// join on white space, FNV-1a 64 with offset 14695981039346656037 and prime 1099511628211, modulo 50).
    func testTheBackgroundIndexIsTheFnvHashOfTheNormalisedNameModuloFifty() {
        let expected: [(String, Int)] = [
            ("Café Müller", 43),
            ("The Barn", 15),
            ("Bonanza Coffee Roasters", 13),
            ("Five Elephant", 2),
            ("Röststätte Berlin", 42),
            ("Mokka", 30),
            ("a", 46),
            ("Fixture Roastery A", 22),
            ("Fixture Cafe A", 30),
        ]
        for (name, index) in expected {
            XCTAssertEqual(NearbyRules.backgroundIndex(forName: name), index, name)
        }
        // FNV-1a 64 of "a" is the published value 0xaf63dc4c8601ec8c, and of nothing the offset basis.
        XCTAssertEqual(NearbyRules.fnv1a64("a"), 0xaf63_dc4c_8601_ec8c)
        XCTAssertEqual(NearbyRules.fnv1a64(""), 14_695_981_039_346_656_037)
    }

    func testCaseDiacriticsAndWhiteSpaceDoNotChangeTheBackground() {
        let variants = ["Café Müller", "cafe muller", "CAFÉ   MÜLLER ", "\tcafé\nmüller", "Cafe\u{0301} Mu\u{0308}ller", "  CAFE MULLER"]
        for name in variants {
            XCTAssertEqual(NearbyRules.normalizedName(name), "cafe muller", name)
            XCTAssertEqual(NearbyRules.backgroundIndex(forName: name), 43, name)
        }
        XCTAssertNotEqual(NearbyRules.backgroundIndex(forName: "Cafe Muller 2"), 43, "another name, another photo (here)")
    }

    func testAnEmptyNameHasABackgroundAndDoesNotCrash() {
        XCTAssertEqual(NearbyRules.normalizedName("   \n"), "")
        XCTAssertEqual(NearbyRules.backgroundIndex(forName: ""), 37)
        XCTAssertEqual(NearbyRules.backgroundIndex(forName: "   "), 37)
    }

    func testTheBackgroundIndexIsAlwaysInRange() {
        var generator = SystemRandomNumberGenerator()
        let alphabet = Array("abcdefghijklmnopqrstuvwxyzäöüéèñ ÄÖÜÉ0123456789-'&")
        for _ in 0..<2000 {
            let length = Int.random(in: 0...40, using: &generator)
            let name = String((0..<length).map { _ in alphabet[Int.random(in: 0..<alphabet.count, using: &generator)] })
            let index = NearbyRules.backgroundIndex(forName: name)
            XCTAssertTrue((0..<50).contains(index), "\(name) gave \(index)")
            XCTAssertEqual(index, NearbyRules.backgroundIndex(forName: name), "the same name, the same photo")
        }
        XCTAssertEqual(NearbyRules.backgroundCount, Theme.Art.nearbyRoastCount)
    }

    func testTheImageNamesAreNearbyRoast01To50() {
        XCTAssertEqual(Theme.Art.nearbyRoast(0), "NearbyRoast01")
        XCTAssertEqual(Theme.Art.nearbyRoast(9), "NearbyRoast10")
        XCTAssertEqual(Theme.Art.nearbyRoast(49), "NearbyRoast50")
        XCTAssertEqual(Theme.Art.nearbyRoast(50), "NearbyRoast01", "brought into range")
        XCTAssertEqual(Theme.Art.nearbyRoast(-1), "NearbyRoast50", "brought into range")
        XCTAssertEqual(Set((0..<50).map(Theme.Art.nearbyRoast)).count, 50)
    }

    // MARK: Duplicate names (M2-T89)

    func testTheSameNameInAnotherCaseIsListedOnceAndTheCloserOneStays() {
        let result = NearbyRules.arranged([place("Café Müller", 400), place("CAFE MULLER", 200, id: "b"), place("Other", 300)], radiusMeters: 1000)
        XCTAssertEqual(result.map(\.name), ["CAFE MULLER", "Other"])
    }

    func testThreeDuplicatesLeaveTheClosest() {
        let result = NearbyRules.arranged(
            [place("Twin", 300, id: "1"), place("twin ", 100, id: "2"), place("TWIN", 200, id: "3"), place("Solo", 150)],
            radiusMeters: 1000
        )
        XCTAssertEqual(result.map(\.id), ["2", "Solo"])
    }

    func testDistinctNamesAreUntouchedAndTheOrderByDistanceIsKept() {
        let result = NearbyRules.arranged([place("C", 30), place("A", 10), place("B", 20), place("a b", 40), place("ab", 50)], radiusMeters: 1000)
        XCTAssertEqual(result.map(\.name), ["A", "B", "C", "a b", "ab"])
    }

    func testTheLimitIsAppliedAfterTheDuplicatesAreRemoved() {
        // 40 places, every name twice (a farther copy in upper case): 20 names are left, so a limit of 25 is not reached.
        let places = (0..<20).flatMap { [place("Name \($0)", Double($0 * 2), id: "n\($0)"), place("NAME \($0)", Double($0 * 2 + 1), id: "u\($0)")] }
        XCTAssertEqual(NearbyRules.arranged(places, radiusMeters: 1000).count, 20)
        XCTAssertEqual(NearbyRules.arranged(places, radiusMeters: 1000, limit: 5).map(\.name), ["Name 0", "Name 1", "Name 2", "Name 3", "Name 4"])
        // 30 names, each twice: exactly the limit of 25 distinct names.
        let more = (0..<30).flatMap { [place("N\($0)", Double($0 * 2), id: "n\($0)"), place("n\($0)", Double($0 * 2 + 1), id: "u\($0)")] }
        let limited = NearbyRules.arranged(more, radiusMeters: 1000)
        XCTAssertEqual(limited.count, NearbyRules.maximumPlaces)
        XCTAssertEqual(Set(limited.map { NearbyRules.normalizedName($0.name) }).count, NearbyRules.maximumPlaces)
    }

    func testAPlaceInBothStripsStaysWhereItIsCloserAndARoasterWinsATie() {
        let roasters = [
            place("Twin", 500, id: "r1", kind: .roaster),
            place("Tie", 600, id: "r2", kind: .roaster),
            place("Rost Only", 700, id: "r3", kind: .roaster),
        ]
        let shops = [
            place("TWIN", 300, id: "s1"),
            place("tie", 600, id: "s2"),
            place("Cafe Only", 100, id: "s3"),
        ]
        let strips = NearbyRules.arrangedStrips(roasters: roasters, roasterRadiusMeters: 1000, coffeeShops: shops, coffeeShopRadiusMeters: 1000)
        XCTAssertEqual(strips.roasters.map(\.id), ["r2", "r3"], "the tie stays with the roaster, the twin goes to the closer coffee shop")
        XCTAssertEqual(strips.coffeeShops.map(\.id), ["s3", "s1"])
        // The other way round: the roaster is closer.
        let swapped = NearbyRules.arrangedStrips(
            roasters: [place("Twin", 100, id: "r1", kind: .roaster)], roasterRadiusMeters: 1000,
            coffeeShops: [place("twin", 200, id: "s1")], coffeeShopRadiusMeters: 1000
        )
        XCTAssertEqual(swapped.roasters.map(\.id), ["r1"])
        XCTAssertEqual(swapped.coffeeShops, [])
    }

    func testTheLimitOfEachStripIsAppliedAfterTheDuplicatesAcrossStripsAreRemoved() {
        let roasters = (0..<30).map { place("Name \($0)", Double($0), id: "r\($0)", kind: .roaster) }
        // The 10 nearest coffee shops share a name with a closer roaster: they go, and 25 others fill the strip.
        let shops = (0..<10).map { place("name \($0)", Double($0) + 0.5, id: "s\($0)") } + (0..<30).map { place("Cafe \($0)", 100 + Double($0), id: "c\($0)") }
        let strips = NearbyRules.arrangedStrips(roasters: roasters, roasterRadiusMeters: 1000, coffeeShops: shops, coffeeShopRadiusMeters: 1000)
        XCTAssertEqual(strips.roasters.count, 25)
        XCTAssertEqual(strips.coffeeShops.count, 25)
        XCTAssertEqual(strips.coffeeShops.first?.id, "c0")
    }

    func testTheTwoStripsFromTwoResultsAndAFailureTakesNoPart() {
        let roasters: Result<[NearbyPlace], NearbySearchError> = .success([place("Both", 100, id: "r", kind: .roaster)])
        let shops: Result<[NearbyPlace], NearbySearchError> = .success([place("both", 200, id: "s")])
        let pair = NearbyStripContent.makePair(roasters: roasters, roasterRadiusMeters: 1000, coffeeShops: shops, coffeeShopRadiusMeters: 1000)
        XCTAssertEqual(pair.roasters, .places([place("Both", 100, id: "r", kind: .roaster)]))
        XCTAssertEqual(pair.coffeeShops, .empty, "only the duplicate was found, so the strip is empty and not shown")
        let failed: Result<[NearbyPlace], NearbySearchError> = .failure(.failure(.offline))
        let mixed = NearbyStripContent.makePair(roasters: failed, roasterRadiusMeters: 1000, coffeeShops: shops, coffeeShopRadiusMeters: 1000)
        XCTAssertEqual(mixed.roasters, .failed(.offline))
        XCTAssertEqual(mixed.coffeeShops, .places([place("both", 200, id: "s")]))
    }

    func testOnlyAnEmptyStripIsHidden() {
        XCTAssertFalse(NearbyStripContent.empty.isShown)
        XCTAssertTrue(NearbyStripContent.searching.isShown)
        XCTAssertTrue(NearbyStripContent.failed(.offline).isShown, "an error keeps its card and the retry button")
        XCTAssertTrue(NearbyStripContent.places([place("A", 1)]).isShown)
    }

    func testTheSectionStates() {
        XCTAssertEqual(NearbySectionState.make(isShown: false, authorization: .allowed), .hidden)
        XCTAssertEqual(NearbySectionState.make(isShown: false, authorization: .denied), .hidden)
        XCTAssertEqual(NearbySectionState.make(isShown: true, authorization: .allowed), .strips)
        XCTAssertEqual(NearbySectionState.make(isShown: true, authorization: .denied), .needsPermission(.denied))
        XCTAssertEqual(NearbySectionState.make(isShown: true, authorization: .notDetermined), .needsPermission(.notDetermined))
    }

    func testThePromptIsDueOnlyOnceAndOnlyWhenSwitchedOnAndUndetermined() {
        // M14-T8: false until the tap, in every state.
        for isShown in [true, false] {
            for authorization in [NearbyAuthorization.notDetermined, .denied, .allowed] {
                XCTAssertFalse(
                    NearbySectionState.shouldAsk(isShown: isShown, authorization: authorization, tapped: false),
                    "asked without a tap: shown \(isShown), \(authorization)"
                )
            }
        }
        // After the tap: only while the section is on and the status is still undetermined.
        XCTAssertTrue(NearbySectionState.shouldAsk(isShown: true, authorization: .notDetermined, tapped: true))
        XCTAssertFalse(NearbySectionState.shouldAsk(isShown: false, authorization: .notDetermined, tapped: true))
        XCTAssertFalse(NearbySectionState.shouldAsk(isShown: true, authorization: .denied, tapped: true))
        XCTAssertFalse(NearbySectionState.shouldAsk(isShown: true, authorization: .allowed, tapped: true))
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
