import UIKit
import XCTest

/// A photo taken, retaken and removed on a stored bag's screen (M2-T166), on the `shelf` launch with the camera
/// stand-in (`-CupmarkUITestBagCamera`): the camera button delivers a made-up blue package. The top box keeps the bag
/// graphic (M2-T177); the shelf look and the backdrop made from it follow at once. Nothing is typed.
final class BagOwnPhotoUITests: XCTestCase {
    private static let camera = "-CupmarkUITestBagCamera"
    private static let denied = "-CupmarkUITestBagCameraDenied"
    private static let noCamera = "-CupmarkUITestNoBagCamera"
    private static let noLabelText = "-CupmarkUITestNoLabelText"

    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    @MainActor
    private func keepScreenshot(_ app: XCUIApplication, _ name: String) {
        let attachment = XCTAttachment(screenshot: app.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }

    @MainActor
    private func element(_ identifier: String, in app: XCUIApplication) -> XCUIElement {
        UITestKit.element(identifier, in: app)
    }

    @MainActor
    private func openFirstBag(_ app: XCUIApplication) {
        let first = app.buttons.matching(identifier: "home-bag-tile").firstMatch
        XCTAssertTrue(first.waitForExistence(timeout: 30), "the shelf has no bag")
        XCTAssertTrue(UITestKit.openBag(fromTile: first, in: app), "the bag's menu did not open")
        // The name: at a large text size the groups are not built until scrolled to.
        XCTAssertTrue(element("shelf-entry-bean", in: app).waitForExistence(timeout: 10), "the bag did not open")
    }

    /// Whether the left margin beside the cards has a colour of the made-up package's bag graphic (the look, M2-T156; with its label since M7-T108):
    /// the blurred backdrop is the bag graphic as it sits on the shelf, never the photo taken (M2-T177). Without a look it
    /// is the stock art (kraft, black or cream), which is not blue.
    @MainActor
    private func hasPackageBackground(_ app: XCUIApplication) throws -> Bool {
        let source = try XCTUnwrap(app.screenshot().image.cgImage)
        let left: CGFloat = CGFloat(source.width) * 0.012
        let top: CGFloat = CGFloat(source.height) * 0.3
        let dot = try XCTUnwrap(source.cropping(to: CGRect(x: left, y: top, width: 1, height: 1).integral))
        var bytes = [UInt8](repeating: 0, count: 4)
        let space = try XCTUnwrap(CGColorSpace(name: CGColorSpace.sRGB))
        bytes.withUnsafeMutableBytes { raw in
            let context = CGContext(
                data: raw.baseAddress, width: 1, height: 1, bitsPerComponent: 8, bytesPerRow: 4,
                space: space, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
            )
            context?.draw(dot, in: CGRect(x: 0, y: 0, width: 1, height: 1))
        }
        // The backdrop is the bag as the shelf draws it (M7-T108), without the name and so without a cream strip or
        // label (follow-up of 2026-12-08): the middle of the bag is the package's front, or the bag's own colour
        // where no front could be cut, so the margin has one of the made-up package's colours, its blue or its red
        // band. The stock art (kraft, black or cream) has no blue above its red and green, and no red twice its green.
        let red = Int(bytes[0]), green = Int(bytes[1]), blue = Int(bytes[2])
        let isBlue: Bool = blue > red + 20 && blue > green + 20
        return isBlue || red > 2 * green
    }

    @MainActor
    private func waitForPackageBackground(_ expected: Bool, in app: XCUIApplication) throws -> Bool {
        let deadline = Date().addingTimeInterval(20)
        var found = try hasPackageBackground(app)
        while found != expected, Date() < deadline {
            Thread.sleep(forTimeInterval: 0.5)
            found = try hasPackageBackground(app)
        }
        return found == expected
    }

    @MainActor
    func testAPhotoIsAddedRetakenAndRemovedOnTheBagScreen() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: [BagOwnPhotoUITests.camera])
        openFirstBag(app)
        // The top box shows the bag graphic, never the photo taken (M2-T177).
        let own = element("shelf-entry-package-photo-own", in: app)
        let graphic = element("shelf-entry-bag-graphic", in: app)
        XCTAssertTrue(graphic.exists, "the stock bag graphic stands in the top box")
        XCTAssertFalse(own.exists, "no photo view on the bag screen")
        XCTAssertFalse(try hasPackageBackground(app))

