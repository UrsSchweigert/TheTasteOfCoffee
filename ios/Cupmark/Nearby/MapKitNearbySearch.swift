import Foundation
import MapKit

/// The search on the device with `MKLocalSearch` (M2-T73b). The query goes to Apple's map service
/// as MapKit always does; the app keeps nothing of the answer and sends it nowhere else.
///
/// - Coffee shops: a points-of-interest search with the `cafe` category within the radius.
/// - Roasters: MapKit has no roaster category, so a natural-language search with a fixed phrase
///   (`phrase`, from the catalogue per language, never typed by the user) in the region.
struct MapKitNearbySearch: NearbyPlaceSearching {
    /// The roaster search phrase, read when the search starts so it follows the app's language.
    let roasterPhrase: @Sendable () -> String

    init(roasterPhrase: @escaping @Sendable () -> String = { L10n.nearbyRoasterPhrase() }) {
        self.roasterPhrase = roasterPhrase
    }

    func search(kind: NearbyKind, around: NearbyCoordinate, radiusMeters: Int) async throws -> [NearbyPlace] {
        let center = CLLocationCoordinate2D(latitude: around.latitude, longitude: around.longitude)
        let search: MKLocalSearch
        switch kind {
        case .coffeeShop:
            let request = MKLocalPointsOfInterestRequest(center: center, radius: CLLocationDistance(radiusMeters))
            request.pointOfInterestFilter = MKPointOfInterestFilter(including: [.cafe])
            search = MKLocalSearch(request: request)
        case .roaster:
            let request = MKLocalSearch.Request()
            request.naturalLanguageQuery = roasterPhrase()
            request.region = MKCoordinateRegion(
                center: center,
                latitudinalMeters: CLLocationDistance(radiusMeters) * 2,
                longitudinalMeters: CLLocationDistance(radiusMeters) * 2
            )
            request.resultTypes = .pointOfInterest
            search = MKLocalSearch(request: request)
        }
        do {
            let response = try await search.start()
            return response.mapItems.map { item in
                let coordinate = NearbyCoordinate(
                    latitude: item.placemark.coordinate.latitude,
                    longitude: item.placemark.coordinate.longitude
                )
                let name = item.name ?? ""
                return NearbyPlace(
                    id: "\(coordinate.latitude),\(coordinate.longitude),\(name)",
                    kind: kind,
                    name: name,
                    address: MapKitNearbySearch.addressLine(item.placemark),
                    city: item.placemark.locality ?? "",
                    coordinate: coordinate,
                    distanceMeters: NearbyRules.distance(from: around, to: coordinate),
                    mapItemIdentifier: MapKitNearbySearch.identifier(of: item)
                )
            }
        } catch {
            if let mapped = MapKitNearbySearch.mapped(error) {
                throw mapped
            }
            // "Nothing found" is an error of MapKit, and an empty list for the screen.
            return []
        }
    }

    /// The raw value of the item's `MKMapItem.Identifier`, nothing else of it. The identifier exists from iOS 18;
    /// before that a place has none and so no private note.
    private static func identifier(of item: MKMapItem) -> String? {
        if #available(iOS 18.0, *) {
            return item.identifier?.rawValue
        }
        return nil
    }

    /// The failure for an error of the search, or nil when it only means that nothing was found.
    static func mapped(_ error: Error) -> NearbySearchError? {
        if let mapError = error as? MKError {
            if let underlying = (mapError as NSError).userInfo[NSUnderlyingErrorKey] as? URLError,
               underlying.code == .notConnectedToInternet || underlying.code == .networkConnectionLost {
                return .failure(.offline)
            }
            switch mapError.code {
            case .placemarkNotFound:
                return nil
            case .loadingThrottled:
                return .failure(.throttled)
            default:
                return .failure(.unavailable)
            }
        }
        // MapKit may wrap the network error as the underlying error of its own.
        let urlError = (error as? URLError) ?? ((error as NSError).userInfo[NSUnderlyingErrorKey] as? URLError)
        if let urlError, urlError.code == .notConnectedToInternet || urlError.code == .networkConnectionLost {
            return .failure(.offline)
        }
        return .failure(.unavailable)
    }

    /// "Street 5", from what the placemark has (the city is its own field since M2-T89).
    private static func addressLine(_ placemark: MKPlacemark) -> String {
        [placemark.thoroughfare, placemark.subThoroughfare].compactMap { $0 }.joined(separator: " ")
    }
}

/// Opens a place in Apple Maps (the tile's tap).
enum NearbyMaps {
    @MainActor
    static func open(_ place: NearbyPlace) {
        let placemark = MKPlacemark(coordinate: CLLocationCoordinate2D(latitude: place.coordinate.latitude, longitude: place.coordinate.longitude))
        let item = MKMapItem(placemark: placemark)
        item.name = place.name
        item.openInMaps()
    }
}
