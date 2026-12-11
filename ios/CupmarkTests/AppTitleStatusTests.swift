import XCTest
@testable import Cupmark

/// The word after the app's name on Home (M7-T129, design note section 3): one mapping from the entitlement, Trial for
/// the server's free month, Premium for a subscription, nothing otherwise; a cached answer lapses on its own date.
final class AppTitleStatusTests: XCTestCase {
    func testTheWordFollowsTheState() {
        XCTAssertEqual(AppTitleStatus(entitlement: Entitlement(state: .trial)), .trial)
        XCTAssertEqual(AppTitleStatus(entitlement: Entitlement(state: .subscribed)), .premium)
        XCTAssertNil(AppTitleStatus(entitlement: Entitlement(state: .expired)))
        XCTAssertNil(AppTitleStatus(entitlement: Entitlement(state: .free)))
    }

    func testNothingIsKnownBeforeTheFirstAnswer() {
        XCTAssertNil(AppTitleStatus(entitlement: .free))
    }

    /// A cached trial on a later day is not a trial any more: the word goes with it, offline too.
    func testACachedTrialLapsesOnItsOwnDate() throws {
        let ends = try XCTUnwrap(API.CalendarDate("2026-12-10"))
        let cached = Entitlement(state: .trial, trialEndsOn: ends)
        XCTAssertEqual(AppTitleStatus(entitlement: cached.asOf(ends)), .trial, "the last day of the trial still shows it")
        let later = try XCTUnwrap(API.CalendarDate("2026-12-11"))
        XCTAssertNil(AppTitleStatus(entitlement: cached.asOf(later)), "the day after the trial shows nothing")
    }

    /// The two words are the same in English and German (the owner may change them in the catalogue).
    func testTheWordsAreInTheCatalogueInBothLanguages() throws {
        let app = Bundle(for: AppBundleToken.self)
        for language in ["en", "de"] {
            let path = try XCTUnwrap(
                app.path(forResource: "Localizable", ofType: "strings", inDirectory: nil, forLocalization: language),
                "no compiled Localizable.strings for \(language)"
            )
            let table = try XCTUnwrap(NSDictionary(contentsOfFile: path) as? [String: String])
            XCTAssertEqual(table["app.status.trial"], "Trial", language)
            XCTAssertEqual(table["app.status.premium"], "Premium", language)
        }
    }
}
