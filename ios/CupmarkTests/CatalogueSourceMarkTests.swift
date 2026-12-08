import UIKit
import XCTest
@testable import Cupmark

/// The mark of a CoffeeDB roaster (M7-T113): our own drawing of a drum roaster in the asset catalogue, a template
/// image. The asset exists and loads from the app bundle, in light and dark; the credit lines are text and are not
/// touched by the mark (`CatalogueCreditTests`, `SourcesTests`).
final class CatalogueSourceMarkTests: XCTestCase {
    private var appBundle: Bundle { Bundle(for: AppBundleToken.self) }

    func testTheRoasterMarkExistsAndLoadsAsATemplateImage() throws {
        XCTAssertEqual(CatalogueSourceMark.asset, "IconRoasterMark")
        for style in [UIUserInterfaceStyle.light, .dark] {
            let traits = UITraitCollection(userInterfaceStyle: style)
            let image = try XCTUnwrap(UIImage(named: CatalogueSourceMark.asset, in: appBundle, compatibleWith: traits), "the asset is missing (\(style.rawValue))")
            XCTAssertGreaterThan(image.size.width, 0)
            XCTAssertEqual(image.size.width, image.size.height, "a square glyph, as the badge expects")
            XCTAssertEqual(image.renderingMode, .alwaysTemplate, "one colour: drawn in the colour the badge gives it")
        }
    }

    /// The drawing has ink: rendered at the size of the badge (20 pt) it is neither empty nor a filled square.
    func testTheRoasterMarkHasADrawingAtTheSizeOfTheBadge() throws {
        let image = try XCTUnwrap(UIImage(named: CatalogueSourceMark.asset, in: appBundle, compatibleWith: nil))
        let side = 20
        let format = UIGraphicsImageRendererFormat()
        format.scale = 3
        format.opaque = false
        let rendered = UIGraphicsImageRenderer(size: CGSize(width: side, height: side), format: format).image { _ in
            image.withTintColor(.black, renderingMode: .alwaysOriginal).draw(in: CGRect(x: 0, y: 0, width: side, height: side))
        }
        let cgImage = try XCTUnwrap(rendered.cgImage)
        let width = cgImage.width
        let height = cgImage.height
        var pixels = [UInt8](repeating: 0, count: width * height * 4)
        let context = try XCTUnwrap(CGContext(
            data: &pixels,
            width: width,
            height: height,
            bitsPerComponent: 8,
            bytesPerRow: width * 4,
            space: CGColorSpaceCreateDeviceRGB(),
            bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
        ))
        context.draw(cgImage, in: CGRect(x: 0, y: 0, width: width, height: height))
        var inked = 0
        for index in stride(from: 3, to: pixels.count, by: 4) where pixels[index] > 127 {
            inked += 1
        }
        let share = Double(inked) / Double(width * height)
        XCTAssertGreaterThan(share, 0.15, "the glyph is nearly empty")
        XCTAssertLessThan(share, 0.7, "the glyph is a filled block")
    }
}
