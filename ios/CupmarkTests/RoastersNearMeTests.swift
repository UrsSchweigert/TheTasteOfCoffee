#if DEBUG
import XCTest
@testable import Cupmark

/// "Roasters near me" (M7-T88, ADR 0070 point 3): which countries are read, how the answers are arranged, the texts, the
/// states of the model, and that no request of the screen carries the position or anything derived from it. The table is a
/// small fixture in the format of `contracts/reference/cities.v1.tsv`; every roaster is made up.
@MainActor
final class RoastersNearMeTests: XCTestCase {
    nonisolated(unsafe) private var servers: [StubServer] = []
    private var appBundle: Bundle { Bundle(for: AppBundleToken.self) }

    override func tearDown() async throws {
        servers = []
        try await super.tearDown()
    }

    private let munich = NearbyCoordinate(latitude: 48.1374, longitude: 11.5755)

    private let fixture = """
    name\tascii_name\tlat\tlon\tpopulation\talternate_names
    =DE
    Munich\t\t48.14\t11.58\t1505005\tMünchen|Muenchen
    Augsburg\t\t48.37\t10.90\t295135
    Nuremberg\t\t49.45\t11.08\t515543\tNürnberg|Nuernberg
    Berlin\t\t52.52\t13.41\t3426354
    =AT
    Kufstein\t\t47.58\t12.17\t19000
    Vienna\t\t48.21\t16.37\t1691468\tWien
    =FR
    Paris\t\t48.85\t2.35\t2138551
    """

    private func table() throws -> CityTable {
        try CityTable.parse(fixture)
    }

    private func id(_ n: Int) -> String {
        FakeSyncBackend.id(n)
    }

    private func country(_ n: Int, _ code: String) -> RoasterCountryRow {
        RoasterCountryRow(countryID: id(n), name: code, countryCode: code)
    }

    private func roaster(_ n: Int, _ name: String, city: String?) -> API.RoasterSummary {
        API.RoasterSummary(roasterId: id(n), name: name, city: city, coffeedbUrl: "https://coffeedb.pro/roasters/made-up-\(n)")
    }

    private func bundle(_ language: String) throws -> Bundle {
        let path = try XCTUnwrap(appBundle.path(forResource: language, ofType: "lproj"))
        return try XCTUnwrap(Bundle(path: path))
    }

    // MARK: - The screen exists

    func testTheNearMeScreenExistsSoTheRowFollowsTheCountryCheck() {
        XCTAssertTrue(ExploreSectionModel.hasNearMeScreen)
        XCTAssertFalse(ExploreSectionModel().showsNearMe, "still hidden until the country list answered ok")
    }

    // MARK: - Which countries

    func testTheCountriesToReadAreTheListedOnesWithAPlaceWithin100KmOfThePosition() throws {
        let listed = [country(1, "DE"), country(2, "AT"), country(3, "FR"), country(4, "CH")]
        let near = NearMeRules.countriesToRead(listed: listed, table: try table(), position: munich, radiusMeters: Double(NearbyRules.roasterListRadiusMeters))
        XCTAssertEqual(near.map(\.countryCode), ["DE", "AT"], "Kufstein is within 100 km of Munich; Paris is not; CH is not in the table")
    }

    func testACountryTheServerDoesNotListIsNotRead() throws {
        let near = NearMeRules.countriesToRead(listed: [country(1, "DE")], table: try table(), position: munich, radiusMeters: 100_000)
        XCTAssertEqual(near.map(\.countryCode), ["DE"], "AT is near but the server lists no roasters there")
    }

    // MARK: - Arranging

    func testWithinListsMatchedRoastersNearestFirstAndTheOwnCountrysMissesApart() throws {
        let germany = NearMeCountryRead(country: country(1, "DE"), roasters: [
            roaster(11, "Zeta Roastery", city: "Augsburg"),
            roaster(12, "Alpha Roastery", city: "München"),
            roaster(13, "Far Roastery", city: "Nürnberg"),
            roaster(14, "Unplaced Roastery", city: "Nowhere"),
            roaster(15, "Cityless Roastery", city: nil),
            roaster(16, "Blank Roastery", city: "   "),
            roaster(17, "Beta Roastery", city: "München"),
        ])
        let austria = NearMeCountryRead(country: country(2, "AT"), roasters: [
            roaster(21, "Inn Roastery", city: "Kufstein"),
            roaster(22, "Austrian Miss", city: "Nowhere"),
        ])
        let content = NearMeRules.arrange(reads: [germany, austria], table: try table(), position: munich, ownCountryCode: "DE", radiusMeters: 100_000)
        XCTAssertEqual(content.within.map(\.roaster.name), ["Alpha Roastery", "Beta Roastery", "Zeta Roastery", "Inn Roastery"], "nearest first, ties by name")
        XCTAssertEqual(content.unrecognised.map(\.roaster.name), ["Blank Roastery", "Cityless Roastery", "Unplaced Roastery"], "A to Z, own country only; a neighbour's miss is noise")
        XCTAssertFalse(content.isIncomplete)
        XCTAssertNil(content.unrecognised.first?.distanceMeters, "no distance for the unrecognised")
        let augsburg = try XCTUnwrap(content.within.first { row in row.roaster.name == "Zeta Roastery" })
        XCTAssertEqual(try XCTUnwrap(augsburg.distanceMeters), 55_000, accuracy: 3000)
    }

    func testTheTownShownIsTheRoastersOwnTextWhenItHasOneElseThePlacesName() throws {
        let germany = NearMeCountryRead(country: country(1, "DE"), roasters: [roaster(12, "Alpha Roastery", city: " München ")])
        let content = NearMeRules.arrange(reads: [germany], table: try table(), position: munich, ownCountryCode: "DE", radiusMeters: 100_000)
        XCTAssertEqual(content.within.first?.city, "München", "the roaster's text, trimmed; the table calls the place Munich")
        XCTAssertNil(NearMeRules.shownCity("  "))
        XCTAssertNil(NearMeRules.shownCity(nil))
    }

