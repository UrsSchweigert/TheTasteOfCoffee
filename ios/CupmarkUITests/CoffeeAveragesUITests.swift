import XCTest

/// "My brews of this coffee" on the shelf entry screen (M2-T44). The app is started on the
/// shelf with the Debug-only launch argument (`UITestLaunch`); its fixture store holds one bag
/// with three rated brews (one per method) and one unrated brew, and a second bag without
/// brews. One test (one launch) opens the bag with brews and reads the diagram (under the action bar, M2-T198), the dimension rows
/// (inside the nested "Details" group, M2-T182) and the number of rated brews, goes back, then opens the bag without brews and reads the empty state. Nothing
/// is typed (invariant 1). The unit tests (`CoffeeAveragesTests`) check the values; this
/// checks that the section is on the screen, read by VoiceOver as "label, x of 5".
final class CoffeeAveragesUITests: XCTestCase {
    override func setUpWithError() throws {
        continueAfterFailure = false
        // One launch reads both bags by scrolling through long lazy lists: about 3 minutes on this Mac's simulator,
        // over the default allowance (issue #449). The most the runs allow.
        executionTimeAllowance = 300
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

    /// Scrolls `element` into the middle band of the window and returns whether it is on screen
    /// and can be tapped. Stops at the end of the scroll (`UITestKit.scrollToMiddle`), where an
    /// element at the end of a list cannot reach the middle, instead of swiping on 25 times.
    @MainActor
    private func scrollToMiddle(_ element: XCUIElement, in app: XCUIApplication, attempts: Int = 15) -> Bool {
        UITestKit.scrollToMiddle(element, in: app, band: 0.15...0.8, attempts: attempts)
    }

    /// Opens the shelf's bags one after the other until one shows the element with
    /// `identifier` (the section's count or its empty state); returns that element.
    @MainActor
    private func openBag(showing identifier: String, in app: XCUIApplication) -> XCUIElement? {
        // "Your bags" starts collapsed (M2-T82).
        XCTAssertTrue(UITestKit.expandBags(in: app), "the bag section did not open")
        let rows = app.buttons.matching(identifier: "shelf-entry-row")
        if !rows.firstMatch.waitForExistence(timeout: 30) {
            attachDiagnostics(app, "missing: the shelf")
            XCTFail("the shelf did not appear")
            return nil
        }
        XCTAssertTrue(UITestKit.scrollShelfRowIntoReach(rows.element(boundBy: 1), in: app), "a bag card did not come into view")
        let total = rows.count
        for index in 0..<total {
            XCTAssertTrue(UITestKit.scrollShelfRowIntoReach(rows.element(boundBy: index), in: app), "a bag card did not come into view")
            // The geometry of the tap, in the log (activity name) and as an attachment.
            let rowFrame = rows.element(boundBy: index).frame
            let floorY = UITestKit.shelfFloor(in: app)
            let windowFrame = app.windows.firstMatch.frame
            let geometry = "row \(index) frame \(rowFrame), floor \(floorY), window \(windowFrame)"
            XCTContext.runActivity(named: geometry) { _ in }
            let before = XCTAttachment(string: geometry)
            before.name = "shelf row \(index) before the tap"
            before.lifetime = .keepAlways
            add(before)
            rows.element(boundBy: index).tap()
            guard element("shelf-entry-brew", in: app).waitForExistence(timeout: 10) else {
                attachDiagnostics(app, "missing: the shelf entry screen")
                XCTFail("the shelf entry did not open")
                return nil
            }
            // The averages group starts closed (M2-T110).
            UITestKit.expandFormSection("form-averages", in: app)
            let wanted = element(identifier, in: app)
            if wanted.exists || scrollToMiddle(wanted, in: app, attempts: 12) {
                return wanted
            }
            app.navigationBars.buttons.firstMatch.tap()
            if !rows.firstMatch.waitForExistence(timeout: 10) {
                attachDiagnostics(app, "missing: the shelf after back")
                XCTFail("back did not show the shelf")
                return nil
            }
        }
        attachDiagnostics(app, "no bag shows \(identifier)")
        XCTFail("no bag of the fixture shows \(identifier)")
        return nil
    }

    /// One launch for both bags (M2-T63; two launches before): the bag with rated brews, back to
    /// the shelf, then the bag without. Each part keeps its assertions; a failure stops the rest.
    @MainActor
    func testTheRatedBagShowsTheDimensionRowsAndTheCountAndTheEmptyBagShowsTheEmptyState() throws {
        let app = launchShelf()
        try XCTContext.runActivity(named: "a bag with rated brews: the dimension rows and the count") { _ in
            try checkRatedBag(app)
        }
        // Back to the shelf, where the next bag is opened.
        app.navigationBars.buttons.firstMatch.tap()
        XCTAssertTrue(app.buttons.matching(identifier: "shelf-entry-row").firstMatch.waitForExistence(timeout: 10), "back did not show the shelf")
        XCTContext.runActivity(named: "a bag without rated brews: the empty state and no values") { _ in
            checkEmptyBag(app)
        }
    }

    @MainActor
    private func checkRatedBag(_ app: XCUIApplication) throws {
        guard let count = openBag(showing: "coffee-averages-count", in: app) else {
            return
        }

        // The number of rated brews: three of the four fixture brews are rated.
        let countLabel = count.label
        XCTAssertTrue(countLabel.contains("Rated brews"), "the count has its label: \(countLabel)")
        XCTAssertTrue(countLabel.contains("3"), "three rated brews: \(countLabel)")
        XCTAssertFalse(element("coffee-averages-empty", in: app).exists, "no empty state beside the values")

        checkReferenceCard(app)
        checkDiagramAndDetails(app)
        checkReferenceBand(app)

        // The rows, read by scrolling down through the list (it is lazy): each is one element
        // with the criterion as its label and "x of 5" as its value.
        let rows = app.descendants(matching: .any).matching(identifier: "coffee-average-row")
        var seen: [String: String] = [:]
        var idleSwipes = 0
        var sweetnessSeen = false
        for _ in 0..<15 where idleSwipes < 2 {
            let before = seen.count
            for index in 0..<rows.count {
                let row = rows.element(boundBy: index)
                if row.exists, !row.label.isEmpty {
                    seen[row.label] = row.value as? String ?? ""
                }
                // Sweetness has no reference (ADR 0050): its row has no band.
                if row.exists, row.label == "Sweetness" {
                    sweetnessSeen = true
                    XCTAssertFalse(element("coffee-average-band-sweetness", in: app).exists, "sweetness has no reference band")
                }
            }
            idleSwipes = seen.count == before ? idleSwipes + 1 : 0
            // The end of the list is a swipe that moves nothing: every row was read by then.
            if !UITestKit.swipeUpIfPossible(app) {
                break
            }
        }
        XCTAssertTrue(sweetnessSeen, "the sweetness row was read: \(seen.keys.sorted())")
        if seen.count < 8 {
            attachDiagnostics(app, "rows seen: \(seen)")
        }
        // The vocabulary has eight criteria (contracts/vocabulary criteria.json); the unit
        // tests check the order and the values against the generated enum.
        XCTAssertGreaterThanOrEqual(seen.count, 8, "one row per criterion: \(seen)")
        for (label, value) in seen {
            let spoken = value.range(of: #"^\d+(\.\d)? of 5$"#, options: .regularExpression)
            XCTAssertNotNil(spoken, "\(label) is read as 'x of 5', not '\(value)'")
        }
    }

    /// The taste reference (M2-T92, ADR 0050) on the fixture bag: arabica, washed, an origin without a group, light roast
    /// (the first species, the first process, the first roast level of the vocabulary and its last origin), so the
    /// card names the species and process group and not an origin. Read by identifier, not by order.
    @MainActor
    private func checkReferenceCard(_ app: XCUIApplication) {
        // Under "Information" since M2-T130, above the averages.
        UITestKit.scrollToTop(app, until: app.buttons["shelf-entry-brew"])
        let card = element("reference-card", in: app)
        XCTAssertTrue(scrollToMiddle(card, in: app), "the reference card is under Information")
        XCTAssertTrue(card.label.contains("Reference"), "the card is headed Reference: \(card.label)")
        XCTAssertTrue(card.label.contains("any origin"), "the caption says no origin matched: \(card.label)")
        // The note is behind the card's info icon, in the heading line (M2-T116).
        let note = element("info-reference-note", in: app)
        XCTAssertTrue(note.exists, "the card's info icon is in its heading line")
        note.tap()
        let noteText = element("info-reference-note-text", in: app)
        XCTAssertTrue(noteText.waitForExistence(timeout: 5), "the note opens from the icon")
        XCTAssertTrue(noteText.label.contains("Not ratings"), "the card says these are not ratings: \(noteText.label)")
        element("info-reference-note-close", in: app).tap()
        // The roast swatches are set in the characteristics of the same screen and not drawn again here (M2-T110).
        XCTAssertFalse(element("reference-roast-scale", in: app).exists, "no read-only roast scale in the card")
        XCTAssertTrue(scrollToMiddle(element("reference-tendency-acidity", in: app), in: app), "the acidity tendency is shown")
        XCTAssertTrue(element("reference-tendency-bitterness", in: app).exists, "the bitterness tendency is shown")
        XCTAssertFalse(element("reference-tendency-body", in: app).exists, "body does not depend on the roast: no tendency row")

    }

    /// The diagram stands under the action bar (M2-T198) and the bars are inside the nested "Details" group of "My
    /// brews", closed at first (M2-T182).
    @MainActor
    private func checkDiagramAndDetails(_ app: XCUIApplication) {
        UITestKit.scrollToTop(app, until: app.buttons["shelf-entry-brew"])
        let radar = element("criteria-radar", in: app)
        XCTAssertTrue(UITestKit.scrollToMiddle(radar, in: app, band: 0.1...0.9, attempts: 25), "the diagram is on the screen after a rated brew")
        XCTAssertEqual(radar.label, "Your ratings of this coffee, as a diagram")
        let value = radar.value as? String ?? ""
        XCTAssertNotNil(value.range(of: #"Aroma \d+(\.\d)? of 5"#, options: .regularExpression), "the diagram reads its numbers: \(value)")
        XCTAssertGreaterThanOrEqual(radar.frame.minY, app.buttons["shelf-entry-brew"].frame.maxY - 1, "the diagram is under the action bar")
        // The bars are not built while Details is closed.
        let details = app.buttons["form-averages-details-header"]
        XCTAssertTrue(UITestKit.scrollToMiddle(details, in: app, band: 0.12...0.8, attempts: 25), "the Details group is in My brews")
        XCTAssertEqual(details.label, "Details")
        XCTAssertEqual(details.value as? String, "Collapsed", "Details starts closed")
        XCTAssertGreaterThanOrEqual(details.frame.height, 44, "the Details header is a 44 point target")
        XCTAssertEqual(app.descendants(matching: .any).matching(identifier: "coffee-average-row").count, 0, "the bars are not shown until Details is opened")
        XCTAssertTrue(UITestKit.expandFormSection("form-averages-details", in: app), "Details did not open")
        XCTAssertTrue(element("coffee-average-row", in: app).waitForExistence(timeout: 10), "the bars are shown once Details is open")
        // It closes again, and opens again: view state only.
        details.tap()
        let closed = XCTNSPredicateExpectation(predicate: NSPredicate(format: "value == %@", "Collapsed"), object: details)
        XCTAssertEqual(XCTWaiter().wait(for: [closed], timeout: 10), .completed, "Details did not close")
        XCTAssertEqual(app.descendants(matching: .any).matching(identifier: "coffee-average-row").count, 0, "the bars go when Details closes")
        XCTAssertTrue(UITestKit.expandFormSection("form-averages-details", in: app), "Details did not open again")
    }

    /// The band of a criterion with a range on the user's own bar: its own element, read as "reference range x to y".
    @MainActor
    private func checkReferenceBand(_ app: XCUIApplication) {
        let aroma = rowElement(labelled: "Aroma", in: app)
        XCTAssertTrue(UITestKit.scrollToMiddle(aroma, in: app, band: 0.15...0.8, attempts: 25), "the aroma row is on the screen")
        let band = element("coffee-average-band-aroma", in: app)
        XCTAssertTrue(band.exists, "the aroma row has a reference band")
        XCTAssertTrue((band.value as? String ?? "").hasPrefix("reference range "), "the band is read as a range: \(String(describing: band.value))")
    }

    /// The averages row with `label` (the criterion's name).
    @MainActor
    private func rowElement(labelled label: String, in app: XCUIApplication) -> XCUIElement {
        app.descendants(matching: .any).matching(identifier: "coffee-average-row")
            .matching(NSPredicate(format: "label == %@", label)).firstMatch
    }

    @MainActor
    private func checkEmptyBag(_ app: XCUIApplication) {
        guard let empty = openBag(showing: "coffee-averages-empty", in: app) else {
            return
        }
        // One short line; the sentence is behind the group's info icon (M2-T183).
        XCTAssertEqual(empty.label, "No rated brew yet")
        XCTAssertFalse(app.staticTexts["Rate a brew to see your averages here"].exists, "the sentence is no longer on the screen")
        let info = element("info-coffee-averages-footer", in: app)
        XCTAssertTrue(info.exists, "the group's header has the info icon")
        info.tap()
        let infoText = element("info-coffee-averages-footer-text", in: app)
        XCTAssertTrue(infoText.waitForExistence(timeout: 5), "the info opens")
        XCTAssertEqual(infoText.label, "Rate a brew to see your averages here")
        element("info-coffee-averages-footer-close", in: app).tap()
        let closed = XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == false"), object: infoText)
        XCTAssertEqual(XCTWaiter().wait(for: [closed], timeout: 10), .completed, "Close did not close the info")
        XCTAssertFalse(element("coffee-averages-count", in: app).exists, "no count without rated brews")
        XCTAssertFalse(element("coffee-average-row", in: app).exists, "no rows, and no zeros, without rated brews")
        XCTAssertFalse(element("criteria-radar", in: app).exists, "no diagram without rated brews")
        XCTAssertFalse(app.buttons["form-averages-details-header"].exists, "no nested Details without a diagram")
        // M2-T97: a bag without a species gets the arabica reference, and the card says it is assumed.
        UITestKit.scrollToTop(app, until: app.buttons["shelf-entry-brew"])
        let card = element("reference-card", in: app)
        XCTAssertTrue(scrollToMiddle(card, in: app), "a bag without a species shows the assumed arabica card")
        XCTAssertTrue(card.label.contains("Assumed arabica"), "the card says the species is assumed: \(card.label)")
        XCTAssertFalse(card.label.contains("Species not set"), "why it is assumed is behind the info icon (M2-T183): \(card.label)")
    }
}
