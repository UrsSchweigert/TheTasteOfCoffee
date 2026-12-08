#if DEBUG
import XCTest
@testable import Cupmark

/// One roaster from two sources (M7-T121), and the strip and the list that show them (M7-T122, M7-T123). Every name, town
/// and place is made up; the table is a small fixture in the format of `contracts/reference/cities.v1.tsv`.
@MainActor
final class RoasterMixingTests: XCTestCase {
    private let munich = NearbyCoordinate(latitude: 48.14, longitude: 11.58)

    private let fixture = """
    name\tascii_name\tlat\tlon\tpopulation\talternate_names
    =DE
    Munich\t\t48.14\t11.58\t1505005\tMünchen|Muenchen
    Augsburg\t\t48.37\t10.90\t295135
    Berlin\t\t52.52\t13.41\t3426354
    =AT
    Kufstein\t\t47.58\t12.17\t19000
    """

    private func table() throws -> CityTable {
        try CityTable.parse(fixture)
    }

    private func id(_ n: Int) -> String { FakeSyncBackend.id(n) }

    private func roaster(_ n: Int, _ name: String, city: String?) -> API.RoasterSummary {
        API.RoasterSummary(roasterId: id(n), name: name, city: city, coffeedbUrl: "https://coffeedb.pro/roasters/made-up-\(n)")
    }

    private func read(_ roasters: [API.RoasterSummary]) -> NearMeCountryRead {
        NearMeCountryRead(country: RoasterCountryRow(countryID: id(1), name: "DE", countryCode: "DE"), roasters: roasters)
    }

    /// A place `north` metres north of Munich's centre, `meters` from the person unless said otherwise.
    private func place(_ name: String, city: String = "München", north: Double = 1000, meters: Double? = nil, key: String? = nil, identifier: String? = nil) -> NearbyPlace {
        let coordinate = NearbyCoordinate(latitude: munich.latitude + north / 111_195, longitude: munich.longitude)
        return NearbyPlace(
            id: key ?? "\(name)-\(north)", kind: .roaster, name: name, address: "", city: city, coordinate: coordinate,
            distanceMeters: meters ?? NearbyRules.distance(from: munich, to: coordinate), mapItemIdentifier: identifier
        )
    }

    private func arrange(_ roasters: [API.RoasterSummary], _ apple: [NearbyPlace], radius: Double = 50_000, limit: Int? = nil) throws -> NearMeContent {
        NearMeRules.arrange(reads: [read(roasters)], table: try table(), position: munich, ownCountryCode: "DE", radiusMeters: radius, apple: apple, limit: limit)
    }

    private func sources(_ content: NearMeContent) -> [String] {
        content.within.map { entry in
            switch entry {
            case .catalogue(let row): return "db:\(row.name)"
            case .apple(let place): return "apple:\(place.name)"
            }
        }
    }

    // MARK: - Matching

    func testTheNameKeyDropsCaseDiacriticsSharpSPunctuationGenericWordsAndLegalForms() {
        let key = RoasterMatching.nameKey("Müller & Söhne")
        for name in ["MULLER SOHNE", "Rösterei Müller & Söhne GmbH", "Kaffeerösterei Müller-Söhne e.K.", "Müller Söhne Coffee Roasters UG", "Café Müller, Söhne GmbH & Co. KG", "Müller & Söhne e. K."] {
            XCTAssertEqual(RoasterMatching.nameKey(name), key, name)
        }
        XCTAssertEqual(RoasterMatching.nameKey("Weiß Kaffee"), RoasterMatching.nameKey("Weiss Roastery"))
        XCTAssertNotEqual(RoasterMatching.nameKey("Müller"), RoasterMatching.nameKey("Mueller"), "no guessing: in doubt both are shown")
        for generic in ["Kaffeerösterei", "Coffee Roasters GmbH", "Café"] {
            XCTAssertEqual(RoasterMatching.nameKey(generic), "", generic)
        }
    }

