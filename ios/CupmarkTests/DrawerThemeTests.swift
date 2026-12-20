import UIKit
import XCTest
@testable import Cupmark

/// The brew drawer's look (M14-T69, ADR 0032 addendum 2026-12-20): the sheet is the title screen's dark marble only, so the
/// marble must be in the bundle and dark; the cream text on the form's plates relies on it.
final class DrawerThemeTests: XCTestCase {
    private var appBundle: Bundle { Bundle(for: AppBundleToken.self) }

    func testTheMarbleIsInTheBundleAndDark() throws {
        let marble = try XCTUnwrap(UIImage(named: Theme.Art.marble, in: appBundle, compatibleWith: nil)?.cgImage, "the marble is in the asset catalogue")
        var pixel = [UInt8](repeating: 0, count: 4)
        let context = try XCTUnwrap(CGContext(data: &pixel, width: 1, height: 1, bitsPerComponent: 8, bytesPerRow: 4,
                                              space: CGColorSpaceCreateDeviceRGB(),
                                              bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue))
        context.interpolationQuality = .medium
        context.draw(marble, in: CGRect(x: 0, y: 0, width: 1, height: 1))
        let mean = (Double(pixel[0]) * 0.2126 + Double(pixel[1]) * 0.7152 + Double(pixel[2]) * 0.0722) / 255
        XCTAssertLessThan(mean, 0.35, "the drawer's floor is dark marble")
    }

    func testTheWoodPictureIsGone() {
        XCTAssertNil(UIImage(named: "DrawerWood", in: appBundle, compatibleWith: nil), "the wooden frame is removed")
    }
}