        // The button sits on the bag graphic in the top box (M2-T189): one tap opens the camera on a phone; then the
        // shutter and "Use Photo": 3 taps.
        let add = app.buttons["bag-photo-add"]
        XCTAssertTrue(add.waitForExistence(timeout: 10), "no Add Photo")
        XCTAssertEqual(add.label, "Add Photo")
        XCTAssertGreaterThanOrEqual(add.frame.height, 44 - 0.01)
        XCTAssertGreaterThanOrEqual(add.frame.width, 44 - 0.01)
        XCTAssertTrue(graphic.frame.insetBy(dx: -22, dy: -22).contains(add.frame), "the button is on the graphic")
        // On its top leading corner (owner, 2026-12-08), clear of the name and the score written on the bag.
        XCTAssertLessThanOrEqual(add.frame.insetBy(dx: 7, dy: 7).maxY, graphic.frame.minY + graphic.frame.height * 0.36, "the button reaches the label")
        XCTAssertLessThanOrEqual(add.frame.insetBy(dx: 7, dy: 7).maxX, graphic.frame.midX, "the button reaches the score's corner")
        XCTAssertLessThan(add.frame.width, graphic.frame.width * 0.6, "the button does not cover most of the graphic")
        XCTAssertFalse(element("bag-photo-instruction", in: app).exists, "no photo rows in Information")
        XCTAssertFalse(app.buttons["bag-photo-remove"].exists)
        // A stored bag has no Save and no line about it (M2-T168): every change applies at once.
        XCTAssertFalse(element("bag-photo-saved-at-once", in: app).exists)
        XCTAssertFalse(app.buttons["shelf-entry-save"].exists)
        keepScreenshot(app, "bag-photo-add")
        add.tap()

        let menu = app.buttons["bag-photo-menu"]
        XCTAssertTrue(menu.waitForExistence(timeout: 10), "the photo was not kept")
        XCTAssertFalse(add.exists)
        menu.tap()
        let remove = app.buttons["bag-photo-remove"]
        let retake = app.buttons["bag-photo-retake"]
        XCTAssertTrue(remove.waitForExistence(timeout: 10), "the menu has no Remove Photo")
        XCTAssertEqual(retake.label, "Retake Photo")
        XCTAssertEqual(remove.label, "Remove Photo")
        // The made-up package gives a label, so nothing is said about it.
        XCTAssertFalse(element("bag-photo-no-label", in: app).exists)
        keepScreenshot(app, "bag-photo-retake-remove")
        retake.tap()
        XCTAssertTrue(menu.waitForExistence(timeout: 10))
        XCTAssertTrue(graphic.exists, "the header has the bag graphic")
        XCTAssertFalse(own.exists, "the photo taken is not shown on the bag screen")
        XCTAssertTrue(try waitForPackageBackground(true, in: app), "the backdrop did not follow the look's bag graphic")
        keepScreenshot(app, "bag-screen-with-the-new-photo")

        menu.tap()
        XCTAssertTrue(remove.waitForExistence(timeout: 10))
        remove.tap()
        let alert = app.alerts.firstMatch
        XCTAssertTrue(alert.waitForExistence(timeout: 10), "a removal asks first")
        alert.buttons["Cancel"].tap()
        XCTAssertTrue(menu.waitForExistence(timeout: 5), "Cancel keeps the photo")
        menu.tap()
        XCTAssertTrue(remove.waitForExistence(timeout: 10))
        remove.tap()
        XCTAssertTrue(alert.waitForExistence(timeout: 10))
        alert.buttons["Remove Photo"].tap()

