import XCTest

/// The Brew Shot for several brews (M14-T34) on the `shelf` screen of the fixture, with a stand-in for the camera
/// (`-CupmarkUITestBrewShotCamera`: the simulator has none). With three brews in the last 20 minutes a checklist
/// comes before the camera, every brew ticked; the one picture is linked to the ticked brews. With one recent brew
/// the camera opens at once. The rules are in `CupShotModelTests`. Nothing is typed (invariant 1).
final class BrewShotUITests: XCTestCase {
    private let camera = "-CupmarkUITestBrewShotCamera"
    private let recent = "-CupmarkUITestRecentBrew"
    private let three = "-CupmarkUITestThreeRecentBrews"

    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    @MainActor
    private func attach(_ app: XCUIApplication, _ name: String) {
        let screenshot = XCTAttachment(screenshot: app.screenshot())
        screenshot.name = name
        screenshot.lifetime = .keepAlways
        add(screenshot)
    }

    /// The number of brew photos the gallery counts (one per photo and brew); the gallery is left again.
    @MainActor
    private func galleryCount(_ app: XCUIApplication) throws -> Int {
        let link = UITestKit.element("shelf-photo-gallery", in: app)
        XCTAssertTrue(UITestKit.scrollUntilHittable(link, in: app), "the gallery link did not come into view")
        link.tap()
        let count = UITestKit.element("gallery-count", in: app)
        XCTAssertTrue(count.waitForExistence(timeout: 15), "the gallery did not open")
        let digits = (count.value as? String ?? "").prefix { character in character.isNumber }
        let number = try XCTUnwrap(Int(digits), "the gallery's count reads '\(String(describing: count.value))'")
        app.navigationBars.buttons.element(boundBy: 0).tap()
        XCTAssertTrue(app.buttons["home-add-brew"].waitForExistence(timeout: 15), "the title screen did not come back")
        return number
    }

    @MainActor
    private func brewShotPill(_ app: XCUIApplication) -> XCUIElement {
        let pill = app.buttons["home-cup-shot"]
        XCTAssertTrue(pill.waitForExistence(timeout: 30), "a brew of the last 20 minutes exists: the Brew Shot pill is missing")
        XCTAssertTrue(UITestKit.scrollUntilHittable(pill, in: app), "the Brew Shot pill is not in reach")
        XCTAssertTrue(pill.isEnabled, "the stand-in camera is there: the pill is on")
        return pill
    }

    /// Three brews: the checklist with three ticked rows; a cancel opens no camera; one row unticked and "Take
    /// photo" opens the camera, and the picture is on exactly two brews afterwards.
    @MainActor
    func testWithThreeRecentBrewsTheChecklistDecidesWhichBrewsGetThePhoto() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: [recent, three, camera])
        XCTAssertTrue(app.buttons["home-add-brew"].waitForExistence(timeout: 30), "the shelf did not appear")
        let before = try galleryCount(app)

        brewShotPill(app).tap()
        let options = app.buttons.matching(identifier: "cup-shot-option")
        XCTAssertTrue(options.firstMatch.waitForExistence(timeout: 10), "several recent brews: no checklist before the camera")
        XCTAssertEqual(options.count, 3, "the three brews of the last 20 minutes")
        XCTAssertFalse(UITestKit.element("uitest-brew-shot-use", in: app).exists, "the camera waits for the checklist")
        for index in 0..<3 {
            let row = options.element(boundBy: index)
            XCTAssertTrue(row.isSelected, "every brew is ticked at first (the selected trait)")
            XCTAssertGreaterThanOrEqual(row.frame.height, 44 - 0.01)
            XCTAssertFalse(row.label.isEmpty)
        }
        let take = app.buttons["cup-shot-take"]
        XCTAssertTrue(take.exists && take.isEnabled)
        XCTAssertGreaterThanOrEqual(take.frame.height, 44 - 0.01)
        attach(app, "brew shot checklist, three brews")

        // Cancel: no camera and nothing saved.
        app.buttons["cup-shot-selection-cancel"].tap()
        XCTAssertTrue(brewShotPill(app).exists)
        XCTAssertFalse(UITestKit.element("uitest-brew-shot-use", in: app).waitForExistence(timeout: 3), "a cancelled checklist opens no camera")
        XCTAssertFalse(UITestKit.element("home-cup-shot-saved", in: app).exists)

        // Again: every brew is ticked again; untick the middle one.
        brewShotPill(app).tap()
        XCTAssertTrue(options.firstMatch.waitForExistence(timeout: 10))
        XCTAssertTrue(options.element(boundBy: 1).isSelected, "a new checklist starts with every brew ticked")
        options.element(boundBy: 1).tap()
        let unticked = XCTNSPredicateExpectation(predicate: NSPredicate(format: "isSelected == false"), object: options.element(boundBy: 1))
        XCTAssertEqual(XCTWaiter().wait(for: [unticked], timeout: 5), .completed, "one tap unticks the brew")
        XCTAssertTrue(options.element(boundBy: 0).isSelected)
        XCTAssertTrue(options.element(boundBy: 2).isSelected)
        take.tap()

        let use = app.buttons["uitest-brew-shot-use"]
        XCTAssertTrue(use.waitForExistence(timeout: 10), "Take photo did not open the camera")
        use.tap()
        XCTAssertTrue(UITestKit.element("home-cup-shot-saved", in: app).waitForExistence(timeout: 15), "the photo was not saved")
        XCTAssertFalse(options.firstMatch.exists, "no question after the picture")

        XCTAssertEqual(try galleryCount(app), before + 2, "the picture is on the two ticked brews and not on the third")
    }

    /// One recent brew: as before M14-T34, the camera opens at once and the photo is saved on that brew.
    @MainActor
    func testWithOneRecentBrewTheCameraOpensWithoutAChecklist() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: [recent, camera])
        XCTAssertTrue(app.buttons["home-add-brew"].waitForExistence(timeout: 30), "the shelf did not appear")
        let before = try galleryCount(app)

        brewShotPill(app).tap()
        let use = app.buttons["uitest-brew-shot-use"]
        XCTAssertTrue(use.waitForExistence(timeout: 10), "one recent brew: the camera opens at once")
        XCTAssertFalse(app.buttons["cup-shot-option"].exists, "one recent brew: no checklist")
        use.tap()
        XCTAssertTrue(UITestKit.element("home-cup-shot-saved", in: app).waitForExistence(timeout: 15), "the photo was not saved")
        XCTAssertEqual(try galleryCount(app), before + 1)
    }
}
