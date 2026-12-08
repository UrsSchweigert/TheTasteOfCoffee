import XCTest

/// Averages in context (M2-T48): the marker on a rating's row of beans after it was set, the summary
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

    // The rating's marker test moved into AccessibilityVoiceOverTests.testARatingScoreHasALabelAndAValueOnItsScale
    // (M2-T76), which launches the same screen and reads the same row of beans; the rating screen's delete flow moved into
    // AccessibilityVoiceOverTests.testBackFromARatingShowsTheBrewList.

    // MARK: - The coffee's screen

    @MainActor
    func testTheSummaryRowIsAtTheTopOfABagWithRatedBrewsAndScrollsToTheAverages() throws {
        let app = launch("shelf")
        // The first bag is the one with rated brews. Open the bags in order; the one without
        // brews has no summary (the empty state of M2-T44 stays below, not here).
        // "Your bags" starts collapsed (M2-T82).
        XCTAssertTrue(UITestKit.expandBags(in: app), "the bag section did not open")
        let rows = app.buttons.matching(identifier: "shelf-entry-row")
        XCTAssertTrue(rows.firstMatch.waitForExistence(timeout: 30), "the shelf did not appear")
        var summary: XCUIElement?
        // The cards sit below the carousel and may be under the bottom bar: build and reach them.
        XCTAssertTrue(UITestKit.scrollShelfRowIntoReach(rows.element(boundBy: 1), in: app), "a bag card did not come into view")
        for index in 0..<rows.count {
            XCTAssertTrue(UITestKit.scrollShelfRowIntoReach(rows.element(boundBy: index), in: app), "bag \(index + 1) did not come into view")
            rows.element(boundBy: index).tap()
            XCTAssertTrue(element("shelf-entry-brew", in: app).waitForExistence(timeout: 10), "the shelf entry did not open")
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

    // MARK: - Deleting a brew (M2-T57)

    /// Opens the brew list of the fixture's first bag with brews (four brews) and returns the rows.
    @MainActor
    private func openBrewList(_ app: XCUIApplication) -> XCUIElementQuery? {
        // "Your bags" starts collapsed (M2-T82).
        XCTAssertTrue(UITestKit.expandBags(in: app), "the bag section did not open")
        let rows = app.buttons.matching(identifier: "shelf-entry-row")
        XCTAssertTrue(rows.firstMatch.waitForExistence(timeout: 30), "the shelf did not appear")
        XCTAssertTrue(UITestKit.scrollShelfRowIntoReach(rows.element(boundBy: 1), in: app), "a bag card did not come into view")
        for index in 0..<rows.count {
            XCTAssertTrue(UITestKit.scrollShelfRowIntoReach(rows.element(boundBy: index), in: app), "bag \(index + 1) did not come into view")
            rows.element(boundBy: index).tap()
            XCTAssertTrue(element("shelf-entry-brew", in: app).waitForExistence(timeout: 10), "the shelf entry did not open")
            if element("coffee-summary", in: app).exists {
                // The link is in "Information", below the criteria diagram of a rated bag (M2-T198).
                let brews = element("shelf-entry-brews", in: app)
                XCTAssertTrue(UITestKit.scrollUntilHittable(brews, in: app), "the bag has no link to its brews")
                brews.tap()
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

    /// The confirmation helpers live in `UITestKit` (M2-T76: the rating screen's delete flow runs in
    /// `AccessibilityVoiceOverTests.testBackFromARatingShowsTheBrewList` now and shares them).
    @MainActor
    private func confirmationCancel(in app: XCUIApplication) -> XCUIElement {
        UITestKit.confirmationCancel(in: app)
    }

    @MainActor
    private func waitForConfirmation(in app: XCUIApplication, timeout: TimeInterval = 10) -> Bool {
        UITestKit.waitForConfirmation(in: app, timeout: timeout)
    }

    @MainActor
    private func confirmationButton(_ title: String, confirmIdentifier: String? = nil, in app: XCUIApplication) -> XCUIElement? {
        UITestKit.confirmationButton(title, confirmIdentifier: confirmIdentifier, in: app) { name in
            attachDiagnostics(app, name)
        }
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

        // The row labels (M2-T63: this was its own test and launch): three rated brews and one
        // unrated; read each row's label before anything is deleted.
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

        // The trailing swipe shows a destructive Delete Brew; a tap that does not land is retried.
        func swipeToDelete() -> Bool {
            // The swipe action is a plain tinted button (no destructive role); found by its
            // label, and by its identifier too: the confirm button of the dialog is also labelled "Delete Brew"
            // (`brew-list-delete-confirm`), and a retry must never tap that one (M2-T113).
            let delete = app.buttons.matching(NSPredicate(format: "label == %@ AND identifier == %@", "Delete Brew", "brew-list-delete")).firstMatch
            for attempt in 0..<4 {
                // A confirmation that is already open means the tap landed: do not swipe or tap again.
                if UITestKit.isConfirmationOpen(in: app) {
                    return true
                }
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
        guard confirmationButton("Cancel", in: app) != nil else {
            XCTFail("the confirmation did not appear")
            return
        }
        // The Cancel button; the popover's dismiss region if a build has none (M2-T113).
        XCTAssertTrue(UITestKit.cancelConfirmation(in: app), "no Cancel button and no popover to dismiss")
        XCTAssertTrue(waitForRows(list, count: 4, timeout: 5), "Cancel removed a brew")
        waitUntilGone(confirmationCancel(in: app))
        XCTAssertFalse(confirmationCancel(in: app).exists, "the confirmation did not close")

        // Confirm removes exactly that brew, and the list shows one brew fewer.
        XCTAssertTrue(swipeToDelete(), "the second swipe did not show the confirmation")
        guard let confirm = confirmationButton("Delete Brew", confirmIdentifier: "brew-list-delete-confirm", in: app) else {
            XCTFail("the confirmation did not appear the second time")
            return
        }
        // The rule of M2-T112: the removed brew goes and the one below takes its place (same label, now at the
        // removed row's top), not a redrawn list. The slide itself is off in UI tests (animations are disabled).
        let removedTop = list.element(boundBy: 0).frame.minY
        let belowLabel = list.element(boundBy: 1).label
        let belowTop = list.element(boundBy: 1).frame.minY
        XCTAssertGreaterThan(belowTop, removedTop, "the second row is below the first")
        confirm.tap()
        if !waitForRows(list, count: 3) {
            attachDiagnostics(app, "the list after confirming")
        }
        XCTAssertEqual(list.count, 3, "the brew was not removed")
        XCTAssertEqual(list.element(boundBy: 0).label, belowLabel, "the brew below took the removed brew's place")
        XCTAssertEqual(list.element(boundBy: 0).frame.minY, removedTop, accuracy: 2, "the brew below moved up to where the removed one was")
        XCTAssertFalse(confirmationCancel(in: app).exists, "the confirmation stayed open")
    }
}
