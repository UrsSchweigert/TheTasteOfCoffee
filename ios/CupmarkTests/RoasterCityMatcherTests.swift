import XCTest
@testable import Cupmark

/// The city table parser, the roaster-city matcher and the 100 km rules (M7-T87, ADR 0070 points 3 and 6).
/// The fixture is a small table in the format of `contracts/reference/cities.v1.tsv`.
final class RoasterCityMatcherTests: XCTestCase {
    private let fixture = """
    # Comment line
    name\tascii_name\tlat\tlon\tpopulation\talternate_names
    =DE
    Munich\t\t48.14\t11.58\t1505005\tMünchen|Muenchen|Munchen
    Nuremberg\t\t49.45\t11.08\t515543\tNürnberg|Nuernberg|Nurnberg
    Berlin\t\t52.52\t13.41\t3426354\tBerlino|Kreuzberg
    Kreuzberg\t\t50.00\t10.00\t800
    Frankfurt am Main\t\t50.12\t8.68\t650000\tFrankfurt|Francfort
    Frankfurt (Oder)\t\t52.35\t14.55\t57107
    Köln\tKoeln\t50.93\t6.95\t1024621\tCologne
    Straße\tStrasse\t51.00\t9.00\t500
    =AT
    Wien\t\t48.21\t16.37\t1691468\tVienna
    Salzburg\t\t47.80\t13.04\t150000
    Sankt Pölten\tSankt Polten\t48.20\t15.62\t52000
    =CH
    St. Gallen\tSt. Gallen\t47.42\t9.37\t75000\tSankt Gallen
    Munich\t\t47.00\t8.00\t300
    =FR
    Paris\t\t48.85\t2.35\t2138551
    Saint-Denis\t\t48.94\t2.36\t110000
    broken row
    """

    private func table() throws -> CityTable {
        try CityTable.parse(fixture)
    }

    private func matcher(_ country: String) throws -> RoasterCityMatcher {
        RoasterCityMatcher(places: try table().places(inCountry: country))
    }

    // MARK: - Parsing

    func testParsesCountrySectionsAndColumns() throws {
        let table = try table()
        XCTAssertEqual(table.countries, ["AT", "CH", "DE", "FR"])
        XCTAssertEqual(table.places(inCountry: "DE").count, 8)
        let munich = try XCTUnwrap(table.places(inCountry: "DE").first)
        XCTAssertEqual(munich.name, "Munich")
        XCTAssertEqual(munich.asciiName, "Munich", "an empty ascii column means the name")
        XCTAssertEqual(munich.population, 1_505_005)
        XCTAssertEqual(munich.alternateNames, ["München", "Muenchen", "Munchen"])
        let koeln = try XCTUnwrap(table.places(inCountry: "DE").first { $0.name == "Köln" })
        XCTAssertEqual(koeln.asciiName, "Koeln")
        let kreuzberg = try XCTUnwrap(table.places(inCountry: "DE").first { $0.name == "Kreuzberg" })
        XCTAssertEqual(kreuzberg.alternateNames, [])
    }

    func testAFileWithoutPlacesThrows() {
        XCTAssertThrowsError(try CityTable.parse("# only a comment\nname\tascii\n"))
    }

    func testTheBundledTableParsesAndHoldsMunichAndVienna() throws {
        let table = try CityTable.load(from: Bundle(for: AppBundleToken.self))
        XCTAssertGreaterThan(table.countries.count, 200)
        let german = RoasterCityMatcher(places: table.places(inCountry: "DE"))
        XCTAssertEqual(german.match("München")?.coordinate.latitude ?? 0, 48.14, accuracy: 0.2)
        XCTAssertEqual(german.match("Nürnberg")?.name, "Nuremberg")
        let austrian = RoasterCityMatcher(places: table.places(inCountry: "AT"))
        XCTAssertNotNil(austrian.match("Salzburg"))
    }

    // MARK: - Loader

    func testAnUnreadableTableMeansNotAvailableAndIsNotRetried() async {
        let store = CityTableStore { throw CityTableError.unreadable }
        let first = await store.table()
        let second = await store.table()
        let reads = await store.readCount
        XCTAssertNil(first)
        XCTAssertNil(second)
        XCTAssertEqual(reads, 1, "one read per session")
    }

    func testTheTableIsReadOnceAndSharedByAllCallers() async throws {
        let parsed = try table()
        let store = CityTableStore { parsed }
        async let one = store.table()
        async let two = store.table()
        let results = await [one, two]
        XCTAssertEqual(results.compactMap { $0 }.count, 2)
        let reads = await store.readCount
        XCTAssertEqual(reads, 1)
    }

