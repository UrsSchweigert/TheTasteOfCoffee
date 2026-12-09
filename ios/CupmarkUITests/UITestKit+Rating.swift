import XCTest

extension UITestKit {
    /// Scores Overall with one tap on its fourth bean (M14-T18): on a rating whose bag has an earlier rating the other
    /// seven scores are prefilled and folded, so this one tap is all the scoring that Save needs.
    @MainActor
    static func scoreOverall(in app: XCUIApplication, bean: Int = 4) {
        let row = element("rating-score-overall", in: app)
        XCTAssertTrue(row.waitForExistence(timeout: 15), "the rating has no Overall row")
        XCTAssertTrue(scrollUntilHittable(row, in: app), "the Overall row is out of reach")
        AccessibilityVoiceOverTests.tap(bean: bean, of: row)
    }
}