    func testSameNameAndTownIsOneEntryFromCoffeeDBWithThePinsDistance() throws {
        let content = try arrange([roaster(11, "Isar Roasters", city: "Munich")], [place("Isar Kaffeerösterei GmbH", north: 3000)])
        XCTAssertEqual(sources(content), ["db:Isar Roasters"])
        XCTAssertEqual(content.within.first?.distanceMeters ?? 0, 3000, accuracy: 50)
        XCTAssertEqual(content.within.first?.city, "Munich", "name, town and page come from CoffeeDB")
    }

    func testATownTextThatDiffersMatchesOnlyWithThePinWithin25Km() throws {
        let near = try arrange([roaster(11, "Isar", city: "München")], [place("Isar", city: "Garching", north: 20_000)])
        XCTAssertEqual(sources(near), ["db:Isar"])
        let far = try arrange([roaster(11, "Isar", city: "München")], [place("Isar", city: "Freising", north: 30_000)])
        XCTAssertEqual(Set(sources(far)), ["db:Isar", "apple:Isar"])
    }

    func testTheSameNameInTownsFarApartIsShownTwice() throws {
        let content = try arrange([roaster(11, "Isar", city: "Berlin")], [place("Isar")], radius: 600_000)
        XCTAssertEqual(sources(content), ["apple:Isar", "db:Isar"])
        // The same town text, but the pin is far from the town the table places it in.
        let twin = try arrange([roaster(11, "Isar", city: "Augsburg")], [place("Isar", city: "Augsburg", north: 1000)], radius: 100_000)
        XCTAssertEqual(Set(sources(twin)), ["db:Isar", "apple:Isar"])
    }

    func testANameOfGenericWordsOnlyNeverMatches() throws {
        let content = try arrange([roaster(11, "Kaffeerösterei", city: "München")], [place("Kaffeerösterei", north: 100)])
        XCTAssertEqual(content.within.count, 2)
    }

    func testEveryBranchIsDroppedAndTheNearestGivesTheDistance() throws {
        let content = try arrange([roaster(11, "Isar", city: "München")], [place("Isar", north: 7000), place("Isar Coffee", north: 2000)])
        XCTAssertEqual(sources(content), ["db:Isar"])
        guard case .catalogue(let row)? = content.within.first else { return XCTFail("a CoffeeDB row") }
        XCTAssertEqual(row.places.count, 2, "both stay known, for their notes")
        XCTAssertEqual(row.distanceMeters ?? 0, 2000, accuracy: 50)
    }

    func testARoasterWithoutAPlacedTownIsPlacedByThePinOrStaysUnrecognised() throws {
        let pinned = try arrange([roaster(11, "Isar", city: "Nowhere")], [place("Isar", city: "Nowhere", north: 4000)])
        XCTAssertEqual(sources(pinned), ["db:Isar"])
        XCTAssertTrue(pinned.unrecognised.isEmpty)
        let cityless = try arrange([roaster(11, "Isar", city: nil)], [place("Isar")])
        XCTAssertEqual(sources(cityless), ["apple:Isar"], "without a town nothing says they are the same")
        XCTAssertEqual(cityless.unrecognised.map(\.name), ["Isar"])
    }

    func testTheRadiusIsJudgedByThePinAt50And100Km() throws {
        let roasters = [roaster(11, "Isar", city: "München")]
        for radius in [50_000.0, 100_000.0] {
            let inside = try arrange(roasters, [place("Isar", north: 10_000, meters: radius)], radius: radius)
            XCTAssertEqual(sources(inside), ["db:Isar"], "\(radius): on the edge")
            let outside = try arrange(roasters, [place("Isar", north: 10_000, meters: radius + 1)], radius: radius)
            XCTAssertEqual(sources(outside), [], "\(radius): the pin is outside, and the Apple place is dropped as a duplicate")
        }
    }