    func testAListAtTheCapIsIncomplete() throws {
        var many: [API.RoasterSummary] = []
        for number in 0..<NearMeRules.listCap {
            many.append(roaster(1000 + number, "Roaster \(number)", city: nil))
        }
        let content = NearMeRules.arrange(reads: [NearMeCountryRead(country: country(1, "DE"), roasters: many)], table: try table(), position: munich, ownCountryCode: "DE", radiusMeters: 100_000)
        XCTAssertTrue(content.isIncomplete)
        XCTAssertEqual(content.within.count, 0)
        XCTAssertEqual(content.unrecognised.count, NearMeRules.listCap)
    }

    func testNothingWithin100KmIsAnEmptyListButTheUnrecognisedStayListed() throws {
        let berlin = NearbyCoordinate(latitude: 52.52, longitude: 13.405)
        let germany = NearMeCountryRead(country: country(1, "DE"), roasters: [roaster(14, "Unplaced Roastery", city: "Nowhere"), roaster(12, "Munich Roastery", city: "München")])
        let content = NearMeRules.arrange(reads: [germany], table: try table(), position: berlin, ownCountryCode: "DE", radiusMeters: 100_000)
        XCTAssertEqual(content.within.map(\.roaster.name), [], "Munich is 500 km from Berlin")
        XCTAssertEqual(content.unrecognised.map(\.roaster.name), ["Unplaced Roastery"])
    }

    // MARK: - The distance setting (M7-T105)

    private func defaults() throws -> UserDefaults {
        let suite = "cupmark-near-me-distance-test"
        let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
        defaults.removePersistentDomain(forName: suite)
        return defaults
    }

    func testTheDistanceIs50KmUntilTheOtherOneIsChosenAndIsKeptOnThePhone() throws {
        let store = try defaults()
        let kept = NearbySettings(defaults: store)
        XCTAssertEqual(kept.nearMeDistance, .km50, "50 km is the standard")
        XCTAssertEqual(Vocabulary.RoasterRadius.nearMeChoices, [.km50, .km100], "the two choices are entries of the roaster radii")
        kept.nearMeDistance = .km100
        XCTAssertEqual(NearbySettings(defaults: store).nearMeDistance, .km100, "kept in the local settings")
        kept.nearMeDistance = .km25
        XCTAssertEqual(kept.nearMeDistance, .km100, "another radius is not a choice of this screen")
        kept.nearMeDistance = .km50
        XCTAssertEqual(kept.nearMeDistance, .km50)
        XCTAssertEqual(kept.roasterRadius, Vocabulary.RoasterRadius.defaultValue, "the Nearby section's own roaster radius is a separate setting")
    }

    func testTheSettingsModelWritesTheChoiceAndIgnoresAnythingElse() throws {
        let kept = NearbySettings(defaults: try defaults())
        let model = NearbySettingsModel(settings: kept)
        XCTAssertEqual(model.nearMeDistance, .km50)
        model.selectNearMeDistance(.km100)
        XCTAssertEqual(model.nearMeDistance, .km100)
        XCTAssertEqual(kept.nearMeDistance, .km100)
        model.selectNearMeDistance(.km10)
        XCTAssertEqual(model.nearMeDistance, .km100)
        XCTAssertEqual(NearbySettingsModel(settings: kept).nearMeDistance, .km100, "a new model reads the kept choice")
    }

    /// Munich: Augsburg is about 55 km away and Kufstein about 83 km, so 50 km shows neither and 100 km shows both.
    func testBothDistancesWithAFixedPositionAndFixedTownData() throws {
        let germany = NearMeCountryRead(country: country(1, "DE"), roasters: [
            roaster(11, "Alpha Roastery", city: "München"),
            roaster(12, "Zeta Roastery", city: "Augsburg"),
        ])
        let austria = NearMeCountryRead(country: country(2, "AT"), roasters: [roaster(21, "Inn Roastery", city: "Kufstein")])
        let narrow = NearMeRules.arrange(reads: [germany, austria], table: try table(), position: munich, ownCountryCode: "DE", radiusMeters: Double(Vocabulary.RoasterRadius.km50.meters))
        XCTAssertEqual(narrow.within.map(\.roaster.name), ["Alpha Roastery"])
        let wide = NearMeRules.arrange(reads: [germany, austria], table: try table(), position: munich, ownCountryCode: "DE", radiusMeters: Double(Vocabulary.RoasterRadius.km100.meters))
        XCTAssertEqual(wide.within.map(\.roaster.name), ["Alpha Roastery", "Zeta Roastery", "Inn Roastery"])
    }

    func testTheModelStartsWithTheChosenDistanceAndSwitchesWithoutANewReadOrPosition() async throws {
        let recorder = Recorder()
        let location = FakeNearbyLocation(authorization: .allowed, coordinate: munich)
        let model = makeModel(location, table: try table(), recorder: recorder, session: try AccountStore.inMemory().catalogueSession, distance: .km50) { countryID, _ in
            if countryID.rawValue == self.id(1) {
                return self.page([self.roaster(11, "Alpha Roastery", city: "München"), self.roaster(12, "Zeta Roastery", city: "Augsburg")])
            }
            return self.page([self.roaster(21, "Inn Roastery", city: "Kufstein")])
        }
        model.open()
        await wait(model, until: isFinished)
        guard case .loaded(let narrow) = model.phase else {
            return XCTFail("not loaded: \(model.phase)")
        }
        XCTAssertEqual(narrow.within.map(\.roaster.name), ["Alpha Roastery"], "50 km")
        XCTAssertEqual(recorder.roasterReads.count, 2, "the lists are read for 100 km whichever is on: Germany and Austria")
        model.select(distance: .km100)
        await wait(model) { phase in
            if case .loaded(let content) = phase { return content.within.count == 3 }
            return false
        }
        guard case .loaded(let wide) = model.phase else {
            return XCTFail("not loaded: \(model.phase)")
        }
        XCTAssertEqual(wide.within.map(\.roaster.name), ["Alpha Roastery", "Zeta Roastery", "Inn Roastery"], "100 km")
        model.select(distance: .km50)
        await wait(model) { phase in
            if case .loaded(let content) = phase { return content.within.count == 1 }
            return false
        }
        XCTAssertEqual(recorder.roasterReads.count, 2, "no new read")
        XCTAssertEqual(recorder.countryReads, 1)
        XCTAssertEqual(location.positionCount, 1, "no new position")
        XCTAssertEqual(model.distance, .km50)
    }

