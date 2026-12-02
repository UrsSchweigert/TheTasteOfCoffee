import XCTest

/// The brew photo viewer (M2-T43b). The app is started on the shelf with the Debug-only launch
/// argument (`UITestLaunch`); its fixture store holds three brew photos on rated brews, and a
/// saved recipe with the same parameters as each of the first brews. One test opens the gallery
/// from the link of the shelf's photo section and the first photo (the newest, on the brew of the first method),
/// then follows each link in turn and deletes last (M2-T63). Nothing is typed (invariant 1): links and buttons only.
final class BrewPhotoViewerUITests: XCTestCase {
    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    @MainActor
    private func launchShelf() -> XCUIApplication {
        UITestKit.launch(screen: "shelf")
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

    @MainActor
    private func requireExists(_ element: XCUIElement, _ what: String, in app: XCUIApplication, timeout: TimeInterval = 15) {
        if !element.waitForExistence(timeout: timeout) {
            attachDiagnostics(app, "missing: \(what)")
            XCTFail("\(what) did not appear")
        }
    }

    /// Scrolls `element` into the middle band of the window, so no other control and not the home
    /// indicator is over it, and returns whether it is on screen and can be tapped. Stops at the
    /// end of the scroll (`UITestKit.scrollToMiddle`) instead of swiping on 25 times.
    @MainActor
    private func scrollToMiddle(_ element: XCUIElement, in app: XCUIApplication, attempts: Int = 15) -> Bool {
        UITestKit.scrollToMiddle(element, in: app, band: 0.25...0.7, attempts: attempts)
    }

    /// Scrolls `element` to the middle and taps its centre; a tap that did not land (`landed`
    /// stays false) is tried again, up to three times.
    @MainActor
    private func tap(_ element: XCUIElement, _ what: String, in app: XCUIApplication, until landed: () -> Bool) {
        for _ in 0..<3 {
            guard scrollToMiddle(element, in: app) else {
                continue
            }
            element.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
            if landed() {
                return
            }
        }
        // The tree where the tap failed, before anything else is tapped.
        attachDiagnostics(app, "tap did not land: \(what)")
        // Diagnostic: if the tap pushed a screen under the gallery (values on the path below it), Back
        // shows it. The first navigation bar button is the Back button only when a screen was pushed.
        let back = app.navigationBars.buttons.firstMatch
        if back.exists && back.isHittable {
            back.tap()
            let viewerAfterBack = app.descendants(matching: .any).matching(identifier: "gallery-viewer-photo").firstMatch.waitForExistence(timeout: 3)
            XCTContext.runActivity(named: "after Back: viewer exists = \(viewerAfterBack)") { _ in }
        }
        XCTFail("tapping \(what) had no effect")
    }

    /// Opens the gallery and its newest photo; returns once the viewer shows the photo's label.
    @MainActor
    private func openViewer(_ app: XCUIApplication) -> String {
        // "Your bags" starts collapsed (M2-T82): the shelf is shown once its bag cards are.
        XCTAssertTrue(UITestKit.expandBags(in: app), "the bag section did not open")
        requireExists(app.buttons.matching(identifier: "shelf-entry-row").firstMatch, "the shelf", in: app, timeout: 30)
        let open = element("shelf-photo-gallery", in: app)
        // The link is in the header of the photo section at the bottom of the scrolling list (M2-T59).
        XCTAssertTrue(UITestKit.scrollUntilHittable(open, in: app), "the gallery link did not come into view")
        requireExists(open, "the gallery link", in: app)
        let count = element("gallery-count", in: app)
        open.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
        requireExists(count, "the gallery", in: app)

        let cell = app.descendants(matching: .any).matching(identifier: "gallery-photo").element(boundBy: 0)
        requireExists(cell, "a photo in the gallery", in: app)
        let label = cell.label
        let photo = element("gallery-viewer-photo", in: app)
        tap(cell, "the first photo", in: app) { photo.waitForExistence(timeout: 10) }
        return label
    }

    /// Waits until `element` no longer exists (a dialog that closes, a screen that is left).
    @MainActor
    private func waitUntilGone(_ element: XCUIElement, timeout: TimeInterval = 10) {
        let gone = expectation(for: NSPredicate(format: "exists == false"), evaluatedWith: element)
        wait(for: [gone], timeout: timeout)
    }

    /// The button of the delete confirmation named `title`: the action sheet's on iPhone. Never
    /// an unscoped subscript, which matches twice while the sheet animates.
    @MainActor
    private func dialogButton(_ title: String, in app: XCUIApplication) -> XCUIElement {
        UITestKit.dialogButton(title, in: app)
    }

    /// Any row of the viewer (M2-T113): the list is lazy, so the photo row is not always built.
    @MainActor
    private func viewerMarker(_ app: XCUIApplication) -> XCUIElement {
        let markers = [
            "gallery-viewer-photo", "viewer-detail-method", "viewer-detail-dose", "viewer-detail-ratio", "viewer-detail-grind",
            "viewer-detail-score", "viewer-link-brew", "viewer-link-bag", "viewer-link-recipe", "viewer-delete",
        ]
        return app.descendants(matching: .any).matching(NSPredicate(format: "identifier IN %@", markers)).firstMatch
    }

    /// Goes back with the navigation bar's Back button until the viewer is shown again (each link
    /// pushes one screen; the brew sheet of "Brew from This Recipe" is closed before, not by Back).
    @MainActor
    private func backToViewer(_ app: XCUIApplication, from what: String) {
        // Any row of the viewer is the marker, not the photo row alone: the list is lazy and the photo is not built
        // while it is scrolled to the links, which made the helper go Back twice too often (M2-T113).
        let photo = viewerMarker(app)
        for _ in 0..<4 where !photo.exists {
            let back = app.navigationBars.buttons.firstMatch
            guard back.waitForExistence(timeout: 5) else {
                break
            }
            back.tap()
            _ = photo.waitForExistence(timeout: 3)
        }
        if !photo.exists {
            attachDiagnostics(app, "back from \(what) did not show the viewer")
            XCTFail("back from \(what) did not show the viewer")
        }
    }

    // MARK: - Test

    /// One launch and one walk to the viewer (M2-T63; five launches before). The steps run in
    /// this order and the delete is last, because it removes the photo the others use. Each step
    /// is a named activity with its own assertions: the report names the step that failed, and
    /// a failure stops the later steps (`continueAfterFailure` is off).
    @MainActor
    func testTheViewerShowsTheBrewsDetailsItsLinksWorkAndDeletingAsksFirst() throws {
        let app = launchShelf()
        var label = ""
        XCTContext.runActivity(named: "open the gallery and the newest photo") { _ in
            label = openViewer(app)
        }

        XCTContext.runActivity(named: "step 1: the photo has the grid label and the brew's details") { _ in
            let photo = element("gallery-viewer-photo", in: app)
            XCTAssertEqual(photo.label, label, "step 1: the viewer's image has the label of the grid's cell")

            // Method, dose, ratio and grind are set on the fixture brews; the brew is rated.
            for field in ["method", "dose", "ratio", "grind"] {
                let row = element("viewer-detail-\(field)", in: app)
                if !row.exists {
                    _ = scrollToMiddle(row, in: app)
                }
                requireExists(row, "step 1: the \(field) detail", in: app, timeout: 5)
                XCTAssertFalse(row.label.isEmpty, "step 1: the \(field) detail has a label")
                XCTAssertFalse((row.value as? String ?? "").isEmpty, "step 1: the \(field) detail has a value")
            }
            let score = element("viewer-detail-score", in: app)
            _ = scrollToMiddle(score, in: app)
            requireExists(score, "step 1: the overall score", in: app, timeout: 5)
            XCTAssertTrue((score.value as? String ?? "").hasSuffix(" of 10"), "step 1: the score is read on its scale: \(score.value as? String ?? "none")")

            // The links and delete have labels.
            XCTAssertTrue(element("viewer-link-brew", in: app).exists || scrollToMiddle(element("viewer-link-brew", in: app), in: app), "step 1: the brew link is not in view")
            let delete = element("viewer-delete", in: app)
            _ = scrollToMiddle(delete, in: app)
            XCTAssertEqual(delete.label, "Delete this photo", "step 1: the delete button's label")
            XCTAssertGreaterThanOrEqual(delete.frame.height, 44, "step 1: the delete button is at least 44 points high")
        }

        XCTContext.runActivity(named: "step 2: the brew link opens the rating of the brew") { _ in
            let link = element("viewer-link-brew", in: app)
            let rating = element("rating-save", in: app)
            tap(link, "the brew link", in: app) { rating.waitForExistence(timeout: 10) }
            XCTAssertTrue(element("brew-photos-summary", in: app).waitForExistence(timeout: 5) || scrollToMiddle(element("brew-photos-summary", in: app), in: app), "step 2: the rating screen has the photos section")
            backToViewer(app, from: "the rating")
        }

        XCTContext.runActivity(named: "step 3: the bag link opens the bag's screen") { _ in
            let link = element("viewer-link-bag", in: app)
            let bag = element("shelf-entry-brews", in: app)
            tap(link, "the bag link", in: app) { bag.waitForExistence(timeout: 10) }
            backToViewer(app, from: "the bag")
        }

        XCTContext.runActivity(named: "step 4: the recipe link shows the matching recipe and offers a brew") { _ in
            let link = element("viewer-link-recipe", in: app)
            let values = element("recipe-detail-values", in: app)
            tap(link, "the recipe link", in: app) { values.waitForExistence(timeout: 10) }
            XCTAssertFalse(values.label.isEmpty, "step 4: the recipe's values are read")

            // "Brew from This Recipe" opens the brew form, prefilled.
            let brew = element("recipe-detail-brew", in: app)
            let save = element("brew-save", in: app)
            tap(brew, "Brew from This Recipe", in: app) { save.waitForExistence(timeout: 10) }
            // The brew form is a sheet with its own navigation stack: close it, then go Back.
            let cancel = element("brew-cancel", in: app)
            requireExists(cancel, "step 4: the brew sheet's Cancel", in: app, timeout: 5)
            cancel.tap()
            waitUntilGone(save)
            backToViewer(app, from: "the recipe")
        }

        // Last: it removes the photo the steps above use.
        XCTContext.runActivity(named: "step 5: deleting asks first, Cancel keeps the photo, confirming returns to the gallery and the grid updates") { _ in
            let delete = element("viewer-delete", in: app)
            XCTAssertTrue(scrollToMiddle(delete, in: app), "step 5: the delete button is not in view")
            delete.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()

            // Asking deletes nothing; Cancel keeps the photo.
            let confirm = dialogButton("Delete Photo", in: app)
            requireExists(confirm, "step 5: the confirmation", in: app, timeout: 5)
            XCTAssertTrue(viewerMarker(app).exists, "step 5: asking closed the viewer")
            let cancel = dialogButton("Cancel", in: app)
            requireExists(cancel, "step 5: Cancel", in: app, timeout: 5)
            cancel.tap()
            waitUntilGone(confirm)
            XCTAssertTrue(viewerMarker(app).exists, "step 5: Cancel closed the viewer")

            // Confirm: the viewer closes, the gallery shows one photo fewer.
            XCTAssertTrue(scrollToMiddle(delete, in: app), "step 5: the delete button is not in view the second time")
            delete.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
            let again = dialogButton("Delete Photo", in: app)
            requireExists(again, "step 5: the confirmation the second time", in: app, timeout: 5)
            again.tap()
            waitUntilGone(again)
            waitUntilGone(viewerMarker(app))

            let count = element("gallery-count", in: app)
            requireExists(count, "step 5: the gallery after the delete", in: app)
            let reached = expectation(for: NSPredicate(format: "value == '2'"), evaluatedWith: count)
            if XCTWaiter().wait(for: [reached], timeout: 10) != .completed {
                attachDiagnostics(app, "count after delete")
                XCTFail("step 5: the count's value is '\(count.value as? String ?? "none")', expected 2")
            }
            XCTAssertEqual(app.descendants(matching: .any).matching(identifier: "gallery-photo").count, 2, "step 5: the grid shows two photos")
        }
    }
}
