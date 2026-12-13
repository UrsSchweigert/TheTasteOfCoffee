#if DEBUG
import Foundation

/// What a `-CupmarkUITestNearby` launch pretends (M2-T73b): the fixed position and search of the
/// nearby section. No real location, no MapKit and no network are used.
enum UITestNearbyMode: String, CaseIterable, Sendable {
    /// Location allowed; three roasters and three coffee shops.
    case places
    /// Location allowed; as `places`, plus an Apple place that is the CoffeeDB fixture's Potsdam roaster under a German
    /// legal name (M7-T122): shown once, as the CoffeeDB entry.
    case mixed
    /// Location allowed; the searches find nothing: both strips are gone and the section shows nothing.
    case empty
    /// Location allowed; only roasters are found: the coffee shop strip is gone.
    case roastersOnly = "roasters-only"
    /// Location allowed; one name is in both strips (in another case): it stays once, where it is closer.
    case duplicates
    /// Location allowed; two roasters, one with a short name and one with a name that wraps to two lines: the
    /// tiles must be equally tall (M2-T99).
    case uneven
    /// Location allowed; the searches fail (offline).
    case error
    /// Location allowed; as `places`, but the first café search fails (offline) and every later one answers (M14-T80).
    case cafesFlaky = "cafes-flaky"
    /// Location refused: the permission tile.
    case denied
    /// Location not asked yet and the app has not asked: the permission tile, and no prompt until its button is
    /// tapped (M14-T8); the fake's prompt answers "allow".
    case undetermined
    /// Location still not determined after the app asked once (for example the prompt was dismissed): the
    /// permission tile, whose button shows the prompt, which answers "allow".
    case undeterminedAsked = "undetermined-asked"
    /// The device's own location permission (`SystemNearbyLocation`), so a UI test sees the real system prompt
    /// (M14-T8); the search is the fixture.
    case system
}

/// A fixed position (`NearbyLocationProviding`). `grantsOnRequest` makes the prompt answer "allow" at once.
@MainActor
final class FakeNearbyLocation: NearbyLocationProviding {
    var authorization: NearbyAuthorization
    var onAuthorizationChange: (@MainActor (NearbyAuthorization) -> Void)?
    /// What `currentCoordinate()` gives; nil throws.
    var coordinate: NearbyCoordinate?
    var grantsOnRequest: Bool
    private(set) var requestCount = 0
    /// How many positions were taken (a test checks that coming back to a screen takes none).
    private(set) var positionCount = 0

    init(authorization: NearbyAuthorization, coordinate: NearbyCoordinate? = FakeNearbyLocation.berlin, grantsOnRequest: Bool = false) {
        self.authorization = authorization
        self.coordinate = coordinate
        self.grantsOnRequest = grantsOnRequest
    }

    static let berlin = NearbyCoordinate(latitude: 52.52, longitude: 13.405)

    func requestWhenInUseAuthorization() {
        guard authorization == .notDetermined else { return }
        requestCount += 1
        if grantsOnRequest {
            authorization = .allowed
            onAuthorizationChange?(.allowed)
        }
    }

    func currentCoordinate() async throws -> NearbyCoordinate {
        positionCount += 1
        guard let coordinate else {
            throw NearbySearchError.failure(.unavailable)
        }
        return coordinate
    }
}

/// The fixture, except that the first café search of "Roasters near you" fails (offline) and every later one answers
/// (M14-T80): the cafés switch shows its failure line and the next switch on lists the cafés. That screen asks for cafés
/// farther than the home strip's largest distance (2 km), so the home strip's own café search does not use up the failure.
final class FlakyCafeSearch: NearbyPlaceSearching, @unchecked Sendable {
    private let lock = NSLock()
    private var cafeSearches = 0
    private let answers: FakeNearbySearch

    init(answers: FakeNearbySearch = .fixture) {
        self.answers = answers
    }

    func search(kind: NearbyKind, around: NearbyCoordinate, radiusMeters: Int) async throws -> [NearbyPlace] {
        if kind == .coffeeShop, radiusMeters > 2000 {
            let first = lock.withLock { () -> Bool in
                cafeSearches += 1
                return cafeSearches == 1
            }
            if first {
                throw NearbySearchError.failure(.offline)
            }
        }
        return try await answers.search(kind: kind, around: around, radiusMeters: radiusMeters)
    }
}

/// A fixed search (`NearbyPlaceSearching`): the same answer to every call of a kind, or an error.
struct FakeNearbySearch: NearbyPlaceSearching {
    var places: [NearbyKind: [NearbyPlace]]
    var error: NearbySearchError?

    func search(kind: NearbyKind, around: NearbyCoordinate, radiusMeters: Int) async throws -> [NearbyPlace] {
        if let error {
            throw error
        }
        return places[kind] ?? []
    }

    /// Made-up places, deliberately out of order: distances in metres 1,200 / 20,000 / 8,000 for the roasters
    /// (the default radius is 50 km) and 150 / 700 / 400 for the coffee shops (default 1 km).
    static let fixture = FakeNearbySearch(places: [
        .roaster: [
            // Carries a website (M14-T71): the list shows its link row, the one a UI test taps.
            place(.roaster, "Fixture Roastery B", 20_000, website: URL(string: "https://roastery.example/fixture")),
            place(.roaster, "Fixture Roastery A", 1_200),
            place(.roaster, "Fixture Roastery C", 8_000),
        ],
        .coffeeShop: [
            place(.coffeeShop, "Fixture Cafe B", 700),
            place(.coffeeShop, "Fixture Cafe A", 150),
            place(.coffeeShop, "Fixture Cafe C", 400),
        ],
    ], error: nil)

