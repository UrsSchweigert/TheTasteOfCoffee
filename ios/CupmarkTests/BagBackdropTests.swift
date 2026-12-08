import XCTest
@testable import Cupmark

/// The layer behind a bag's screen (M2-T145; the blurred bag graphic since M2-T177): when it is drawn at all, and
/// that its dimming is a fixed amount. What it draws is `BagGraphicTests`; the contrast of the cream text over it is
/// recomputed by `scripts/check-ios-colours.mjs`.
final class BagBackdropTests: XCTestCase {
    func testReduceTransparencyAndIncreaseContrastDropTheLayer() {
        XCTAssertTrue(BagBackdropRule.isShown(reduceTransparency: false, increasedContrast: false))
        XCTAssertFalse(BagBackdropRule.isShown(reduceTransparency: true, increasedContrast: false))
        XCTAssertFalse(BagBackdropRule.isShown(reduceTransparency: false, increasedContrast: true))
        XCTAssertFalse(BagBackdropRule.isShown(reduceTransparency: true, increasedContrast: true))
    }

    /// The bag still shows through, and the dimming is strong enough to matter.
    func testTheDimmingIsAFixedShareBetweenAThirdAndTwoThirds() {
        XCTAssertGreaterThanOrEqual(Theme.bagBackdropDimOpacity, 1.0 / 3)
        XCTAssertLessThanOrEqual(Theme.bagBackdropDimOpacity, 2.0 / 3)
    }
}
