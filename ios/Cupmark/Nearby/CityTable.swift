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
///
/// The file is 5.8 MB and about 150,000 places, so it is not turned into objects as a whole (M7-T88): the raw bytes are kept
/// (memory-mapped when the system allows), one scan finds the `=XX` sections and keeps only each place's latitude and
/// longitude as `Float` pairs, which is all that "the countries within 100 km" and "the country nearest to the position"
/// need. `CityPlace` objects are made on demand for one country (`places(inCountry:)`), that is for the two or three
/// countries around the position and the own one.
struct CityTable: Sendable {
    /// The file name in the bundle (`contracts/reference/cities.v1.tsv`, referenced by the Xcode project, not copied).
    static let resourceName = "cities.v1"
    static let resourceExtension = "tsv"

    private let data: Data
    /// The byte ranges of each country's lines (the rows between its `=XX` line and the next one).
    private let sections: [String: [Range<Int>]]
    /// Latitude and longitude of every readable row of a country, interleaved.
    private let coordinates: [String: [Float]]

    static let empty = CityTable(data: Data(), sections: [:], coordinates: [:])

    private init(data: Data, sections: [String: [Range<Int>]], coordinates: [String: [Float]]) {
        self.data = data
        self.sections = sections
        self.coordinates = coordinates
    }

    var isEmpty: Bool { coordinates.isEmpty }

    /// How many places with a readable position the scan found in a country (for tests: it must equal `places(inCountry:)`).
    func scannedPlaceCount(inCountry code: String) -> Int {
        (coordinates[code.uppercased()]?.count ?? 0) / 2
    }

    /// The codes of the countries the table has places for, sorted.
    var countries: [String] { coordinates.keys.sorted() }

    /// The places of one country (upper case code), empty for an unknown one. Made on each call: a caller that needs them
    /// more than once keeps them.
    func places(inCountry code: String) -> [CityPlace] {
        let code = code.uppercased()
        guard let ranges = sections[code] else {
            return []
        }
        var result: [CityPlace] = []
        for range in ranges {
            let text = String(decoding: data[range], as: UTF8.self)
            for line in text.split(separator: "\n", omittingEmptySubsequences: true) {
                if let place = CityTable.place(from: line, country: code) {
                    result.append(place)
                }
            }
        }
        return result
    }