    // MARK: - The lines of a dense row (M7-T105)

    func testTheSecondLineOfACoffeeRowIsTheLabelsOnOneLineOrNone() {
        XCTAssertEqual(CatalogueBrowse.secondLine(["Ethiopia", "Washed", "Light"]), "Ethiopia, Washed, Light")
        XCTAssertEqual(CatalogueBrowse.secondLine(["Ethiopia"]), "Ethiopia")
        XCTAssertNil(CatalogueBrowse.secondLine([]))
    }

    func testARoasterRowIsTheNameAndOneSmallLineWithTownAndDistance() throws {
        let en = try bundle("en")
        XCTAssertEqual(NearMeRules.line(city: "Potsdam", meters: 26_000, locale: Locale(identifier: "en_AU"), bundle: en), "Potsdam, about 26\u{00A0}km")
        XCTAssertEqual(NearMeRules.line(city: "Berlin", meters: 600, locale: Locale(identifier: "en_AU"), bundle: en), "In or near Berlin")
    }

    // MARK: - Texts

    func testTheLineSaysAboutWholeKilometresAndInOrNearUnderFive() throws {
        let en = try bundle("en")
        let de = try bundle("de")
        let metricEnglish = Locale(identifier: "en_AU")
        XCTAssertEqual(NearMeRules.line(city: "Munich", meters: 12_400, locale: metricEnglish, bundle: en), "Munich, about 12\u{00A0}km")
        XCTAssertEqual(NearMeRules.line(city: "München", meters: 12_400, locale: Locale(identifier: "de_DE"), bundle: de), "München, etwa 12\u{00A0}km")
        XCTAssertEqual(NearMeRules.line(city: "Munich", meters: 4_999, locale: metricEnglish, bundle: en), "In or near Munich")
        XCTAssertEqual(NearMeRules.line(city: "München", meters: 300, locale: Locale(identifier: "de_DE"), bundle: de), "In oder bei München")
        XCTAssertEqual(NearMeRules.line(city: "Munich", meters: 5_000, locale: metricEnglish, bundle: en), "Munich, about 5\u{00A0}km")
        XCTAssertEqual(NearMeRules.line(city: "Dallas", meters: 80_467, locale: Locale(identifier: "en_US"), bundle: en), "Dallas, about 50\u{00A0}mi")
    }

    func testVoiceOverReadsNameTownAndTheSpelledOutDistance() throws {
        let en = try bundle("en")
        let spoken = NearMeRules.spokenLabel(name: "Made-up Roastery", city: "Munich", meters: 12_400, locale: Locale(identifier: "en_AU"), bundle: en)
        XCTAssertEqual(spoken, "Made-up Roastery, Munich, about 12 kilometres")
        let close = NearMeRules.spokenLabel(name: "Made-up Roastery", city: "Munich", meters: 900, locale: Locale(identifier: "en_AU"), bundle: en)
        XCTAssertEqual(close, "Made-up Roastery, in or near Munich")
        let miles = NearMeRules.spokenLabel(name: "Made-up Roastery", city: "Dallas", meters: 16_093, locale: Locale(identifier: "en_US"), bundle: en)
        XCTAssertTrue(miles.hasPrefix("Made-up Roastery, Dallas, about 10 mile"), miles)
    }

    func testEveryNearMeAndGeoNamesStringIsInBothLanguages() throws {
        let keys = [
            "near.within.header", "near.centre", "near.unrecognised.header", "near.unrecognised.explain", "near.honest", "near.none %@", "near.distance.label", "settings.nearby.near_me_distance",
            "near.incomplete", "near.locating", "near.permission.ask", "near.permission.ask_button", "near.permission.denied",
            "near.permission.settings_button", "near.position_failed", "near.unavailable", "sources.geonames.name", "sources.geonames.data",
            "sources.link.geonames", "sources.link.cc_by",
        ]
        for language in ["en", "de"] {
            let bundle = try bundle(language)
            for key in keys {
                let value = bundle.localizedString(forKey: key, value: nil, table: nil)
                XCTAssertNotEqual(value, key, "\(language): \(key) is missing")
                XCTAssertFalse(value.isEmpty)
            }
        }
        let en = try bundle("en")
        XCTAssertEqual(en.localizedString(forKey: "near.honest", value: nil, table: nil), "Only roasters that CoffeeDB lists. Apple Maps finds others in the Nearby section.")
        XCTAssertEqual(NearMeRules.noneText("50\u{00A0}km", bundle: en), "CoffeeDB lists no roaster within 50\u{00A0}km of you.")
        XCTAssertEqual(NearMeRules.noneText("100\u{00A0}km", bundle: try bundle("de")), "CoffeeDB listet keine Rösterei im Umkreis von 100\u{00A0}km.")
        XCTAssertEqual(en.localizedString(forKey: "near.within.header", value: nil, table: nil), "Nearest first")
        XCTAssertEqual(en.localizedString(forKey: "near.distance.label", value: nil, table: nil), "Distance for roasters near me")
        XCTAssertEqual(en.localizedString(forKey: "settings.nearby.near_me_distance", value: nil, table: nil), "Roasters near me within")
        XCTAssertEqual(en.localizedString(forKey: "near.unrecognised.header", value: nil, table: nil), "Town not recognised")
        XCTAssertEqual(en.localizedString(forKey: "sources.link.geonames", value: nil, table: nil), "Contains data from GeoNames (geonames.org), CC BY 4.0")
    }

