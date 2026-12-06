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
            // When the server asks CoffeeDB matches the code (review of M7-T27): no "only when you pick", and how long
            // answers are kept.
            XCTAssertTrue(data.contains("24"), language)
            XCTAssertFalse(data.contains("only when you pick") || data.contains("dort nur, wenn"), language)
            XCTAssertTrue(data.contains("add flow") || data.contains("Hinzufügen"), language)
        }
    }
}
