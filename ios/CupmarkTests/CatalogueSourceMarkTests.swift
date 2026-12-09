import UIKit
import XCTest
@testable import Cupmark

/// The mark of a CoffeeDB roaster (M7-T113): our own drawing of a drum roaster in the asset catalogue, a template
/// image. The asset exists and loads from the app bundle, in light and dark; the credit lines are text and are not
/// touched by the mark (`CatalogueCreditTests`, `SourcesTests`).
final class CatalogueSourceMarkTests: XCTestCase {
    private var appBundle: Bundle { Bundle(for: AppBundleToken.self) }

    func testTheRoasterMarkExistsAndLoadsAsATemplateImage() throws {
        XCTAssertEqual(Theme.Icon.roasterMark.rawValue, "IconRoasterMark")
        for style in [UIUserInterfaceStyle.light, .dark] {
            let traits = UITraitCollection(userInterfaceStyle: style)
            let image = try XCTUnwrap(UIImage(named: Theme.Icon.roasterMark.rawValue, in: appBundle, compatibleWith: traits), "the asset is missing (\(style.rawValue))")
            XCTAssertGreaterThan(image.size.width, 0)
            XCTAssertEqual(image.size.width, image.size.height, "a square glyph, as the badge expects")
            XCTAssertEqual(image.renderingMode, .alwaysTemplate, "one colour: drawn in the colour the badge gives it")
        }
    }

    /// The drawing has ink: rendered at the size of the badge (20 pt) it is neither empty nor a filled square.
    func testTheRoasterMarkHasADrawingAtTheSizeOfTheBadge() throws {
        let image = try XCTUnwrap(UIImage(named: Theme.Icon.roasterMark.rawValue, in: appBundle, compatibleWith: nil))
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

    // MARK: coffeeDB's logo mark (M7-T140)

    /// The supplied white mark file is bundled and loads as it is: not a template (never recoloured), the file's
    /// proportions 264 : 300 (never stretched).
    func testTheCoffeeDBMarkIsBundledAsSuppliedAndNotATemplate() throws {
        XCTAssertEqual(Theme.Brand.coffeeDBMarkWhite.rawValue, "BrandCoffeeDBMarkWhite")
        let image = try XCTUnwrap(UIImage(named: Theme.Brand.coffeeDBMarkWhite.rawValue, in: appBundle, compatibleWith: nil), "the asset is missing")
        XCTAssertNotEqual(image.renderingMode, .alwaysTemplate, "recolouring is not allowed")
        XCTAssertEqual(image.size.width / image.size.height, 264.0 / 300.0, accuracy: 0.01)
    }

    /// The file is the white colourway: every pixel with ink is white, and it has a drawing (the C with two dots).
    func testTheCoffeeDBMarkIsWhiteWithADrawing() throws {
        let image = try XCTUnwrap(UIImage(named: Theme.Brand.coffeeDBMarkWhite.rawValue, in: appBundle, compatibleWith: nil))
        let cgImage = try XCTUnwrap(image.cgImage)
        let width = cgImage.width
        let height = cgImage.height
        var pixels = [UInt8](repeating: 0, count: width * height * 4)
        let context = try XCTUnwrap(CGContext(
            data: &pixels, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width * 4,
            space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
        ))
        context.draw(cgImage, in: CGRect(x: 0, y: 0, width: width, height: height))
        var inked = 0
        var notWhite = 0
        for index in stride(from: 0, to: pixels.count, by: 4) where pixels[index + 3] > 127 {
            inked += 1
            // The context is premultiplied: a white pixel has every channel equal to its alpha.
            let alpha = Int(pixels[index + 3])
            let weakest = Int(min(pixels[index], pixels[index + 1], pixels[index + 2]))
            if weakest + 2 < alpha { notWhite += 1 }
        }
        XCTAssertEqual(notWhite, 0, "ink pixels that are not white")
        let share = Double(inked) / Double(width * height)
        XCTAssertGreaterThan(share, 0.15, "the mark is nearly empty")
        XCTAssertLessThan(share, 0.7, "the mark is a filled block")
    }

    /// Clear space of the mark's own height on every side (coffeeDB's brand rules): the tile is three times the height.
    func testTheTileKeepsTheClearSpaceOfTheMarksHeight() {
        XCTAssertEqual(CatalogueRowSource.tileSide, CatalogueRowSource.markHeight * 3)
        XCTAssertGreaterThanOrEqual(CatalogueRowSource.tileSide, 44 * 0.9, "the tile fills the row's 44 pt height")
    }
}
