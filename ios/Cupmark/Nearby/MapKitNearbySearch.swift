import Foundation
import MapKit

/// The search on the device with `MKLocalSearch` (M2-T73b). The query goes to Apple's map service
/// as MapKit always does; the app keeps nothing of the answer and sends it nowhere else.
///
/// - Coffee shops: a points-of-interest search with the `cafe` category within the radius.
/// - Roasters: MapKit has no roaster category, so natural-language searches with fixed phrases (`roasterPhrases`, from
///   the catalogue in both languages, never typed by the user) in the region, one search per phrase, run together and
///   merged (M14-T70). One phrase found little: a natural-language search is a relevance ranking with about 25 results,
///   and the region only biases it, so a phrase in the other language or a second word for the same trade is needed.
struct MapKitNearbySearch: NearbyPlaceSearching {
    /// The roaster search phrases, read when the search starts.
    let roasterPhrases: @Sendable () -> [String]

    init(roasterPhrases: @escaping @Sendable () -> [String] = { NearbyRoasterPhrases.all() }) {
        self.roasterPhrases = roasterPhrases
    }

    func search(kind: NearbyKind, around: NearbyCoordinate, radiusMeters: Int) async throws -> [NearbyPlace] {
        let center = CLLocationCoordinate2D(latitude: around.latitude, longitude: around.longitude)
        switch kind {
        case .coffeeShop:
            let request = MKLocalPointsOfInterestRequest(center: center, radius: MapKitNearbySearch.pointsOfInterestRadius(radiusMeters))
            request.pointOfInterestFilter = MKPointOfInterestFilter(including: [.cafe])
            let answer = await MapKitNearbySearch.answer(MKLocalSearch(request: request), kind: kind, around: around)
            return try answer.get()
        case .roaster:
            let phrases = roasterPhrases()
            let answers = await withTaskGroup(of: (Int, MapKitNearbySearch.Answer).self, returning: [MapKitNearbySearch.Answer].self) { group in
                for (index, phrase) in phrases.enumerated() {
                    group.addTask {
                        let request = MKLocalSearch.Request()
                        request.naturalLanguageQuery = phrase
                        request.region = MKCoordinateRegion(
                            center: center,
                            latitudinalMeters: CLLocationDistance(radiusMeters) * 2,
                            longitudinalMeters: CLLocationDistance(radiusMeters) * 2
                        )
                        request.resultTypes = .pointOfInterest
                        return (index, await MapKitNearbySearch.answer(MKLocalSearch(request: request), kind: kind, around: around))
                    }
                }
                var collected: [(Int, MapKitNearbySearch.Answer)] = []
                for await item in group {
                    collected.append(item)
                }
                return collected.sorted { $0.0 < $1.0 }.map(\.1)
            }
            return try MapKitNearbySearch.merged(answers).get()
        }
    }

    /// The radius a points-of-interest request may carry (M14-T80): never more than Apple's maximum
    /// (`MKLocalPointsOfInterestRequest.maxRadius`, 2,000 m). "Roasters near you" asks for cafés within 50 or 100 km; a
    /// request over the maximum is outside what MapKit documents and may be refused, so it is asked at the maximum
    /// (Apple returns only the nearest cafés, about 50 and well inside 2 km in a town, either way).
    static func pointsOfInterestRadius(_ radiusMeters: Int) -> CLLocationDistance {
        min(max(CLLocationDistance(radiusMeters), 1), MKLocalPointsOfInterestRequest.maxRadius)
    }

    /// One search's answer: its places, or the failure the screen shows.
    typealias Answer = Result<[NearbyPlace], NearbySearchError>

    /// The places of one search, or its failure. "Nothing found" is an empty list.
    private static func answer(_ search: MKLocalSearch, kind: NearbyKind, around: NearbyCoordinate) async -> Answer {
        do {
            let response = try await search.start()
            return .success(places(response.mapItems, kind: kind, around: around))
        } catch {
            if let mapped = mapped(error) {
                return .failure(mapped)
            }
            return .success([])
        }
    }

    /// The answers of several searches as one: the places of each in order, one per id (the first answer keeps it).
    /// The searches failed only when every one of them failed; then the first failure stands for them all.
    static func merged(_ answers: [Answer]) -> Answer {
        var successes: [[NearbyPlace]] = []
        var firstFailure: NearbySearchError?
        for answer in answers {
            switch answer {
            case .success(let places):
                successes.append(places)
            case .failure(let error):
                if firstFailure == nil { firstFailure = error }
            }
        }
        guard !successes.isEmpty else {
            return .failure(firstFailure ?? .failure(.unavailable))
        }
        var seen = Set<String>()
        var places: [NearbyPlace] = []
        for list in successes {
            for place in list where seen.insert(place.id).inserted {
                places.append(place)
            }
        }
        return .success(places)
    }

    /// The places of the map items as the app keeps them in memory: name, town, address and the position.
    static func places(_ items: [MKMapItem], kind: NearbyKind, around: NearbyCoordinate) -> [NearbyPlace] {
        items.map { item in
            let coordinate = NearbyCoordinate(
                latitude: item.placemark.coordinate.latitude,
                longitude: item.placemark.coordinate.longitude
            )
            let name = item.name ?? ""
            return NearbyPlace(
                id: "\(coordinate.latitude),\(coordinate.longitude),\(name)",
                kind: kind,
                name: name,
                address: addressLine(item.placemark),
                city: item.placemark.locality ?? "",
                coordinate: coordinate,
                distanceMeters: NearbyRules.distance(from: around, to: coordinate),
                mapItemIdentifier: identifier(of: item),
                website: NearbyRules.httpsWebsite(item.url)
            )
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

/// The fixed phrases that find roasters (M14-T70): each language's two phrases from the String Catalog, read from that
/// language's own `.lproj`, so both languages are searched whatever the app's language (a German roaster is often named
/// in German on a phone set to English, and the other way round). Never typed by the user.
enum NearbyRoasterPhrases {
    /// The catalogue keys: the main phrase and a second word for the same trade.
    static let keys = ["nearby.roaster_phrase", "nearby.roaster_phrase_alt"]
    /// The languages the catalogue has, in the order the phrases are searched.
    static let languages = ["en", "de"]

    /// Every phrase of every language, once each, in catalogue order. A key a bundle does not have is left out.
    static func all(bundle: Bundle = .main) -> [String] {
        var phrases: [String] = []
        for language in languages {
            guard let path = bundle.path(forResource: language, ofType: "lproj"), let languageBundle = Bundle(path: path) else {
                continue
            }
            for key in keys {
                let phrase = languageBundle.localizedString(forKey: key, value: nil, table: nil)
                // A missing key comes back as the key itself: never sent to Apple.
                guard phrase != key, !phrase.isEmpty, !phrases.contains(phrase) else { continue }
                phrases.append(phrase)
            }
        }
        return phrases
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
