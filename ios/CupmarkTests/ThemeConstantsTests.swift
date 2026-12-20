import XCTest
@testable import Cupmark

/// The theme's numbers, pinned when `Theme.swift` was split by topic (M19-T73): the files moved, the values did not.
/// The colour sets and their contrast are `ThemeColourTests`.
@MainActor
final class ThemeConstantsTests: XCTestCase {
    func testTheOpacitiesTheContrastChecksReadAreUnchanged() {
        XCTAssertEqual(Theme.marblePlateOpacity, 0.75)
        XCTAssertEqual(Theme.bagBackdropDimOpacity, 0.45)
        XCTAssertEqual(Theme.seeThroughCardOpacity, 0.62)
        XCTAssertEqual(Theme.seeThroughCardEdgeOpacity, 0.28)
        XCTAssertEqual(Theme.referenceBandOpacity, 0.28)
        XCTAssertEqual(Theme.referenceBandStrongOpacity, 0.5)
    }

    func testTheNearbyTextShadowIsUnchanged() {
        XCTAssertEqual(Theme.nearbyTextShadowNearOpacity, 0.6)
        XCTAssertEqual(Theme.nearbyTextShadowNearRadius, 3)
        XCTAssertEqual(Theme.nearbyTextShadowFarOpacity, 0.35)
        XCTAssertEqual(Theme.nearbyTextShadowFarRadius, 8)
    }

    func testTheGhostOfABagBeingMadeIsUnchanged() {
        XCTAssertEqual(Theme.ghostTintOpacity, 0.4)
        XCTAssertEqual(Theme.ghostShimmerOpacity, 0.55)
        XCTAssertEqual(Theme.ghostGlowLowOpacity, 0.35)
        XCTAssertEqual(Theme.ghostGlowHighOpacity, 0.85)
        XCTAssertEqual(Theme.ghostGlowRestingOpacity, 0.6)
        XCTAssertEqual(Theme.ghostGrainOpacity, 0.25)
        XCTAssertEqual(Theme.ghostGrainDrift, 24)
        XCTAssertEqual(Theme.ghostGrainDriftDuration, 4)
    }

    func testThePillsAndButtonsKeepTheirMetrics() {
        XCTAssertEqual(TitlePillMetrics.lineLimit, 2)
        XCTAssertEqual(TitlePillMetrics.minimumScaleFactor, 0.6)
        XCTAssertEqual(TitlePillMetrics.minimumHeight, 56)
        XCTAssertEqual(TitlePillMetrics.maximumIconSide, 44)
        XCTAssertEqual(CompactActionButtonStyle.hitInset, 9)
    }
}