    /// Berlin is the launch's position; the Potsdam place's pin is in Potsdam, so it matches the CoffeeDB roaster there.
    static let mixed = FakeNearbySearch(places: [
        .roaster: [
            place(.roaster, "Fixture Roastery A", 1_200),
            NearbyPlace(
                id: "mixed-potsdam", kind: .roaster, name: "Mokiva Potsdam Kaffeer\u{00F6}sterei GmbH", address: "Fixture Street 2", city: "Potsdam",
                coordinate: NearbyCoordinate(latitude: 52.40, longitude: 13.06), distanceMeters: 27_000, mapItemIdentifier: "FIXTUREMixedPotsdam"
            ),
        ],
    ], error: nil)

    /// A short name and a long one that wraps (M2-T99).
    static let uneven = FakeNearbySearch(places: [
        .roaster: [
            place(.roaster, "Short Roastery", 1_000, city: "Ulm"),
            place(.roaster, "A Roastery With A Remarkably Long Name That Wraps Over Two Lines", 2_000),
        ],
        .coffeeShop: [
            place(.coffeeShop, "Brief Cafe", 100, city: "Ulm"),
            place(.coffeeShop, "A Coffee Shop With A Remarkably Long Name That Wraps Over Two Lines", 200),
        ],
    ], error: nil)

    /// Only roasters: the coffee shop search finds nothing.
    static let roastersOnly = FakeNearbySearch(places: [
        .roaster: [place(.roaster, "Fixture Roastery A", 1_200)],
    ], error: nil)

    /// "Twin Place" is a roaster at 500 m and "twin place" a coffee shop at 300 m (the coffee shop stays); "Tie Place"
    /// is at 600 m in both (the roaster stays). "Solo Roastery" and "Solo Cafe" are alone.
    static let duplicates = FakeNearbySearch(places: [
        .roaster: [
            place(.roaster, "Twin Place", 500),
            place(.roaster, "Tie Place", 600),
            place(.roaster, "Solo Roastery", 800),
        ],
        .coffeeShop: [
            place(.coffeeShop, "twin place", 300),
            place(.coffeeShop, "TIE PLACE", 600),
            place(.coffeeShop, "Solo Cafe", 100),
        ],
    ], error: nil)

    fileprivate static func place(_ kind: NearbyKind, _ name: String, _ distance: Double, city: String = "Fixture City", website: URL? = nil) -> NearbyPlace {
        NearbyPlace(
            id: name,
            kind: kind,
            name: name,
            address: "Fixture Street 1",
            city: city,
            coordinate: NearbyCoordinate(latitude: 52.52, longitude: 13.405),
            distanceMeters: distance,
            // A raw `MKMapItem.Identifier`-shaped value, so the tile opens its sheet with the note row (M4-T20).
            mapItemIdentifier: "FIXTURE" + name.filter { character in character.isLetter || character.isNumber },
            website: website
        )
    }
}

extension NearbyServices {
    /// The services of a launch: the fakes of `mode`, or the section switched off for none.
    @MainActor
    static func uiTest(_ mode: UITestNearbyMode?) -> NearbyServices {
        let settings = NearbySettingsModel(settings: UITestFixtures.nearbySettings(shown: mode != nil))
        let search: FakeNearbySearch
        let authorization: NearbyAuthorization
        if mode == .cafesFlaky {
            return NearbyServices(
                settings: settings,
                makeLocation: { FakeNearbyLocation(authorization: .allowed, grantsOnRequest: true) },
                search: FlakyCafeSearch()
            )
        }
        switch mode {
        case .places, .none:
            search = .fixture
            authorization = .allowed
        case .mixed:
            search = .mixed
            authorization = .allowed
        case .empty:
            search = FakeNearbySearch(places: [:], error: nil)
            authorization = .allowed
        case .roastersOnly:
            search = .roastersOnly
            authorization = .allowed
        case .duplicates:
            search = .duplicates
            authorization = .allowed
        case .uneven:
            search = .uneven
            authorization = .allowed
        case .error:
            search = FakeNearbySearch(places: [:], error: .failure(.offline))
            authorization = .allowed
        case .cafesFlaky:
            // Returned above with its own search.
            search = .fixture
            authorization = .allowed
        case .denied:
            search = .fixture
            authorization = .denied
        case .undetermined, .undeterminedAsked, .system:
            search = .fixture
            authorization = .notDetermined
        }
        if mode == .system {
            return NearbyServices(settings: settings, makeLocation: { SystemNearbyLocation() }, search: FakeNearbySearch.fixture)
        }
        if mode == .undeterminedAsked {
            settings.hasAskedForLocation = true
        }
        return NearbyServices(
            settings: settings,
            makeLocation: { FakeNearbyLocation(authorization: authorization, grantsOnRequest: true) },
            search: search
        )
    }
}
#endif
