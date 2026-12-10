import UIKit
import XCTest

/// The shelf bag that looks like its package (M2-T156) on the `shelf` launch with a made-up package photo on the first
/// bag (`-CupmarkUITestPackageLook`; the picture requests are stood in for, since the foreground mask may not work in
/// a simulator): the bag takes the package's colour, its front is the label with name and score on a cream strip, the
/// bag screen has the blurred package behind it, and VoiceOver reads the shelf as before. Checked on the drawn pixels.
/// The bag screen's bag looks exactly like the shelf's, name and score included (owner, 2026-12-08). Where no name is
/// written on a bag (a "New today" card, the backdrop) there is no empty cream label: the front alone, or no label.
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
        XCTAssertTrue(UITestKit.element("shelf-entry-brew", in: app).waitForExistence(timeout: 10), "the bag did not open")
        Thread.sleep(forTimeInterval: 1.5)
        let screen = app.screenshot()
        keepScreenshot(screen, "bag-screen-with-package-background")
        // The top box shows the look's bag graphic (M2-T177), in the package's colour, and no photo view.
        let graphic = UITestKit.element("shelf-entry-bag-graphic", in: app)
        XCTAssertTrue(graphic.waitForExistence(timeout: 10), "no bag graphic in the top box")
        XCTAssertTrue(try hasThePackagesColour(graphic), "the graphic did not take the package's colour")
        // The bag looks exactly like the shelf's bag (M7-T108; owner 2026-12-08): the package's front with the cream
        // strip for the name under it (the top box drew the plain coloured bag before).
        let bagPicture = graphic.screenshot().image
        XCTAssertTrue(try isCream(bagPicture, x: 0.25, y: 0.895), "no cream strip on the bag screen's bag")
        XCTAssertTrue(try hasTheRedBand(bagPicture), "no package front on the bag screen's bag")
        XCTAssertTrue(try hasTheRedBand(picture), "no package front on the shelf's bag")
        XCTAssertFalse(UITestKit.element("shelf-entry-package-photo-own", in: app).exists, "no photo view")
        // The margin beside the cards is the blurred bag as the shelf draws it, label included (M7-T108): the middle
        // of the bag is its label, so the margin has the package's own colours (its blue or its red band; before
        // M7-T108 the plain blue bag), not the brown marble, whose red, green and blue lie close together.
        // The backdrop is the bag without a name: the front stands lower there (no strip under it), so the margin is
        // the front's blue.
        let margin = try colour(of: screen.image, x: 0.012, y: 0.3)
        let isBlue: Bool = margin.blue > margin.red + 20 && margin.blue > margin.green + 20
        XCTAssertTrue(isBlue || margin.red > 2 * margin.green, "no package background: \(margin)")
    }

    // MARK: - No empty label (owner's phone check, 2026-12-08)

    /// With `-CupmarkUITestBagMarkers` the app says which label a bag is drawn with (`BagFigureMarker`): the bag
    /// itself is decoration and hidden from VoiceOver.
    private static let markers = "-CupmarkUITestBagMarkers"
    private static let noLabelText = "-CupmarkUITestNoLabelText"
    private static let labels = ["photo", "front", "colour", "bare", "picture", "picture-strip", "plain"]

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

    /// Whether the photo button on the bag is clear of the bag's texts: above the label of a bag without a front
    /// (which starts at 0.36 of the bag's height) and so above the name's strip, and left of the score in the
    /// front's top trailing corner.
    @MainActor
    private func assertThePhotoButtonIsClearOfTheTexts(_ button: XCUIElement, on graphic: XCUIElement) {
        XCTAssertTrue(button.waitForExistence(timeout: 10), "no photo button on the bag")
        XCTAssertGreaterThanOrEqual(button.frame.height, 44 - 0.01)
        XCTAssertGreaterThanOrEqual(button.frame.width, 44 - 0.01)
        XCTAssertTrue(button.isHittable, "the photo button cannot be tapped")
        // The round badge is the middle 30 points of the button.
        let badge = button.frame.insetBy(dx: 7, dy: 7)
        XCTAssertLessThanOrEqual(badge.maxY, graphic.frame.minY + graphic.frame.height * 0.36, "the button reaches the label: \(badge) on \(graphic.frame)")
        XCTAssertLessThanOrEqual(badge.maxX, graphic.frame.midX, "the button reaches the score's corner: \(badge) on \(graphic.frame)")
    }

    /// Whether two pictures of a bag have the same kind of colour at a place (both cream, or both not).
    private func sameCream(_ first: UIImage, _ second: UIImage, x: CGFloat, y: CGFloat) throws -> Bool {
        try isCream(first, x: x, y: y) == isCream(second, x: x, y: y)
    }

    /// A bag whose look has a front (owner, 2026-12-08): the bag screen's bag looks exactly like the shelf's, the
    /// front with the score at its top and the name on the cream strip under it; the photo button covers neither.
    @MainActor
    func testTheBagScreensBagLooksLikeTheShelfBagWithItsFrontNameAndScore() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: BagLookUITests.lookArguments + [BagLookUITests.markers])
        let first = tiles(app).firstMatch
        XCTAssertTrue(first.waitForExistence(timeout: 30), "the shelf has no bag")
        let deadline = Date().addingTimeInterval(20)
        while try !hasTheRedBand(first.screenshot().image), Date() < deadline {
            Thread.sleep(forTimeInterval: 0.5)
        }
        let shelf = first.screenshot().image
        let graphic = openFirstBag(app)
        let photo = UITestKit.element("shelf-entry-bag-label-photo", in: app)
        XCTAssertTrue(photo.waitForExistence(timeout: 30), "the bag screen's bag: \(labelsDrawn("shelf-entry-bag", in: app))")
        XCTAssertEqual(labelsDrawn("shelf-entry-bag", in: app), ["photo": 1], "the front with the strip for the name, as on the shelf")
        keepScreenshot(app.screenshot(), "bag-screen-like-the-shelf-front")
        let picture = graphic.screenshot().image
        XCTAssertTrue(try hasTheRedBand(picture), "the front is not drawn")
        XCTAssertTrue(try isCream(picture, x: 0.25, y: 0.895), "no cream strip for the name under the front")
        // The score's cream plate in the front's top trailing corner, and the same picture as the shelf's tile at
        // the strip's edge, in the front, on the bag's body and at the plate.
        for place in [(0.25, 0.895), (0.3, 0.3), (0.5, 0.12), (0.3, 0.6)] {
            XCTAssertTrue(try sameCream(shelf, picture, x: place.0, y: place.1), "the bag differs from the shelf's at \(place)")
        }
        var plate = false
        for step in 60...88 {
            for row in 21...30 {
                if try isCream(picture, x: CGFloat(step) / 100, y: CGFloat(row) / 100) {
                    plate = true
                }
            }
        }
        XCTAssertTrue(plate, "no score at the top of the front")
        assertThePhotoButtonIsClearOfTheTexts(app.buttons["bag-photo-menu"], on: graphic)
        // The backdrop behind the list draws the same front, scaled up: nothing of it may lie over the screen for
        // the accessibility hit test (an image view there once made the whole title area "not hittable").
        XCTAssertTrue(UITestKit.element("shelf-entry-bean", in: app).isHittable, "something lies over the bag's name")
        XCTAssertTrue(app.buttons["shelf-entry-brew"].isHittable, "something lies over the actions")
    }

    /// A bag whose look has no front (no words found on the package): the bag screen's bag has the cream label with
    /// the name and the score, exactly as on the shelf. A bag without a look is the stock art with its name on both.
    @MainActor
    func testTheBagScreensBagLooksLikeTheShelfBagWithoutAFront() throws {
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
        let shelf = first.screenshot().image
        XCTAssertTrue(try isCream(shelf, x: 0.29, y: 0.5), "the shelf bag lost its cream label")

        let graphic = openFirstBag(app)
        let colour = UITestKit.element("shelf-entry-bag-label-colour", in: app)
        XCTAssertTrue(colour.waitForExistence(timeout: 30), "the bag screen's bag: \(labelsDrawn("shelf-entry-bag", in: app))")
        XCTAssertEqual(labelsDrawn("shelf-entry-bag", in: app), ["colour": 1], "the cream label with the name, as on the shelf")
        keepScreenshot(app.screenshot(), "bag-screen-like-the-shelf-no-front")
        let picture = graphic.screenshot().image
        XCTAssertTrue(try hasThePackagesColour(graphic), "the graphic did not take the package's colour")
        for place in [(0.29, 0.5), (0.29, 0.8), (0.5, 0.2), (0.45, 0.37)] {
            XCTAssertTrue(try sameCream(shelf, picture, x: place.0, y: place.1), "the bag differs from the shelf's at \(place)")
        }
        XCTAssertTrue(try isCream(picture, x: 0.29, y: 0.5), "no cream label for the name")
        assertThePhotoButtonIsClearOfTheTexts(app.buttons["bag-photo-menu"], on: graphic)

        // The second bag has no photo: the stock art with its name on the label, on the shelf and on its screen.
        app.navigationBars.buttons.firstMatch.tap()
        let second = tiles(app).allElementsBoundByIndex.sorted { $0.frame.minX < $1.frame.minX }.last
        let stock = try XCTUnwrap(second)
        XCTAssertTrue(stock.waitForExistence(timeout: 15), "back on the shelf")
        XCTAssertTrue(UITestKit.openBag(fromTile: stock, in: app), "the second bag did not open")
        let plain = UITestKit.element("shelf-entry-bag-label-plain", in: app)
        XCTAssertTrue(plain.waitForExistence(timeout: 30), "the second bag's screen: \(labelsDrawn("shelf-entry-bag", in: app))")
        keepScreenshot(app.screenshot(), "bag-screen-like-the-shelf-stock")
    }

    @MainActor
    private func firstCard(_ app: XCUIApplication) -> XCUIElement {
        let header = UITestKit.element("home-new-today-header", in: app)
        XCTAssertTrue(UITestKit.scrollUntilHittable(header, in: app), "no Highlight of the day header on the title screen")
        let card = app.buttons.matching(identifier: "home-new-today-card").element(boundBy: 0)
        XCTAssertTrue(card.waitForExistence(timeout: 30), "the cards did not appear")
        XCTAssertTrue(UITestKit.element("home-new-today-look", in: app).waitForExistence(timeout: 30), "the first card did not get its bag look")
        return card
    }

    /// Whether the middle of the picture area of a bag of the Highlight's shelf is cream (M14-T49: the card is the bag
    /// itself, standing on the board). The front or the picture is pixels 70 to 246 of the 340 the bag is high, the
    /// cream strip with the name 246 to 312.
    @MainActor
    private func cardLabelIsCream(_ card: XCUIElement) throws -> Bool {
        try isCream(card.screenshot().image, x: 0.5, y: 158 / 340)
    }

    /// Opens the coffee page of `card` and says which label its bag is drawn with, once it is not the stock bag's.
    @MainActor
    private func openPage(of card: XCUIElement, expecting label: String, in app: XCUIApplication) {
        card.tap()
        XCTAssertTrue(UITestKit.element("catalogue-coffee-page-name", in: app).waitForExistence(timeout: 15), "the coffee page did not open")
        let marker = UITestKit.element("catalogue-coffee-page-bag-label-\(label)", in: app)
        XCTAssertTrue(marker.waitForExistence(timeout: 30), "the page's bag: \(labelsDrawn("catalogue-coffee-page-bag", in: app))")
        XCTAssertEqual(labelsDrawn("catalogue-coffee-page-bag", in: app), [label: 1], "one bag, like the card's")
        // The bag replaces the plain picture: there is no second picture.
        XCTAssertFalse(UITestKit.element("catalogue-page-picture", in: app).exists, "a plain picture beside the bag")
        XCTAssertFalse(UITestKit.element("catalogue-page-picture-placeholder", in: app).exists, "a picture tile beside the bag")
    }

    /// "Data by coffeeDB" stays with the bag. It stands under the facts, their explanations and the roaster's text, so
    /// it is below the fold of the lazy list: a user scrolls to it, and so does this.
    @MainActor
    private func assertCreditShown(_ app: XCUIApplication) {
        XCTAssertTrue(UITestKit.coffeePageCreditShown(in: app), "Data by coffeeDB stays")
    }

    /// The owner's card (M7-T111): its picture gives the package's colours but no front (no words found). The bag has
    /// the package's colour and the whole picture where the label is; before, it was a bare coloured bag and the
    /// picture was never seen (and before that it had an empty cream label). On the Highlight's shelf (M14-T49) the
    /// picture stands above the cream strip with the coffee's name; the two bags without a picture are the stock bags
    /// with the name on their label. The page the card opens shows the same bag, bigger, and no plain picture.
    @MainActor
    func testANewTodayCardWhoseLookHasNoFrontShowsTheWholePictureOnTheBag() throws {
        let arguments = ["-CupmarkUITestCataloguePick", "ok", BagLookUITests.markers, BagLookUITests.noLabelText]
        let app = UITestKit.launch(screen: "shelf", extraArguments: arguments)
        let card = firstCard(app)
        XCTAssertEqual(labelsDrawn("home-new-today", in: app), ["picture-strip": 1, "plain": 2], "the picture and the name on the first bag; two stock bags with their names")
        keepScreenshot(app.screenshot(), "new-today-no-front-whole-picture")
        XCTAssertFalse(try cardLabelIsCream(card), "an empty cream label on the card's bag")
        openPage(of: card, expecting: "picture", in: app)
        keepScreenshot(app.screenshot(), "coffee-page-no-front-whole-picture")
        assertCreditShown(app)
    }

    /// A plain product shot (M7-T111): no package is found in it, so it gives no look. The card was the bare stock
    /// bag; it is the stock bag with the whole picture on it, and so is the bag of the page it opens.
    @MainActor
    func testANewTodayCardWhosePictureGivesNoLookShowsThePictureOnTheStockBag() throws {
        let arguments = ["-CupmarkUITestCataloguePick", "ok", BagLookUITests.markers, "-CupmarkUITestPlainProductShot"]
        let app = UITestKit.launch(screen: "shelf", extraArguments: arguments)
        let header = UITestKit.element("home-new-today-header", in: app)
        XCTAssertTrue(UITestKit.scrollUntilHittable(header, in: app), "no Highlight of the day header on the title screen")
        let card = app.buttons.matching(identifier: "home-new-today-card").element(boundBy: 0)
        XCTAssertTrue(card.waitForExistence(timeout: 30), "the cards did not appear")
        let marker = UITestKit.element("home-new-today-label-picture-strip", in: app)
        XCTAssertTrue(marker.waitForExistence(timeout: 30), "the picture is not on the first card's bag: \(labelsDrawn("home-new-today", in: app))")
        XCTAssertEqual(labelsDrawn("home-new-today", in: app), ["picture-strip": 1, "plain": 2], "the picture and the name on the first card's stock bag; two stock bags with their names")
        XCTAssertFalse(UITestKit.element("home-new-today-look", in: app).exists, "the picture gives no look: the bag is the stock bag")
        XCTAssertTrue(card.frame.insetBy(dx: -2, dy: -2).contains(marker.frame.origin), "the picture is on the first card")
        keepScreenshot(app.screenshot(), "new-today-poor-look-picture-on-stock-bag")
        openPage(of: card, expecting: "picture", in: app)
        keepScreenshot(app.screenshot(), "coffee-page-poor-look-picture-on-stock-bag")
        assertCreditShown(app)
    }

    /// A card whose picture gives a front: on the Highlight's shelf (M14-T49) the front is the bag's label with the
    /// cream strip and the coffee's name under it, as on the title shelf (before, the card's bag had the front alone).
    @MainActor
    func testANewTodayCardWhoseLookHasAFrontShowsTheFront() throws {
        let arguments = ["-CupmarkUITestCataloguePick", "ok", "-CupmarkUITestPackageLook", BagLookUITests.markers]
        let app = UITestKit.launch(screen: "shelf", extraArguments: arguments)
        let card = firstCard(app)
        XCTAssertEqual(labelsDrawn("home-new-today", in: app), ["photo": 1, "plain": 2], "the front with the name on the first bag; two stock bags with their names")
        keepScreenshot(app.screenshot(), "new-today-front")
        XCTAssertFalse(try cardLabelIsCream(card), "cream where the front is")
        // The page the card opens shows the same bag with the front alone (M7-T111): no name is written there.
        openPage(of: card, expecting: "front", in: app)
        keepScreenshot(app.screenshot(), "coffee-page-front")
        assertCreditShown(app)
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
