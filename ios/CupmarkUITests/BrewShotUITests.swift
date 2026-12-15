import XCTest

/// The Brew Shot with several recent brews (M14-T34, a single choice since M14-T37) on the `shelf` screen of the
/// fixture, with a stand-in for the camera (`-CupmarkUITestBrewShotCamera`: the simulator has none). With three
/// brews in the last 20 minutes a single choice comes before the camera, the newest brew chosen; the picture goes
/// to the one chosen brew. With one recent brew the camera opens at once. The rules are in `CupShotModelTests`.
/// Nothing is typed (invariant 1).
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

    /// The number of brew photos the gallery counts (a picture once per bag); the gallery is left again.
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
        // Back from the gallery the title screen is still scrolled down to the gallery link. Since the Highlight keeps its
        // place while it loads (M14-T78) the list is longer, and the pill then sits under the status bar: it counts as
        // hittable, but a tap there is the status bar's (the list scrolls to the top) and not the pill's. The pill is
        // right under the scene, so go to the top of the list first.
        UITestKit.scrollToTop(app, until: app.buttons["shelf-scan"])
        XCTAssertTrue(UITestKit.scrollToMiddle(pill, in: app, band: 0.15...0.85), "the Brew Shot pill is not in reach")
        XCTAssertTrue(pill.isEnabled, "the stand-in camera is there: the pill is on")
        return pill
    }

    /// Which of the three rows carry the selected trait.
    @MainActor
    private func chosen(_ options: XCUIElementQuery) -> [Bool] {
        (0..<3).map { index in options.element(boundBy: index).isSelected }
    }

    /// Three brews: a single choice with the newest brew chosen; a cancel opens no camera; choosing the middle brew
    /// takes the mark from the newest, "Take photo" opens the camera, and the picture is on exactly that one brew
    /// afterwards.
    @MainActor
    func testWithThreeRecentBrewsOneBrewIsChosenAndOnlyThatBrewGetsThePhoto() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: [recent, three, camera])
        XCTAssertTrue(app.buttons["home-add-brew"].waitForExistence(timeout: 30), "the shelf did not appear")
        let before = try galleryCount(app)

        brewShotPill(app).tap()
        let options = app.buttons.matching(identifier: "cup-shot-option")
        XCTAssertTrue(options.firstMatch.waitForExistence(timeout: 10), "several recent brews: no choice before the camera")
        XCTAssertEqual(options.count, 3, "the three brews of the last 20 minutes")
        XCTAssertFalse(UITestKit.element("uitest-brew-shot-use", in: app).exists, "the camera waits for the choice")
        XCTAssertEqual(chosen(options), [true, false, false], "one brew is chosen at first: the newest (the selected trait)")
        for index in 0..<3 {
            let row = options.element(boundBy: index)
            XCTAssertGreaterThanOrEqual(row.frame.height, 44 - 0.01)
            XCTAssertFalse(row.label.isEmpty)
        }
        let take = app.buttons["cup-shot-take"]
        XCTAssertTrue(take.exists && take.isEnabled)
        XCTAssertGreaterThanOrEqual(take.frame.height, 44 - 0.01)
        attach(app, "brew shot choice, three brews")

        // Cancel: no camera and nothing saved.
        app.buttons["cup-shot-selection-cancel"].tap()
        XCTAssertTrue(brewShotPill(app).exists)
        // A cancel that must open nothing has no positive sign: a short bounded watch of the camera stand-in.
        XCTAssertTrue(UITestKit.staysAbsent(UITestKit.element("uitest-brew-shot-use", in: app)), "a cancelled choice opens no camera")
        XCTAssertFalse(UITestKit.element("home-cup-shot-saved", in: app).exists)

        // Again: the newest is chosen again. A tap on the middle one chooses it and nothing else.
        brewShotPill(app).tap()
        XCTAssertTrue(options.firstMatch.waitForExistence(timeout: 10))
        XCTAssertEqual(chosen(options), [true, false, false], "a new choice starts with the newest brew")
        options.element(boundBy: 1).tap()
        let moved = XCTNSPredicateExpectation(predicate: NSPredicate(format: "isSelected == true"), object: options.element(boundBy: 1))
        XCTAssertEqual(XCTWaiter().wait(for: [moved], timeout: 5), .completed, "one tap chooses the brew")
        XCTAssertEqual(chosen(options), [false, true, false], "a single choice: the brew chosen before is no longer chosen")
        // A tap on the chosen brew keeps it: one brew is always chosen, and Take photo stays on.
        options.element(boundBy: 1).tap()
        XCTAssertEqual(chosen(options), [false, true, false], "tapping the chosen brew does not unchoose it")
        XCTAssertTrue(take.isEnabled)
        take.tap()

        let use = app.buttons["uitest-brew-shot-use"]
        XCTAssertTrue(use.waitForExistence(timeout: 10), "Take photo did not open the camera")
        use.tap()
        XCTAssertTrue(UITestKit.element("home-cup-shot-saved", in: app).waitForExistence(timeout: 15), "the photo was not saved")
        XCTAssertFalse(options.firstMatch.exists, "no question after the picture")

        XCTAssertEqual(try galleryCount(app), before + 1, "one picture more in the gallery")

        // Exactly the chosen brew has it: the bag's brew list is newest first, as the choice was, so the second
        // brew shows the photo on its rating and the first and the third have none.
        // The title screen is still scrolled down from the pill and the gallery link: the bag tiles are at its top.
        UITestKit.scrollToTop(app, until: app.buttons["shelf-scan"])
        XCTAssertTrue(app.buttons["home-bag-tile"].firstMatch.waitForExistence(timeout: 15), "the shelf has no bag")
        let tile = app.buttons.matching(identifier: "home-bag-tile").allElementsBoundByIndex.sorted { $0.frame.minX < $1.frame.minX }.first
        let first = try XCTUnwrap(tile, "the shelf has no bag")
        // "Hittable" is true while the tile's top still sits under the title bar (the status bar tap stops a little short
        // of the real top, y 4 instead of 48): the tap then lands on the bar. Scroll down until the tile is clear of it.
        for _ in 0..<4 where first.frame.minY < 40 {
            UITestKit.scrollDown(app)
        }
        XCTAssertGreaterThanOrEqual(first.frame.minY, 40, "the tile is still under the title bar")
        XCTAssertTrue(UITestKit.openBag(fromTile: first, in: app), "the bag did not open")
        let brews = UITestKit.element("shelf-entry-brews", in: app)
        XCTAssertTrue(UITestKit.scrollUntilHittable(brews, in: app), "the bag has no link to its brews")
        brews.tap()
        let rows = app.buttons.matching(identifier: "brew-list-row")
        XCTAssertTrue(rows.firstMatch.waitForExistence(timeout: 15), "the brew list did not open")
        XCTAssertEqual(try (0..<3).map { index in try brewHasPhoto(at: index, in: app) }, [false, true, false], "the picture is on the one chosen brew and on no other")
    }

    /// Opens the brew at `index` of the brew list, reads whether its rating shows a photo, and goes back.
    @MainActor
    private func brewHasPhoto(at index: Int, in app: XCUIApplication) throws -> Bool {
        let rows = app.buttons.matching(identifier: "brew-list-row")
        let row = rows.element(boundBy: index)
        XCTAssertTrue(UITestKit.scrollUntilHittable(row, in: app), "brew \(index) is not in reach")
        row.tap()
        XCTAssertTrue(app.buttons["rating-save"].waitForExistence(timeout: 15), "the rating of brew \(index) did not open")
        let photo = UITestKit.element("brew-photo-thumbnail", in: app)
        let none = UITestKit.element("brew-photos-empty", in: app)
        // The photos are below the criteria: the list builds them once they are near.
        for _ in 0..<20 where !photo.exists && !none.exists {
            guard UITestKit.swipeUpIfPossible(app) else { break }
        }
        XCTAssertTrue(photo.exists || none.exists, "the photos of brew \(index) did not come into view")
        let has = photo.exists
        app.navigationBars.buttons.element(boundBy: 0).tap()
        XCTAssertTrue(rows.firstMatch.waitForExistence(timeout: 15), "the brew list did not come back")
        return has
    }

    /// One recent brew: the camera opens at once, with no choice before it, and the photo is saved on that brew.
    @MainActor
    func testWithOneRecentBrewTheCameraOpensWithoutAChoice() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: [recent, camera])
        XCTAssertTrue(app.buttons["home-add-brew"].waitForExistence(timeout: 30), "the shelf did not appear")
        let before = try galleryCount(app)

        brewShotPill(app).tap()
        let use = app.buttons["uitest-brew-shot-use"]
        XCTAssertTrue(use.waitForExistence(timeout: 10), "one recent brew: the camera opens at once")
        XCTAssertFalse(app.buttons["cup-shot-option"].exists, "one recent brew: no choice")
        use.tap()
        XCTAssertTrue(UITestKit.element("home-cup-shot-saved", in: app).waitForExistence(timeout: 15), "the photo was not saved")
        XCTAssertEqual(try galleryCount(app), before + 1)
    }
}
