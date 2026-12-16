import XCTest

/// The private note row and editor on the rating screen of a brew (M4-T20, ADR 0044). The app is
/// started on the rating of the fixture bag's unrated brew with the Debug-only launch argument and
/// a fixed entitlement (`-CupmarkUITestEntitlement`, no request). This is the one place a UI test
/// types: the note editor is the single typed-text control of the notes feature (ADR 0044).
final class NoteEditorUITests: XCTestCase {
    private let entitlementArgument = "-CupmarkUITestEntitlement"

    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    @MainActor
    private func launchRating(entitlement: String) -> XCUIApplication {
        UITestKit.launch(screen: "rating", extraArguments: [entitlementArgument, entitlement])
    }

    /// Waits (bounded) until `element`'s value is `expected`, then asserts it: the value is read after typing,
    /// when the last characters may not be reflected yet.
    @MainActor
    private func assertValue(_ element: XCUIElement, _ expected: String, _ message: String = "", file: StaticString = #filePath, line: UInt = #line) {
        let predicate = NSPredicate(format: "value == %@", expected)
        let wait = XCTNSPredicateExpectation(predicate: predicate, object: element)
        _ = XCTWaiter().wait(for: [wait], timeout: 10)
        XCTAssertEqual(element.value as? String, expected, message, file: file, line: line)
    }

    @MainActor
    private func element(_ identifier: String, in app: XCUIApplication) -> XCUIElement {
        UITestKit.element(identifier, in: app)
    }

    /// Scrolls to `identifier` and returns it once it can be tapped.
    @MainActor
    private func reach(_ identifier: String, in app: XCUIApplication) -> XCUIElement {
        let target = element(identifier, in: app)
        // The screen is up when its toolbar is: the form is lazy and builds the row only near the window, so waiting
        // for the row itself (below the rows of beans) timed out for a row that scrolling would have brought (M2-T113).
        XCTAssertTrue(app.buttons["rating-save"].waitForExistence(timeout: 30), "the rating screen did not appear")
        XCTAssertTrue(UITestKit.scrollUntilHittable(target, in: app, attempts: 25), "\(identifier) is not on screen after scrolling")
        return target
    }

    @MainActor
    func testANoteIsAddedEditedAndDeletedWithATrialEntitlement() throws {
        let app = launchRating(entitlement: "trial")

        // Add: the row, the editor, the text, Save.
        reach("note-add", in: app).tap()
        let text = app.textViews["note-editor-text"]
        XCTAssertTrue(text.waitForExistence(timeout: 10), "the editor did not open")
        XCTAssertFalse(app.buttons["note-editor-save"].isEnabled, "Save is off for an empty note")
        text.tap()
        text.typeText("Washed, bright")
        let counter = element("note-editor-counter", in: app)
        XCTAssertTrue(counter.exists, "the counter is visible")
        XCTAssertEqual(counter.label, "Characters")
        assertValue(counter, "14 of 2,000 characters")
        XCTAssertTrue(app.buttons["note-editor-save"].isEnabled)
        app.buttons["note-editor-save"].tap()

        // The row shows the note as typed.
        let row = reach("note-row", in: app)
        assertValue(row, "Washed, bright")
        XCTAssertFalse(element("note-add", in: app).exists, "a note replaces \"Add a note\"")

        // Edit.
        row.tap()
        XCTAssertTrue(text.waitForExistence(timeout: 10), "the editor did not open on the note")
        text.tap()
        text.typeText(" and sweet")
        app.buttons["note-editor-save"].tap()
        let editedRow = reach("note-row", in: app)
        _ = XCTWaiter().wait(for: [XCTNSPredicateExpectation(predicate: NSPredicate(format: "value CONTAINS %@", "and sweet"), object: editedRow)], timeout: 10)
        let edited = editedRow.value as? String
        XCTAssertNotEqual(edited, "Washed, bright")
        XCTAssertTrue(edited?.contains("and sweet") ?? false, "the edit was saved: \(edited ?? "nil")")

        // Delete asks first: Cancel keeps the note, Delete removes it.
        reach("note-row", in: app).tap()
        XCTAssertTrue(app.buttons["note-editor-delete"].waitForExistence(timeout: 10))
        // Keyboard out of the way before the button is tapped.
        if app.buttons["note-editor-keyboard-done"].exists {
            app.buttons["note-editor-keyboard-done"].tap()
        }
        app.buttons["note-editor-delete"].tap()
        guard let confirm = UITestKit.confirmationButton("Delete Note", confirmIdentifier: "note-editor-delete-confirm", in: app) else {
            XCTFail("deleting asks for a confirmation")
            return
        }
        confirm.tap()
        XCTAssertTrue(element("note-add", in: app).waitForExistence(timeout: 10), "the note is gone and the row offers \"Add a note\" again")
        XCTAssertFalse(element("note-row", in: app).exists)
    }

