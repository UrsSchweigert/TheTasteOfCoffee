import XCTest
@testable import Cupmark

/// The scanner's ways in without a barcode (M14-T9): while the pick flow is offered it is the first and the primary
/// pill, under the camera and on the fallback card; describing follows. Without it, describing is the only one.
final class ScannerEntriesTests: XCTestCase {
    func testThePickFlowIsThePrimaryPillUnderTheCamera() {
        let pills = ScannerEntries.pills(offersPickRoaster: true, overCamera: true)
        XCTAssertEqual(pills.map(\.entry), [.pickRoaster, .describe], "the pick flow comes first")
        XCTAssertEqual(pills.first?.kind, .amber, "and is the primary pill")
        XCTAssertEqual(pills.last?.kind, .dark, "describing is the secondary one")
    }

    func testThePickFlowIsThePrimaryPillOnTheFallbackCard() {
        let pills = ScannerEntries.pills(offersPickRoaster: true, overCamera: false)
        XCTAssertEqual(pills.map(\.entry), [.pickRoaster, .describe])
        XCTAssertEqual(pills.map(\.kind), [.amber, .dark])
    }

    func testWithoutThePickFlowDescribingIsTheOnlyWayIn() {
        XCTAssertEqual(ScannerEntries.pills(offersPickRoaster: false, overCamera: true), [ScannerPill(entry: .describe, kind: .dark)], "the camera is the main thing in its bar")
        XCTAssertEqual(ScannerEntries.pills(offersPickRoaster: false, overCamera: false), [ScannerPill(entry: .describe, kind: .amber)], "the fallback's main action")
    }

    /// Only one pill is ever the primary one.
    func testThereIsNeverMoreThanOnePrimaryPill() {
        for offers in [true, false] {
            for overCamera in [true, false] {
                let primary = ScannerEntries.pills(offersPickRoaster: offers, overCamera: overCamera).filter { pill in pill.kind == .amber }
                XCTAssertLessThanOrEqual(primary.count, 1)
            }
        }
    }

    /// The words of the way in (the word table of docs/04): the tile and the scanner's title say "Add a bag".
    func testTheWayInSaysAddABagInBothLanguages() throws {
        let app = Bundle(for: AppBundleToken.self)
        let expected: [String: [String: String]] = [
            "en": ["root.scan_bag": "Add a bag", "scanner.title": "Add a bag", "catalogue_pick.entry": "No barcode? Pick the roaster"],
            "de": ["root.scan_bag": "Packung hinzufügen", "scanner.title": "Packung hinzufügen", "catalogue_pick.entry": "Kein Barcode? Rösterei wählen"],
        ]
        for (language, texts) in expected {
            let bundle = try XCTUnwrap(app.path(forResource: language, ofType: "lproj").flatMap(Bundle.init(path:)))
            for (key, text) in texts {
                XCTAssertEqual(bundle.localizedString(forKey: key, value: nil, table: nil), text, "\(language): \(key)")
            }
        }
    }
}
