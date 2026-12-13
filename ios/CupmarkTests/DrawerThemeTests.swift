import UIKit
import XCTest
@testable import Cupmark

/// The brew drawer's look (M14-T69, ADR 0032 addendum 2026-12-13): the wood is in the bundle as a square tile, the
/// detent leaves a band at the top for the title screen, and the drawer's names live in `Theme`.
final class DrawerThemeTests: XCTestCase {
    private var appBundle: Bundle { Bundle(for: AppBundleToken.self) }

    func testTheDrawerWoodIsInTheBundleAsASquareTile() throws {
        let wood = try XCTUnwrap(UIImage(named: Theme.Art.drawerWood, in: appBundle, compatibleWith: nil), "the wood picture is in the asset catalogue")
        XCTAssertEqual(wood.size.width, wood.size.height, "a square tile")
        XCTAssertGreaterThanOrEqual(wood.size.width, 512)
    }

    func testTheDetentLeavesATransparentBandAtTheTop() {
        XCTAssertGreaterThan(Theme.Drawer.detentFraction, 0.8, "most of the screen is the drawer")
        XCTAssertLessThan(Theme.Drawer.detentFraction, 1, "a band at the top stays transparent, so the title screen shows")
    }

    func testTheFrameAndTheCornersAreReasonable() {
        XCTAssertGreaterThan(Theme.Drawer.frameWidth, 0)
        XCTAssertLessThan(Theme.Drawer.frameWidth, 24, "the frame is a rim, not the panel")
        XCTAssertGreaterThan(Theme.Drawer.cornerRadius, 0)
        XCTAssertTrue((0...1).contains(Theme.Drawer.frameShade))
        XCTAssertTrue((0...1).contains(Theme.Drawer.edgeHighlight))
    }
}