    func testAMissingResourceThrows() {
        XCTAssertThrowsError(try CityTable.load(from: Bundle(for: XCTestCase.self)))
    }

    // MARK: - Matching

    func testMunichInAllItsSpellings() throws {
        let german = try matcher("DE")
        for text in ["München", "Munich", "Muenchen", "MÜNCHEN", "  münchen  "] {
            XCTAssertEqual(german.match(text)?.name, "Munich", text)
        }
    }

    func testNurembergInItsSpellings() throws {
        let german = try matcher("DE")
        for text in ["Nürnberg", "Nuremberg", "Nuernberg"] {
            XCTAssertEqual(german.match(text)?.name, "Nuremberg", text)
        }
    }

    func testASuburbAfterASeparatorFallsBackToTheCity() throws {
        let german = try matcher("DE")
        XCTAssertEqual(german.match("Berlin-Kreuzberg")?.name, "Berlin")
        XCTAssertEqual(german.match("München, Schwabing")?.name, "Munich")
        XCTAssertEqual(german.match("Köln / Ehrenfeld")?.name, "Köln")
        XCTAssertEqual(german.match("Köln - Ehrenfeld")?.name, "Köln")
    }

    func testThePartAfterTheSeparatorIsTriedLast() throws {
        let german = try matcher("DE")
        XCTAssertEqual(german.match("Altstadt, München")?.name, "Munich")
    }

    func testAPostcodeAndParenthesesAreDropped() throws {
        let german = try matcher("DE")
        XCTAssertEqual(german.match("80331 München")?.name, "Munich")
        XCTAssertEqual(german.match("München 80331")?.name, "Munich")
        XCTAssertEqual(german.match("Berlin (Mitte)")?.name, "Berlin")
    }

    func testEszettIsSs() throws {
        let german = try matcher("DE")
        XCTAssertEqual(german.match("Strasse")?.name, "Straße")
        XCTAssertEqual(german.match("Straße")?.name, "Straße")
    }

    func testTheMostPeopleWin() throws {
        let german = try matcher("DE")
        XCTAssertEqual(german.match("Frankfurt")?.name, "Frankfurt am Main", "the alternate name of the big city, there is no place called Frankfurt")
        XCTAssertEqual(german.match("Frankfurt (Oder)")?.name, "Frankfurt (Oder)")
        let places = [
            CityPlace(countryCode: "XX", name: "Same", asciiName: "Same", coordinate: NearbyCoordinate(latitude: 1, longitude: 1), population: 10, alternateNames: []),
            CityPlace(countryCode: "XX", name: "Same", asciiName: "Same", coordinate: NearbyCoordinate(latitude: 2, longitude: 2), population: 900, alternateNames: [])
        ]
        XCTAssertEqual(RoasterCityMatcher(places: places).match("same")?.population, 900)
    }

    func testSaintIsTheSameWordAsStAndSankt() throws {
        let french = try matcher("FR")
        XCTAssertEqual(french.match("Saint-Denis")?.name, "Saint-Denis")
        XCTAssertEqual(french.match("St. Denis")?.name, "Saint-Denis")
        XCTAssertEqual(french.match("Sankt Denis")?.name, "Saint-Denis")
        XCTAssertEqual(try matcher("CH").match("Saint Gallen")?.name, "St. Gallen")
    }

    func testStAndSanktAreTheSameWord() throws {
        let swiss = try matcher("CH")
        XCTAssertEqual(swiss.match("St. Gallen")?.name, "St. Gallen")
        XCTAssertEqual(swiss.match("Sankt Gallen")?.name, "St. Gallen")
        XCTAssertEqual(swiss.match("St Gallen")?.name, "St. Gallen")
        let austrian = try matcher("AT")
        XCTAssertEqual(austrian.match("St. Pölten")?.name, "Sankt Pölten")
        XCTAssertEqual(austrian.match("St.Pölten")?.name, "Sankt Pölten")
    }

    func testAMissIsNil() throws {
        let german = try matcher("DE")
        XCTAssertNil(german.match("Atlantis"))
        XCTAssertNil(german.match(""))
        XCTAssertNil(german.match("12345"))
        XCTAssertNil(german.match("Munic"), "nothing is guessed by similarity")
    }

    func testACityInTheWrongCountryIsAMiss() throws {
        XCTAssertNil(try matcher("AT").match("München"))
        XCTAssertNil(try matcher("DE").match("Salzburg"))
        XCTAssertNil(try matcher("FR").match("Berlin"))
    }

