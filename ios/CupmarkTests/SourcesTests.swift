import XCTest
@testable import Cupmark

/// The Sources page of Settings (M2-T146, M7-T17): the pages it links to, and CoffeeDB's "Powered by coffeeDB" once,
/// linked to coffeedb.pro.
final class SourcesTests: XCTestCase {
    private var appBundle: Bundle { Bundle(for: AppBundleToken.self) }

    func testEveryLinkIsHttpsWithItsOwnIdentifier() throws {
        var identifiers = Set<String>()
        for source in SourceLicence.allCases {
            let url = try XCTUnwrap(source.url, "\(source)")
            XCTAssertEqual(url.scheme, "https", "\(source)")
            identifiers.insert(source.identifier)
        }
        XCTAssertEqual(identifiers.count, SourceLicence.allCases.count)
    }

    func testCoffeeDBIsCreditedOnceAndLinkedToItsSite() throws {
        XCTAssertEqual(SourceLicence.allCases.filter { source in source == .coffeeDB }.count, 1)
        let url = try XCTUnwrap(SourceLicence.coffeeDB.url)
        XCTAssertEqual(url.host(), "coffeedb.pro")
        XCTAssertEqual(SourceLicence.coffeeDB.identifier, "sources-link-coffeedb")
    }

    func testTheCoffeeDBTextsAreInBothLanguages() throws {
        for language in ["en", "de"] {
            let path = try XCTUnwrap(appBundle.path(forResource: language, ofType: "lproj"))
            let bundle = try XCTUnwrap(Bundle(path: path))
            XCTAssertEqual(bundle.localizedString(forKey: "sources.link.coffeedb", value: nil, table: nil), "Powered by coffeeDB")
            let data = bundle.localizedString(forKey: "sources.coffeedb.data", value: nil, table: nil)
            XCTAssertNotEqual(data, "sources.coffeedb.data", language)
            XCTAssertTrue(data.contains("CoffeeDB"), language)
            // Short (M7-T79): two sentences at most. The longer account of when the server asks CoffeeDB is on the
            // privacy page; this text states only what is true of every moment: ids and a country, nothing about the
            // person, answers kept for at most 24 hours.
            XCTAssertTrue(data.contains("24"), language)
            let sentences = data.split(separator: ".").filter { part in !part.trimmingCharacters(in: .whitespaces).isEmpty }
            XCTAssertLessThanOrEqual(sentences.count, 2, "\(language): \(data)")
            XCTAssertLessThan(data.count, 200, language)
            let pictures = bundle.localizedString(forKey: "sources.coffeedb.pictures", value: nil, table: nil)
            XCTAssertNotEqual(pictures, "sources.coffeedb.pictures", language)
            XCTAssertTrue(pictures.contains("Data by coffeeDB"), language)
            XCTAssertFalse(data.contains("only when you pick") || data.contains("dort nur, wenn"), language)
        }
    }

    func testNaturalEarthIsCreditedOnceAsPublicDomain() throws {
        XCTAssertEqual(SourceLicence.allCases.filter { source in source == .naturalEarth }.count, 1)
        XCTAssertEqual(try XCTUnwrap(SourceLicence.naturalEarth.url).host(), "www.naturalearthdata.com")
        XCTAssertEqual(SourceLicence.naturalEarth.identifier, "sources-link-natural-earth")
        let expected = ["en": "Map outlines: Natural Earth, public domain", "de": "Kartenumrisse: Natural Earth, gemeinfrei"]
        for (language, credit) in expected {
            let path = try XCTUnwrap(appBundle.path(forResource: language, ofType: "lproj"))
            let bundle = try XCTUnwrap(Bundle(path: path))
            XCTAssertEqual(bundle.localizedString(forKey: "sources.link.natural_earth", value: nil, table: nil), credit)
            XCTAssertNotEqual(bundle.localizedString(forKey: "sources.natural_earth.data", value: nil, table: nil), "sources.natural_earth.data", language)
        }
    }
}
