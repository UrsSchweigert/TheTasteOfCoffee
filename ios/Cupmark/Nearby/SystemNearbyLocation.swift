import CoreLocation
import Foundation

/// The device's position through `CLLocationManager` (M2-T73b): when in use only, one position
/// per request, no background location, nothing kept.
@MainActor
final class SystemNearbyLocation: NSObject, NearbyLocationProviding, CLLocationManagerDelegate {
    private let manager = CLLocationManager()
    private var waiting: CheckedContinuation<NearbyCoordinate, Error>?
    var onAuthorizationChange: (@MainActor (NearbyAuthorization) -> Void)?

    override init() {
        super.init()
        manager.delegate = self
        // A hundred metres is enough for a search radius of 250 m and more, and saves the battery.
        manager.desiredAccuracy = kCLLocationAccuracyHundredMeters
    }

    var authorization: NearbyAuthorization {
        Self.authorization(manager.authorizationStatus)
    }

    nonisolated static func authorization(_ status: CLAuthorizationStatus) -> NearbyAuthorization {
        switch status {
        case .notDetermined: return .notDetermined
        case .authorizedWhenInUse, .authorizedAlways: return .allowed
        default: return .denied
        }
    }

    func requestWhenInUseAuthorization() {
        guard manager.authorizationStatus == .notDetermined else { return }
        manager.requestWhenInUseAuthorization()
    }

    func currentCoordinate() async throws -> NearbyCoordinate {
        // A request still waiting is ended first, so a continuation is never resumed twice.
        finish(.failure(CLError(.locationUnknown)))
        return try await withCheckedThrowingContinuation { continuation in
            waiting = continuation
            manager.requestLocation()
        }
    }

    private func finish(_ result: Result<NearbyCoordinate, Error>) {
        guard let continuation = waiting else { return }
        waiting = nil
        continuation.resume(with: result)
    }

    nonisolated func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        guard let last = locations.last else { return }
        let coordinate = NearbyCoordinate(latitude: last.coordinate.latitude, longitude: last.coordinate.longitude)
        Task { @MainActor in
            self.finish(.success(coordinate))
        }
    }

    nonisolated func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
        Task { @MainActor in
            self.finish(.failure(error))
        }
    }

    nonisolated func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        let status = Self.authorization(manager.authorizationStatus)
        Task { @MainActor in
            self.onAuthorizationChange?(status)
        }
    }
}