    @MainActor
    func testCancelOnTheDeleteConfirmationKeepsTheNote() throws {
        let app = launchRating(entitlement: "subscribed")
        reach("note-add", in: app).tap()
        let text = app.textViews["note-editor-text"]
        XCTAssertTrue(text.waitForExistence(timeout: 10))
        text.tap()
        text.typeText("Keep me")
        app.buttons["note-editor-save"].tap()
        reach("note-row", in: app).tap()
        XCTAssertTrue(app.buttons["note-editor-delete"].waitForExistence(timeout: 10))
        if app.buttons["note-editor-keyboard-done"].exists {
            app.buttons["note-editor-keyboard-done"].tap()
        }
        app.buttons["note-editor-delete"].tap()
        guard UITestKit.confirmationButton("Cancel", in: app) != nil else {
            XCTFail("deleting asks for a confirmation")
            return
        }
        // The dialog's own Cancel button, not the editor's (`note-editor-cancel`).
        XCTAssertTrue(UITestKit.cancelConfirmation(in: app), "no Cancel button and no popover to dismiss")
        XCTAssertTrue(app.buttons["note-editor-cancel"].waitForExistence(timeout: 10), "the editor is still open")
        app.buttons["note-editor-cancel"].tap()
        assertValue(reach("note-row", in: app), "Keep me")
    }

    /// In the logging flow (the rating straight after a brew, `.afterBrew`) the locked state is plain text: it is not a
    /// button and tapping it opens nothing (docs/08: never a paywall in the logging flow, M4-T22). The real rating
    /// screen, started scrolled to its note row (`rating-at-note`): dragging there past the rows of beans ran out of drags on
    /// iOS 18.6 and 27.2.
    @MainActor
    func testWithoutASubscriptionTheRatingAfterABrewShowsPlainTextAndNoPaywall() throws {
        for state in ["free", "expired"] {
            let app = UITestKit.launch(screen: "rating-at-note", extraArguments: [entitlementArgument, state])
            // The rating straight after a brew: its "Later" button is there only in `.afterBrew`.
            XCTAssertTrue(app.buttons["rating-later"].waitForExistence(timeout: 30), "\(state): the rating after a brew")
            let upgrade = element("note-upgrade", in: app)
            XCTAssertTrue(upgrade.waitForExistence(timeout: 30), "\(state): the upgrade line replaces adding a note")
            XCTAssertTrue(UITestKit.scrollUntilHittable(upgrade, in: app, attempts: 6), "\(state): the upgrade line is in reach")
            XCTAssertFalse(app.buttons["note-upgrade"].exists, "\(state): in the logging flow it is not a button")
            XCTAssertFalse(element("note-add", in: app).exists, "\(state): no add action")
            XCTAssertFalse(app.textViews["note-editor-text"].exists, "\(state): no editor")
            upgrade.tap()
            // A tap that must open nothing has no positive sign: a short bounded watch of the paywall.
            XCTAssertTrue(UITestKit.staysAbsent(element("paywall", in: app)), "\(state): no paywall in the logging flow")
            XCTAssertFalse(app.buttons["paywall-not-now"].exists, "\(state): no paywall in the logging flow")
            app.terminate()
        }
    }