    func testTheOrderIsDistanceThenNameAndTheLimitIsApplied() throws {
        let content = try arrange(
            [roaster(11, "Zeta", city: "München")],
            [place("Beta", north: 5000, meters: 0), place("Alpha", north: 6000, meters: 0), place("Gamma", north: 2000, meters: 2000)],
            limit: 3
        )
        XCTAssertEqual(content.within.map(\.name), ["Alpha", "Beta", "Zeta"], "all at no distance go by name")
    }

    /// A matched place with a private note (M4-T20) stays reachable from the CoffeeDB entry, also for a user who may no
    /// longer write notes, and also when it is not the nearest branch.
    func testTheNoteOfAMatchedPlaceStaysReachableFromTheCoffeeDBEntry() throws {
        let store = try AccountStore.inMemory()
        let noted = place("Isar", north: 7000, identifier: "FIXTUREIsarFar")
        let plain = place("Isar Coffee", north: 2000, identifier: "FIXTUREIsarNear")
        let subject = try XCTUnwrap(PlaceNoteSubject.subject(forMapItemIdentifier: noted.mapItemIdentifier))
        _ = try store.savePrivateNote("made-up note", for: subject, entitlement: Entitlement(state: .subscribed))
        let content = try arrange([roaster(11, "Isar", city: "München")], [noted, plain])
        guard case .catalogue(let row)? = content.within.first, content.within.count == 1 else { return XCTFail("one CoffeeDB row") }
        for state in [API.EntitlementState.subscribed, .expired, .free] {
            let states = PlaceNoteStates.make(places: row.places, store: store, entitlement: Entitlement(state: state))
            XCTAssertEqual(row.places.filter { states.notedPlaces.contains($0.id) }.map(\.id), [noted.id], "\(state)")
        }
    }

    // MARK: - The strip (M7-T122)

    private final class Counter {
        var countries = 0
        var roasters: [String] = []
        var searches: [Int] = []
    }

    private struct Search: NearbyPlaceSearching {
        let roasters: [NearbyPlace]
        var fails = false
        var onSearch: @Sendable (NearbyKind, Int) -> Void = { _, _ in }

        func search(kind: NearbyKind, around: NearbyCoordinate, radiusMeters: Int) async throws -> [NearbyPlace] {
            onSearch(kind, radiusMeters)
            if fails { throw NearbySearchError.failure(.offline) }
            return kind == .roaster ? roasters : []
        }
    }

    private enum Lookup {
        case ok, off, failed
    }

    private func directory(_ counter: Counter, session: CatalogueSession, lookup: Lookup = .ok, roasters: [API.RoasterSummary]) throws -> NearbyRoasterDirectory {
        let table = try table()
        let countryID = id(1)
        return NearbyRoasterDirectory(
            session: session,
            locale: Locale(identifier: "de_DE"),
            readCountries: {
                counter.countries += 1
                if lookup == .failed { throw APIError.invalidRequest }
                return lookup == .off
                    ? API.RoasterCountryList(status: .notAvailable, items: [])
                    : API.RoasterCountryList(status: .ok, items: [API.RoasterCountry(countryId: countryID, label: "Germany", countryCode: "de")])
            },
            readRoasters: { id, _ in
                counter.roasters.append(id.rawValue)
                return API.RoasterPage(items: roasters)
            },
            tables: CityTableStore { table }
        )
    }

    private func strip(search: Search, directory: NearbyRoasterDirectory?, authorization: NearbyAuthorization = .allowed, shown: Bool = true, now: @escaping () -> Date = Date.init) throws -> NearbyModel {
        let suite = "cupmark-mixing-test-\(UUID().uuidString)"
        let settings = NearbySettingsModel(settings: NearbySettings(defaults: try XCTUnwrap(UserDefaults(suiteName: suite))))
        settings.setShown(shown)
        let position = munich
        let model = NearbyModel(settings: settings, makeLocation: { FakeNearbyLocation(authorization: authorization, coordinate: position) }, search: search, now: now)
        model.catalogue = directory
        model.screenAppeared()
        return model
    }

