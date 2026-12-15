import SwiftUI

/// What searches for places.
protocol NearbyPlaceSearching: Sendable {
    /// The places of `kind` within `radiusMeters` of `around`, in any order (the rules arrange
    /// them). Throws `NearbySearchError`.
    func search(kind: NearbyKind, around: NearbyCoordinate, radiusMeters: Int) async throws -> [NearbyPlace]
}

/// The device's position, behind a protocol so tests use a fixed one. When-in-use only, no
/// background location.
@MainActor
protocol NearbyLocationProviding: AnyObject {
    var authorization: NearbyAuthorization { get }
    /// Called when the authorisation changes (the answer to the prompt, or a change in Settings).
    var onAuthorizationChange: (@MainActor (NearbyAuthorization) -> Void)? { get set }
    /// Shows the system prompt; does nothing unless the status is not determined.
    func requestWhenInUseAuthorization()
    /// One position, once. Throws when there is none.
    func currentCoordinate() async throws -> NearbyCoordinate
}

/// The settings, the position and the search as the screens get them (an environment value, so
/// the UI-test launch can put fixed ones in the place of the real ones).
struct NearbyServices {
    let settings: NearbySettingsModel
    let makeLocation: @MainActor () -> NearbyLocationProviding
    let search: NearbyPlaceSearching
    /// Places a roaster's town the city table does not know (M7-T106); nil in a launch that must not ask Apple Maps.
    var townLocator: TownLocating?
}

extension NearbyServices {
    /// The real ones: the device's settings, `CLLocationManager` and `MKLocalSearch`.
    @MainActor
    static func live() -> NearbyServices {
        NearbyServices(
            settings: NearbySettingsModel(),
            makeLocation: { SystemNearbyLocation() },
            search: MapKitNearbySearch(),
            townLocator: MapKitTownLocator()
        )
    }
}

private struct NearbyServicesKey: EnvironmentKey {
    static var defaultValue: NearbyServices? { nil }
}

extension EnvironmentValues {
    /// Nil until the app (or a UI-test launch) provides them; `ShelfRoot` then makes the real ones.
    var nearbyServices: NearbyServices? {
        get { self[NearbyServicesKey.self] }
        set { self[NearbyServicesKey.self] = newValue }
    }
}