    func testTheGeoNamesCreditIsLinkedToGeoNamesAndItsLicence() throws {
        XCTAssertEqual(try XCTUnwrap(SourceLicence.geoNames.url).host(), "www.geonames.org")
        XCTAssertEqual(try XCTUnwrap(SourceLicence.attribution.url).absoluteString, "https://creativecommons.org/licenses/by/4.0/")
        XCTAssertEqual(SourceLicence.allCases.filter { source in source == .geoNames }.count, 1)
    }

    // MARK: - The model

    private final class Recorder: @unchecked Sendable {
        private let lock = NSLock()
        private var lines: [String] = []
        private var countries = 0

        func roaster(_ line: String) { lock.withLock { lines.append(line) } }
        func country() { lock.withLock { countries += 1 } }
        var roasterReads: [String] { lock.withLock { lines } }
        var countryReads: Int { lock.withLock { countries } }
    }

    private func okCountries() -> API.RoasterCountryList {
        API.RoasterCountryList(status: .ok, items: [
            API.RoasterCountry(countryId: id(1), label: "Germany", countryCode: "de"),
            API.RoasterCountry(countryId: id(2), label: "Austria", countryCode: "at"),
            API.RoasterCountry(countryId: id(3), label: "France", countryCode: "fr"),
        ])
    }

    private func store(table fixtureTable: CityTable?) -> CityTableStore {
        CityTableStore {
            guard let fixtureTable else { throw CityTableError.unreadable }
            return fixtureTable
        }
    }

    private func makeModel(
        _ location: FakeNearbyLocation,
        table fixtureTable: CityTable?,
        recorder: Recorder,
        session: CatalogueSession,
        countries: API.RoasterCountryList? = nil,
        distance: Vocabulary.RoasterRadius = .km100,
        townLocator: TownLocating? = nil,
        roasters: @escaping @MainActor (ResourceID, String?) async throws -> API.RoasterPage
    ) -> RoastersNearMeModel {
        let list = countries ?? okCountries()
        return RoastersNearMeModel(
            makeLocation: { location },
            tables: store(table: fixtureTable),
            session: session,
            locale: Locale(identifier: "en_GB"),
            distance: distance,
            readCountries: {
                recorder.country()
                return list
            },
            readRoasters: { countryID, cursor in
                recorder.roaster("\(countryID.rawValue) \(cursor ?? "-")")
                return try await roasters(countryID, cursor)
            },
            townLocator: townLocator
        )
    }

    private func wait(_ model: RoastersNearMeModel, until condition: (RoastersNearMeModel.Phase) -> Bool) async {
        for _ in 0..<400 where !condition(model.phase) {
            await Task.yield()
            try? await Task.sleep(for: .milliseconds(5))
        }
    }

    private func isFinished(_ phase: RoastersNearMeModel.Phase) -> Bool {
        switch phase {
        case .loaded, .failed, .unavailable, .needsPermission: return true
        case .locating, .loading: return false
        }
    }

    private func page(_ items: [API.RoasterSummary], next: String? = nil) -> API.RoasterPage {
        API.RoasterPage(items: items, nextCursor: next)
    }

    func testNothingIsReadBeforeTheScreenOpens() throws {
        let recorder = Recorder()
        let model = makeModel(FakeNearbyLocation(authorization: .allowed, coordinate: munich), table: try table(), recorder: recorder, session: try AccountStore.inMemory().catalogueSession) { _, _ in self.page([]) }
        XCTAssertEqual(model.phase, .locating)
        XCTAssertEqual(recorder.countryReads, 0)
        XCTAssertEqual(recorder.roasterReads, [])
    }

    func testOpeningReadsOnlyTheCountriesWithin100KmToTheEndOfTheirLists() async throws {
        let recorder = Recorder()
        let session = try AccountStore.inMemory().catalogueSession
        let model = makeModel(FakeNearbyLocation(authorization: .allowed, coordinate: munich), table: try table(), recorder: recorder, session: session) { countryID, cursor in
            if countryID.rawValue == self.id(1) {
                if cursor == nil {
                    return self.page([self.roaster(11, "Alpha Roastery", city: "München")], next: "c2")
                }
                return self.page([self.roaster(12, "Beta Roastery", city: "Augsburg")])
            }
            return self.page([self.roaster(21, "Inn Roastery", city: "Kufstein")])
        }
        model.open()
        await wait(model, until: isFinished)
        guard case .loaded(let content) = model.phase else {
            return XCTFail("not loaded: \(model.phase)")
        }
        XCTAssertEqual(content.within.map(\.roaster.name), ["Alpha Roastery", "Beta Roastery", "Inn Roastery"])
        XCTAssertEqual(recorder.roasterReads, ["\(id(1)) -", "\(id(1)) c2", "\(id(2)) -"], "Germany to the end, then Austria; France is far and never read")
        XCTAssertEqual(recorder.countryReads, 1)
        XCTAssertNil(session.roasterPage(country: id(1), cursor: nil), "the roaster lists are not held by the session: this screen keeps them in memory only")
        // Reading does not go on after the lists ended.
        try await Task.sleep(for: .milliseconds(50))
        XCTAssertEqual(recorder.roasterReads.count, 3)
    }

    func testTheSessionsHeldCountryListIsUsedWithoutAnotherRequest() async throws {
        let recorder = Recorder()
        let session = try AccountStore.inMemory().catalogueSession
        session.hold(okCountries())
        let model = makeModel(FakeNearbyLocation(authorization: .allowed, coordinate: munich), table: try table(), recorder: recorder, session: session) { _, _ in self.page([]) }
        model.open()
        await wait(model, until: isFinished)
        XCTAssertEqual(recorder.countryReads, 0)
        guard case .loaded(let content) = model.phase else {
            return XCTFail("not loaded: \(model.phase)")
        }
        XCTAssertTrue(content.within.isEmpty)
    }

