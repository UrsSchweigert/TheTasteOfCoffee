import UIKit
import XCTest

/// The shelf bag that looks like its package (M2-T156) on the `shelf` launch with a made-up package photo on the first
/// bag (`-CupmarkUITestPackageLook`; the picture requests are stood in for, since the foreground mask may not work in
/// a simulator): the bag takes the package's colour, its front is the label with name and score on a cream strip, the
/// bag screen has the blurred package behind it, and VoiceOver reads the shelf as before. Checked on the drawn pixels.
final class BagLookUITests: XCTestCase {
    private static let lookArguments = ["-CupmarkUITestLabelPhoto", "-CupmarkUITestPackageLook"]

    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    private func tiles(_ app: XCUIApplication) -> XCUIElementQuery {
        app.buttons.matching(identifier: "home-bag-tile")
    }

    private func keepScreenshot(_ screenshot: XCUIScreenshot, _ name: String) {
        let attachment = XCTAttachment(screenshot: screenshot)
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }

    /// The colour at a place of a picture, as fractions of it from the top left.
    private func colour(of image: UIImage, x: CGFloat, y: CGFloat) throws -> (red: Int, green: Int, blue: Int) {
        let source = try XCTUnwrap(image.cgImage)
        let left: CGFloat = CGFloat(source.width) * x
        let top: CGFloat = CGFloat(source.height) * y
        let point = CGRect(x: left, y: top, width: 1, height: 1).integral
        let dot = try XCTUnwrap(source.cropping(to: point))
        var bytes = [UInt8](repeating: 0, count: 4)
        let space = try XCTUnwrap(CGColorSpace(name: CGColorSpace.sRGB))
        bytes.withUnsafeMutableBytes { raw in
            let context = CGContext(
                data: raw.baseAddress, width: 1, height: 1, bitsPerComponent: 8, bytesPerRow: 4,
                space: space, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
            )
            context?.draw(dot, in: CGRect(x: 0, y: 0, width: 1, height: 1))
        }
        return (Int(bytes[0]), Int(bytes[1]), Int(bytes[2]))
    }

    /// The bag's body above its label is blue, the made-up package's colour.
    private func hasThePackagesColour(_ tile: XCUIElement) throws -> Bool {
        let body = try colour(of: tile.screenshot().image, x: 0.5, y: 0.17)
        return body.blue > body.red + 30
    }

