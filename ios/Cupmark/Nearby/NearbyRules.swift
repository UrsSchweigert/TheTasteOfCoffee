import Foundation

/// The pure rules of the nearby strips (M2-T73b): distance, order, limits and the state of the
/// section. No MapKit, no CoreLocation, no UI, so all of it is unit-tested.
enum NearbyRules {
    /// At most this many tiles in a strip (MapKit returns about 25 at most).
    static let maximumPlaces = 25

    /// The radius of "More Artisans" (ADR 0070): 100 km. Pinned by a test to `km_100` of `roaster_radii` in the vocabulary.
    static let roasterListRadiusMeters = 100_000

    /// Mean earth radius in metres (haversine).
    private static let earthRadius = 6_371_000.0

    /// Great-circle distance in metres.
    static func distance(from a: NearbyCoordinate, to b: NearbyCoordinate) -> Double {
        let toRadians = Double.pi / 180
        let latitudeA = a.latitude * toRadians
        let latitudeB = b.latitude * toRadians
        let dLatitude = (b.latitude - a.latitude) * toRadians
        let dLongitude = (b.longitude - a.longitude) * toRadians
        let h = sin(dLatitude / 2) * sin(dLatitude / 2)
            + cos(latitudeA) * cos(latitudeB) * sin(dLongitude / 2) * sin(dLongitude / 2)
        return 2 * earthRadius * asin(min(1, sqrt(h)))
    }

    /// The places within `radiusMeters`, nearest first (ties by name, then id, so the order is
    /// stable), one per normalised name (the closer one stays), at most `limit` after that. A place without a name is left out.
    static func arranged(_ places: [NearbyPlace], radiusMeters: Int, limit: Int = maximumPlaces) -> [NearbyPlace] {
        var seen = Set<String>()
        let kept = places.filter { place in
            seen.insert(place.id).inserted && place.distanceMeters <= Double(radiusMeters) && !place.name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        }
        let sorted = kept.sorted { left, right in
            if left.distanceMeters != right.distanceMeters {
                return left.distanceMeters < right.distanceMeters
            }
            if left.name != right.name {
                return left.name < right.name
            }
            return left.id < right.id
        }
        // Sorted nearest first, so the first of a name is the closer one.
        var names = Set<String>()
        let distinct = sorted.filter { names.insert(normalizedName($0.name)).inserted }
        return Array(distinct.prefix(max(limit, 0)))
    }

    /// Both strips at once (M2-T89): each arranged on its own, then a name that is in both strips stays only
    /// in the strip where the place is closer; on an exact tie the roaster wins. The limit is applied last, to each strip.
    static func arrangedStrips(
        roasters: [NearbyPlace],
        roasterRadiusMeters: Int,
        coffeeShops: [NearbyPlace],
        coffeeShopRadiusMeters: Int,
        limit: Int = maximumPlaces
    ) -> (roasters: [NearbyPlace], coffeeShops: [NearbyPlace]) {
        let roasterList = arranged(roasters, radiusMeters: roasterRadiusMeters, limit: Int.max)
        let shopList = arranged(coffeeShops, radiusMeters: coffeeShopRadiusMeters, limit: Int.max)
        var roasterDistances: [String: Double] = [:]
        for place in roasterList {
            roasterDistances[normalizedName(place.name)] = place.distanceMeters
        }
        var shopDistances: [String: Double] = [:]
        for place in shopList {
            shopDistances[normalizedName(place.name)] = place.distanceMeters
        }
        let keptRoasters = roasterList.filter { place in
            guard let shopDistance = shopDistances[normalizedName(place.name)] else { return true }
            return place.distanceMeters <= shopDistance
        }
        let keptShops = shopList.filter { place in
            guard let roasterDistance = roasterDistances[normalizedName(place.name)] else { return true }
            return place.distanceMeters < roasterDistance
        }
        let count = max(limit, 0)
        return (Array(keptRoasters.prefix(count)), Array(keptShops.prefix(count)))
    }

    // MARK: Name and background (M2-T89)

    /// How many roast photos there are (`NearbyRoast01` to `NearbyRoast50`).
    static let backgroundCount = 50

    /// A name to compare and to hash: trimmed, diacritics and case folded, lower case, runs of white space as one space.
    /// "Café  MÜLLER " and "cafe muller" are the same name.
    static func normalizedName(_ name: String) -> String {
        let folded = name
            .trimmingCharacters(in: .whitespacesAndNewlines)
            .folding(options: [.diacriticInsensitive, .caseInsensitive], locale: nil)
            .lowercased()
        return folded
            .components(separatedBy: .whitespacesAndNewlines)
            .filter { !$0.isEmpty }
            .joined(separator: " ")
    }

    /// FNV-1a, 64 bit, over the UTF-8 bytes. Not `hashValue`: that is random per launch, and a name must
    /// get the same photo on every launch and every device.
    static func fnv1a64(_ text: String) -> UInt64 {
        var hash: UInt64 = 14_695_981_039_346_656_037
        for byte in text.utf8 {
            hash ^= UInt64(byte)
            hash = hash &* 1_099_511_628_211
        }
        return hash
    }

    /// The roast photo of a place, 0 to 49 (0 is `NearbyRoast01`): the hash of the normalised name modulo 50.
    static func backgroundIndex(forName name: String) -> Int {
        Int(fnv1a64(normalizedName(name)) % UInt64(backgroundCount))
    }

