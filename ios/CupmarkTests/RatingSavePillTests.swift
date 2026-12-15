import XCTest
@testable import Cupmark

/// The Save pill at the bottom of the rating (M14-T5): what it says while criteria are missing, in English and
/// German, and that it is enabled exactly when the bar's Save is (`RatingFormModel.canSave`).
@MainActor
final class RatingSavePillTests: XCTestCase {
    private var appBundle: Bundle { Bundle(for: AppBundleToken.self) }

    private func bundle(_ language: String) throws -> Bundle {
        let path = try XCTUnwrap(appBundle.path(forResource: language, ofType: "lproj"), "no \(language).lproj")
        return try XCTUnwrap(Bundle(path: path))
    }

    func testTheCountInEnglish() throws {
        let bundle = try bundle("en")
        let locale = Locale(identifier: "en_US")
        XCTAssertEqual(RatingSavePill.remainingText(missing: 8, locale: locale, bundle: bundle), "8 still to score")
        XCTAssertEqual(RatingSavePill.remainingText(missing: 3, locale: locale, bundle: bundle), "3 still to score")
        XCTAssertEqual(RatingSavePill.remainingText(missing: 1, locale: locale, bundle: bundle), "1 still to score")
        XCTAssertNil(RatingSavePill.remainingText(missing: 0, locale: locale, bundle: bundle))
    }

    func testTheCountInGermanHasItsOwnSingular() throws {
        let bundle = try bundle("de")
        let locale = Locale(identifier: "de_DE")
        XCTAssertEqual(RatingSavePill.remainingText(missing: 8, locale: locale, bundle: bundle), "Noch 8 Kriterien ohne Punkte")
        XCTAssertEqual(RatingSavePill.remainingText(missing: 3, locale: locale, bundle: bundle), "Noch 3 Kriterien ohne Punkte")
        XCTAssertEqual(RatingSavePill.remainingText(missing: 1, locale: locale, bundle: bundle), "Noch 1 Kriterium ohne Punkte")
        XCTAssertNil(RatingSavePill.remainingText(missing: 0, locale: locale, bundle: bundle))
    }

    func testVoiceOverReadsSaveAndTheCount() throws {
        let english = try bundle("en")
        let german = try bundle("de")
        let enUS = Locale(identifier: "en_US")
        let deDE = Locale(identifier: "de_DE")
        XCTAssertEqual(RatingSavePill.accessibilityLabel(missing: 3, locale: enUS, bundle: english), "Save, 3 still to score")
        XCTAssertEqual(RatingSavePill.accessibilityLabel(missing: 1, locale: enUS, bundle: english), "Save, 1 still to score")
        XCTAssertEqual(RatingSavePill.accessibilityLabel(missing: 8, locale: deDE, bundle: german), "Speichern, noch 8 Kriterien ohne Punkte")
        XCTAssertEqual(RatingSavePill.accessibilityLabel(missing: 1, locale: deDE, bundle: german), "Speichern, noch 1 Kriterium ohne Punkte")
        // Nothing missing: the pill's own title, "Save", is read.
        XCTAssertNil(RatingSavePill.accessibilityLabel(missing: 0, locale: enUS, bundle: english))
        XCTAssertNil(RatingSavePill.accessibilityLabel(missing: -1, locale: enUS, bundle: english))
    }

    /// The pill and the bar's Save are enabled by the same value, so they enable at the same moment: when the last
    /// criterion gets its score. The count on the pill goes down to nothing at that moment.
    func testThePillEnablesWhenTheLastCriterionIsScored() throws {
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        var brew = try StoredBrew(try StoreFixtures.brewInput(rated: false))
        try store.addBrew(&brew, shelfEntry: entry)
        let model = RatingFormModel(brew: brew.localID, store: store, haptics: HapticsSpy())
        let criteria = Vocabulary.Criterion.allCases
        XCTAssertFalse(criteria.isEmpty)
        let english = try bundle("en")
        let locale = Locale(identifier: "en_US")

        XCTAssertFalse(model.canSave)
        XCTAssertEqual(model.draft.missingCriteria.count, criteria.count)
        for (index, criterion) in criteria.enumerated() {
            XCTAssertFalse(model.canSave, "\(index) of \(criteria.count) scored")
            XCTAssertNotNil(RatingSavePill.remainingText(missing: model.draft.missingCriteria.count, locale: locale, bundle: english))
            model.setScore(RatingDraft.scale.middle, for: criterion)
        }
        XCTAssertTrue(model.canSave, "every criterion has a score")
        XCTAssertNil(RatingSavePill.remainingText(missing: model.draft.missingCriteria.count, locale: locale, bundle: english))
    }
}
