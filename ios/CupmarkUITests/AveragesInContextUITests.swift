import XCTest

/// Averages in context (M2-T48): the marker on a rating slider after it was moved, the summary
/// row at the top of a coffee's screen, and the averages on the brew list rows. The app is
/// started with the Debug-only launch argument (`UITestLaunch`) on the `rating` and `shelf`
/// screens; the fixture store's first bag holds three rated brews and one unrated brew (the
/// one the `rating` screen opens), so the unrated brew has three other rated brews of its bag
/// and a marker can show. A second bag has no brews. Nothing is typed (invariant 1). The unit
/// tests (`CoffeeAveragesTests`, `RatingMarkerTests`, `BrewListTests`) check the numbers; this
/// checks the screens show them where the owner looks.
final class AveragesInContextUITests: XCTestCase {
    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    @MainActor
    private func launch(_ screen: String) -> XCUIApplication {
        UITestKit.launch(screen: screen)
    }

    /// The first element with `identifier`, whatever its type (SwiftUI picks the type).
    @MainActor
    private func element(_ identifier: String, in app: XCUIApplication) -> XCUIElement {
        app.descendants(matching: .any).matching(identifier: identifier).firstMatch
    }

    /// Attaches the accessibility tree, so a failed run explains itself.
    @MainActor
    private func attachDiagnostics(_ app: XCUIApplication, _ name: String) {
        let attachment = XCTAttachment(string: app.debugDescription)
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }

    /// Scrolls `element` into the middle band of the window and returns whether it is on screen
    /// and can be tapped. Stops at the end of the scroll (`UITestKit.scrollToMiddle`), where an
    /// element at the end of a list cannot reach the middle, instead of swiping on 25 times.
    @MainActor
    private func scrollToMiddle(_ element: XCUIElement, in app: XCUIApplication, attempts: Int = 15) -> Bool {
        UITestKit.scrollToMiddle(element, in: app, band: 0.15...0.8, attempts: attempts)
    }

    /// The elements whose identifier starts with `prefix`.
    @MainActor
    private func elements(withPrefix prefix: String, in app: XCUIApplication) -> XCUIElementQuery {
        app.descendants(matching: .any).matching(NSPredicate(format: "identifier BEGINSWITH %@", prefix))
    }

    // MARK: - Rating sliders