    private func wait(_ condition: @escaping @MainActor () -> Bool, file: StaticString = #filePath, line: UInt = #line) async {
        for _ in 0..<500 {
            if condition() { return }
            try? await Task.sleep(for: .milliseconds(10))
        }
        XCTFail("the condition did not become true", file: file, line: line)
    }

    func testTheStripMixesBothSourcesAndDoesNotReadTheListsAgainAfterTenMinutes() async throws {
        let counter = Counter()
        var date = Date()
        let model = try strip(
            search: Search(roasters: [place("Isar Rösterei", north: 3000), place("Apple Only", north: 1000)]),
            directory: try directory(counter, session: CatalogueSession(), roasters: [roaster(11, "Isar", city: "München")]),
            now: { date }
        )
        await wait { model.roasterEntries.map(\.name) == ["Apple Only", "Isar"] }
        XCTAssertTrue(model.showsRoasters)
        date = date.addingTimeInterval(NearbyModel.refreshInterval + 1)
        model.screenAppeared()
        await wait { model.roasterEntries.count == 2 }
        XCTAssertEqual(counter.roasters.count, 1, "the country list is held for the session")
        XCTAssertEqual(counter.countries, 1)
    }

    func testWithTheLookupOffOrFailingTheStripIsApplesAlone() async throws {
        for lookup in [Lookup.off, .failed] {
            let counter = Counter()
            let model = try strip(
                search: Search(roasters: [place("Apple Only")]),
                directory: try directory(counter, session: CatalogueSession(), lookup: lookup, roasters: [roaster(11, "Isar", city: "München")])
            )
            await wait { counter.countries == 1 && !model.roasterEntries.isEmpty }
            XCTAssertEqual(model.roasterEntries.map(\.name), ["Apple Only"])
            XCTAssertTrue(counter.roasters.isEmpty)
        }
    }

    func testAppleFailingStillShowsCoffeeDBAndBothEmptyHidesTheStrip() async throws {
        let failing = try strip(search: Search(roasters: [], fails: true), directory: try directory(Counter(), session: CatalogueSession(), roasters: [roaster(11, "Isar", city: "München")]))
        await wait { failing.roasterEntries.map(\.name) == ["Isar"] }
        XCTAssertTrue(failing.showsRoasters)
        let empty = try strip(search: Search(roasters: []), directory: try directory(Counter(), session: CatalogueSession(), roasters: []))
        await wait { !empty.showsRoasters }
    }

    func testNothingIsReadWithoutPermissionOrWithTheSwitchOff() async throws {
        for (authorization, shown) in [(NearbyAuthorization.notDetermined, true), (.denied, true), (.allowed, false)] {
            let counter = Counter()
            let model = try strip(search: Search(roasters: []), directory: try directory(counter, session: CatalogueSession(), roasters: []), authorization: authorization, shown: shown)
            try await Task.sleep(for: .milliseconds(100))
            XCTAssertEqual(counter.countries, 0)
            XCTAssertTrue(counter.roasters.isEmpty)
            XCTAssertTrue(model.roasterEntries.isEmpty)
        }
    }

    func testTheSpokenLabelSaysTheSourceAndThatTheDistanceIsToTheTown() throws {
        let bundle = try XCTUnwrap(Bundle(for: AppBundleToken.self).path(forResource: "en", ofType: "lproj").flatMap(Bundle.init(path:)))
        var row = NearMeRow(roaster: roaster(11, "Isar", city: "München"), country: read([]).country, city: "München", distanceMeters: 3000)
        let locale = Locale(identifier: "de_DE")
        XCTAssertEqual(NearbyCatalogueTile.spokenLabel(row, locale: locale, bundle: bundle), "Isar, München, data from coffeeDB, 3,0\u{00A0}km to the town")
        row.places = [place("Isar")]
        XCTAssertEqual(NearbyCatalogueTile.spokenLabel(row, locale: locale, bundle: bundle), "Isar, München, data from coffeeDB, 3,0\u{00A0}km")
    }

    // MARK: - "More Artisans" (M7-T123)

