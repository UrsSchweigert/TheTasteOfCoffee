import UIKit
import XCTest

/// The shelf bag that looks like its package (M2-T156) on the `shelf` launch with a made-up package photo on the first
/// bag (`-CupmarkUITestPackageLook`; the picture requests are stood in for, since the foreground mask may not work in
/// a simulator): the bag takes the package's colour, its front is the label with name and score on a cream strip, the
/// bag screen has the blurred package behind it, and VoiceOver reads the shelf as before. Checked on the drawn pixels.
/// Where no name is written on a bag (the bag screen's top box, a "New today" card) there is no empty cream label:
/// the front alone, or no label (follow-up of the owner's phone check, 2026-12-08).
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
        let shelfStripIsCream: Bool = redEnough && greenEnough && blueEnough
        XCTAssertTrue(shelfStripIsCream, "no cream strip: \(strip)")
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
        // The bag looks like the bag (M7-T108): the package's front is on it, as on the shelf (the top box drew the
        // plain coloured bag before). No name is written on this bag, so there is no cream strip for one: the front
        // stands alone (owner's phone check, 2026-12-08: no empty cream label).
        let bagPicture = graphic.screenshot().image
        XCTAssertFalse(try isCream(bagPicture, x: 0.25, y: 0.895), "an empty cream strip on the bag screen's bag")
        XCTAssertTrue(try hasTheRedBand(bagPicture), "no package front on the bag screen's bag")
        XCTAssertTrue(try hasTheRedBand(picture), "no package front on the shelf's bag")
        XCTAssertFalse(UITestKit.element("shelf-entry-package-photo-own", in: app).exists, "no photo view")
        // The margin beside the cards is the blurred bag as the shelf draws it, label included (M7-T108): the middle
        // of the bag is its label, so the margin has the package's own colours (its blue or its red band; before
        // M7-T108 the plain blue bag), not the brown marble, whose red, green and blue lie close together.
        // The front stands lower on a bag without a name (no strip under it), so the margin is the front's blue here.
        let margin = try colour(of: screen.image, x: 0.012, y: 0.3)
        let isBlue: Bool = margin.blue > margin.red + 20 && margin.blue > margin.green + 20
        XCTAssertTrue(isBlue || margin.red > 2 * margin.green, "no package background: \(margin)")
    }

    // MARK: - No empty label (owner's phone check, 2026-12-08)

    /// With `-CupmarkUITestBagMarkers` the app says which label a bag is drawn with (`BagFigureMarker`): the bag
    /// itself is decoration and hidden from VoiceOver.
    private static let markers = "-CupmarkUITestBagMarkers"
    private static let noLabelText = "-CupmarkUITestNoLabelText"
    private static let labels = ["photo", "front", "colour", "bare", "plain"]

    /// The labels the app says it drew under `prefix`, each with how often.
    @MainActor
    private func labelsDrawn(_ prefix: String, in app: XCUIApplication) -> [String: Int] {
        var found: [String: Int] = [:]
        for label in BagLookUITests.labels {
            let count = app.descendants(matching: .any).matching(identifier: "\(prefix)-label-\(label)").count
            if count > 0 {
                found[label] = count
            }
        }
        return found
    }

    private func isCream(_ image: UIImage, x: CGFloat, y: CGFloat) throws -> Bool {
        let found = try colour(of: image, x: x, y: y)
        return found.red > 220 && found.green > 200 && found.blue > 170
    }

    /// The made-up package's red band, somewhere down the left third of a bag's picture: only its front has it.
    private func hasTheRedBand(_ image: UIImage) throws -> Bool {
        for step in 30...92 {
            let found = try colour(of: image, x: 0.3, y: CGFloat(step) / 100)
            if found.red > 150, found.green < 90, found.blue < 90 {
                return true
            }
        }
        return false
    }

    @MainActor
    private func openFirstBag(_ app: XCUIApplication) -> XCUIElement {
        let first = tiles(app).firstMatch
        XCTAssertTrue(first.waitForExistence(timeout: 30), "the shelf has no bag")
        XCTAssertTrue(UITestKit.openBag(fromTile: first, in: app), "the bag did not open")
        let graphic = UITestKit.element("shelf-entry-bag-graphic", in: app)
        XCTAssertTrue(graphic.waitForExistence(timeout: 10), "no bag graphic in the top box")
        return graphic
    }

    /// A bag whose look has a front: the bag screen draws the front on the bag, and no cream strip or plate.
    @MainActor
    func testTheBagScreenDrawsTheFrontOfALookAndNoEmptyLabel() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: BagLookUITests.lookArguments + [BagLookUITests.markers])
        let graphic = openFirstBag(app)
        let front = UITestKit.element("shelf-entry-bag-label-front", in: app)
        XCTAssertTrue(front.waitForExistence(timeout: 30), "the bag screen's bag has no front: \(labelsDrawn("shelf-entry-bag", in: app))")
        XCTAssertEqual(labelsDrawn("shelf-entry-bag", in: app), ["front": 1], "one bag, with its front and no paper for a name")
        keepScreenshot(app.screenshot(), "bag-screen-front-no-strip")
        let picture = graphic.screenshot().image
        XCTAssertTrue(try hasTheRedBand(picture), "the front is not drawn")
        XCTAssertFalse(try isCream(picture, x: 0.25, y: 0.895), "an empty cream strip under the front")
    }

    /// A bag whose look has no front (no words found on the package): the bag screen draws the bag in the package's
    /// colour with no label; the shelf keeps its cream label, where the name is written. A bag without a look is the
    /// stock art on both.
    @MainActor
    func testTheBagScreenDrawsNoEmptyCreamLabelForALookWithoutAFront() throws {
        let arguments = BagLookUITests.lookArguments + [BagLookUITests.markers, BagLookUITests.noLabelText]
        let app = UITestKit.launch(screen: "shelf", extraArguments: arguments)
        let first = tiles(app).firstMatch
        XCTAssertTrue(first.waitForExistence(timeout: 30), "the shelf has no bag")
        let deadline = Date().addingTimeInterval(20)
        var coloured = try hasThePackagesColour(first)
        while !coloured, Date() < deadline {
            Thread.sleep(forTimeInterval: 0.5)
            coloured = try hasThePackagesColour(first)
        }
        XCTAssertTrue(coloured, "the first bag did not take the package's colour")
        // The shelf: the cream label with the name on it, at its left edge, where no letter is.
        XCTAssertTrue(try isCream(first.screenshot().image, x: 0.29, y: 0.5), "the shelf bag lost its cream label")

        let graphic = openFirstBag(app)
        let bare = UITestKit.element("shelf-entry-bag-label-bare", in: app)
        XCTAssertTrue(bare.waitForExistence(timeout: 30), "the bag screen's bag: \(labelsDrawn("shelf-entry-bag", in: app))")
        XCTAssertEqual(labelsDrawn("shelf-entry-bag", in: app), ["bare": 1], "no label, and above all no empty cream one")
        keepScreenshot(app.screenshot(), "bag-screen-no-front-no-label")
        let picture = graphic.screenshot().image
        XCTAssertTrue(try hasThePackagesColour(graphic), "the graphic did not take the package's colour")
        // Where the cream label was: its left edge, its middle and its top band.
        for place in [(0.29, 0.5), (0.45, 0.55), (0.45, 0.37)] {
            XCTAssertFalse(try isCream(picture, x: place.0, y: place.1), "an empty cream label at \(place)")
            let found = try colour(of: picture, x: place.0, y: place.1)
            XCTAssertGreaterThan(found.blue, found.red + 30, "not the bag's own colour at \(place): \(found)")
        }
    }

    @MainActor
    private func firstCard(_ app: XCUIApplication) -> XCUIElement {
        let header = UITestKit.element("home-new-today-header", in: app)
        XCTAssertTrue(UITestKit.scrollUntilHittable(header, in: app), "no New today header on the title screen")
        let card = app.buttons.matching(identifier: "home-new-today-card").element(boundBy: 0)
        XCTAssertTrue(card.waitForExistence(timeout: 30), "the cards did not appear")
        XCTAssertTrue(UITestKit.element("home-new-today-look", in: app).waitForExistence(timeout: 30), "the first card did not get its bag look")
        return card
    }

    /// Whether the middle of the label area of a card's bag is cream. The bag is 72 points high at the card's top,
    /// in its middle (`NewTodayCardView`: 8 points of padding).
    @MainActor
    private func cardLabelIsCream(_ card: XCUIElement) throws -> Bool {
        let down: CGFloat = (8 + 72 * 210 / 340) / card.frame.height
        return try isCream(card.screenshot().image, x: 0.5, y: down)
    }

    /// The owner's card: its picture gives the package's colours but no front (no words found). The bag has the
    /// package's colour and no label; before, it had an empty cream label. The two cards without a picture keep the
    /// stock bag.
    @MainActor
    func testANewTodayCardWhoseLookHasNoFrontShowsNoEmptyCreamLabel() throws {
        let arguments = ["-CupmarkUITestCataloguePick", "ok", BagLookUITests.markers, BagLookUITests.noLabelText]
        let app = UITestKit.launch(screen: "shelf", extraArguments: arguments)
        let card = firstCard(app)
        XCTAssertEqual(labelsDrawn("home-new-today", in: app), ["bare": 1, "plain": 2], "the look has no label; two stock bags")
        keepScreenshot(app.screenshot(), "new-today-no-front-no-label")
        XCTAssertFalse(try cardLabelIsCream(card), "an empty cream label on the card's bag")
    }

    /// A card whose picture gives a front: the front is on the bag, with no cream strip under it (before, the strip
    /// was there, empty).
    @MainActor
    func testANewTodayCardWhoseLookHasAFrontShowsTheFront() throws {
        let arguments = ["-CupmarkUITestCataloguePick", "ok", "-CupmarkUITestPackageLook", BagLookUITests.markers]
        let app = UITestKit.launch(screen: "shelf", extraArguments: arguments)
        let card = firstCard(app)
        XCTAssertEqual(labelsDrawn("home-new-today", in: app), ["front": 1, "plain": 2], "the front on the first card; two stock bags")
        keepScreenshot(app.screenshot(), "new-today-front")
        XCTAssertFalse(try cardLabelIsCream(card), "cream where the front is")
        // Where the empty strip was: pixels 246 to 312 of the 340 the bag is high.
        let strip: CGFloat = (8 + 72 * 285 / 340) / card.frame.height
        XCTAssertFalse(try isCream(card.screenshot().image, x: 0.5, y: strip), "an empty cream strip under the front")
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
