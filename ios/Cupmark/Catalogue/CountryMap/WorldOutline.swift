import CoreGraphics
import Foundation

// The outline behind the map on the country list (docs/design/country-map.md): Natural Earth's 1:50m country borders, public
// domain, cut down and projected by `scripts/world-outline/build.mjs` into `WorldOutline.json`. The file ships in the app;
// nothing is fetched and nothing is drawn by MapKit or a web view. This file reads it into plain numbers (Sendable, so a
// background task can do it) and `CountryMapShapes` turns them into paths on the main actor.

/// The borders of the world as the file holds them: points in a box of `size`, one list of rings per country (two-letter
/// lower-case code, the same form as a country row's `countryCode`), and a dot for each country too small to see as land.
struct WorldOutline: Sendable, Equatable {
    struct Country: Sendable, Equatable {
        let code: String
        /// Closed outlines and holes; filled together with the even-odd rule.
        let rings: [[CGPoint]]
    }

    struct Dot: Sendable, Equatable {
        let code: String
        let point: CGPoint
    }

    let size: CGSize
    let countries: [Country]
    let dots: [Dot]

    /// A code is two lower-case ASCII letters, as the rows' `countryCode` is.
    static func isValidCode(_ code: String) -> Bool {
        code.utf8.count == 2 && code.utf8.allSatisfy { byte in byte >= 97 && byte <= 122 }
    }
}

enum WorldOutlineFile {
    static let resourceName = "WorldOutline"

    private struct Payload: Decodable {
        struct CountryPayload: Decodable {
            let cc: String
            let rings: [[[Int]]]
        }

        struct DotPayload: Decodable {
            let cc: String
            let x: Int
            let y: Int
        }

        let width: Int
        let height: Int
        let countries: [CountryPayload]
        let dots: [DotPayload]
    }

    /// The outline in `data`; entries with a code that is not two lower-case letters, and points that are not a pair, are left out.
    /// Throws when the data is not the outline's shape or has no countries.
    static func decode(_ data: Data) throws -> WorldOutline {
        let payload = try JSONDecoder().decode(Payload.self, from: data)
        guard payload.width > 0, payload.height > 0, !payload.countries.isEmpty else {
            throw CocoaError(.fileReadCorruptFile)
        }
        let countries = payload.countries.compactMap { country -> WorldOutline.Country? in
            guard WorldOutline.isValidCode(country.cc) else {
                return nil
            }
            let rings = country.rings.map { ring in
                ring.compactMap { pair in pair.count == 2 ? CGPoint(x: pair[0], y: pair[1]) : nil }
            }
            return WorldOutline.Country(code: country.cc, rings: rings.filter { ring in ring.count >= 3 })
        }
        let dots = payload.dots.compactMap { dot -> WorldOutline.Dot? in
            WorldOutline.isValidCode(dot.cc) ? WorldOutline.Dot(code: dot.cc, point: CGPoint(x: dot.x, y: dot.y)) : nil
        }
        return WorldOutline(size: CGSize(width: payload.width, height: payload.height), countries: countries, dots: dots)
    }

    /// Reads the outline from `bundle` in a background task; nil when the file is missing or unreadable (the list then shows
    /// no map, and is complete without it).
    static func load(bundle: Bundle = .main) async -> WorldOutline? {
        guard let url = bundle.url(forResource: resourceName, withExtension: "json") else {
            return nil
        }
        return await Task.detached(priority: .utility) {
            guard let data = try? Data(contentsOf: url) else {
                return nil
            }
            return try? decode(data)
        }.value
    }
}