    private func list(_ counter: Counter, apple: [NearbyPlace], appleFails: Bool = false, lookup: Lookup = .ok, distance: Vocabulary.RoasterRadius = .km50) throws -> RoastersNearMeModel {
        let directory = try directory(counter, session: CatalogueSession(), lookup: lookup, roasters: [roaster(11, "Isar", city: "München")])
        let position = munich
        let searches = SearchLog()
        self.searches = searches
        let model = RoastersNearMeModel(
            makeLocation: { FakeNearbyLocation(authorization: .allowed, coordinate: position) },
            tables: directory.tables,
            session: directory.session,
            locale: directory.locale,
            distance: distance,
            readCountries: directory.readCountries,
            readRoasters: directory.readRoasters,
            search: Search(roasters: apple, fails: appleFails, onSearch: { _, radius in searches.add(radius) })
        )
        model.open()
        return model
    }

    private final class SearchLog: @unchecked Sendable {
        private let lock = NSLock()
        private var radii: [Int] = []
        func add(_ radius: Int) { lock.withLock { radii.append(radius) } }
        var all: [Int] { lock.withLock { radii.sorted() } }
    }

    private var searches = SearchLog()

    private func content(_ model: RoastersNearMeModel) -> NearMeContent? {
        if case .loaded(let content) = model.phase { return content }
        return nil
    }

    func testEachSearchIsMadeOnceAndTheDistanceSwitchAsksNothingTwice() async throws {
        let counter = Counter()
        let model = try list(counter, apple: [place("Near Apple"), place("Far Apple", meters: 80_000)])
        await wait { self.content(model) != nil }
        XCTAssertEqual(searches.all, [50_000], "at 50 km one search")
        XCTAssertEqual(content(model)?.within.map(\.name), ["Isar", "Near Apple"])
        XCTAssertNil(content(model)?.note)
        model.select(distance: .km100)
        await wait { self.content(model)?.within.count == 3 }
        XCTAssertEqual(searches.all, [50_000, 100_000])
        model.select(distance: .km50)
        await wait { self.content(model)?.within.count == 2 }
        model.select(distance: .km100)
        await wait { self.content(model)?.within.count == 3 }
        XCTAssertEqual(searches.all, [50_000, 100_000], "switching back asks nothing again")
        XCTAssertEqual(counter.roasters.count, 1)
    }

    func testOpeningAt100KmRunsBothSearchesAndMergesThem() async throws {
        let model = try list(Counter(), apple: [place("Near Apple")], distance: .km100)
        await wait { self.content(model) != nil }
        XCTAssertEqual(searches.all, [50_000, 100_000])
        XCTAssertEqual(content(model)?.within.map(\.name), ["Isar", "Near Apple"], "merged, not twice")
    }

    func testOneSourceFailingOrOffShowsTheOtherWithANoteAndBothFailingIsAnError() async throws {
        let appleDown = try list(Counter(), apple: [], appleFails: true)
        await wait { self.content(appleDown) != nil }
        XCTAssertEqual(content(appleDown)?.within.map(\.name), ["Isar"])
        XCTAssertEqual(content(appleDown)?.note, .appleFailed)

        let off = try list(Counter(), apple: [place("Near Apple")], lookup: .off)
        await wait { self.content(off) != nil }
        XCTAssertEqual(content(off)?.within.map(\.name), ["Near Apple"])
        XCTAssertEqual(content(off)?.note, .catalogueOff)

        let failed = try list(Counter(), apple: [place("Near Apple")], lookup: .failed)
        await wait { self.content(failed) != nil }
        XCTAssertEqual(content(failed)?.note, .catalogueFailed)

        let bothOff = try list(Counter(), apple: [], appleFails: true, lookup: .off)
        await wait { bothOff.phase == .failed(.search) }
        let bothDown = try list(Counter(), apple: [], appleFails: true, lookup: .failed)
        await wait {
            if case .failed(.lists) = bothDown.phase { return true }
            return false
        }
    }
}
#endif
