import Foundation
import MapKit

/// One result of a town search, as far as the pick needs it.
struct TownSearchHit: Equatable, Sendable {
    let name: String
    let locality: String
    let countryCode: String
    let coordinate: NearbyCoordinate
}

/// The search behind the locator, so tests need no Apple Maps. Throws when there is no answer (offline).
protocol TownSearching: Sendable {
    func search(query: String) async throws -> [TownSearchHit]
}

/// The on-phone store of found towns, keyed by `NearMeRules.townKey`.
protocol TownCacheStoring: Sendable {
    func load() -> [String: NearbyCoordinate]
    func save(_ table: [String: NearbyCoordinate])
}

/// Apple Maps through `MKLocalSearch`: address results, no region (so no position).
struct MapKitTownSearch: TownSearching {
    func search(query: String) async throws -> [TownSearchHit] {
        let request = MKLocalSearch.Request()
        request.naturalLanguageQuery = query
        request.resultTypes = .address
        let response = try await MKLocalSearch(request: request).start()
        return response.mapItems.map { item in
            TownSearchHit(
                name: item.name ?? "",
                locality: item.placemark.locality ?? "",
                countryCode: item.placemark.isoCountryCode ?? "",
                coordinate: NearbyCoordinate(latitude: item.placemark.coordinate.latitude, longitude: item.placemark.coordinate.longitude)
            )
        }
    }
}

/// The cache in the app's defaults (reason CA92.1 of the privacy manifest): latitude and longitude per key.
struct DefaultsTownCache: TownCacheStoring {
    static let defaultsKey = "nearby.townCache.v1"

    func load() -> [String: NearbyCoordinate] {
        guard let table = UserDefaults.standard.dictionary(forKey: Self.defaultsKey) as? [String: [Double]] else {
            return [:]
        }
        var result: [String: NearbyCoordinate] = [:]
        for (key, pair) in table where pair.count == 2 {
            result[key] = NearbyCoordinate(latitude: pair[0], longitude: pair[1])
        }
        return result
    }

    func save(_ table: [String: NearbyCoordinate]) {
        var raw: [String: [Double]] = [:]
        for (key, value) in table {
            raw[key] = [value.latitude, value.longitude]
        }
        UserDefaults.standard.set(raw, forKey: Self.defaultsKey)
    }
}

/// Places a roaster's town that the city table does not know, with Apple Maps (M7-T106, ADR 0070 addendum).
///
/// What goes to Apple is the roaster's own town text and its country, as a search such as "Rheinmünster, Germany". The app
/// adds no position to the request (no region is set); Apple still sees the phone's IP address, as with any MapKit call.
/// The answer, a town's coordinate, is kept on the phone only and is never sent to our server. A failed or empty search
/// (no network, no result) is not kept, so the roaster stays in the unrecognised group and is tried again next time.
struct MapKitTownLocator: TownLocating {
    /// The most towns kept; when it is full the cache is cleared and starts again.
    static let cacheLimit = 300

    let searching: TownSearching
    let cache: TownCacheStoring

    init(searching: TownSearching = MapKitTownSearch(), cache: TownCacheStoring = DefaultsTownCache()) {
        self.searching = searching
        self.cache = cache
    }

    func isCached(_ town: TownQuery) -> Bool {
        cache.load()[NearMeRules.townKey(countryCode: town.countryCode, city: town.city)] != nil
    }

    func coordinate(of town: TownQuery) async -> NearbyCoordinate? {
        let key = NearMeRules.townKey(countryCode: town.countryCode, city: town.city)
        if let cached = cache.load()[key] {
            return cached
        }
        let country = Locale.current.localizedString(forRegionCode: town.countryCode) ?? town.countryCode
        let hits: [TownSearchHit]
        do {
            hits = try await searching.search(query: town.city + ", " + country)
        } catch {
            return nil
        }
        guard let found = Self.pick(from: hits, town: town) else {
            return nil
        }
        var table = cache.load()
        if table.count >= Self.cacheLimit {
            table = [:]
        }
        table[key] = found
        cache.save(table)
        return found
    }

    /// Only a result in the roaster's country. Among those, one whose locality or name is the town's base name (the text
    /// before a qualifier, "Emmerich am Rhein" is "Emmerich"); else the first one in the country.
    static func pick(from hits: [TownSearchHit], town: TownQuery) -> NearbyCoordinate? {
        let inCountry = hits.filter { $0.countryCode.uppercased() == town.countryCode.uppercased() }
        let base = RoasterCityMatcher.baseBeforeQualifier(town.city) ?? town.city
        let wanted = [RoasterCityMatcher.tableKey(town.city), RoasterCityMatcher.tableKey(base)]
        let match = inCountry.first { hit in
            wanted.contains(RoasterCityMatcher.tableKey(hit.locality)) || wanted.contains(RoasterCityMatcher.tableKey(hit.name))
        }
        return (match ?? inCountry.first)?.coordinate
    }
}