    /// The country codes of every place within `radiusMeters` of `position`, sorted.
    func countryCodes(near position: NearbyCoordinate, radiusMeters: Double) -> [String] {
        // One degree of latitude is about 111 km; places further apart in latitude cannot be in range.
        let latitudeSpan = radiusMeters / 111_000 + 0.02
        var found = Set<String>()
        for (code, pairs) in coordinates {
            var index = 0
            while index + 1 < pairs.count {
                let latitude = Double(pairs[index])
                let longitude = Double(pairs[index + 1])
                index += 2
                if abs(latitude - position.latitude) > latitudeSpan { continue }
                if NearbyRules.distance(from: position, to: NearbyCoordinate(latitude: latitude, longitude: longitude)) <= radiusMeters {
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
        for (code, pairs) in coordinates {
            var index = 0
            while index + 1 < pairs.count {
                let place = NearbyCoordinate(latitude: Double(pairs[index]), longitude: Double(pairs[index + 1]))
                index += 2
                let meters = NearbyRules.distance(from: position, to: place)
                if best == nil || meters < (best?.meters ?? Double.infinity) {
                    best = (code, meters)
                }
            }
        }
        return best?.code
    }

    // MARK: - Parsing

    /// The header line of the columns (`name`, then a tab); skipped explicitly.
    private static let headerPrefix = "name\t"

    /// One row: `name, ascii_name, lat, lon, population, alternate_names` separated by tabs. A row that cannot be read is nil.
    private static func place(from line: Substring, country: String) -> CityPlace? {
        if line.hasPrefix("#") || line.hasPrefix("=") || line.hasPrefix(headerPrefix) { return nil }
        let fields = line.split(separator: "\t", omittingEmptySubsequences: false)
        if fields.count < 4 { return nil }
        guard let latitude = Double(fields[2]), let longitude = Double(fields[3]) else { return nil }
        let name = String(fields[0])
        if name.isEmpty { return nil }
        let ascii = fields[1].isEmpty ? name : String(fields[1])
        var population = 0
        if fields.count > 4, let value = Int(fields[4]) {
            population = value
        }
        var alternates: [String] = []
        if fields.count > 5 {
            alternates = fields[5].split(separator: "|").map { String($0) }
        }
        return CityPlace(
            countryCode: country,
            name: name,
            asciiName: ascii,
            coordinate: NearbyCoordinate(latitude: latitude, longitude: longitude),
            population: population,
            alternateNames: alternates
        )
    }

    static func parse(_ text: String) throws -> CityTable {
        try parse(data: Data(text.utf8))
    }

    /// Scans the bytes once: `#` lines are comments, the line starting `name` and a tab is the column header, `=XX` starts
    /// the places of country XX, every other line is a row. A row that cannot be read is left out; a file without any place
    /// throws.
    static func parse(data: Data) throws -> CityTable {
        // The ranges are byte offsets: a slice with another start index is copied to one that starts at 0 (a whole file,
        // possibly memory-mapped, is not copied).
        let data = data.startIndex == 0 ? data : Data(data)
        let scan = data.withUnsafeBytes { bytes in
            CityTable.scan(bytes)
        }
        if scan.count == 0 { throw CityTableError.noPlaces }
        return CityTable(data: data, sections: scan.sections, coordinates: scan.coordinates)
    }

    private struct Scan {
        var sections: [String: [Range<Int>]] = [:]
        var coordinates: [String: [Float]] = [:]
        var count = 0
    }

    private static func scan(_ bytes: UnsafeRawBufferPointer) -> Scan {
        var result = Scan()
        let end = bytes.count
        let newline = UInt8(ascii: "\n")
        var country = ""
        var rangeStart = 0
        var lineStart = 0
        while lineStart < end {
            var lineEnd = lineStart
            while lineEnd < end && bytes[lineEnd] != newline {
                lineEnd += 1
            }
            if lineEnd > lineStart {
                let first = bytes[lineStart]
                if first == UInt8(ascii: "=") {
                    if !country.isEmpty {
                        result.sections[country, default: []].append(rangeStart..<lineStart)
                    }
                    let name = String(decoding: UnsafeRawBufferPointer(rebasing: bytes[(lineStart + 1)..<lineEnd]), as: UTF8.self)
                    country = name.trimmingCharacters(in: .whitespaces).uppercased()
                    rangeStart = min(lineEnd + 1, end)
                } else if first != UInt8(ascii: "#"), !country.isEmpty, !isHeader(bytes, lineStart, lineEnd),
                          let pair = coordinatePair(bytes, lineStart, lineEnd) {
                    result.coordinates[country, default: []].append(pair.latitude)
                    result.coordinates[country, default: []].append(pair.longitude)
                    result.count += 1
                }
            }
            lineStart = lineEnd + 1
        }
        if !country.isEmpty {
            result.sections[country, default: []].append(rangeStart..<end)
        }
        return result
    }

    private static func isHeader(_ bytes: UnsafeRawBufferPointer, _ start: Int, _ end: Int) -> Bool {
        let prefix = Array(headerPrefix.utf8)
        if end - start < prefix.count { return false }
        for offset in 0..<prefix.count where bytes[start + offset] != prefix[offset] {
            return false
        }
        return true
    }

    /// The latitude and longitude of a row (the third and fourth tab-separated fields), or nil when the row has fewer than
    /// four fields, no name or numbers that cannot be read: the same rule as `place(from:country:)`.
    private static func coordinatePair(_ bytes: UnsafeRawBufferPointer, _ start: Int, _ end: Int) -> (latitude: Float, longitude: Float)? {
        let tab = UInt8(ascii: "\t")
        var tabs: [Int] = []
        var index = start
        while index < end && tabs.count < 4 {
            if bytes[index] == tab {
                tabs.append(index)
            }
            index += 1
        }
        if tabs.count < 3 || tabs[0] == start { return nil }
        let longitudeEnd = tabs.count > 3 ? tabs[3] : end
        guard let latitude = number(bytes, tabs[1] + 1, tabs[2]), let longitude = number(bytes, tabs[2] + 1, longitudeEnd) else {
            return nil
        }
        return (Float(latitude), Float(longitude))
    }

    /// A decimal number: an optional sign, digits, an optional point and digits; nil otherwise.
    private static func number(_ bytes: UnsafeRawBufferPointer, _ start: Int, _ end: Int) -> Double? {
        var index = start
        var negative = false
        if index < end, bytes[index] == UInt8(ascii: "-") || bytes[index] == UInt8(ascii: "+") {
            negative = bytes[index] == UInt8(ascii: "-")
            index += 1
        }
        var value = 0.0
        var scale = 1.0
        var digits = 0
        var seenPoint = false
        while index < end {
            let byte = bytes[index]
            if byte == UInt8(ascii: ".") {
                if seenPoint { return nil }
                seenPoint = true
            } else if byte >= UInt8(ascii: "0") && byte <= UInt8(ascii: "9") {
                digits += 1
                let digit = Double(byte - UInt8(ascii: "0"))
                if seenPoint {
                    scale /= 10
                    value += digit * scale
                } else {
                    value = value * 10 + digit
                }
            } else {
                return nil
            }
            index += 1
        }
        if digits == 0 { return nil }
        return negative ? -value : value
    }

    static func load(from bundle: Bundle) throws -> CityTable {
        guard let url = bundle.url(forResource: resourceName, withExtension: resourceExtension) else {
            throw CityTableError.missingResource
        }
        let data: Data
        do {
            // Mapped, so the 5.8 MB are paged in as the scan reads them and not held as one copy.
            data = try Data(contentsOf: url, options: .mappedIfSafe)
        } catch {
            throw CityTableError.unreadable
        }
        return try parse(data: data)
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
