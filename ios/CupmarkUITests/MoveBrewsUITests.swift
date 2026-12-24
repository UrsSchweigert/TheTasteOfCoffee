import XCTest

/// Moving brews to another bag (ADR 0104): from the bag screen (several brews) and from a brew's own screen (one), to
/// a bag the person has and to a new bag through the add flow. Runs on the `shelf` launch with the Debug-only fixture
/// store: one bag holds four brews (three rated, the newest not), the other none. The launches with
/// `-CupmarkUITestOffline` have no network at all, so everything shown comes from the phone. The sync side (the new bag
/// is created before the brews' updates are sent) is tested in `SyncEngineTests`, and the store and its restart in
/// `AccountStoreTests`: the UI-test store is in memory. Nothing is typed (invariant 1).
final class MoveBrewsUITests: XCTestCase {
    private let offline = UITestKit.offlineArgument
    private let pick = ["-CupmarkUITestCataloguePick", "ok"]

    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    @MainActor
    private func element(_ identifier: String, in app: XCUIApplication) -> XCUIElement {
        UITestKit.element(identifier, in: app)
    }

    /// Every element with `identifier`, whatever its type (a row that combines its children is not always a button).
    @MainActor
    private func anyElements(_ identifier: String, in app: XCUIApplication) -> XCUIElementQuery {
        app.descendants(matching: .any).matching(identifier: identifier)
    }

    /// Opens the bag with brews (the one with "Move brews"), from the list of all bags.
    @MainActor
    private func openBagWithBrews(in app: XCUIApplication, file: StaticString = #filePath, line: UInt = #line) {
        XCTAssertTrue(UITestKit.expandBags(in: app), "the list of bags did not open", file: file, line: line)
        let rows = app.buttons.matching(identifier: "shelf-entry-row")
        XCTAssertTrue(rows.firstMatch.waitForExistence(timeout: 30), "no bag in the list", file: file, line: line)
        for index in 0..<rows.count {
            XCTAssertTrue(UITestKit.scrollShelfRowIntoReach(rows.element(boundBy: index), in: app), "a bag row is out of reach", file: file, line: line)
            rows.element(boundBy: index).tap()
            XCTAssertTrue(element("shelf-entry-brew", in: app).waitForExistence(timeout: 15), "the bag did not open", file: file, line: line)
            if element("shelf-entry-delete", in: app).waitForExistence(timeout: 5), UITestKit.isOff(element("shelf-entry-delete", in: app)) {
                return
            }
            app.navigationBars.buttons.firstMatch.tap()
            XCTAssertTrue(rows.firstMatch.waitForExistence(timeout: 10), "back from a bag did not show the list", file: file, line: line)
        }
        XCTFail("no bag with brews", file: file, line: line)
    }

    /// Brings the element with `identifier` into reach and says whether it is there: a long form builds its rows as they
    /// come near the screen, so a row far from the scroll position does not exist until then.
    @MainActor
    private func reach(_ identifier: String, in app: XCUIApplication) -> Bool {
        let target = element(identifier, in: app)
        if target.exists, target.isHittable {
            return true
        }
        if !target.exists {
            _ = UITestKit.scrollBackUp(to: target, in: app)
        }
        return UITestKit.scrollUntilHittable(target, in: app)
    }

    /// Taps `target` after bringing it into reach; counts the tap.
    @MainActor
    private func tap(_ target: XCUIElement, in app: XCUIApplication, taps: inout Int, _ what: String, file: StaticString = #filePath, line: UInt = #line) {
        // A long form builds its rows as they come near the screen.
        if !target.waitForExistence(timeout: 3) {
            _ = UITestKit.scrollUntilHittable(target, in: app)
        }
        XCTAssertTrue(target.waitForExistence(timeout: 15), "\(what) is not there", file: file, line: line)
        XCTAssertTrue(target.isHittable || UITestKit.scrollUntilHittable(target, in: app), "\(what) is out of reach", file: file, line: line)
        target.tap()
        taps += 1
    }