    func testARepeatedCursorAndTheCapStopTheReading() async throws {
        let recorder = Recorder()
        let model = makeModel(FakeNearbyLocation(authorization: .allowed, coordinate: munich), table: try table(), recorder: recorder, session: try AccountStore.inMemory().catalogueSession) { countryID, cursor in
            if countryID.rawValue == self.id(1) {
                // Always the same next cursor: the list ends after the repeat.
                return self.page([self.roaster(cursor == nil ? 11 : 12, "Alpha \(cursor ?? "first")", city: nil)], next: "same")
            }
            var items: [API.RoasterSummary] = []
            let start = cursor.flatMap { text in Int(text.dropFirst(5)) } ?? 0
            for number in start..<(start + NearMeRules.pageSize) {
                items.append(self.roaster(5000 + number, "Roaster \(number)", city: nil))
            }
            return self.page(items, next: "more-\(start + NearMeRules.pageSize)")
        }
        model.open()
        await wait(model, until: isFinished)
        XCTAssertEqual(recorder.roasterReads.filter { line in line.hasPrefix(id(1)) }.count, 2, "the cursor read twice is not asked for again")
        // Austria's list is endless: it stops at the cap of 1,000 roasters, that is five pages of 200.
        XCTAssertEqual(recorder.roasterReads.filter { line in line.hasPrefix(id(2)) }.count, 5)
        guard case .loaded(let content) = model.phase else {
            return XCTFail("not loaded: \(model.phase)")
        }
        XCTAssertTrue(content.isIncomplete)
    }

    func testComingBackFromARoasterPageKeepsTheListAndMakesNoNewPositionOrRequest() async throws {
        let recorder = Recorder()
        let location = FakeNearbyLocation(authorization: .allowed, coordinate: munich)
        let model = makeModel(location, table: try table(), recorder: recorder, session: try AccountStore.inMemory().catalogueSession) { _, _ in
            self.page([self.roaster(11, "Alpha Roastery", city: "München")])
        }
        model.open()
        await wait(model, until: isFinished)
        guard case .loaded(let before) = model.phase else {
            return XCTFail("not loaded: \(model.phase)")
        }
        let reads = recorder.roasterReads.count
        // What the screen does when a roaster page opens over it and closes again.
        model.stop()
        model.open()
        try await Task.sleep(for: .milliseconds(50))
        XCTAssertEqual(model.phase, .loaded(before), "the list is still shown")
        XCTAssertEqual(recorder.roasterReads.count, reads, "no new roaster request")
        XCTAssertEqual(recorder.countryReads, 1)
        XCTAssertEqual(location.positionCount, 1, "no new position")
    }

    func testLeavingWhileReadingCancelsAndComingBackStartsAgain() async throws {
        let location = FakeNearbyLocation(authorization: .allowed, coordinate: munich)
        let model = makeModel(location, table: try table(), recorder: Recorder(), session: try AccountStore.inMemory().catalogueSession) { _, _ in
            try await Task.sleep(for: .seconds(5))
            return self.page([])
        }
        model.open()
        await wait(model, until: { phase in phase == .loading })
        model.stop()
        model.open()
        await wait(model, until: { phase in phase == .loading })
        XCTAssertEqual(model.phase, .loading, "a run that was cancelled starts again")
        model.stop()
    }

    func testAListThatStopsAtThePageLimitWithACursorPendingIsIncomplete() async throws {
        let model = makeModel(FakeNearbyLocation(authorization: .allowed, coordinate: munich), table: try table(), recorder: Recorder(), session: try AccountStore.inMemory().catalogueSession) { _, cursor in
            // Endless fresh cursors and a single new roaster per page: only the page limit stops it, far below the cap.
            let number = cursor.flatMap { text in Int(text.dropFirst(1)) } ?? 0
            return self.page([self.roaster(7000 + number, "R\(number)", city: nil)], next: "c\(number + 1)")
        }
        model.open()
        await wait(model, until: isFinished)
        guard case .loaded(let content) = model.phase else {
            return XCTFail("not loaded: \(model.phase)")
        }
        XCTAssertTrue(content.isIncomplete)
    }

    /// M14-T8: opening the screen asks nothing; its button asks, and the answer reads.
    func testNotDeterminedAsksOnlyFromTheButtonAndAnswersByReadingOnceAllowed() async throws {
        let recorder = Recorder()
        let location = FakeNearbyLocation(authorization: .notDetermined, coordinate: munich, grantsOnRequest: true)
        let model = makeModel(location, table: try table(), recorder: recorder, session: try AccountStore.inMemory().catalogueSession) { _, _ in self.page([]) }
        model.open()
        XCTAssertEqual(model.phase, .needsPermission(.notDetermined))
        XCTAssertEqual(location.requestCount, 0, "no prompt on opening")
        XCTAssertEqual(location.positionCount, 0, "no position before the tap")
        model.requestAuthorization()
        await wait(model, until: isFinished)
        XCTAssertEqual(location.requestCount, 1, "the system prompt once")
        guard case .loaded = model.phase else {
            return XCTFail("not loaded: \(model.phase)")
        }
    }

    func testDeniedShowsTheOneSentenceAndReadsNothing() async throws {
        let recorder = Recorder()
        let model = makeModel(FakeNearbyLocation(authorization: .denied, coordinate: munich), table: try table(), recorder: recorder, session: try AccountStore.inMemory().catalogueSession) { _, _ in self.page([]) }
        model.open()
        await wait(model, until: isFinished)
        XCTAssertEqual(model.phase, .needsPermission(.denied))
        XCTAssertEqual(recorder.countryReads, 0)
        XCTAssertEqual(recorder.roasterReads, [])
    }

