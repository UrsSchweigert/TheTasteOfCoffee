import Foundation
import OSLog

/// One place of the bundled GeoNames table (M7-T87, ADR 0070 point 5).
struct CityPlace: Equatable, Sendable {
    let countryCode: String
    let name: String
    /// Empty in the file when equal to the name; here it is always set.
    let asciiName: String
    let coordinate: NearbyCoordinate
    let population: Int
    /// Latin-script alternate names, only for places of 100,000 people or more.
    let alternateNames: [String]
}

/// The city table as read from `contracts/reference/cities.v1.tsv`: places by country code. Reference data, not vocabulary.
struct CityTable: Sendable {
    /// The file name in the bundle (`contracts/reference/cities.v1.tsv`, referenced by the Xcode project, not copied).
    static let resourceName = "cities.v1"
    static let resourceExtension = "tsv"

    let placesByCountry: [String: [CityPlace]]

    static let empty = CityTable(placesByCountry: [:])

    var isEmpty: Bool { placesByCountry.isEmpty }

    /// The places of one country (upper case code), empty for an unknown one.
    func places(inCountry code: String) -> [CityPlace] {
        placesByCountry[code.uppercased()] ?? []
    }

    /// The country codes of every place within `radiusMeters` of `position`, sorted.
    func countryCodes(near position: NearbyCoordinate, radiusMeters: Double) -> [String] {
        // One degree of latitude is about 111 km; places further apart in latitude cannot be in range.
        let latitudeSpan = radiusMeters / 111_000 + 0.02
        var found = Set<String>()
        for (code, places) in placesByCountry {
            for place in places {
                if abs(place.coordinate.latitude - position.latitude) > latitudeSpan { continue }
                if NearbyRules.distance(from: position, to: place.coordinate) <= radiusMeters {
                    found.insert(code)
                    break
                }
            }
        }
        return found.sorted()
    }

    /// The country of the place nearest to `position`, nil for an empty table.
    func nearestCountryCode(to position: NearbyCoordinate) -> String? {
        var best: (code: String, meters: Double)?
        for (code, places) in placesByCountry {
            for place in places {
                let meters = NearbyRules.distance(from: position, to: place.coordinate)
                if best == nil || meters < (best?.meters ?? Double.infinity) {
                    best = (code, meters)
                }
            }
        }
        return best?.code
    }

    // MARK: - Parsing

    /// Parses the file: `#` lines are comments, the line starting `name` is the column header, `=XX` starts the places of
    /// country XX, every other line is `name, ascii_name, lat, lon, population, alternate_names` separated by tabs.
    /// A row that cannot be read is left out; a file without any place throws.
    static func parse(_ text: String) throws -> CityTable {
        var result: [String: [CityPlace]] = [:]
        var country = ""
        var count = 0
        for line in text.split(separator: "\n", omittingEmptySubsequences: true) {
            if line.hasPrefix("#") { continue }
            if line.hasPrefix("=") {
                country = String(line.dropFirst()).trimmingCharacters(in: .whitespaces).uppercased()
                continue
            }
            if country.isEmpty { continue }
            let fields = line.split(separator: "\t", omittingEmptySubsequences: false)
            if fields.count < 4 { continue }
            guard let latitude = Double(fields[2]), let longitude = Double(fields[3]) else { continue }
            let name = String(fields[0])
            if name.isEmpty { continue }
            let ascii = fields[1].isEmpty ? name : String(fields[1])
            var population = 0
            if fields.count > 4, let value = Int(fields[4]) {
                population = value
            }
            var alternates: [String] = []
            if fields.count > 5 {
                alternates = fields[5].split(separator: "|").map { String($0) }
            }
            let place = CityPlace(
                countryCode: country,
                name: name,
                asciiName: ascii,
                coordinate: NearbyCoordinate(latitude: latitude, longitude: longitude),
                population: population,
                alternateNames: alternates
            )
            result[country, default: []].append(place)
            count += 1
        }
        if count == 0 { throw CityTableError.noPlaces }
        return CityTable(placesByCountry: result)
    }

    static func load(from bundle: Bundle) throws -> CityTable {
        guard let url = bundle.url(forResource: resourceName, withExtension: resourceExtension) else {
            throw CityTableError.missingResource
        }
        let data: Data
        do {
            data = try Data(contentsOf: url)
        } catch {
            throw CityTableError.unreadable
        }
        guard let text = String(data: data, encoding: .utf8) else { throw CityTableError.unreadable }
        return try parse(text)
    }
}

enum CityTableError: Error, Equatable {
    case missingResource
    case unreadable
    case noPlaces
}

/// Reads the table lazily, off the main thread, once per session. A file that cannot be used means "near me is not
/// available": `table()` returns nil and the failure is not retried within the session.
actor CityTableStore {
    static let shared = CityTableStore { try CityTable.load(from: .main) }

    private let reader: @Sendable () throws -> CityTable
    private var task: Task<CityTable?, Never>?
    private(set) var readCount = 0

    init(reader: @escaping @Sendable () throws -> CityTable) {
        self.reader = reader
    }

    func table() async -> CityTable? {
        if let task {
            return await task.value
        }
        readCount += 1
        let reader = self.reader
        let created = Task.detached(priority: .utility) { () -> CityTable? in
            do {
                return try reader()
            } catch {
                Logger(subsystem: "Cupmark", category: "CityTable").error("The bundled city table could not be used; near me is not available.")
                return nil
            }
        }
        task = created
        return await created.value
    }
}
