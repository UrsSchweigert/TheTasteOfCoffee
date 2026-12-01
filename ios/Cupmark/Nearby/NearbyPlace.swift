import Foundation

/// What a nearby strip lists (M2-T73b).
enum NearbyKind: String, CaseIterable, Sendable {
    case roaster
    case coffeeShop
}

/// A position on the device, as plain numbers (no CoreLocation type in the pure logic).
struct NearbyCoordinate: Equatable, Sendable {
    let latitude: Double
    let longitude: Double
}

/// One place of a search result. Shown, never stored, cached or sent anywhere (Apple's terms for
/// map data; invariant 1: no place string is ever in the API). `name` and `address` are untrusted
/// text from the map service: they are shown with `Text(verbatim:)` and nothing else. `city` (M2-T89) is the same
/// kind of text, the placemark's locality.
struct NearbyPlace: Identifiable, Equatable, Sendable {
    /// Only for the list of one screen; made from the position and the name, so not stored anywhere.
    let id: String
    let kind: NearbyKind
    let name: String
    /// The street and number, may be empty. Not on the tile; read by VoiceOver.
    let address: String
    /// The city (the placemark's locality), may be empty: the tile then shows the name on one line.
    let city: String
    let coordinate: NearbyCoordinate
    /// Metres from the device's position when it was searched.
    let distanceMeters: Double
}

/// Why a search gave no list.
enum NearbyFailure: Equatable, Sendable {
    /// No connection.
    case offline
    /// The map service asked the app to slow down.
    case throttled
    /// Anything else, including no position.
    case unavailable
}

/// What a search throws; `NearbyFailure` is what the screen shows.
enum NearbySearchError: Error, Equatable, Sendable {
    case failure(NearbyFailure)
}