    @MainActor
    func testTheMarkerAppearsOnlyAfterTheSliderWasMovedAndKeepsTheValue() throws {
        let app = launch("rating")
        XCTAssertTrue(app.buttons["rating-save"].waitForExistence(timeout: 30), "the rating screen did not appear")
        let slider = app.sliders.firstMatch
        XCTAssertTrue(slider.waitForExistence(timeout: 10))
        XCTAssertTrue(scrollToMiddle(slider, in: app), "the first slider did not scroll into view")

        // Nothing is marked before a score is set, so the average cannot anchor the rating.
        XCTAssertEqual(slider.value as? String, "Not set")
        XCTAssertEqual(elements(withPrefix: "rating-marker-", in: app).count, 0, "a marker is shown before the slider was moved")

        // Move the slider with the accessibility adjustment, with retries at other positions
        // (the first can be swallowed by a scroll in progress).
        var marker = elements(withPrefix: "rating-marker-", in: app).firstMatch
        for position in [0.8, 0.3, 0.9] where !marker.exists {
            slider.adjust(toNormalizedSliderPosition: position)
            _ = marker.waitForExistence(timeout: 5)
            marker = elements(withPrefix: "rating-marker-", in: app).firstMatch
        }
        if !marker.exists {
            attachDiagnostics(app, "missing: the marker after moving the slider")
        }
        XCTAssertTrue(marker.exists, "no marker after the slider was moved")

        // Read as "Your average for this coffee, 7.5 of 10", beside the slider's own value.
        let spoken = marker.label
        XCTAssertNotNil(
            spoken.range(of: #"^Your average for this coffee, \d+(\.\d)? of \d+$"#, options: .regularExpression),
            "the marker is read as '\(spoken)'"
        )
        let value = try XCTUnwrap(slider.value as? String, "the slider has no value")
        XCTAssertNotNil(value.range(of: #"^\d+(\.\d)? of \d+$"#, options: .regularExpression), "the slider's value is '\(value)'")
        XCTAssertFalse(slider.label.isEmpty, "the slider kept its label")

        // The marker is a fixed average: moving the slider again changes the value, not the marker.
        slider.adjust(toNormalizedSliderPosition: 0.2)
        let moved = try XCTUnwrap(slider.value as? String)
        XCTAssertNotEqual(moved, value, "the slider no longer moves")
        XCTAssertEqual(elements(withPrefix: "rating-marker-", in: app).firstMatch.label, spoken, "the marker followed the score")
        XCTAssertEqual(elements(withPrefix: "rating-marker-", in: app).count, 1, "only the moved slider has a marker")
    }

    // MARK: - The coffee's screen

    @MainActor
    func testTheSummaryRowIsAtTheTopOfABagWithRatedBrewsAndScrollsToTheAverages() throws {
        let app = launch("shelf")
        // The first bag is the one with rated brews. Open the bags in order; the one without
        // brews has no summary (the empty state of M2-T44 stays below, not here).
        let rows = app.buttons.matching(identifier: "shelf-entry-row")
        XCTAssertTrue(rows.firstMatch.waitForExistence(timeout: 30), "the shelf did not appear")
        var summary: XCUIElement?
        // The cards sit below the carousel and may be under the bottom bar: build and reach them.
        XCTAssertTrue(UITestKit.scrollShelfRowIntoReach(rows.element(boundBy: 1), in: app), "a bag card did not come into view")
        for index in 0..<rows.count {
            XCTAssertTrue(UITestKit.scrollShelfRowIntoReach(rows.element(boundBy: index), in: app), "bag \(index + 1) did not come into view")
            rows.element(boundBy: index).tap()
            XCTAssertTrue(element("shelf-entry-brews", in: app).waitForExistence(timeout: 10), "the shelf entry did not open")
            let candidate = element("coffee-summary", in: app)
            if candidate.exists {
                summary = candidate
                break
            }
            XCTAssertFalse(element("coffee-averages-count", in: app).exists)
            app.navigationBars.buttons.firstMatch.tap()
            XCTAssertTrue(rows.firstMatch.waitForExistence(timeout: 10), "back did not show the shelf")
        }
        guard let summary else {
            attachDiagnostics(app, "no bag shows the summary row")
            XCTFail("no bag of the fixture shows the summary row")
            return
        }

        // The very top: above the "Brew" and "Brews" rows, read as label and value.
        XCTAssertTrue(summary.isHittable, "the summary row is not on the first screen")
        XCTAssertLessThan(summary.frame.minY, element("shelf-entry-brew", in: app).frame.minY, "the summary row is below the brew button")
        XCTAssertEqual(summary.label, "Your ratings of this coffee")
        let text = summary.value as? String ?? ""
        XCTAssertNotNil(
            text.range(of: #"^Overall \d+(\.\d)?, rated brews 3$"#, options: .regularExpression),
            "the summary reads '\(text)': the fixture bag has three rated brews"
        )

        // A tap shows the dimension section of M2-T44.
        summary.tap()
        let count = element("coffee-averages-count", in: app)
        if !count.waitForExistence(timeout: 10) || !count.isHittable {
            attachDiagnostics(app, "missing: the averages section after the tap")
        }
        XCTAssertTrue(count.exists && count.isHittable, "the tap did not scroll to the averages")
    }

    // MARK: - The brew list

    @MainActor
    func testRatedBrewRowsShowTheirOverallAndTheCoffeesAverageAndUnratedRowsNeither() throws {
        let app = launch("shelf")
        let rows = app.buttons.matching(identifier: "shelf-entry-row")
        XCTAssertTrue(rows.firstMatch.waitForExistence(timeout: 30), "the shelf did not appear")
        var opened = false
        XCTAssertTrue(UITestKit.scrollShelfRowIntoReach(rows.element(boundBy: 1), in: app), "a bag card did not come into view")
        for index in 0..<rows.count {
            XCTAssertTrue(UITestKit.scrollShelfRowIntoReach(rows.element(boundBy: index), in: app), "bag \(index + 1) did not come into view")
            rows.element(boundBy: index).tap()
            XCTAssertTrue(element("shelf-entry-brews", in: app).waitForExistence(timeout: 10), "the shelf entry did not open")
            if element("coffee-summary", in: app).exists {
                opened = true
                break
            }
            app.navigationBars.buttons.firstMatch.tap()
            XCTAssertTrue(rows.firstMatch.waitForExistence(timeout: 10), "back did not show the shelf")
        }
        guard opened else {
            attachDiagnostics(app, "no bag with brews")
            XCTFail("no bag of the fixture has brews")
            return
        }
        element("shelf-entry-brews", in: app).tap()

        let list = app.buttons.matching(identifier: "brew-list-row")
        if !list.firstMatch.waitForExistence(timeout: 15) {
            attachDiagnostics(app, "missing: the brew list rows")
        }
        XCTAssertTrue(list.firstMatch.exists, "the brew list shows no rows")
        // Three rated brews and one unrated: read each row's label.
        var rated = 0
        var unrated = 0
        for index in 0..<list.count {
            let label = list.element(boundBy: index).label
            if label.contains("Overall") {
                rated += 1
                XCTAssertNotNil(
                    label.range(of: #"Overall \d+(\.\d)?"#, options: .regularExpression),
                    "a rated row has its own overall: \(label)"
                )
                XCTAssertNotNil(
                    label.range(of: #"Coffee average \d+(\.\d)?"#, options: .regularExpression),
                    "a rated row has the coffee's average: \(label)"
                )
            } else {
                unrated += 1
                XCTAssertFalse(label.contains("Coffee average"), "an unrated row shows an average: \(label)")
            }
        }
        if rated != 3 || unrated != 1 {
            attachDiagnostics(app, "rows: rated \(rated), unrated \(unrated)")
        }
        XCTAssertEqual(rated, 3, "three rated rows")
        XCTAssertEqual(unrated, 1, "one unrated row")
    }

    // MARK: - Deleting a brew (M2-T57)

    /// Opens the brew list of the fixture's first bag with brews (four brews) and returns the rows.
    @MainActor
    private func openBrewList(_ app: XCUIApplication) -> XCUIElementQuery? {
        let rows = app.buttons.matching(identifier: "shelf-entry-row")
        XCTAssertTrue(rows.firstMatch.waitForExistence(timeout: 30), "the shelf did not appear")
        XCTAssertTrue(UITestKit.scrollShelfRowIntoReach(rows.element(boundBy: 1), in: app), "a bag card did not come into view")
        for index in 0..<rows.count {
            XCTAssertTrue(UITestKit.scrollShelfRowIntoReach(rows.element(boundBy: index), in: app), "bag \(index + 1) did not come into view")
            rows.element(boundBy: index).tap()
            XCTAssertTrue(element("shelf-entry-brews", in: app).waitForExistence(timeout: 10), "the shelf entry did not open")
            if element("coffee-summary", in: app).exists {
                element("shelf-entry-brews", in: app).tap()
                let list = app.buttons.matching(identifier: "brew-list-row")
                if list.firstMatch.waitForExistence(timeout: 15) {
                    return list
                }
                attachDiagnostics(app, "missing: the brew list rows")
                return nil
            }
            app.navigationBars.buttons.firstMatch.tap()
            XCTAssertTrue(rows.firstMatch.waitForExistence(timeout: 10), "back did not show the shelf")
        }
        attachDiagnostics(app, "no bag with brews")
        return nil
    }

    /// Waits until the brew list shows `count` rows.
    @MainActor
    private func waitForRows(_ list: XCUIElementQuery, count: Int, timeout: TimeInterval = 10) -> Bool {
        let reached = expectation(for: NSPredicate(format: "count == %d", count), evaluatedWith: list)
        return XCTWaiter().wait(for: [reached], timeout: timeout) == .completed
    }

    /// The Cancel button of the confirmation: it exists only while the confirmation is open (the
    /// brew list and the rating screen have no other Cancel).
    @MainActor
    private func confirmationCancel(in app: XCUIApplication) -> XCUIElement {
        // Whatever the presentation (action sheet, alert, popover or a menu-like list on newer
        // iOS), the Cancel is a button; the scoped queries are tried first.
        for scoped in [app.sheets.buttons["Cancel"], app.alerts.buttons["Cancel"], app.popovers.buttons["Cancel"]] {
            let candidate = scoped.firstMatch
            if candidate.exists {
                return candidate
            }
        }
        return app.buttons.matching(NSPredicate(format: "label == %@", "Cancel")).allElementsBoundByIndex.last(where: { $0.exists })
            ?? app.buttons.matching(NSPredicate(format: "label == %@", "Cancel")).firstMatch
    }

    /// Waits (bounded) until the confirmation is open: a Cancel button exists, in any presentation.
    @MainActor
    private func waitForConfirmation(in app: XCUIApplication, timeout: TimeInterval = 10) -> Bool {
        let deadline = Date().addingTimeInterval(timeout)
        repeat {
            if confirmationCancel(in: app).exists {
                return true
            }
            _ = app.buttons["Cancel"].firstMatch.waitForExistence(timeout: 0.5)
        } while Date() < deadline
        return confirmationCancel(in: app).exists
    }

    /// Waits until the confirmation is open (its Cancel is on screen), then returns the button
    /// named `title`. `confirmIdentifier` is the confirm button's own identifier (nil for Cancel).
    /// The lookup order: the identifier (may not survive inside a system dialog), then the sheet,
    /// alert or popover, then the LAST hittable button with the title that is not the delete
    /// button behind the dialog. The `behind` exclusion is keyed on identifiers, and identifiers
    /// do not survive on swipe-action buttons, so the swipe button is probably not excluded by
    /// it. What picks the dialog button is the "last hittable" order: the dialog is presented
    /// above, so it comes last. A wrong pick fails an assertion afterwards; it does not pass silently.
    @MainActor
    private func confirmationButton(_ title: String, confirmIdentifier: String? = nil, in app: XCUIApplication) -> XCUIElement? {
        guard waitForConfirmation(in: app) else {
            attachDiagnostics(app, "missing: the delete confirmation")
            return nil
        }
        if title == "Cancel" {
            return confirmationCancel(in: app)
        }
        if let confirmIdentifier {
            let byIdentifier = element(confirmIdentifier, in: app)
            if byIdentifier.exists && byIdentifier.isHittable {
                return byIdentifier
            }
        }
        for scoped in [app.sheets.buttons[title], app.alerts.buttons[title], app.popovers.buttons[title]] {
            let candidate = scoped.firstMatch
            if candidate.exists && candidate.isHittable {
                return candidate
            }
        }
        let behind: Set<String> = ["rating-delete", "brew-list-delete"]
        let matches = app.buttons.matching(NSPredicate(format: "label == %@", title)).allElementsBoundByIndex
        if let last = matches.last(where: { $0.exists && $0.isHittable && !behind.contains($0.identifier) }) {
            return last
        }
        attachDiagnostics(app, "missing: the confirmation button \(title)")
        return nil
    }

    @MainActor
    private func waitUntilGone(_ element: XCUIElement, timeout: TimeInterval = 10) {
        let gone = expectation(for: NSPredicate(format: "exists == false"), evaluatedWith: element)
        wait(for: [gone], timeout: timeout)
    }

    @MainActor
    func testSwipingABrewAsksFirstCancelKeepsItAndConfirmRemovesIt() throws {
        let app = launch("shelf")
        guard let list = openBrewList(app) else {
            XCTFail("the brew list did not open")
            return
        }
        XCTAssertTrue(waitForRows(list, count: 4, timeout: 5), "the fixture bag has four brews, found \(list.count)")

        // The trailing swipe shows a destructive Delete Brew; a tap that does not land is retried.
        func swipeToDelete() -> Bool {
            // The swipe action is a plain tinted button (no destructive role); found by its
            // label, as identifiers do not survive on swipe actions.
            let delete = app.buttons.matching(NSPredicate(format: "label == %@", "Delete Brew")).firstMatch
            for attempt in 0..<4 {
                let row = list.element(boundBy: 0)
                if !delete.exists {
                    if attempt % 2 == 0 {
                        row.swipeLeft(velocity: .slow)
                    } else {
                        // A drag from 90% to 40% of the row's width, for when the plain swipe
                        // is swallowed (animations are off in these tests).
                        let start = row.coordinate(withNormalizedOffset: CGVector(dx: 0.9, dy: 0.5))
                        let end = row.coordinate(withNormalizedOffset: CGVector(dx: 0.4, dy: 0.5))
                        start.press(forDuration: 0.1, thenDragTo: end)
                    }
                }
                if delete.waitForExistence(timeout: 5), delete.isHittable {
                    XCTAssertGreaterThanOrEqual(delete.frame.height, 44, "the swipe action is at least 44 points high")
                    delete.tap()
                    if waitForConfirmation(in: app, timeout: 5) {
                        return true
                    }
                }
            }
            return false
        }

        // Asking deletes nothing; Cancel keeps the brew.
        XCTAssertTrue(swipeToDelete(), "the swipe did not show Delete Brew and the confirmation")
        XCTAssertEqual(list.count, 4, "asking removed a brew")
        guard let cancel = confirmationButton("Cancel", in: app) else {
            XCTFail("the confirmation did not appear")
            return
        }
        cancel.tap()
        XCTAssertTrue(waitForRows(list, count: 4, timeout: 5), "Cancel removed a brew")
        waitUntilGone(confirmationCancel(in: app))
        XCTAssertFalse(confirmationCancel(in: app).exists, "the confirmation did not close")

        // Confirm removes exactly that brew, and the list shows one brew fewer.
        XCTAssertTrue(swipeToDelete(), "the second swipe did not show the confirmation")
        guard let confirm = confirmationButton("Delete Brew", confirmIdentifier: "brew-list-delete-confirm", in: app) else {
            XCTFail("the confirmation did not appear the second time")
            return
        }
        confirm.tap()
        if !waitForRows(list, count: 3) {
            attachDiagnostics(app, "the list after confirming")
        }
        XCTAssertEqual(list.count, 3, "the brew was not removed")
        XCTAssertFalse(confirmationCancel(in: app).exists, "the confirmation stayed open")
    }

    @MainActor
    func testTheRatingScreenHasAVisibleDeleteButtonThatAsksFirst() throws {
        let app = launch("shelf")
        guard let list = openBrewList(app) else {
            XCTFail("the brew list did not open")
            return
        }
        XCTAssertTrue(waitForRows(list, count: 4, timeout: 5), "the fixture bag has four brews, found \(list.count)")

        list.element(boundBy: 0).tap()
        let delete = app.buttons["rating-delete"]
        // The form builds only the rows near the window: wait for the toolbar, then scroll down.
        XCTAssertTrue(app.buttons["rating-save"].waitForExistence(timeout: 15), "the rating screen did not appear")
        XCTAssertTrue(UITestKit.scrollToMiddle(delete, in: app, band: 0.15...0.85), "the delete button is not in view")
        XCTAssertEqual(delete.label, "Delete Brew")
        XCTAssertGreaterThanOrEqual(delete.frame.height, 44, "the delete button is at least 44 points high")

        // Cancel keeps the brew: the screen stays.
        delete.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
        guard let cancel = confirmationButton("Cancel", in: app) else {
            XCTFail("the confirmation did not appear")
            return
        }
        cancel.tap()
        waitUntilGone(confirmationCancel(in: app))
        XCTAssertFalse(confirmationCancel(in: app).exists, "the confirmation did not close")
        XCTAssertTrue(app.buttons["rating-save"].exists, "Cancel left the rating screen")

        // Confirm removes the brew and returns to the list, which shows one brew fewer.
        XCTAssertTrue(UITestKit.scrollToMiddle(delete, in: app, band: 0.15...0.85), "the delete button is not in view the second time")
        delete.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
        guard let confirm = confirmationButton("Delete Brew", confirmIdentifier: "rating-delete-confirm", in: app) else {
            XCTFail("the confirmation did not appear the second time")
            return
        }
        confirm.tap()
        XCTAssertTrue(list.firstMatch.waitForExistence(timeout: 10), "the brew list did not come back")
        if !waitForRows(list, count: 3) {
            attachDiagnostics(app, "the list after deleting from the rating screen")
        }
        XCTAssertEqual(list.count, 3, "the brew was not removed")
    }
}