        XCTAssertTrue(add.waitForExistence(timeout: 10), "no Add Photo after the removal")
        XCTAssertFalse(menu.exists)
        XCTAssertFalse(own.exists, "the header still has the removed photo")
        XCTAssertTrue(graphic.exists, "the bag graphic stays after the removal")
        XCTAssertTrue(try waitForPackageBackground(false, in: app), "the background did not follow the removal")
    }

    @MainActor
    func testDeniedAccessOffersSettingsAndNoCameraShowsNothing() throws {
        let denied = UITestKit.launch(screen: "shelf", extraArguments: [BagOwnPhotoUITests.denied])
        openFirstBag(denied)
        let settings = denied.buttons["bag-photo-settings"]
        XCTAssertTrue(UITestKit.scrollUntilHittable(settings, in: denied, attempts: 25), "no way to Settings")
        XCTAssertFalse(denied.buttons["bag-photo-add"].exists)
        keepScreenshot(denied, "bag-photo-camera-denied")
        denied.terminate()

        let app = UITestKit.launch(screen: "shelf", extraArguments: [BagOwnPhotoUITests.noCamera])
        openFirstBag(app)
        XCTAssertTrue(app.buttons["shelf-entry-brew"].waitForExistence(timeout: 10))
        XCTAssertFalse(app.buttons["bag-photo-add"].exists)
        XCTAssertFalse(app.buttons["bag-photo-settings"].exists)
    }

    /// A photo no shelf label can be made from (the stand-in for Vision finds no words): a note, the photo is kept,
    /// and "Retake Photo" stands beside it.
    @MainActor
    func testAPhotoWithoutALabelSaysSoAndStaysAndCanBeRetaken() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: [BagOwnPhotoUITests.camera, BagOwnPhotoUITests.noLabelText])
        openFirstBag(app)
        let add = app.buttons["bag-photo-add"]
        XCTAssertTrue(add.waitForExistence(timeout: 10), "no Add Photo")
        add.tap()

        let hint = element("bag-photo-no-label", in: app)
        XCTAssertTrue(UITestKit.scrollToMiddle(hint, in: app, attempts: 25), "nothing says there is no label")
        // The stand-in finds no words on the package: the note names the rule, the front (M2-T167).
        XCTAssertTrue(hint.label.contains("this photo does not show the front of the package"), hint.label)
        UITestKit.scrollToTop(app, until: app.buttons["bag-photo-menu"])
        let menu = app.buttons["bag-photo-menu"]
        XCTAssertTrue(menu.waitForExistence(timeout: 10), "the photo is kept")
        menu.tap()
        let retake = app.buttons["bag-photo-retake"]
        XCTAssertTrue(retake.waitForExistence(timeout: 10))
        XCTAssertTrue(app.buttons["bag-photo-remove"].exists, "the photo can be removed")
        keepScreenshot(app, "bag-photo-no-label-hint")
        retake.tap()
        XCTAssertTrue(UITestKit.scrollToMiddle(hint, in: app, attempts: 25))
    }

    /// The describe screen says how to photograph the package, and after a photo no shelf label can be made from it
    /// says so while the photo stays attached.
    @MainActor
    func testTheDescribeScreenSaysHowToTakeThePhotoAndWhenNoLabelCanBeMade() throws {
        let empty = UITestKit.launch(screen: "bean-entry", extraArguments: ["-CupmarkUITestLabelCamera"])
        XCTAssertTrue(empty.buttons["label-photo-take"].waitForExistence(timeout: 30), "no photo card")
        XCTAssertEqual(element("label-photo-instruction", in: empty).label, "Photograph the front of the package: all of it in view, with some space around it, and the words sharp and readable.")
        keepScreenshot(empty, "bag-describe-instruction")
        empty.terminate()

        let arguments: [String] = ["-CupmarkUITestLabelCamera", "-CupmarkUITestLabelPhoto", BagOwnPhotoUITests.noLabelText]
        let app = UITestKit.launch(screen: "bean-entry", extraArguments: arguments)
        let hint = element("label-photo-no-label", in: app)
        XCTAssertTrue(hint.waitForExistence(timeout: 30), "nothing says there is no label")
        XCTAssertTrue(app.buttons["label-photo-retake"].exists)
        XCTAssertTrue(app.buttons["label-photo-remove"].exists, "the photo stays attached")
        keepScreenshot(app, "bag-describe-no-label-hint")
    }

    /// German at an accessibility text size, on whatever phone runs it (the small-phone run): the control is reachable
    /// and inside the screen.
    @MainActor
    func testTheControlFitsInGermanAtALargeTextSize() throws {
        let app = XCUIApplication()
        let arguments: [String] = [
            UITestKit.screenArgument, "shelf", UITestKit.noAnimationsArgument, "-AppleLanguages", "(de)",
            "-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXL",
            BagOwnPhotoUITests.camera
        ]
        app.launchArguments = arguments
        app.launch()
        openFirstBag(app)
        let add = app.buttons["bag-photo-add"]
        XCTAssertTrue(add.waitForExistence(timeout: 10), "no Foto hinzufügen")
        XCTAssertEqual(add.label, "Foto hinzufügen")
        XCTAssertTrue(app.windows.firstMatch.frame.contains(add.frame), "the button is off the screen")
        add.tap()
        let menu = app.buttons["bag-photo-menu"]
        XCTAssertTrue(menu.waitForExistence(timeout: 10))
        XCTAssertTrue(app.windows.firstMatch.frame.contains(menu.frame), "the menu button is off the screen")
        menu.tap()
        let remove = app.buttons["bag-photo-remove"]
        XCTAssertTrue(remove.waitForExistence(timeout: 10))
        let retake = app.buttons["bag-photo-retake"]
        XCTAssertTrue(retake.exists)
        XCTAssertGreaterThanOrEqual(remove.frame.height, 44)
        keepScreenshot(app, "bag-photo-de-large-text")
    }
}
