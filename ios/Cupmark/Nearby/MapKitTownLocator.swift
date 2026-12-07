import Foundation
import MapKit

/// Places a roaster's town that the city table does not know, with Apple Maps (M7-T106, ADR 0070 addendum).
///
/// What goes to Apple is the roaster's own town text and its country, as a search such as "Rheinmünster, Germany". The
/// person's position is not part of the request (no region is set). The answer, a town's coordinate, is kept on the phone
/// only, in the app's defaults, and is never sent to our server. A failed or empty search (no network, no result) is not
/// kept, so the roaster stays in the unrecognised group and is tried again next time.
struct MapKitTownLocator: TownLocating {
    static let defaultsKey = "nearby.townCache.v1"
    /// The most towns kept; when it is full the cache is cleared and starts again.
    static let cacheLimit = 300

    func coordinate(of town: TownQuery) async -> NearbyCoordinate? {
        let key = NearMeRules.townKey(countryCode: town.countryCode, city: town.city)
        if let cached = Self.cached(key) {
            return cached
        }
        let request = MKLocalSearch.Request()
        let country = Locale.current.localizedString(forRegionCode: town.countryCode) ?? town.countryCode
        request.naturalLanguageQuery = town.city + ", " + country
        request.resultTypes = .address
        do {
            let response = try await MKLocalSearch(request: request).start()
            for item in response.mapItems where item.placemark.isoCountryCode?.uppercased() == town.countryCode.uppercased() {
                let found = NearbyCoordinate(latitude: item.placemark.coordinate.latitude, longitude: item.placemark.coordinate.longitude)
                Self.store(found, key: key)
                return found
            }
        } catch {
            return nil
        }
        return nil
    }

    private static func cached(_ key: String) -> NearbyCoordinate? {
        guard let table = UserDefaults.standard.dictionary(forKey: defaultsKey) as? [String: [Double]],
              let pair = table[key], pair.count == 2 else {
            return nil
        }
        return NearbyCoordinate(latitude: pair[0], longitude: pair[1])
    }

    private static func store(_ coordinate: NearbyCoordinate, key: String) {
        var table = (UserDefaults.standard.dictionary(forKey: defaultsKey) as? [String: [Double]]) ?? [:]
        if table.count >= cacheLimit {
            table = [:]
        }
        table[key] = [coordinate.latitude, coordinate.longitude]
        UserDefaults.standard.set(table, forKey: defaultsKey)
    }
}
