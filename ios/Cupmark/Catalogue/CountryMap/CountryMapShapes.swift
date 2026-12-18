import CoreGraphics
import Foundation
import SwiftUI

/// The outline as drawable paths, built once when the file has been read and scaled to the view by a transform, never rebuilt.
/// All coordinates are the outline's own (its `size` box); `CountryMapView` maps them to points.
struct CountryMapShapes {
    let size: CGSize
    /// One path per country, keyed by its lower-case code.
    let paths: [String: Path]
    /// The same outlines as plain rings, for the hit test: it does not depend on how a system version decides whether a
    /// path holds a point.
    let rings: [String: [[CGPoint]]]
    /// The middle of each country's largest outline, and the place of each dot: where a tap that misses the land is
    /// matched to the nearest country.
    let anchors: [String: CGPoint]
    /// The countries that are drawn as a dot as well as land (or only as a dot).
    let dots: [String: CGPoint]

    init(outline: WorldOutline) {
        var paths: [String: Path] = [:]
        var rings: [String: [[CGPoint]]] = [:]
        var anchors: [String: CGPoint] = [:]
        for country in outline.countries {
            var path = Path()
            for ring in country.rings {
                path.addLines(ring)
                path.closeSubpath()
            }
            paths[country.code] = path
            rings[country.code] = country.rings
            if let largest = country.rings.max(by: { lhs, rhs in Self.extent(lhs) < Self.extent(rhs) }) {
                anchors[country.code] = Self.middle(of: largest)
            }
        }
        var dots: [String: CGPoint] = [:]
        for dot in outline.dots {
            dots[dot.code] = dot.point
            anchors[dot.code] = dot.point
        }
        self.size = outline.size
        self.paths = paths
        self.rings = rings
        self.anchors = anchors
        self.dots = dots
    }

    /// Whether the land of `code` holds `point`: the even-odd rule over all its rings.
    func holds(_ code: String, _ point: CGPoint) -> Bool {
        guard let rings = rings[code] else {
            return false
        }
        var inside = false
        for ring in rings where Self.ringHolds(ring, point) {
            inside.toggle()
        }
        return inside
    }

    private static func ringHolds(_ ring: [CGPoint], _ point: CGPoint) -> Bool {
        guard ring.count > 2 else {
            return false
        }
        var inside = false
        var previous = ring[ring.count - 1]
        for current in ring {
            if (current.y > point.y) != (previous.y > point.y) {
                let crossing = (previous.x - current.x) * (point.y - current.y) / (previous.y - current.y) + current.x
                if point.x < crossing {
                    inside.toggle()
                }
            }
            previous = current
        }
        return inside
    }

    private static func extent(_ ring: [CGPoint]) -> CGFloat {
        let box = bounds(ring)
        return box.width * box.height
    }

    private static func middle(of ring: [CGPoint]) -> CGPoint {
        let box = bounds(ring)
        return CGPoint(x: box.midX, y: box.midY)
    }

    private static func bounds(_ ring: [CGPoint]) -> CGRect {
        guard let first = ring.first else {
            return .zero
        }
        var minX = first.x
        var maxX = first.x
        var minY = first.y
        var maxY = first.y
        for point in ring {
            minX = min(minX, point.x)
            maxX = max(maxX, point.x)
            minY = min(minY, point.y)
            maxY = max(maxY, point.y)
        }
        return CGRect(x: minX, y: minY, width: maxX - minX, height: maxY - minY)
    }
}

/// Which country a tap on the map means. Pure, so a test calls it with any point.
enum CountryMapHit {
    /// The smallest radius, in points, around a country's middle (or dot) in which a tap counts for it when it hit no land.
    static let minimumRadius: CGFloat = 22

    /// The code of the listed country a tap at `point` (in the outline's own coordinates) means, by these rules in order:
    /// 1. the listed country whose land holds the point;
    /// 2. a listed small country whose dot is within `radius` (outline units), the nearest first, even over a neighbour's land;
    /// 3. nothing, when the point is on land of a country that is not listed;
    /// 4. at sea, the nearest listed country whose middle is within `radius`.
    /// So a tap on unlisted land does nothing, and the sea near a country opens that country only when it is the nearest listed one.
    static func country(at point: CGPoint, in shapes: CountryMapShapes, listed: Set<String>, radius: CGFloat) -> String? {
        let candidates = listed.sorted()
        for code in candidates {
            if shapes.holds(code, point) {
                return code
            }
        }
        if let dot = nearest(of: candidates.filter { code in shapes.dots[code] != nil }, to: point, in: shapes.dots, within: radius) {
            return dot
        }
        for code in shapes.rings.keys.sorted() where !listed.contains(code) {
            if shapes.holds(code, point) {
                return nil
            }
        }
        return nearest(of: candidates, to: point, in: shapes.anchors, within: radius)
    }

    private static func nearest(of codes: [String], to point: CGPoint, in places: [String: CGPoint], within radius: CGFloat) -> String? {
        var best: (code: String, distance: CGFloat)?
        for code in codes {
            guard let place = places[code] else {
                continue
            }
            let distance = hypot(place.x - point.x, place.y - point.y)
            if distance <= radius, distance < (best?.distance ?? .infinity) {
                best = (code, distance)
            }
        }
        return best?.code
    }
}

/// Which countries of the list the map colours, and which brightly.
enum CountryMapHighlight {
    /// The codes of the rows (the countries of the list), lower case.
    static func listedCodes(_ rows: [RoasterCountryRow]) -> Set<String> {
        Set(rows.map { row in row.countryCode.lowercased() })
    }

    /// The codes of the rows whose ids are on the screen now.
    static func onScreenCodes(visibleIDs: Set<String>, rows: [RoasterCountryRow]) -> Set<String> {
        Set(rows.filter { row in visibleIDs.contains(row.countryID) }.map { row in row.countryCode.lowercased() })
    }

    /// The row a tap on the map opens: the first row of the country with this code.
    static func row(forCode code: String, in rows: [RoasterCountryRow]) -> RoasterCountryRow? {
        rows.first { row in row.countryCode.lowercased() == code }
    }
}

/// The map's paths, read once per run: the file is read in the background the first time a country list opens, and the paths
/// are kept for the next time.
@MainActor
enum CountryMapStore {
    private static var held: CountryMapShapes?

    /// The shapes of the bundled outline; nil when the file is missing or unreadable.
    static func shapes(bundle: Bundle = .main) async -> CountryMapShapes? {
        if let held {
            return held
        }
        guard let outline = await WorldOutlineFile.load(bundle: bundle) else {
            return nil
        }
        let shapes = CountryMapShapes(outline: outline)
        held = shapes
        return shapes
    }
}