    func testASmallerPlacesNameBeatsABigCitysAlternateName() throws {
        // "Kreuzberg" is an alternate name of Berlin (3.4 million) and the name of a small place (800): the small place wins.
        let german = try matcher("DE")
        XCTAssertEqual(german.match("Kreuzberg")?.name, "Kreuzberg")
        // In Austria "Vienna" is an alternate name only; the second tier answers on a miss of the first.
        let austrian = try matcher("AT")
        XCTAssertEqual(austrian.match("Vienna")?.name, "Wien")
        // Switzerland has a small place called Munich: it answers in tier one, so it is found in Switzerland only.
        XCTAssertNil(try matcher("CH").match("München"), "no tier one hit and no alternate name")
        XCTAssertEqual(try matcher("CH").match("Munich")?.population, 300)
    }

    // MARK: - Distance rules

    func testTheHundredKilometreConstantIsTheVocabularysKm100() {
        XCTAssertEqual(NearbyRules.roasterListRadiusMeters, Vocabulary.RoasterRadius.km100.meters)
    }

    func testAMunichPointGivesGermanyAndAustria() throws {
        let munich = NearbyCoordinate(latitude: 48.14, longitude: 11.58)
        let table = try table()
        // Salzburg (47.80, 13.04) is about 115 km away, Sankt Pölten further: use a point nearer to Salzburg's side.
        let nearSalzburg = NearbyCoordinate(latitude: 48.0, longitude: 12.6)
        XCTAssertEqual(table.countryCodes(near: nearSalzburg, radiusMeters: Double(NearbyRules.roasterListRadiusMeters)), ["AT", "DE"])
        XCTAssertEqual(table.countryCodes(near: munich, radiusMeters: Double(NearbyRules.roasterListRadiusMeters)), ["DE"])
        XCTAssertEqual(table.nearestCountryCode(to: munich), "DE")
    }

    func testTheBundledTableGivesGermanyAndAustriaForMunich() throws {
        let table = try CityTable.load(from: Bundle(for: AppBundleToken.self))
        let munich = NearbyCoordinate(latitude: 48.137, longitude: 11.575)
        let codes = table.countryCodes(near: munich, radiusMeters: Double(NearbyRules.roasterListRadiusMeters))
        XCTAssertEqual(codes, ["AT", "DE"])
        XCTAssertEqual(table.nearestCountryCode(to: munich), "DE")
    }

    // MARK: - The lazy table

    func testTheHeaderLineIsSkippedWhereverItStandsAndARowIsNotTakenForIt() throws {
        let text = "=DE\nname\tascii_name\tlat\tlon\nname\t\t10.00\t20.00\t5\nBerlin\t\t52.52\t13.41\t3426354\n"
        let table = try CityTable.parse(text)
        XCTAssertEqual(table.places(inCountry: "DE").map(\.name), ["Berlin"], "a line starting with name and a tab is the header, even for a place of that name")
        XCTAssertEqual(table.countryCodes(near: NearbyCoordinate(latitude: 52.52, longitude: 13.41), radiusMeters: 1000), ["DE"])
        XCTAssertEqual(table.countryCodes(near: NearbyCoordinate(latitude: 10, longitude: 20), radiusMeters: 1000), [])
    }

    func testTheScannedCoordinatesAgreeWithThePlacesOfEveryCountry() throws {
        let table = try table()
        for code in table.countries {
            XCTAssertEqual(table.scannedPlaceCount(inCountry: code), table.places(inCountry: code).count, "\(code): the scan and the rows agree")
            for place in table.places(inCountry: code) {
                XCTAssertTrue(table.countryCodes(near: place.coordinate, radiusMeters: 2000).contains(code), "\(place.name) in \(code)")
            }
        }
        XCTAssertEqual(table.nearestCountryCode(to: NearbyCoordinate(latitude: 48.9, longitude: 2.4)), "FR")
        XCTAssertNil(CityTable.empty.nearestCountryCode(to: NearbyCoordinate(latitude: 0, longitude: 0)))
        XCTAssertEqual(table.places(inCountry: "ZZ"), [])
    }

    func testTheScanAndTheRowsAgreeOnTheBundledTableToo() throws {
        let table = try CityTable.load(from: Bundle(for: AppBundleToken.self))
        for code in table.countries {
            XCTAssertEqual(table.scannedPlaceCount(inCountry: code), table.places(inCountry: code).count, code)
        }
    }

    func testASliceWithAnotherStartIndexIsReadLikeTheWholeFile() throws {
        let padded = Data("xxxx".utf8) + Data("=DE\nBerlin\t\t52.52\t13.41\t3426354\n".utf8)
        let slice = padded.dropFirst(4)
        XCTAssertNotEqual(slice.startIndex, 0)
        let table = try CityTable.parse(data: slice)
        XCTAssertEqual(table.places(inCountry: "DE").map(\.name), ["Berlin"])
    }