    func testNotDeterminedThatStaysUndeterminedShowsTheAskState() async throws {
        let location = FakeNearbyLocation(authorization: .notDetermined, coordinate: munich, grantsOnRequest: false)
        let model = makeModel(location, table: try table(), recorder: Recorder(), session: try AccountStore.inMemory().catalogueSession) { _, _ in self.page([]) }
        model.open()
        XCTAssertEqual(model.phase, .needsPermission(.notDetermined))
        XCTAssertEqual(location.requestCount, 0)
        model.requestAuthorization()
        XCTAssertEqual(model.phase, .needsPermission(.notDetermined))
        XCTAssertEqual(location.requestCount, 1)
    }

    func testNoPositionIsAFailureThatRetryReadsAgain() async throws {
        let recorder = Recorder()
        let location = FakeNearbyLocation(authorization: .allowed, coordinate: nil)
        let model = makeModel(location, table: try table(), recorder: recorder, session: try AccountStore.inMemory().catalogueSession) { _, _ in self.page([]) }
        model.open()
        await wait(model, until: isFinished)
        XCTAssertEqual(model.phase, .failed(.position))
        location.coordinate = munich
        model.retry()
        await wait(model, until: { phase in phase != .failed(.position) && self.isFinished(phase) })
        guard case .loaded = model.phase else {
            return XCTFail("not loaded: \(model.phase)")
        }
    }

    func testAnUnreadableTableMeansNearMeIsNotAvailable() async throws {
        let model = makeModel(FakeNearbyLocation(authorization: .allowed, coordinate: munich), table: nil, recorder: Recorder(), session: try AccountStore.inMemory().catalogueSession) { _, _ in self.page([]) }
        model.open()
        await wait(model, until: isFinished)
        XCTAssertEqual(model.phase, .unavailable)
    }

    func testTheLookupBeingOffMeansNearMeIsNotAvailable() async throws {
        let off = API.RoasterCountryList(status: .notAvailable, items: [])
        let model = makeModel(FakeNearbyLocation(authorization: .allowed, coordinate: munich), table: try table(), recorder: Recorder(), session: try AccountStore.inMemory().catalogueSession, countries: off) { _, _ in self.page([]) }
        model.open()
        await wait(model, until: isFinished)
        XCTAssertEqual(model.phase, .unavailable)
    }

    func testAFailedListIsAFailureWithItsProblem() async throws {
        let model = makeModel(FakeNearbyLocation(authorization: .allowed, coordinate: munich), table: try table(), recorder: Recorder(), session: try AccountStore.inMemory().catalogueSession) { _, _ in throw URLError(.notConnectedToInternet) }
        model.open()
        await wait(model, until: isFinished)
        XCTAssertEqual(model.phase, .failed(.lists(.unreachable)))
    }

    // MARK: - What leaves the phone

    func testNoRequestCarriesTheCoordinateOrAnythingDerivedFromIt() async throws {
        let germany = id(1)
        let austria = id(2)
        let list = okCountries()
        let germanPage = [roaster(11, "Alpha Roastery", city: "München")]
        let austrianPage = [roaster(21, "Inn Roastery", city: "Kufstein")]
        let server = try StubServer { request in
            let json = ["Content-Type": "application/json"]
            if request.path == "/roaster_countries" {
                return StubResponse(status: 200, body: try JSONEncoder().encode(list), headers: json)
            }
            let countryID = request.queryItems.first { item in item.name == "country_id" }?.value
            let items = countryID == germany ? germanPage : austrianPage
            return StubResponse(status: 200, body: try JSONEncoder().encode(API.RoasterPage(items: items)), headers: json)
        }
        servers.append(server)
        let client = APIClient(baseURL: server.baseURL, tokenProvider: FakeTokenProvider(), session: server.makeSession(), imageCache: nil)
        let location = FakeNearbyLocation(authorization: .allowed, coordinate: munich)
        let model = RoastersNearMeModel(
            makeLocation: { location },
            tables: store(table: try table()),
            session: try AccountStore.inMemory().catalogueSession,
            locale: Locale(identifier: "en_GB"),
            distance: .km100,
            readCountries: { try await client.listRoasterCountries() },
            readRoasters: { countryID, cursor in try await client.listRoasters(countryID: countryID, cursor: cursor, limit: NearMeRules.pageSize) }
        )
        model.open()
        await wait(model, until: isFinished)
        guard case .loaded(let content) = model.phase else {
            return XCTFail("not loaded: \(model.phase)")
        }
        XCTAssertEqual(content.within.count, 2)

        let requests = server.requests
        XCTAssertEqual(requests.count, 3, "the country list and one page for each of the two countries")
        // The position, as numbers in any common form, and the names and distances derived from it.
        let forbidden = ["48.1", "48,1", "11.5", "11,5", "lat=", "lon=", "coord", "position", "location", "distance", "radius", "km", "M%C3%BCnchen", "Munich", "Kufstein"]
        for request in requests {
            XCTAssertEqual(request.method, "GET")
            XCTAssertNil(request.body, "no body: \(request.path)")
            XCTAssertTrue(["/roaster_countries", "/roasters"].contains(request.path), request.path)
            let names = request.queryItems.map(\.name)
            XCTAssertTrue(Set(names).isSubset(of: ["country_id", "limit", "cursor"]), "query names: \(names)")
            if request.path == "/roasters" {
                XCTAssertTrue([germany, austria].contains(request.queryItems.first { item in item.name == "country_id" }?.value ?? ""), "only a country id names a country")
                XCTAssertEqual(request.queryItems.first { item in item.name == "limit" }?.value, "200")
            } else {
                XCTAssertTrue(request.queryItems.isEmpty)
            }
            let url = request.url.absoluteString
            for word in forbidden {
                XCTAssertFalse(url.localizedCaseInsensitiveContains(word), "\(word) in \(url)")
            }
            let headers = request.headers.map { key, value in "\(key)=\(value)" }.joined(separator: " ")
            for number in ["48.1374", "11.5755", "48.14", "11.58"] {
                XCTAssertFalse(headers.contains(number), "\(number) in a header")
            }
        }
        // The token is the only thing that identifies the person; it is a fixed fake here.
        XCTAssertEqual(Set(requests.map(\.method)), ["GET"])
    }