    /// The distance as text in the locale's system: "350 m", "1.2 km", "0.4 mi", "300 ft".
    /// The unit abbreviations are the same in English and German.
    static func distanceText(meters: Double, locale: Locale) -> String {
        let nonBreaking = "\u{00A0}"
        let formatter = NumberFormatter()
        formatter.locale = locale
        formatter.numberStyle = .decimal
        func number(_ value: Double, decimals: Int) -> String {
            formatter.minimumFractionDigits = decimals
            formatter.maximumFractionDigits = decimals
            return formatter.string(from: NSNumber(value: value)) ?? String(value)
        }
        let metres = max(meters, 0)
        if locale.measurementSystem == .metric {
            // To 10 m: a position is never more exact than that. Rounded first, so 999 m is "1 km", not "1,000 m".
            let rounded = (metres / 10).rounded() * 10
            if rounded < 1000 {
                return number(rounded, decimals: 0) + nonBreaking + "m"
            }
            let km = metres / 1000
            return number(km, decimals: km < 10 ? 1 : 0) + nonBreaking + "km"
        }
        let feet = metres * 3.280_839_895
        let roundedFeet = (feet / 10).rounded() * 10
        if roundedFeet < 530 {
            return number(roundedFeet, decimals: 0) + nonBreaking + "ft"
        }
        let miles = metres / 1609.344
        return number(miles, decimals: miles < 10 ? 1 : 0) + nonBreaking + "mi"
    }

    /// A website the person may open: https with a host, without a user or a password, nil otherwise (M14-T71). The
    /// link opens in Safari when tapped; nothing is loaded from it.
    static func httpsWebsite(_ url: URL?) -> URL? {
        guard let url, url.scheme?.lowercased() == "https", url.user == nil, url.password == nil,
              let host = url.host(percentEncoded: false), !host.isEmpty else {
            return nil
        }
        return url
    }

    /// The host of a website as the short text a link shows: "example.com" (a leading "www." is left out); nil without one.
    static func websiteHost(_ url: URL?) -> String? {
        guard let host = url?.host(percentEncoded: false), !host.isEmpty else {
            return nil
        }
        return host.hasPrefix("www.") ? String(host.dropFirst(4)) : host
    }

    /// The parts that are there, separated by commas.
    static func joined(_ parts: [String]) -> String {
        parts.filter { !$0.isEmpty }.joined(separator: ", ")
    }

    /// The VoiceOver label of a tile: name, city, address and distance (the tile shows only name and city).
    static func accessibilityLabel(_ place: NearbyPlace, locale: Locale) -> String {
        [place.name, place.city, place.address, distanceText(meters: place.distanceMeters, locale: locale)]
            .filter { !$0.isEmpty }
            .joined(separator: ", ")
    }
}

/// Whether the device may use its position (`restricted` counts as denied).
enum NearbyAuthorization: Equatable, Sendable {
    case notDetermined
    case denied
    case allowed
}

/// What one strip shows.
enum NearbyStripContent: Equatable, Sendable {
    case searching
    case places([NearbyPlace])
    case empty
    case failed(NearbyFailure)

    /// Whether the strip is on the screen: a strip whose search worked and found nothing is not shown at all (M2-T89).
    var isShown: Bool { self != .empty }
}

/// What the whole section shows.
enum NearbySectionState: Equatable, Sendable {
    /// Switched off in Settings: nothing at all.
    case hidden
    /// No permission: one tile with a button.
    case needsPermission(NearbyAuthorization)
    /// The two strips.
    case strips

    static func make(isShown: Bool, authorization: NearbyAuthorization) -> NearbySectionState {
        guard isShown else { return .hidden }
        return authorization == .allowed ? .strips : .needsPermission(authorization)
    }

    /// Whether the system prompt is due (M14-T8, ADR 0074 (e)): only after a tap on the tile's button, with the
    /// section switched on and the status still undetermined. Never on its own: without the tap it is false in
    /// every state, so the first showing of the title screen asks nothing.
    static func shouldAsk(isShown: Bool, authorization: NearbyAuthorization, tapped: Bool) -> Bool {
        tapped && isShown && authorization == .notDetermined
    }
}

extension NearbyStripContent {
    /// The strip for a finished search: arranged, empty when nothing is left, or the failure.
    static func make(_ result: Result<[NearbyPlace], NearbySearchError>, radiusMeters: Int) -> NearbyStripContent {
        switch result {
        case .success(let places):
            let arranged = NearbyRules.arranged(places, radiusMeters: radiusMeters)
            return arranged.isEmpty ? .empty : .places(arranged)
        case .failure(.failure(let failure)):
            return .failed(failure)
        }
    }

    /// Both strips for the two finished searches (M2-T89): a place that is in both is kept only in the strip where it is
    /// closer (the roaster on a tie). A failed search is its failure and takes no part in that.
    static func makePair(
        roasters: Result<[NearbyPlace], NearbySearchError>,
        roasterRadiusMeters: Int,
        coffeeShops: Result<[NearbyPlace], NearbySearchError>,
        coffeeShopRadiusMeters: Int
    ) -> (roasters: NearbyStripContent, coffeeShops: NearbyStripContent) {
        var roasterPlaces: [NearbyPlace] = []
        var shopPlaces: [NearbyPlace] = []
        if case .success(let places) = roasters { roasterPlaces = places }
        if case .success(let places) = coffeeShops { shopPlaces = places }
        let strips = NearbyRules.arrangedStrips(
            roasters: roasterPlaces,
            roasterRadiusMeters: roasterRadiusMeters,
            coffeeShops: shopPlaces,
            coffeeShopRadiusMeters: coffeeShopRadiusMeters
        )
        func content(_ result: Result<[NearbyPlace], NearbySearchError>, _ arranged: [NearbyPlace]) -> NearbyStripContent {
            switch result {
            case .success:
                return arranged.isEmpty ? .empty : .places(arranged)
            case .failure(.failure(let failure)):
                return .failed(failure)
            }
        }
        return (content(roasters, strips.roasters), content(coffeeShops, strips.coffeeShops))
    }
}