    @MainActor
    private func confirmMove(in app: XCUIApplication, taps: inout Int, file: StaticString = #filePath, line: UInt = #line) {
        let move = UITestKit.confirmationButton("Move", confirmIdentifier: "move-confirm", in: app)
        XCTAssertNotNil(move, "the confirmation did not open", file: file, line: line)
        move?.tap()
        taps += 1
    }

    // MARK: - All brews of a bag to a bag the person has

    /// Bag screen, "Move brews" (1), "Select all" (2), "Next" (3), the bag (4), "Move" (5); offline. The brews are on the
    /// other bag at once, the first bag shows none and "Remove" works, "Show bag" opens the other bag.
    @MainActor
    func testAllBrewsMoveToAnotherBagInFiveTapsOffline() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: [offline, "-CupmarkUITestLongToast"])
        openBagWithBrews(in: app)
        var taps = 0

        tap(element("shelf-entry-move-brews", in: app), in: app, taps: &taps, "Move brews")
        tap(element("move-brews-select-all", in: app), in: app, taps: &taps, "Select all")
        XCTAssertEqual(anyElements("move-brews-row", in: app).count, 4, "the bag's four brews are listed")
        tap(element("move-brews-next", in: app), in: app, taps: &taps, "Next")
        XCTAssertTrue(element("move-new-bag", in: app).waitForExistence(timeout: 15), "New bag for another coffee is the first row")
        let targets = anyElements("move-target-bag", in: app)
        XCTAssertEqual(targets.count, 1, "the other bag, not the one the brews are on")
        tap(targets.firstMatch, in: app, taps: &taps, "the other bag")
        confirmMove(in: app, taps: &taps)

        XCTAssertEqual(taps, 5, "all brews to an existing bag take five taps")
        // Back on the first bag, whose brews are gone.
        let toast = element("move-toast-text", in: app)
        XCTAssertTrue(toast.waitForExistence(timeout: 15), "no line after the move")
        XCTAssertTrue(toast.label.hasPrefix("Moved 4 brews to "), "the line says what moved: \(toast.label)")
        XCTAssertTrue(reach("shelf-entry-delete", in: app), "the move did not return to the bag")
        XCTAssertFalse(element("shelf-entry-move-brews", in: app).exists, "the bag has no brew to move any more")
        XCTAssertFalse(UITestKit.isOff(element("shelf-entry-delete", in: app)), "Remove works on the emptied bag")

        // "Show bag" opens the bag the brews went to, which now has them.
        tap(element("move-toast-show-bag", in: app), in: app, taps: &taps, "Show bag")
        XCTAssertTrue(reach("shelf-entry-move-brews", in: app), "the bag shown has the brews")
        XCTAssertTrue(reach("shelf-entry-delete", in: app))
        XCTAssertTrue(UITestKit.isOff(element("shelf-entry-delete", in: app)), "its Remove is off because of the brews")
    }

    /// One brew chosen instead of all is the same count.
    @MainActor
    func testOneChosenBrewIsTheSameFiveTaps() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: [offline])
        openBagWithBrews(in: app)
        var taps = 0

        tap(element("shelf-entry-move-brews", in: app), in: app, taps: &taps, "Move brews")
        let rows = anyElements("move-brews-row", in: app)
        XCTAssertTrue(rows.firstMatch.waitForExistence(timeout: 15), "no brew is listed")
        let next = element("move-brews-next", in: app)
        XCTAssertFalse(next.isEnabled, "Next is off until a brew is chosen")
        XCTAssertTrue(element("move-brews-next-off", in: app).exists, "and says why")
        tap(rows.firstMatch, in: app, taps: &taps, "a brew")
        XCTAssertTrue(next.isEnabled, "Next is on with one chosen")
        tap(next, in: app, taps: &taps, "Next")
        tap(anyElements("move-target-bag", in: app).firstMatch, in: app, taps: &taps, "the other bag")
        confirmMove(in: app, taps: &taps)

        XCTAssertEqual(taps, 5)
        let toast = element("move-toast-text", in: app)
        XCTAssertTrue(toast.waitForExistence(timeout: 15), "no line after the move")
        XCTAssertTrue(toast.label.hasPrefix("Moved 1 brew to "), "one brew: \(toast.label)")
        XCTAssertTrue(reach("shelf-entry-move-brews", in: app), "three brews are left on the bag")
    }

    // MARK: - One brew from its own screen

    /// "Move to another bag" (1), the bag (2), "Move" (3); the brew's own screen shows the other bag after it.
    @MainActor
    func testOneBrewMovesFromItsOwnScreenInThreeTaps() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: [offline])
        openBagWithBrews(in: app)
        // To the brew's own screen: the list of brews, the newest.
        let brews = element("shelf-entry-brews", in: app)
        XCTAssertTrue(UITestKit.scrollUntilHittable(brews, in: app), "the brews row is out of reach")
        brews.tap()
        let row = app.buttons["brew-list-row"].firstMatch
        XCTAssertTrue(row.waitForExistence(timeout: 15), "the brew list is empty")
        row.tap()
        let bean = element("rating-bean", in: app)
        XCTAssertTrue(bean.waitForExistence(timeout: 15), "the brew's screen did not open")
        let before = bean.label

        var taps = 0
        tap(element("rating-move", in: app), in: app, taps: &taps, "Move to another bag")
        tap(anyElements("move-target-bag", in: app).firstMatch, in: app, taps: &taps, "the other bag")
        confirmMove(in: app, taps: &taps)

        XCTAssertEqual(taps, 3, "one brew to an existing bag takes three taps")
        XCTAssertTrue(element("move-toast-text", in: app).waitForExistence(timeout: 15), "no line after the move")
        XCTAssertTrue(element("move-toast-show-bag", in: app).exists, "Show bag is offered")
        XCTAssertTrue(reach("rating-bean", in: app), "the move did not return to the brew")
        XCTAssertNotEqual(element("rating-bean", in: app).label, before, "the brew's header shows the new bag")
    }

    // MARK: - A new bag through the add flow

    /// "Move brews", "Select all", "Next", "New bag for another coffee", then the add flow's own steps (roaster, country,
    /// coffee, save): back on the list with the new bag chosen and the question open; "Move" moves all brews to it.
    @MainActor
    func testANewBagFromTheAddFlowIsChosenAndTheBrewsMoveToIt() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: pick)
        openBagWithBrews(in: app)
        var taps = 0
        tap(element("shelf-entry-move-brews", in: app), in: app, taps: &taps, "Move brews")
        tap(element("move-brews-select-all", in: app), in: app, taps: &taps, "Select all")
        tap(element("move-brews-next", in: app), in: app, taps: &taps, "Next")
        tap(element("move-new-bag", in: app), in: app, taps: &taps, "New bag for another coffee")

        tap(app.buttons["scanner-pick-roaster"], in: app, taps: &taps, "the roaster entry")
        tap(app.buttons["catalogue-country-01JD00000000000000000000K5"], in: app, taps: &taps, "a country")
        tap(app.buttons["catalogue-roaster-01JD00000000000000000000R5"], in: app, taps: &taps, "a roaster")
        tap(app.buttons["catalogue-coffee-01JD00000000000000000000P1"], in: app, taps: &taps, "a coffee")
        tap(app.buttons["catalogue-confirm-save"], in: app, taps: &taps, "Add to Shelf")

        // Back on the list with the new bag chosen: the question is open, and says the coffee changes.
        XCTAssertTrue(UITestKit.waitForConfirmation(in: app, timeout: 30), "the question did not open for the new bag")
        XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", "Move 4 brews (3 rated) to ")).firstMatch.waitForExistence(timeout: 5), "the question counts the brews")
        XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", "Ratings count for ")).firstMatch.exists, "another coffee: the sentence about the ratings")
        confirmMove(in: app, taps: &taps)

        let toast = element("move-toast-text", in: app)
        XCTAssertTrue(toast.waitForExistence(timeout: 15), "no line after the move")
        XCTAssertTrue(toast.label.hasPrefix("Moved 4 brews to "), "\(toast.label)")
        tap(element("move-toast-show-bag", in: app), in: app, taps: &taps, "Show bag")
        XCTAssertTrue(reach("shelf-entry-move-brews", in: app), "the new bag has the brews")
    }

    // MARK: - Cancel leaves nothing behind

    /// Cancelling the question, and going back from the add flow, change nothing: the brews stay, no bag is made.
    @MainActor
    func testCancellingLeavesTheBrewsAndTheBagsAsTheyWere() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: [offline])
        openBagWithBrews(in: app)
        var taps = 0
        tap(element("shelf-entry-move-brews", in: app), in: app, taps: &taps, "Move brews")
        tap(element("move-brews-select-all", in: app), in: app, taps: &taps, "Select all")
        tap(element("move-brews-next", in: app), in: app, taps: &taps, "Next")

        // The question, then Cancel.
        tap(anyElements("move-target-bag", in: app).firstMatch, in: app, taps: &taps, "the other bag")
        XCTAssertTrue(UITestKit.waitForConfirmation(in: app), "the question did not open")
        XCTAssertTrue(UITestKit.cancelConfirmation(in: app), "no Cancel in the question")
        XCTAssertTrue(element("move-new-bag", in: app).waitForExistence(timeout: 10), "Cancel leaves the list of bags")
        XCTAssertFalse(UITestKit.isConfirmationOpen(in: app), "the question is closed")

        // The add flow, and back from it.
        tap(element("move-new-bag", in: app), in: app, taps: &taps, "New bag for another coffee")
        XCTAssertTrue(app.buttons["scanner-pick-list"].waitForExistence(timeout: 30), "the add flow did not open")
        app.navigationBars.buttons.firstMatch.tap()
        XCTAssertTrue(element("move-new-bag", in: app).waitForExistence(timeout: 10), "back from the add flow shows the list")
        XCTAssertFalse(UITestKit.isConfirmationOpen(in: app), "nothing was chosen")
        XCTAssertEqual(anyElements("move-target-bag", in: app).count, 1, "no bag was made")

        // Back to the bag: its brews are all there, so its Remove is still off.
        app.navigationBars.buttons.firstMatch.tap()
        app.navigationBars.buttons.firstMatch.tap()
        XCTAssertTrue(reach("shelf-entry-move-brews", in: app), "the bag still has its brews")
        XCTAssertTrue(reach("shelf-entry-delete", in: app))
        XCTAssertTrue(UITestKit.isOff(element("shelf-entry-delete", in: app)), "Remove is still off")
        XCTAssertFalse(element("move-toast-text", in: app).exists, "no line: nothing was moved")
    }

    // MARK: - The reason text under a disabled Remove

    /// The reason a bag with brews cannot be removed points to "Move brews".
    @MainActor
    func testTheRemoveReasonPointsToMoveBrews() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: [offline])
        openBagWithBrews(in: app)
        let delete = element("shelf-entry-delete", in: app)
        XCTAssertTrue(UITestKit.isOff(delete))
        XCTAssertTrue((delete.value as? String ?? "").contains("Move the brews to another bag to remove it"), "the way out is in the reason: \(delete.value as? String ?? "")")
    }

    // MARK: - The largest text size

    /// Every control of the move reaches the screen at the largest text size, and the question opens.
    @MainActor
    func testTheMoveScreensWorkAtTheLargestTextSize() throws {
        let app = UITestKit.launch(
            screen: "shelf",
            extraArguments: [offline, "-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"]
        )
        openBagWithBrews(in: app)
        var taps = 0
        tap(element("shelf-entry-move-brews", in: app), in: app, taps: &taps, "Move brews")
        let selectAll = element("move-brews-select-all", in: app)
        XCTAssertTrue(selectAll.waitForExistence(timeout: 15))
        XCTAssertTrue(selectAll.isHittable, "Select all is reachable")
        XCTAssertGreaterThanOrEqual(selectAll.frame.height, 44, "a tap target of at least 44 points")
        selectAll.tap()
        let next = element("move-brews-next", in: app)
        XCTAssertTrue(next.isHittable, "Next stays in reach under the list")
        next.tap()
        tap(anyElements("move-target-bag", in: app).firstMatch, in: app, taps: &taps, "the other bag")
        XCTAssertTrue(UITestKit.waitForConfirmation(in: app), "the question did not open")
        XCTAssertTrue(UITestKit.cancelConfirmation(in: app))
    }
}
