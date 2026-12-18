import CoreGraphics
import SwiftUI
import XCTest
@testable import Cupmark

/// The map above the country list: the outline file and its loader, the paths, the tap-to-country function, the colouring of the
/// countries on the screen, and the flags. The outline's own file ships in the app; the hit tests use both it and a tiny
/// hand-made outline.
@MainActor
final class CountryMapTests: XCTestCase {
    private var appBundle: Bundle { Bundle(for: AppBundleToken.self) }

    private func bundledOutline() async throws -> WorldOutline {
        let outline = await WorldOutlineFile.load(bundle: appBundle)
        return try XCTUnwrap(outline, "WorldOutline.json is in the app")
    }

    /// The outline's coordinates of a place, in the projection of `scripts/world-outline/build.mjs`.
    private func point(lon: Double, lat: Double, in outline: WorldOutline) -> CGPoint {
        let x = (lon + 180) / 360 * Double(outline.size.width)
        let y = (84 - lat) / 141 * Double(outline.size.height)
        return CGPoint(x: x.rounded(), y: y.rounded())
    }

    private func row(_ id: String, _ code: String) -> RoasterCountryRow {
        RoasterCountryRow(countryID: id, name: code.uppercased(), countryCode: code)
    }

    // MARK: - The file

    func testTheBundledOutlineLoadsWithValidCodes() async throws {
        let outline = try await bundledOutline()
        XCTAssertGreaterThan(outline.countries.count, 150)
        XCTAssertEqual(outline.size.width, 2000)
        var seen = Set<String>()
        for country in outline.countries {
            XCTAssertTrue(WorldOutline.isValidCode(country.code), country.code)
            XCTAssertTrue(seen.insert(country.code).inserted, "\(country.code) twice")
            XCTAssertFalse(country.rings.isEmpty, country.code)
            for ring in country.rings {
                XCTAssertGreaterThanOrEqual(ring.count, 3, country.code)
                for p in ring {
                    XCTAssertTrue(p.x >= 0 && p.x <= outline.size.width && p.y >= 0 && p.y <= outline.size.height, "\(country.code) \(p)")
                }
            }
        }
        for code in ["de", "us", "ke", "br", "et", "co", "jp"] {
            XCTAssertTrue(seen.contains(code), code)
        }
        for dot in outline.dots {
            XCTAssertTrue(WorldOutline.isValidCode(dot.code), dot.code)
        }
        XCTAssertTrue(outline.dots.contains { dot in dot.code == "sg" }, "Singapore is a dot")
    }

    func testEveryCodeOfTheOutlineIsOnTheISOListExceptKosovo() async throws {
        let outline = try await bundledOutline()
        let codes = Set(outline.countries.map(\.code) + outline.dots.map(\.code))
        let unknown = codes.filter { code in !CountryFlag.isoRegionCodes.contains(code.uppercased()) }
        XCTAssertTrue(unknown.isSubset(of: ["xk"]), "not on the ISO list: \(unknown.sorted())")
    }

    func testTheFileIsSmallerThanTheLimit() throws {
        let url = try XCTUnwrap(appBundle.url(forResource: WorldOutlineFile.resourceName, withExtension: "json"))
        let size = try XCTUnwrap(try FileManager.default.attributesOfItem(atPath: url.path)[.size] as? Int)
        XCTAssertLessThan(size, 700 * 1024)
    }

    func testAMissingFileGivesNoMap() async {
        guard let empty = Bundle(path: NSTemporaryDirectory()) else {
            return XCTFail("no folder to use as a bundle")
        }
        let outline = await WorldOutlineFile.load(bundle: empty)
        XCTAssertNil(outline)
    }