    /// Outside the logging flow (the rating opened from the brew list, `.later`) the same entry is a button that opens the
    /// paywall (M4-T22); there is still no editor. With the access of the logging flow (`.afterBrew`) the same row stays
    /// plain text and opens nothing. The rating's note row is shown on its own here, with the access the rating gives it
    /// in each mode (`RatingScreen.Mode.paywallAccess`, unit-tested in `PaywallTests`): on the rating it sits below the
    /// rows of beans, where drags could land on a control and reaching it took up to the whole scroll budget.
    @MainActor
    func testWithoutASubscriptionTheUpgradeEntryOpensThePaywallOutsideTheLoggingFlow() throws {
        for state in ["free", "expired"] {
            let app = UITestKit.launch(screen: "note-row-later", extraArguments: [entitlementArgument, state])
            let upgrade = app.buttons["note-upgrade"]
            XCTAssertTrue(upgrade.waitForExistence(timeout: 30), "\(state): outside the logging flow the entry is a button")
            XCTAssertTrue(UITestKit.scrollUntilHittable(upgrade, in: app), "\(state): the upgrade entry is in reach")
            XCTAssertFalse(element("note-add", in: app).exists, "\(state): no add action")
            XCTAssertFalse(app.textViews["note-editor-text"].exists, "\(state): no editor")
            upgrade.tap()
            XCTAssertTrue(app.buttons["paywall-not-now"].waitForExistence(timeout: 10), "\(state): the entry opens the paywall")
            XCTAssertTrue(element("paywall", in: app).exists, "\(state): the paywall sheet is open")
            XCTAssertTrue(app.buttons["paywall-plan-annual"].exists, "\(state): the plans are listed")
            app.buttons["paywall-not-now"].tap()
            XCTAssertTrue(app.buttons["note-upgrade"].waitForExistence(timeout: 10), "\(state): Not now returns to the row")
            XCTAssertTrue(UITestKit.waitUntilClosed(app.buttons["paywall-not-now"], behind: app.buttons["note-upgrade"]), "\(state): the paywall is closed")
            app.terminate()

            // The same row with the logging flow's access: a line of text, no button, and a tap opens nothing.
            let logging = UITestKit.launch(screen: "note-row-after-brew", extraArguments: [entitlementArgument, state])
            let line = element("note-upgrade", in: logging)
            XCTAssertTrue(line.waitForExistence(timeout: 30), "\(state): the upgrade line replaces adding a note")
            XCTAssertTrue(UITestKit.scrollUntilHittable(line, in: logging), "\(state): the upgrade line is in reach")
            XCTAssertFalse(logging.buttons["note-upgrade"].exists, "\(state): in the logging flow it is not a button")
            XCTAssertFalse(element("note-add", in: logging).exists, "\(state): no add action")
            line.tap()
            // A tap that must open nothing has no positive sign: a short bounded watch of the paywall.
            XCTAssertTrue(UITestKit.staysAbsent(element("paywall", in: logging)), "\(state): no paywall in the logging flow")
            XCTAssertFalse(logging.buttons["paywall-not-now"].exists, "\(state): no paywall in the logging flow")
            logging.terminate()
        }
    }

    /// A nearby tile with an identifier opens the place sheet with the note row when the user may write notes
    /// (a trial here); the fixture places have identifiers.
    @MainActor
    func testATileOpensThePlaceSheetWithTheNoteRowForATrialUser() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: ["-CupmarkUITestNearby", "places", entitlementArgument, "trial"])
        let tile = app.buttons.matching(identifier: "nearby-tile").matching(NSPredicate(format: "label BEGINSWITH %@", "Fixture Roastery A")).firstMatch
        XCTAssertTrue(tile.waitForExistence(timeout: 30), "the tile did not appear")
        XCTAssertTrue(UITestKit.scrollUntilHittable(tile, in: app), "the tile is not in reach")
        tile.tap()
        XCTAssertTrue(element("place-sheet", in: app).waitForExistence(timeout: 10), "the place sheet did not open")
        XCTAssertTrue(app.buttons["place-open-maps"].exists)
        XCTAssertTrue(element("note-add", in: app).waitForExistence(timeout: 10), "the note row is on the sheet")
    }
}
