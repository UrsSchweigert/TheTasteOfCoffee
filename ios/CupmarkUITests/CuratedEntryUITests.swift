import UIKit
import XCTest

/// A coffee of the Mokiva Team's database on the phone (ADR 0069 point 2): with `-CupmarkUITestCuratedEntry` the first
/// bag's bean has a published curated entry with a name, a maker and a picture (a made-up blue package the stub serves).
/// The shelf and the bag screen show the curated name and maker instead of the Open Food Facts text, the bag wears the
/// picture's look, and "Report a problem with this entry" opens the feedback screen on the topic Problem with a hint to
/// name the coffee. Nothing is typed (invariant 1).
final class CuratedEntryUITests: XCTestCase {
    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    private static let curatedName = "Cupmark Curated Lot"
    private static let curatedMaker = "Cupmark Curated Roastery"
    private static let openFoodFactsName = "Cupmark Test Blend"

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

    /// The bag's body above its label is blue, the colour of the curated picture's package.
    @MainActor
    private func wearsTheCuratedPicture(_ tile: XCUIElement) throws -> Bool {
        let body = try colour(of: tile.screenshot().image, x: 0.5, y: 0.17)
        return body.blue > body.red + 30
    }

    @MainActor
    private func texts(containing text: String, in app: XCUIApplication) -> XCUIElement {
        app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", text)).firstMatch
    }

    @MainActor
    func testACuratedNameMakerAndPictureShowOnTheShelfAndTheBagScreen() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: ["-CupmarkUITestCuratedEntry"])
        let tiles = app.buttons.matching(identifier: "home-bag-tile")
        let bag = tiles.matching(NSPredicate(format: "label CONTAINS %@", Self.curatedName)).firstMatch
        XCTAssertTrue(bag.waitForExistence(timeout: 30), "the shelf does not show the curated name")
        XCTAssertFalse(
            tiles.matching(NSPredicate(format: "label CONTAINS %@", Self.openFoodFactsName)).firstMatch.exists,
            "the Open Food Facts name comes after the curated one"
        )
        let coloured = try UITestKit.poll(timeout: 20, interval: 0.5) { try wearsTheCuratedPicture(bag) }
        let shelf = XCTAttachment(screenshot: app.screenshot())
        shelf.name = "shelf-with-curated-entry"
        shelf.lifetime = .keepAlways
        add(shelf)
        XCTAssertTrue(coloured, "the bag does not wear the curated picture's look")

        XCTAssertTrue(UITestKit.openBag(fromTile: bag, in: app), "the bag did not open")
        XCTAssertTrue(texts(containing: Self.curatedName, in: app).waitForExistence(timeout: 10), "the bag screen does not show the curated name")
        XCTAssertTrue(texts(containing: Self.curatedMaker, in: app).exists, "the bag screen does not show the curated maker")
        XCTAssertFalse(texts(containing: Self.openFoodFactsName, in: app).exists, "no Open Food Facts name on the bag screen")
        XCTAssertFalse(UITestKit.element("bag-name-required", in: app).exists, "a curated name needs no own name")
        let screen = XCTAttachment(screenshot: app.screenshot())
        screen.name = "bag-screen-with-curated-entry"
        screen.lifetime = .keepAlways
        add(screen)

        let report = app.buttons["curated-report"]
        XCTAssertTrue(UITestKit.scrollUntilHittable(report, in: app, attempts: 25), "no Report a problem with this entry")
        XCTAssertEqual(report.label, "Report a problem with this entry")
        XCTAssertGreaterThanOrEqual(report.frame.height, 44 - 0.01, "a 44 point target")
        report.tap()

        XCTAssertTrue(app.staticTexts["feedback-entry-hint"].waitForExistence(timeout: 10), "the feedback screen has no hint to name the coffee")
        let topic = UITestKit.element("feedback-topic", in: app)
        XCTAssertTrue(topic.exists)
        XCTAssertEqual(topic.value as? String, "Problem", "the topic starts on Problem")
        XCTAssertTrue(app.textViews["feedback-message"].exists, "the message is empty and waits for the person")
        XCTAssertFalse(app.buttons["feedback-send"].isEnabled, "nothing is sent until the person writes")
    }
}
