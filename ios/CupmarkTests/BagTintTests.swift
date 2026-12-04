import XCTest
@testable import Cupmark

/// The faint layer of a bag's shelf colour behind its screen (M2-T145).
final class BagTintTests: XCTestCase {
    /// Every picture a bag can have on the shelf has a tint of its own.
    func testEveryShelfBagPictureHasItsTint() {
        let tints = HomeBagArt.names.compactMap { name in BagTint(art: name) }
        XCTAssertEqual(tints.count, HomeBagArt.names.count)
        XCTAssertEqual(Set(tints), Set(BagTint.allCases))
        XCTAssertNil(BagTint(art: Theme.Art.marble))
    }

    func testTheLayerIsFaint() {
        for tint in BagTint.allCases {
            XCTAssertGreaterThan(tint.opacity, 0)
            XCTAssertLessThanOrEqual(tint.opacity, 0.4)
        }
    }

    func testReduceTransparencyAndIncreaseContrastDropTheLayer() {
        XCTAssertTrue(BagTint.isShown(reduceTransparency: false, increasedContrast: false))
        XCTAssertFalse(BagTint.isShown(reduceTransparency: true, increasedContrast: false))
        XCTAssertFalse(BagTint.isShown(reduceTransparency: false, increasedContrast: true))
    }
}