    @MainActor
    func testTheShelfBagAndItsScreenTakeThePackagesLookAndVoiceOverReadsAsBefore() throws {
        let plain = UITestKit.launch(screen: "shelf")
        XCTAssertTrue(tiles(plain).firstMatch.waitForExistence(timeout: 30), "the shelf has no bag")
        // The query's order is not the visual order on every runtime, so tiles are compared from left to right.
        let labels = tiles(plain).allElementsBoundByIndex.sorted { $0.frame.minX < $1.frame.minX }.map(\.label)
        let frames = tiles(plain).allElementsBoundByIndex.map(\.frame).sorted { $0.minX < $1.minX }
        plain.terminate()

        let app = UITestKit.launch(screen: "shelf", extraArguments: BagLookUITests.lookArguments)
        let first = tiles(app).firstMatch
        XCTAssertTrue(first.waitForExistence(timeout: 30), "the shelf has no bag")
        let deadline = Date().addingTimeInterval(20)
        var coloured = try hasThePackagesColour(first)
        while !coloured, Date() < deadline {
            Thread.sleep(forTimeInterval: 0.5)
            coloured = try hasThePackagesColour(first)
        }
        keepScreenshot(app.screenshot(), "shelf-with-package-look")
        XCTAssertTrue(coloured, "the first bag did not take the package's colour")
        XCTAssertEqual(tiles(app).allElementsBoundByIndex.sorted { $0.frame.minX < $1.frame.minX }.map(\.label), labels, "VoiceOver reads the bags differently")
        XCTAssertEqual(tiles(app).allElementsBoundByIndex.map(\.frame).sorted { $0.minX < $1.minX }, frames, "a look moved or resized a tile")

        // The cream strip under the photo label, at its left edge, where no letter is.
        let picture = first.screenshot().image
        let strip = try colour(of: picture, x: 0.25, y: 0.895)
        let redEnough: Bool = strip.red > 220
        let greenEnough: Bool = strip.green > 200
        let blueEnough: Bool = strip.blue > 170
        let isCream: Bool = redEnough && greenEnough && blueEnough
        XCTAssertTrue(isCream, "no cream strip: \(strip)")
        // The photo above it is the package's front, not cream.
        let front = try colour(of: picture, x: 0.3, y: 0.3)
        XCTAssertLessThan(front.green, 160, "no photo on the label: \(front)")

        XCTAssertTrue(UITestKit.openBag(fromTile: first, in: app), "the bag's menu did not open")
        XCTAssertTrue(UITestKit.element("shelf-entry-brews", in: app).waitForExistence(timeout: 10), "the bag did not open")
        Thread.sleep(forTimeInterval: 1.5)
        let screen = app.screenshot()
        keepScreenshot(screen, "bag-screen-with-package-background")
        // The top box shows the look's bag graphic (M2-T177), in the package's colour, and no photo view.
        let graphic = UITestKit.element("shelf-entry-bag-graphic", in: app)
        XCTAssertTrue(graphic.waitForExistence(timeout: 10), "no bag graphic in the top box")
        XCTAssertTrue(try hasThePackagesColour(graphic), "the graphic did not take the package's colour")
        // The bag looks like the bag (M7-T108): the package's front is on its label with the cream strip under it,
        // exactly as on the shelf (the top box drew the plain coloured bag before).
        let bagPicture = graphic.screenshot().image
        let bagStrip = try colour(of: bagPicture, x: 0.25, y: 0.895)
        let stripIsCream: Bool = bagStrip.red > 220 && bagStrip.green > 200 && bagStrip.blue > 170
        XCTAssertTrue(stripIsCream, "no cream strip on the bag screen's bag: \(bagStrip)")
        let bagFront = try colour(of: bagPicture, x: 0.3, y: 0.3)
        XCTAssertLessThan(bagFront.green, 160, "no package front on the bag screen's bag: \(bagFront)")
        // The same composition as the shelf's tile at the same places.
        XCTAssertEqual(isCream, stripIsCream, "the strip differs between the shelf and the bag screen")
        XCTAssertEqual(front.green < 160, bagFront.green < 160, "the front differs between the shelf and the bag screen")
        XCTAssertFalse(UITestKit.element("shelf-entry-package-photo-own", in: app).exists, "no photo view")
        // The margin beside the cards is the blurred bag as the shelf draws it, label included (M7-T108): the middle
        // of the bag is its label, so the margin has the package's own colours (its blue or its red band; before
        // M7-T108 the plain blue bag), not the brown marble, whose red, green and blue lie close together.
        let margin = try colour(of: screen.image, x: 0.012, y: 0.3)
        XCTAssertGreaterThan(max(margin.red, margin.blue), 2 * margin.green, "no package background: \(margin)")
    }

    @MainActor
    func testTheShelfLooksAlikeInGermanAtTheLargestTextSize() throws {
        let app = XCUIApplication()
        var arguments: [String] = [
            UITestKit.screenArgument, "shelf", UITestKit.noAnimationsArgument, "-AppleLanguages", "(de)",
            "-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"
        ]
        arguments.append(contentsOf: BagLookUITests.lookArguments)
        app.launchArguments = arguments
        app.launch()
        let first = tiles(app).firstMatch
        XCTAssertTrue(first.waitForExistence(timeout: 30), "the shelf has no bag")
        Thread.sleep(forTimeInterval: 3)
        keepScreenshot(app.screenshot(), "shelf-with-package-look-de-xxxl")
        XCTAssertTrue(first.isHittable)
        XCTAssertTrue(app.windows.firstMatch.frame.contains(first.frame), "the bag is off the screen")
    }
}