    func testOpeningTheScreenTakesUnderThreeSecondsWithTheGermanMatcherBuilt() throws {
        // What opening "Artisan Roasters" does for Munich: read the bundled table, find the countries, make the places of
        // Germany and Austria, build the matcher of each and match a thousand roasters.
        let start = Date()
        let table = try CityTable.load(from: Bundle(for: AppBundleToken.self))
        let munich = NearbyCoordinate(latitude: 48.137, longitude: 11.575)
        let codes = table.countryCodes(near: munich, radiusMeters: Double(NearbyRules.roasterListRadiusMeters))
        _ = table.nearestCountryCode(to: munich)
        var matchers: [String: RoasterCityMatcher] = [:]
        for code in codes {
            matchers[code] = RoasterCityMatcher(places: table.places(inCountry: code))
        }
        let german = try XCTUnwrap(matchers["DE"])
        for index in 0..<1000 {
            _ = german.match(index % 2 == 0 ? "München" : "Atlantis")
        }
        let elapsed = Date().timeIntervalSince(start)
        XCTAssertEqual(codes, ["AT", "DE"])
        // A Debug build on a slow CI runner took 1.03 s once; the budget only guards against a slide to many seconds.
        XCTAssertLessThan(elapsed, 3.0)
    }

    // MARK: - Performance

    func testMatchingAThousandRoastersTakesUnder200Milliseconds() throws {
        let table = try CityTable.load(from: Bundle(for: AppBundleToken.self))
        let german = RoasterCityMatcher(places: table.places(inCountry: "DE"))
        let cities = ["München", "Berlin-Kreuzberg", "80331 München", "Köln", "Hamburg", "Nürnberg", "Frankfurt", "Atlantis", "St. Gallen", "Dresden (Neustadt)"]
        var roasters: [String] = []
        for index in 0..<1000 {
            roasters.append(cities[index % cities.count])
        }
        let start = Date()
        var hits = 0
        for city in roasters where german.match(city) != nil {
            hits += 1
        }
        let elapsed = Date().timeIntervalSince(start)
        XCTAssertGreaterThan(hits, 700)
        XCTAssertLessThan(elapsed, 0.2)
    }

    // MARK: - Qualifiers (M7-T106)

    private var appBundle: Bundle { Bundle(for: AppBundleToken.self) }

    func testTheRealTablePlacesEmmerichAmRheinAndLeavesRheinmuensterOut() throws {
        let real = try CityTable.load(from: appBundle)
        let matcher = RoasterCityMatcher(places: real.places(inCountry: "DE"))
        // The two city texts as CoffeeDB lists them (owner phone check, 2026-12-07).
        let emmerich = try XCTUnwrap(matcher.match("Emmerich am Rhein"))
        XCTAssertEqual(emmerich.name, "Emmerich")
        XCTAssertNil(matcher.match("Rheinmünster"), "not in GeoNames cities1000: only Apple Maps can place it")
        // Plain towns of the same list still match as before.
        XCTAssertEqual(matcher.match("Berlin")?.name, "Berlin")
        XCTAssertNotNil(matcher.match("Gundremmingen"))
    }

    func testAQualifierIsDroppedOnlyWhenOnePlaceCarriesTheName() throws {
        let table = try CityTable.parse("""
        name\tascii_name\tlat\tlon\tpopulation\talternate_names
        =DE
        Emmerich\t\t51.84\t6.25\t31829
        Neustadt\t\t50.00\t9.00\t1000
        Neustadt\t\t53.00\t10.00\t2000
        Frankfurt am Main\t\t50.12\t8.68\t650000
        """)
        let matcher = RoasterCityMatcher(places: table.places(inCountry: "DE"))
        XCTAssertEqual(matcher.match("Emmerich am Rhein")?.name, "Emmerich")
        XCTAssertEqual(matcher.match("Emmerich an der Ruhr")?.name, "Emmerich")
        XCTAssertEqual(matcher.match("Emmerich im Wald")?.name, "Emmerich")
        XCTAssertEqual(matcher.match("Emmerich i. Wald")?.name, "Emmerich")
        XCTAssertNil(matcher.match("Neustadt im Schwarzwald"), "two towns carry the name: no guess")
        XCTAssertNil(matcher.match("Nowhere am Rhein"))
        XCTAssertNil(matcher.match("am Rhein"), "nothing before the qualifier")
        XCTAssertEqual(matcher.match("Frankfurt am Main")?.name, "Frankfurt am Main", "the whole text wins")
        XCTAssertEqual(RoasterCityMatcher.baseBeforeQualifier("Villingen i. Schwarzwald"), "Villingen")
        XCTAssertNil(RoasterCityMatcher.baseBeforeQualifier("Bad Kissingen"))
    }
}

