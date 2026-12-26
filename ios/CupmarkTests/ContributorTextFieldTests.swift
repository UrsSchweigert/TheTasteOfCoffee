import XCTest
@testable import Cupmark

/// The rule of the two typed fields of a submission (ADR 0069 point 4): trimmed, NFC, counted in code points, refused
/// and never cut.
final class ContributorTextFieldTests: XCTestCase {
    func testTheEndsAreTrimmedAndTheTextIsNFC() {
        XCTAssertEqual(ContributorTextRules.value("  Kenya AA \n", limit: 80), "Kenya AA")
        let decomposed = "Cafe\u{0301}"
        XCTAssertEqual(ContributorTextRules.value(decomposed, limit: 80)?.unicodeScalars.count, 4)
    }

    func testAnEmptyFieldIsLeftOut() {
        XCTAssertNil(ContributorTextRules.value("   ", limit: 80))
        XCTAssertNil(ContributorTextRules.problem("   ", limit: 80))
    }

    func testTheLimitsCountCodePoints() {
        XCTAssertNil(ContributorTextRules.problem(String(repeating: "a", count: 80), limit: ContributorTextRules.maxName))
        XCTAssertEqual(ContributorTextRules.problem(String(repeating: "a", count: 81), limit: ContributorTextRules.maxName), .tooLong)
        XCTAssertEqual(ContributorTextRules.problem(String(repeating: "a", count: 61), limit: ContributorTextRules.maxMaker), .tooLong)
        // One grapheme of five code points.
        let family = "\u{1F468}\u{200D}\u{1F469}\u{200D}\u{1F467}"
        XCTAssertEqual(family.count, 1)
        XCTAssertEqual(ContributorTextRules.length(family), 5)
        XCTAssertNil(ContributorTextRules.value(String(repeating: "a", count: 81), limit: 80), "never cut")
    }

    func testControlAndInvisibleCharactersAreRefused() {
        for bad in ["a\nb", "a\tb", "a\u{2028}b", "a\u{202E}b", "a\u{200B}b"] {
            XCTAssertEqual(ContributorTextRules.problem(bad, limit: 80), .forbiddenCharacter)
            XCTAssertNil(ContributorTextRules.value(bad, limit: 80))
        }
    }
}
