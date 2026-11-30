import Foundation

/// The pure rules of the nearby strips (M2-T73b): distance, order, limits and the state of the
/// section. No MapKit, no CoreLocation, no UI, so all of it is unit-tested.
enum NearbyRules {
    /// At most this many tiles in a strip (MapKit returns about 25 at most).
    static let maximumPlaces = 25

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
    /// stable), at most `limit`. A place without a name is left out.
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
        return Array(sorted.prefix(max(limit, 0)))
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

    /// The VoiceOver label of a tile: name, address and distance.
    static func accessibilityLabel(_ place: NearbyPlace, locale: Locale) -> String {
        [place.name, place.address, distanceText(meters: place.distanceMeters, locale: locale)]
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

    /// Whether the permission prompt is due: switched on, never asked by this app, still undetermined.
    static func shouldAsk(isShown: Bool, authorization: NearbyAuthorization, alreadyAsked: Bool) -> Bool {
        isShown && authorization == .notDetermined && !alreadyAsked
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
}