    func testTheLimitOf200IsAllowedForRoastersOnly() async throws {
        XCTAssertEqual(APIClient.roasterLimitRange, 1...200)
        XCTAssertEqual(APIClient.limitRange, 1...100)
        let server = try StubServer { _ in StubResponse(status: 200, body: try JSONEncoder().encode(API.RoasterPage(items: [])), headers: ["Content-Type": "application/json"]) }
        servers.append(server)
        let client = APIClient(baseURL: server.baseURL, tokenProvider: FakeTokenProvider(), session: server.makeSession(), imageCache: nil)
        let countryID = try XCTUnwrap(ResourceID(id(1)))
        _ = try await client.listRoasters(countryID: countryID, limit: 200)
        do {
            _ = try await client.listRoasters(countryID: countryID, limit: 201)
            XCTFail("201 is out of range")
        } catch {
            XCTAssertEqual(error as? APIError, .invalidRequest)
        }
        let roasterID = try XCTUnwrap(ResourceID(id(5)))
        do {
            _ = try await client.listRoasterCoffees(roasterID, limit: 200)
            XCTFail("coffees keep 100")
        } catch {
            XCTAssertEqual(error as? APIError, .invalidRequest)
        }
    }

    // MARK: - Towns the table cannot place (M7-T106)

    private final class FakeTownLocator: TownLocating, @unchecked Sendable {
        private let lock = NSLock()
        private var asked: [TownQuery] = []
        private let answers: [String: NearbyCoordinate]

        init(_ answers: [String: NearbyCoordinate]) { self.answers = answers }

        var queries: [TownQuery] { lock.withLock { asked } }

        func coordinate(of town: TownQuery) async -> NearbyCoordinate? {
            lock.withLock { asked.append(town) }
            return answers[town.city]
        }
    }

    private func unplacedRoasters() -> [API.RoasterSummary] {
        [
            roaster(1, "Known Roastery", city: "München"),
            roaster(2, "Found Roastery", city: "Rheinmünster"),
            roaster(3, "Lost Roastery", city: "Nowhere"),
            roaster(4, "Twin Roastery", city: "Rheinmünster"),
            roaster(5, "No City Roastery", city: nil)
        ]
    }

    private func unplacedRead() -> [NearMeCountryRead] {
        [NearMeCountryRead(country: country(1, "DE"), roasters: unplacedRoasters())]
    }

    func testUnplacedTownsAreAskedOnceEachWithOnlyTownAndCountry() throws {
        let queries = NearMeRules.unplaced(reads: unplacedRead(), table: try table(), ownCountryCode: "DE")
        XCTAssertEqual(queries.map(\.city), ["Rheinmünster", "Nowhere"])
        XCTAssertEqual(Set(queries.map(\.countryCode)), ["DE"])
        let many = (0..<50).map { roaster(100 + $0, "R\($0)", city: "Town " + String(repeating: "x", count: $0 + 1)) }
        let capped = NearMeRules.unplaced(reads: [NearMeCountryRead(country: country(1, "DE"), roasters: many)], table: try table(), ownCountryCode: "DE")
        XCTAssertEqual(capped.count, NearMeRules.townLookupCap)
    }

    func testAResolvedTownIsPlacedAndAnUnresolvedOneStaysUnrecognised() throws {
        let found = NearbyCoordinate(latitude: 48.7, longitude: 11.6)
        let key = NearMeRules.townKey(countryCode: "DE", city: "Rheinmünster")
        let content = NearMeRules.arrange(reads: unplacedRead(), table: try table(), position: munich, ownCountryCode: "DE", radiusMeters: 100_000, resolved: [key: found])
        XCTAssertEqual(Set(content.within.map(\.roaster.name)), ["Known Roastery", "Found Roastery", "Twin Roastery"])
        XCTAssertEqual(Set(content.unrecognised.map(\.roaster.name)), ["Lost Roastery", "No City Roastery"])
    }

    func testTheModelAsksTheLocatorForUnplacedTownsAfterTheListIsShown() async throws {
        let locator = FakeTownLocator(["Rheinmünster": NearbyCoordinate(latitude: 48.7, longitude: 11.6)])
        let location = FakeNearbyLocation(authorization: .allowed, coordinate: munich)
        let roasters = unplacedRoasters()
        let model = makeModel(location, table: try table(), recorder: Recorder(), session: try AccountStore.inMemory().catalogueSession, townLocator: locator) { countryID, _ in
            self.page(countryID.rawValue == self.id(1) ? roasters : [])
        }
        model.open()
        await wait(model, until: { phase in
            if case .loaded(let content) = phase { return content.within.contains { $0.roaster.name == "Found Roastery" } }
            return false
        })
        guard case .loaded(let content) = model.phase else { return XCTFail("not loaded: \(model.phase)") }
        XCTAssertTrue(content.within.contains { $0.roaster.name == "Found Roastery" })
        XCTAssertTrue(content.unrecognised.contains { $0.roaster.name == "Lost Roastery" })
        // Only the town text and the country code were handed over: no position, no roaster.
        XCTAssertEqual(Set(locator.queries.map(\.city)), ["Rheinmünster", "Nowhere"])
        XCTAssertEqual(Set(locator.queries.map(\.countryCode)), ["DE"])
    }