    func testDecodeKeepsValidEntriesOnly() throws {
        let json = """
        {"width":100,"height":50,"countries":[
        {"cc":"aa","rings":[[[0,0],[10,0],[10,10]]]},
        {"cc":"BB","rings":[[[0,0],[10,0],[10,10]]]},
        {"cc":"cc","rings":[[[0,0],[10,0]]]}],
        "dots":[{"cc":"dd","x":5,"y":6},{"cc":"d","x":1,"y":1}]}
        """
        let outline = try WorldOutlineFile.decode(Data(json.utf8))
        XCTAssertEqual(outline.countries.map(\.code), ["aa", "cc"])
        XCTAssertEqual(outline.countries.last?.rings.count, 0, "a ring of two points is no outline")
        XCTAssertEqual(outline.dots, [WorldOutline.Dot(code: "dd", point: CGPoint(x: 5, y: 6))])
        XCTAssertEqual(outline.size, CGSize(width: 100, height: 50))
        XCTAssertThrowsError(try WorldOutlineFile.decode(Data("{}".utf8)))
        XCTAssertThrowsError(try WorldOutlineFile.decode(Data(#"{"width":1,"height":1,"countries":[],"dots":[]}"#.utf8)))
    }

    // MARK: - Hit test

    /// Two squares, a ring with a hole, and a dot.
    private func tinyShapes() -> CountryMapShapes {
        let square = { (x: CGFloat, y: CGFloat, side: CGFloat) -> [CGPoint] in
            [CGPoint(x: x, y: y), CGPoint(x: x + side, y: y), CGPoint(x: x + side, y: y + side), CGPoint(x: x, y: y + side)]
        }
        let outline = WorldOutline(
            size: CGSize(width: 200, height: 100),
            countries: [
                WorldOutline.Country(code: "aa", rings: [square(10, 10, 40)]),
                WorldOutline.Country(code: "bb", rings: [square(100, 10, 60), square(110, 20, 20)]),
                WorldOutline.Country(code: "cc", rings: [square(10, 70, 20)]),
            ],
            dots: [WorldOutline.Dot(code: "dd", point: CGPoint(x: 150, y: 80))]
        )
        return CountryMapShapes(outline: outline)
    }

    func testATapOnListedLandOpensThatCountry() {
        let shapes = tinyShapes()
        let listed: Set<String> = ["aa", "bb"]
        XCTAssertEqual(CountryMapHit.country(at: CGPoint(x: 30, y: 30), in: shapes, listed: listed, radius: 2), "aa")
        XCTAssertEqual(CountryMapHit.country(at: CGPoint(x: 150, y: 50), in: shapes, listed: listed, radius: 2), "bb")
    }

    func testTheSeaAndUnlistedLandAreNotTappable() {
        let shapes = tinyShapes()
        XCTAssertNil(CountryMapHit.country(at: CGPoint(x: 80, y: 90), in: shapes, listed: ["aa", "bb"], radius: 2), "sea")
        XCTAssertNil(CountryMapHit.country(at: CGPoint(x: 20, y: 80), in: shapes, listed: ["aa"], radius: 2), "land of an unlisted country")
        XCTAssertNil(CountryMapHit.country(at: CGPoint(x: 20, y: 80), in: shapes, listed: [], radius: 2))
    }

    func testAHoleIsNotLand() {
        let shapes = tinyShapes()
        XCTAssertNil(CountryMapHit.country(at: CGPoint(x: 120, y: 30), in: shapes, listed: ["bb"], radius: 2), "inside the hole")
        XCTAssertEqual(CountryMapHit.country(at: CGPoint(x: 105, y: 15), in: shapes, listed: ["bb"], radius: 2), "bb", "the rim around it")
    }

    func testAMissNearTheMiddleOfASmallCountryStillCounts() {
        let shapes = tinyShapes()
        let nearDot = CGPoint(x: 160, y: 85)
        XCTAssertEqual(CountryMapHit.country(at: nearDot, in: shapes, listed: ["dd"], radius: 12), "dd")
        XCTAssertNil(CountryMapHit.country(at: nearDot, in: shapes, listed: ["dd"], radius: 4), "outside the radius")
        XCTAssertNil(CountryMapHit.country(at: nearDot, in: shapes, listed: ["aa"], radius: 12), "a country that is not listed has no radius")
    }

    func testTheNearestOfTwoMiddlesWins() {
        let shapes = tinyShapes()
        let between = CGPoint(x: 60, y: 60)
        XCTAssertEqual(CountryMapHit.country(at: between, in: shapes, listed: ["aa", "cc"], radius: 50), "aa")
        XCTAssertEqual(CountryMapHit.country(at: CGPoint(x: 28, y: 66), in: shapes, listed: ["aa", "cc"], radius: 40), "cc")
    }

    func testTheRadiusIsTwentyTwoPointsInOutlineUnits() {
        XCTAssertEqual(CountryMapHit.minimumRadius, 22)
        let transform = CountryMapTransform(outline: CGSize(width: 2000, height: 800), in: CGSize(width: 340, height: 136))
        XCTAssertEqual(transform.scale, 0.17, accuracy: 0.0001)
        XCTAssertEqual(CountryMapHit.minimumRadius / transform.scale, 129.4, accuracy: 0.1)
    }

    func testTheBundledOutlineHitsKnownCountries() async throws {
        let outline = try await bundledOutline()
        let shapes = CountryMapShapes(outline: outline)
        let germany = point(lon: 10.4, lat: 51.2, in: outline)
        let kenya = point(lon: 37.9, lat: 0.5, in: outline)
        let ocean = point(lon: -30, lat: 0, in: outline)
        let brazil = point(lon: -52, lat: -10, in: outline)
        XCTAssertEqual(CountryMapHit.country(at: germany, in: shapes, listed: ["de", "ke"], radius: 1), "de")
        XCTAssertEqual(CountryMapHit.country(at: kenya, in: shapes, listed: ["de", "ke"], radius: 1), "ke")
        XCTAssertNil(CountryMapHit.country(at: ocean, in: shapes, listed: ["de", "ke"], radius: 1))
        XCTAssertNil(CountryMapHit.country(at: brazil, in: shapes, listed: ["de", "ke"], radius: 1), "Brazil is not in the list")
        XCTAssertEqual(CountryMapHit.country(at: brazil, in: shapes, listed: ["br"], radius: 1), "br")
    }

    func testUnlistedLandDoesNothingEvenWithinTheRadiusAndTheSeaNearAListedCountryOpensIt() async throws {
        let outline = try await bundledOutline()
        let shapes = CountryMapShapes(outline: outline)
        let austria = point(lon: 14.5, lat: 47.3, in: outline)
        XCTAssertNil(CountryMapHit.country(at: austria, in: shapes, listed: ["de"], radius: 200), "Austria is not listed")
        XCTAssertEqual(CountryMapHit.country(at: austria, in: shapes, listed: ["at", "de"], radius: 200), "at")
        let baltic = point(lon: 14.0, lat: 54.8, in: outline)
        XCTAssertNil(CountryMapHit.country(at: baltic, in: shapes, listed: ["de"], radius: 1), "outside the radius")
        XCTAssertEqual(CountryMapHit.country(at: baltic, in: shapes, listed: ["de"], radius: 200), "de", "the sea near Germany, the only listed country")
        XCTAssertEqual(CountryMapHit.country(at: baltic, in: shapes, listed: ["de", "dk"], radius: 200), "dk", "the nearest listed country wins")
    }

    func testCrimeaBelongsToUkraineInTheGermanWorldview() async throws {
        let outline = try await bundledOutline()
        let shapes = CountryMapShapes(outline: outline)
        let crimea = point(lon: 34.1, lat: 45.1, in: outline)
        XCTAssertEqual(CountryMapHit.country(at: crimea, in: shapes, listed: ["ua", "ru"], radius: 1), "ua")
        XCTAssertNil(CountryMapHit.country(at: crimea, in: shapes, listed: ["ru"], radius: 1), "not Russia")
        XCTAssertEqual(shapes.paths["ru"]?.contains(crimea, eoFill: true), false)
        let sahara = point(lon: -13.5, lat: 25.0, in: outline)
        XCTAssertEqual(shapes.paths["eh"]?.contains(sahara, eoFill: true), true, "Western Sahara has its own outline")
        XCTAssertEqual(shapes.paths["ma"]?.contains(sahara, eoFill: true), false)
    }

    func testSingaporeIsReachedThroughItsDot() async throws {
        let outline = try await bundledOutline()
        let shapes = CountryMapShapes(outline: outline)
        let singapore = try XCTUnwrap(shapes.dots["sg"])
        let miss = CGPoint(x: singapore.x + 20, y: singapore.y + 10)
        XCTAssertEqual(CountryMapHit.country(at: miss, in: shapes, listed: ["sg"], radius: 40), "sg")
    }

    // MARK: - The transform

    func testTheOutlineIsFittedAndCentred() {
        let wide = CountryMapTransform(outline: CGSize(width: 200, height: 100), in: CGSize(width: 400, height: 100))
        XCTAssertEqual(wide.scale, 1)
        XCTAssertEqual(wide.offset, CGPoint(x: 100, y: 0))
        XCTAssertEqual(wide.outlinePoint(for: CGPoint(x: 150, y: 40)), CGPoint(x: 50, y: 40))
        let tall = CountryMapTransform(outline: CGSize(width: 200, height: 100), in: CGSize(width: 100, height: 100))
        XCTAssertEqual(tall.scale, 0.5)
        XCTAssertEqual(tall.offset, CGPoint(x: 0, y: 25))
        XCTAssertEqual(tall.outlinePoint(for: CGPoint(x: 50, y: 50)), CGPoint(x: 100, y: 50))
        XCTAssertEqual(CountryMapTransform(outline: .zero, in: CGSize(width: 10, height: 10)).scale, 1)
    }

    // MARK: - Which countries are coloured

    func testTheListedAndOnScreenCodesFollowTheRows() {
        let rows = [row("1", "de"), row("2", "KE"), row("3", "ar")]
        XCTAssertEqual(CountryMapHighlight.listedCodes(rows), ["de", "ke", "ar"])
        XCTAssertEqual(CountryMapHighlight.onScreenCodes(visibleIDs: ["1", "3"], rows: rows), ["de", "ar"])
        XCTAssertEqual(CountryMapHighlight.onScreenCodes(visibleIDs: [], rows: rows), [])
        XCTAssertEqual(CountryMapHighlight.onScreenCodes(visibleIDs: ["9"], rows: rows), [], "an id that is not a row")
        XCTAssertEqual(CountryMapHighlight.row(forCode: "ke", in: rows)?.countryID, "2")
        XCTAssertNil(CountryMapHighlight.row(forCode: "fr", in: rows))
    }

    // MARK: - Flags

    func testAFlagIsTwoRegionalIndicators() throws {
        XCTAssertEqual(CountryFlag.emoji(code: "de")?.unicodeScalars.map(\.value), [0x1F1E9, 0x1F1EA])
        XCTAssertEqual(CountryFlag.emoji(code: "DE"), CountryFlag.emoji(code: "de"))
        XCTAssertEqual(CountryFlag.emoji(code: "us"), "\u{1F1FA}\u{1F1F8}")
        XCTAssertEqual(CountryFlag.emoji(code: "qq")?.unicodeScalars.count, 2, "the scalars exist for any two letters")
    }

    func testBadInputGivesNoFlag() {
        for code in ["", "d", "deu", "1a", "é1", "d ", "ä", "d-"] {
            XCTAssertNil(CountryFlag.emoji(code: code), code)
            XCTAssertNil(CountryFlag.displayed(code: code), code)
        }
    }

    func testOnlyACodeOfTheISOListShowsAFlag() {
        XCTAssertNotNil(CountryFlag.displayed(code: "de"))
        XCTAssertNotNil(CountryFlag.displayed(code: "US"))
        XCTAssertNil(CountryFlag.displayed(code: "qq"), "a made-up code: a globe")
        XCTAssertNil(CountryFlag.displayed(code: "zz"))
        XCTAssertNotNil(CountryFlag.displayed(code: "zz", isoRegions: ["ZZ"]))
    }
}
