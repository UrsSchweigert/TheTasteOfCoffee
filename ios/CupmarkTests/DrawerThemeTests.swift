import UIKit
import XCTest
@testable import Cupmark

/// The brew drawer's look (M14-T69, ADR 0032 addendum 2026-12-13; M14-T86): the wood of the frame is in the bundle as a
/// square tile, the floor is the title screen's dark marble inside the frame, the detent leaves a band at the top for the
/// title screen, and the drawer's names live in `Theme`.
final class DrawerThemeTests: XCTestCase {
    private var appBundle: Bundle { Bundle(for: AppBundleToken.self) }

    func testTheDrawerWoodIsInTheBundleAsASquareTile() throws {
        let wood = try XCTUnwrap(UIImage(named: Theme.Art.drawerWood, in: appBundle, compatibleWith: nil), "the wood picture is in the asset catalogue")
        XCTAssertEqual(wood.size.width, wood.size.height, "a square tile")
        XCTAssertGreaterThanOrEqual(wood.size.width, 512)
    }

    /// M14-T79: the owner asked for a light wood. The colour checker (`scripts/check-ios-colours.mjs`, `IMAGES.drawerWood`)
    /// holds the extreme pixels; this test fails if the picture is swapped for a dark one without updating them.
    func testTheDrawerWoodIsLight() throws {
        let wood = try XCTUnwrap(UIImage(named: Theme.Art.drawerWood, in: appBundle, compatibleWith: nil)?.cgImage)
        var pixel = [UInt8](repeating: 0, count: 4)
        let context = try XCTUnwrap(CGContext(data: &pixel, width: 1, height: 1, bitsPerComponent: 8, bytesPerRow: 4,
                                              space: CGColorSpaceCreateDeviceRGB(),
                                              bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue))
        context.interpolationQuality = .medium
        context.draw(wood, in: CGRect(x: 0, y: 0, width: 1, height: 1))
        let mean = (Double(pixel[0]) * 0.2126 + Double(pixel[1]) * 0.7152 + Double(pixel[2]) * 0.0722) / 255
        XCTAssertGreaterThan(mean, 0.7, "the average of the wood is light")
    }

    func testTheDetentLeavesATransparentBandAtTheTop() {
        XCTAssertGreaterThan(Theme.Drawer.detentFraction, 0.8, "most of the screen is the drawer")
        XCTAssertLessThan(Theme.Drawer.detentFraction, 1, "a band at the top stays transparent, so the title screen shows")
    }

    func testTheFrameAndTheCornersAreReasonable() {
        XCTAssertGreaterThan(Theme.Drawer.frameWidth, 0)
        XCTAssertLessThan(Theme.Drawer.frameWidth, 24, "the frame is a rim, not the panel")
        XCTAssertGreaterThan(Theme.Drawer.cornerRadius, 0)
        XCTAssertTrue((0...1).contains(Theme.Drawer.edgeHighlight))
    }

    /// M14-T86: the floor inside the frame is the marble; its corners follow the frame's inner edge.
    func testTheFloorSitsInsideTheFrameWithMatchingCorners() {
        XCTAssertEqual(Theme.Drawer.floorCornerRadius, Theme.Drawer.cornerRadius - Theme.Drawer.frameWidth)
        XCTAssertGreaterThanOrEqual(Theme.Drawer.floorCornerRadius, 0)
    }

    /// M14-T86: the floor is the dark brown marble of the title screen, much darker than the birch frame, so the light frame
    /// reads as a frame without being darkened and the form's cards stand out on the floor.
    func testTheMarbleFloorIsDarkAndTheFrameIsLight() throws {
        let marble = try XCTUnwrap(UIImage(named: Theme.Art.marble, in: appBundle, compatibleWith: nil)?.cgImage, "the marble is in the asset catalogue")
        let wood = try XCTUnwrap(UIImage(named: Theme.Art.drawerWood, in: appBundle, compatibleWith: nil)?.cgImage)
        let floor = try meanLuminance(marble)
        let frame = try meanLuminance(wood)
        XCTAssertLessThan(floor, 0.35, "the floor is dark marble")
        XCTAssertGreaterThan(frame - floor, 0.35, "the frame is much lighter than the floor")
    }

    private func meanLuminance(_ image: CGImage) throws -> Double {
        var pixel = [UInt8](repeating: 0, count: 4)
        let context = try XCTUnwrap(CGContext(data: &pixel, width: 1, height: 1, bitsPerComponent: 8, bytesPerRow: 4,
                                              space: CGColorSpaceCreateDeviceRGB(),
                                              bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue))
        context.interpolationQuality = .medium
        context.draw(image, in: CGRect(x: 0, y: 0, width: 1, height: 1))
        return (Double(pixel[0]) * 0.2126 + Double(pixel[1]) * 0.7152 + Double(pixel[2]) * 0.0722) / 255
    }
}