    func testWithoutAnAnswerTheRoasterStaysUnrecognisedAndNothingElseChanges() async throws {
        let locator = FakeTownLocator([:])
        let location = FakeNearbyLocation(authorization: .allowed, coordinate: munich)
        let roasters = unplacedRoasters()
        let model = makeModel(location, table: try table(), recorder: Recorder(), session: try AccountStore.inMemory().catalogueSession, townLocator: locator) { countryID, _ in
            self.page(countryID.rawValue == self.id(1) ? roasters : [])
        }
        model.open()
        await wait(model, until: isFinished)
        for _ in 0..<100 where locator.queries.count < 2 {
            try? await Task.sleep(for: .milliseconds(10))
        }
        try? await Task.sleep(for: .milliseconds(50))
        guard case .loaded(let content) = model.phase else { return XCTFail("not loaded: \(model.phase)") }
        XCTAssertEqual(content.within.map(\.roaster.name), ["Known Roastery"])
        XCTAssertTrue(content.unrecognised.contains { $0.roaster.name == "Found Roastery" })
    }

    // MARK: - The Apple Maps locator (M7-T106)

    private final class FakeSearch: TownSearching, @unchecked Sendable {
        private let lock = NSLock()
        private var count = 0
        let hits: [TownSearchHit]
        let fails: Bool
        init(_ hits: [TownSearchHit], fails: Bool = false) { self.hits = hits; self.fails = fails }
        var calls: Int { lock.withLock { count } }
        func search(query: String) async throws -> [TownSearchHit] {
            lock.withLock { count += 1 }
            if fails { throw CityTableError.unreadable }
            return hits
        }
    }

    private final class MemoryCache: TownCacheStoring, @unchecked Sendable {
        private let lock = NSLock()
        private var table: [String: NearbyCoordinate]
        init(_ table: [String: NearbyCoordinate] = [:]) { self.table = table }
        var current: [String: NearbyCoordinate] { lock.withLock { table } }
        func load() -> [String: NearbyCoordinate] { current }
        func save(_ newTable: [String: NearbyCoordinate]) { lock.withLock { table = newTable } }
    }

    private func hit(_ name: String, _ locality: String, _ country: String, _ lat: Double) -> TownSearchHit {
        TownSearchHit(name: name, locality: locality, countryCode: country, coordinate: NearbyCoordinate(latitude: lat, longitude: 8))
    }

    func testTheLocatorRejectsAResultInTheWrongCountry() async {
        let search = FakeSearch([hit("Rheinmünster", "Rheinmünster", "FR", 48.0)])
        let cache = MemoryCache()
        let found = await MapKitTownLocator(searching: search, cache: cache).coordinate(of: TownQuery(countryCode: "DE", city: "Rheinmünster"))
        XCTAssertNil(found)
        XCTAssertTrue(cache.current.isEmpty, "nothing found, nothing kept")
    }

    func testTheLocatorPrefersTheResultNamedLikeTheTownAndFallsBackToTheFirstInTheCountry() async {
        let hits = [hit("Other", "Elsewhere", "DE", 50.0), hit("Emmerich", "Emmerich am Rhein", "DE", 51.8)]
        let query = TownQuery(countryCode: "DE", city: "Emmerich am Rhein")
        let preferred = await MapKitTownLocator(searching: FakeSearch(hits), cache: MemoryCache()).coordinate(of: query)
        XCTAssertEqual(preferred?.latitude, 51.8)
        let fallback = await MapKitTownLocator(searching: FakeSearch([hit("A", "B", "DE", 49.0), hit("C", "D", "DE", 48.0)]), cache: MemoryCache()).coordinate(of: query)
        XCTAssertEqual(fallback?.latitude, 49.0)
    }

    func testAFailedSearchKeepsNothingAndACachedTownAsksNothing() async {
        let query = TownQuery(countryCode: "DE", city: "Rheinmünster")
        let offline = MemoryCache()
        let none = await MapKitTownLocator(searching: FakeSearch([], fails: true), cache: offline).coordinate(of: query)
        XCTAssertNil(none)
        XCTAssertTrue(offline.current.isEmpty)
        let key = NearMeRules.townKey(countryCode: "DE", city: "Rheinmünster")
        let stored = MemoryCache([key: NearbyCoordinate(latitude: 48.7, longitude: 8.1)])
        let search = FakeSearch([])
        let locator = MapKitTownLocator(searching: search, cache: stored)
        XCTAssertTrue(locator.isCached(query))
        let cached = await locator.coordinate(of: query)
        XCTAssertEqual(cached?.latitude, 48.7)
        XCTAssertEqual(search.calls, 0)
    }

    func testTheCacheIsClearedWhenItHoldsThreeHundredTowns() async {
        var full: [String: NearbyCoordinate] = [:]
        for index in 0..<MapKitTownLocator.cacheLimit {
            full["DE|town \(index)"] = NearbyCoordinate(latitude: 1, longitude: 1)
        }
        let cache = MemoryCache(full)
        let found = await MapKitTownLocator(searching: FakeSearch([hit("New", "New", "DE", 47.0)]), cache: cache).coordinate(of: TownQuery(countryCode: "DE", city: "New"))
        XCTAssertEqual(found?.latitude, 47.0)
        XCTAssertEqual(cache.current.count, 1, "cleared, then the new town")
    }

    func testCachedTownsDoNotCountAgainstTheLimitOfTwenty() throws {
        let many = (0..<30).map { roaster(100 + $0, "R\($0)", city: "Town " + String(repeating: "x", count: $0 + 1)) }
        let read = [NearMeCountryRead(country: country(1, "DE"), roasters: many)]
        let cachedCities = Set(many.prefix(20).compactMap(\.city))
        let queries = NearMeRules.unplaced(reads: read, table: try table(), ownCountryCode: "DE", isCached: { cachedCities.contains($0.city) })
        XCTAssertEqual(queries.count, 30, "the 20 cached ones and the 10 that still need Apple")
        XCTAssertEqual(queries.filter { !cachedCities.contains($0.city) }.count, 10)
    }
}
#endif
