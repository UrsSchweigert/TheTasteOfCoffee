import XCTest

/// The layout on the smallest supported phone (M2-T114; the bag screens and the paywall M2-T115, an iPhone SE class simulator, 375 points wide): the headers of
/// Settings are one line each, an info icon sits inside the header or the row of what it explains and never alone under
/// a card (M2-T116: in a header plate, or beside its own control, never alone in a row), and the consent text is one summary sentence beside its switch with the full text behind the icon in the same
/// row. The tests also run on a larger phone, where they hold too; the owner's phone is the SE class.
/// Nothing is typed (invariant 1).
final class SmallPhoneLayoutUITests: XCTestCase {
    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    @MainActor
    private func element(_ identifier: String, in app: XCUIApplication) -> XCUIElement {
        UITestKit.element(identifier, in: app)
    }

    @MainActor
    private func openSettings() -> XCUIApplication {
        // The nearby section is on in this launch, so its header is there too.
        let app = UITestKit.launch(screen: "settings", extraArguments: ["-CupmarkUITestNearby", "places"])
        XCTAssertTrue(app.switches["settings-consent"].waitForExistence(timeout: 30), "Settings did not appear")
        return app
    }

    /// Every header of Settings is one line at the default text size. The header is one element (its plate), and a header
    /// with the bean icon is as tall as the icon, so the height catches a second line only for the headers without
    /// one; the title lengths of every header are checked by `scripts/check-ios-strings.mjs` (`checkHeaders`). A plate
    /// of a header over 84 points is two lines in any case (the tallest one-line plate, with the bean icon, is 80).
    @MainActor
    func testTheHeadersOfSettingsAreOneLine() throws {
        let app = openSettings()
        let window = app.windows.firstMatch.frame
        // "Data on This Device" is left out: it exists only while another account's data is on the phone. Every other
        // header must be there: one that cannot be reached fails (M2-T115), it is not skipped.
        // In the order of the screen: the scrolling goes down only.
        for title in ["Privacy", "Nearby places", "Brew Photos", "Subscription", "Private Notes"] {
            let header = app.staticTexts[title].firstMatch
            XCTAssertTrue(UITestKit.scrollToMiddle(header, in: app, band: 0.1...0.9, attempts: 20) || header.exists, "the header \(title) of Settings was not reached")
            if header.frame.width < 300 {
                // The text of a header with an icon or a rule beside it is its own element: one line is 27 points.
                XCTAssertLessThan(header.frame.height, 38, "the header \(title) is two lines: \(header.frame)")
            }
            XCTAssertLessThanOrEqual(header.frame.height, 84, "the header \(title) is two lines: \(header.frame)")
            XCTAssertLessThanOrEqual(header.frame.maxX, window.maxX, "the header \(title) runs off the screen")
        }
    }

    /// The icons of Settings sit in the header of their section (the text of Private Notes, the brew photos backup,
    /// the subscription) and inside the window; none floats under a card.
    @MainActor
    func testTheInfoIconsOfSettingsSitInTheirHeaders() throws {
        let app = openSettings()
        let window = app.windows.firstMatch.frame
        let pairs: [(icon: String, header: String)] = [
            // In the order of the screen: the scrolling goes down only.
            ("info-settings-photo-backup-footer", "Brew Photos"),
            ("info-settings-subscription-footer", "Subscription"),
            ("info-settings-notes-note", "Private Notes"),
        ]
        for pair in pairs {
            let icon = element(pair.icon, in: app)
            XCTAssertTrue(UITestKit.scrollToMiddle(icon, in: app, band: 0.1...0.9, attempts: 20), "the icon \(pair.icon) of Settings was not reached")
            XCTAssertEqual(icon.label, "More about \(pair.header)", "the label of \(pair.icon) names its section")
            let header = app.staticTexts[pair.header].firstMatch
            XCTAssertTrue(header.exists, "the header \(pair.header) is not on screen with its icon")
            XCTAssertGreaterThanOrEqual(icon.frame.minX, window.minX, "\(pair.icon) is off the screen")
            XCTAssertLessThanOrEqual(icon.frame.maxX, window.maxX, "\(pair.icon) is off the screen")
            XCTAssertEqual(icon.frame.midY, header.frame.midY, accuracy: 30, "\(pair.icon) is not in the header \(pair.header)")
            XCTAssertGreaterThanOrEqual(icon.frame.height, 44 - 0.01, "\(pair.icon) is at least 44 points high")
        }
    }

    /// "Share ratings anonymously": one summary sentence next to the switch and the icon in the same row; the full text
    /// opens from the icon (owner decision 2026-12-02).
    @MainActor
    func testTheConsentIsOneSentenceWithTheFullTextBehindItsIcon() throws {
        let app = openSettings()
        let toggle = app.switches["settings-consent"]
        XCTAssertTrue(UITestKit.scrollToMiddle(toggle, in: app, band: 0.1...0.9), "the consent switch is not in reach")
        let summary = app.staticTexts["Counts your ratings anonymously in community figures."]
        XCTAssertTrue(summary.exists, "the one-sentence summary is next to the switch")
        XCTAssertLessThan(summary.frame.height, 60, "the summary is at most two lines: \(summary.frame)")
        let icon = element("info-settings-consent", in: app)
        XCTAssertTrue(icon.exists && icon.isHittable, "the icon is in the consent row")
        XCTAssertEqual(icon.frame.midY, toggle.frame.midY, accuracy: 40, "the icon is in the row of the switch")
        XCTAssertFalse(app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "at least 5 different people")).firstMatch.exists, "the full text is not on the screen")
        icon.tap()
        let text = element("info-settings-consent-text", in: app)
        XCTAssertTrue(text.waitForExistence(timeout: 5), "the full consent text opens from the icon")
        XCTAssertTrue(text.label.contains("at least 5 different people"), "the full text, unchanged: \(text.label)")
        let close = element("info-settings-consent-close", in: app)
        XCTAssertTrue(close.exists)
        close.tap()
    }

    // MARK: - The bag screens and the paywall (M2-T115)

    /// A one-line header plate is at most 84 points high (the tallest one, with the bean icon, is 80). A header that
    /// cannot be reached fails: nothing is skipped.
    @MainActor
    private func assertOneLineHeader(_ header: XCUIElement, named name: String, in app: XCUIApplication) {
        let window = app.windows.firstMatch.frame
        XCTAssertTrue(UITestKit.scrollToMiddle(header, in: app, band: 0.1...0.8, attempts: 25) || header.exists, "the header \(name) was not reached")
        XCTAssertLessThanOrEqual(header.frame.height, 84, "the header \(name) is two lines: \(header.frame)")
        XCTAssertGreaterThanOrEqual(header.frame.minX, window.minX, "the header \(name) starts off the screen")
        XCTAssertLessThanOrEqual(header.frame.maxX, window.maxX, "the header \(name) runs off the screen")
    }

    /// Every info icon on screen sits inside the window, is 44 points, names a section in its label and lies inside the
    /// header of its group when that header is given.
    @MainActor
    private func assertInfoIconsInside(_ app: XCUIApplication, below header: XCUIElement? = nil, expecting identifiers: [String]) {
        let window = app.windows.firstMatch.frame
        for identifier in identifiers {
            let icon = element(identifier, in: app)
            XCTAssertTrue(UITestKit.scrollToMiddle(icon, in: app, band: 0.1...0.85, attempts: 25) || icon.exists, "the icon \(identifier) was not reached")
            XCTAssertGreaterThanOrEqual(icon.frame.minX, window.minX, "\(identifier) is off the screen")
            XCTAssertLessThanOrEqual(icon.frame.maxX, window.maxX, "\(identifier) is off the screen")
            XCTAssertGreaterThanOrEqual(icon.frame.minY, window.minY, "\(identifier) is above the screen")
            XCTAssertLessThanOrEqual(icon.frame.maxY, window.maxY, "\(identifier) is below the screen")
            XCTAssertGreaterThanOrEqual(icon.frame.height, 44 - 0.01, "\(identifier) is at least 44 points high")
            XCTAssertTrue(icon.label.hasPrefix("More about "), "the label of \(identifier) names its section: \(icon.label)")
            // The icon is in the header plate of its group (M2-T116), not below it.
            if let header, header.exists {
                XCTAssertTrue(header.frame.insetBy(dx: -2, dy: -2).contains(icon.frame), "\(identifier) is not inside the header of its group: \(icon.frame) in \(header.frame)")
            }
        }
    }

    /// The top of the describe screen (M2-T117): the label photo, then the description, neither with a header; each
    /// card's icon sits beside its control, in the control's row. The simulator has no camera, so a launch argument
    /// offers the photo step (its button is not tapped).
    @MainActor
    func testTheDescribeScreenLeadsWithThePhotoAndTheDescription() throws {
        let app = UITestKit.launch(screen: "bean-entry", extraArguments: ["-CupmarkUITestLabelCamera"])
        XCTAssertTrue(app.buttons["bean-entry-save"].waitForExistence(timeout: 30), "the describe screen did not appear")
        let window = app.windows.firstMatch.frame
        let take = app.buttons["label-photo-take"]
        let origin = app.buttons["bean-entry-origin"]
        XCTAssertTrue(take.waitForExistence(timeout: 10), "the photo button is not on the screen")
        XCTAssertTrue(take.isHittable, "the photo button needs no scrolling and no opening")
        XCTAssertEqual(take.label, "Photograph the Label")
        XCTAssertTrue(origin.isHittable, "the origin needs no scrolling and no opening")
        XCTAssertLessThan(take.frame.maxY, origin.frame.minY, "the photo comes first")
        XCTAssertGreaterThanOrEqual(take.frame.height, 44 - 0.01, "the photo button is at least 44 points high")
        for header in ["form-picks-header", "form-label-photo-header"] {
            XCTAssertFalse(app.buttons[header].exists, "\(header): no section header")
        }
        for (identifier, control, name) in [("info-label-photo-footer", take, "Label Photo"), ("info-bean-entry-picks-footer", origin, "On the Bag")] {
            let icon = app.buttons[identifier]
            XCTAssertTrue(icon.isHittable, "\(identifier) is not on the screen")
            XCTAssertEqual(icon.label, "More about \(name)")
            XCTAssertGreaterThanOrEqual(icon.frame.height, 44 - 0.01, "\(identifier) is at least 44 points high")
            XCTAssertLessThanOrEqual(icon.frame.maxX, window.maxX, "\(identifier) is off the screen")
            XCTAssertTrue(icon.frame.minY < control.frame.maxY && icon.frame.maxY > control.frame.minY, "\(identifier) is not in the row of its control: \(icon.frame), \(control.frame)")
            XCTAssertGreaterThanOrEqual(icon.frame.minX, control.frame.maxX - 1, "\(identifier) covers its control: \(icon.frame), \(control.frame)")
            // The icon takes its own tap: it opens the explanation and nothing else.
            icon.tap()
            XCTAssertTrue(element("\(identifier)-text", in: app).waitForExistence(timeout: 10), "\(identifier) did not open its explanation")
            app.buttons["\(identifier)-close"].tap()
            XCTAssertTrue(element("\(identifier)-text", in: app).waitForNonExistence(timeout: 10), "\(identifier) did not close")
            XCTAssertTrue(app.buttons["bean-entry-save"].exists && origin.exists, "the tap on \(identifier) left the screen")
        }
        // The rest of the origin row still opens its list.
        origin.tap()
        XCTAssertTrue(app.navigationBars["Origin"].waitForExistence(timeout: 10), "the origin row did not open its list")
    }

    /// The confirm screen (a barcode Open Food Facts knows): the three groups have one-line headers, and the icons of
    /// each group, once it is open, are inside the window.
    @MainActor
    func testTheConfirmScreenHasOneLineHeaders() throws {
        let app = UITestKit.launch(screen: "lookup-result", extraArguments: ["-CupmarkUITestOpenFoodFactsHit"])
        XCTAssertTrue(app.buttons["lookup-confirm"].waitForExistence(timeout: 30), "the lookup did not show the confirm screen")
        for (group, name) in [("form-picks", "the picks"), ("form-dates", "the dates"), ("form-bag", "the bag")] {
            let header = app.buttons["\(group)-header"]
            assertOneLineHeader(header, named: name, in: app)
            XCTAssertTrue(UITestKit.expandFormSection(group, in: app), "\(name) did not open")
            assertOneLineHeader(header, named: name, in: app)
        }
        // Whatever icon is on screen is inside the window and names its section.
        let window = app.windows.firstMatch.frame
        let icons = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'info-'"))
        for index in 0..<icons.count {
            let icon = icons.element(boundBy: index)
            guard icon.exists, icon.isHittable else { continue }
            XCTAssertGreaterThanOrEqual(icon.frame.minX, window.minX, "\(icon.identifier) is off the screen")
            XCTAssertLessThanOrEqual(icon.frame.maxX, window.maxX, "\(icon.identifier) is off the screen")
            XCTAssertTrue(icon.label.hasPrefix("More about "), "the label of \(icon.identifier): \(icon.label)")
        }
    }

    /// The bag's own screen (edit): the groups have one-line headers; the icons of the bean card, the characteristics
    /// and the finished switch are inside the window.
    @MainActor
    func testTheBagScreenHasOneLineHeadersAndItsIconsInside() throws {
        let app = UITestKit.launch(screen: "shelf")
        XCTAssertTrue(UITestKit.expandBags(in: app), "the bag section did not open")
        let rows = app.buttons.matching(identifier: "shelf-entry-row")
        XCTAssertTrue(rows.firstMatch.waitForExistence(timeout: 30), "the shelf has no bag")
        XCTAssertTrue(UITestKit.scrollShelfRowIntoReach(rows.element(boundBy: 0), in: app), "a bag card did not come into view")
        rows.element(boundBy: 0).tap()
        XCTAssertTrue(element("shelf-entry-brews", in: app).waitForExistence(timeout: 10), "the bag screen did not open")
        for (group, name) in [("form-characteristics", "the characteristics"), ("form-averages", "the averages"), ("form-dates", "the dates"), ("form-bag", "the bag")] {
            assertOneLineHeader(app.buttons["\(group)-header"], named: name, in: app)
        }
        XCTAssertTrue(UITestKit.expandFormSection("form-characteristics", in: app), "the characteristics did not open")
        assertInfoIconsInside(app, below: app.buttons["form-characteristics-header"], expecting: ["info-shelf-entry-attributes-footer"])
        XCTAssertEqual(element("info-shelf-entry-attributes-footer", in: app).label, "More about Characteristics")
    }

    /// The paywall: its navigation title and the title of its intro card are one line, and an icon on it, if any, is
    /// inside the window.
    @MainActor
    func testThePaywallTitlesAreOneLine() throws {
        let app = UITestKit.launch(screen: "note-row-later", extraArguments: ["-CupmarkUITestEntitlement", "free"])
        let upgrade = app.buttons["note-upgrade"]
        XCTAssertTrue(upgrade.waitForExistence(timeout: 30), "the locked note entry did not appear")
        XCTAssertTrue(UITestKit.scrollUntilHittable(upgrade, in: app), "the locked note entry is not in reach")
        upgrade.tap()
        XCTAssertTrue(app.buttons["paywall-plan-annual"].waitForExistence(timeout: 10), "the paywall did not open")
        let title = app.navigationBars.staticTexts["Subscription"].firstMatch
        XCTAssertTrue(title.waitForExistence(timeout: 5), "the paywall's title is not there")
        XCTAssertLessThan(title.frame.height, 40, "the paywall's title is two lines: \(title.frame)")
        let intro = app.staticTexts["Explore what others rate"].firstMatch
        XCTAssertTrue(intro.waitForExistence(timeout: 5), "the intro title is not there")
        XCTAssertLessThan(intro.frame.height, 40, "the intro title is two lines: \(intro.frame)")
        XCTAssertLessThanOrEqual(intro.frame.maxX, app.windows.firstMatch.frame.maxX, "the intro title runs off the screen")
        let icons = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'info-'"))
        for index in 0..<icons.count {
            let icon = icons.element(boundBy: index)
            XCTAssertLessThanOrEqual(icon.frame.maxX, app.windows.firstMatch.frame.maxX, "\(icon.identifier) is off the screen")
        }
    }

    // MARK: - No icon alone in a row (M2-T116)

    /// The icons that sit beside their own control, in the control's row (owner decision 2026-12-03: "no icon alone in a
    /// row"; a header carries every other icon).
    private static let besideItsControl: Set<String> = [
        "info-settings-consent", "info-rating-use-last-footer",
        // The two header-less cards at the top of the describe screen (M2-T117).
        "info-label-photo-footer", "info-bean-entry-picks-footer",
    ]

    /// Checks every info icon on screen: it lies inside a header plate (`header-frame`), inside a collapsible group's
    /// header button, inside the reference card's heading (the card's top 60 points), or is one of those that sit
    /// beside their control. Returns the identifiers it checked.
    @MainActor
    private func assertVisibleIconsAreInHeaders(_ app: XCUIApplication) -> Set<String> {
        let window = app.windows.firstMatch.frame
        var frames: [CGRect] = []
        for plate in app.descendants(matching: .any).matching(identifier: "header-frame").allElementsBoundByIndex where plate.exists {
            frames.append(plate.frame)
        }
        for button in app.buttons.matching(NSPredicate(format: "identifier ENDSWITH '-header'")).allElementsBoundByIndex where button.exists {
            frames.append(button.frame)
        }
        for card in app.descendants(matching: .any).matching(identifier: "reference-card").allElementsBoundByIndex where card.exists {
            frames.append(CGRect(x: card.frame.minX, y: card.frame.minY, width: card.frame.width, height: min(60, card.frame.height)))
        }
        var checked: Set<String> = []
        let icons = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'info-' OR identifier == 'shelf-entry-locked-reason'"))
        for icon in icons.allElementsBoundByIndex where icon.exists && icon.frame.intersects(window) && !icon.identifier.hasSuffix("-close") {
            checked.insert(icon.identifier)
            if Self.besideItsControl.contains(icon.identifier) {
                continue
            }
            let inside = frames.contains { $0.insetBy(dx: -2, dy: -2).contains(icon.frame) }
            XCTAssertTrue(inside, "\(icon.identifier) lies in no header (alone in a row?): \(icon.frame), headers \(frames)")
        }
        return checked
    }

    /// Scrolls the screen from its top to its end and checks the icons at every step; returns every icon seen.
    @MainActor
    private func sweepIcons(_ app: XCUIApplication, steps: Int = 14) -> Set<String> {
        UITestKit.scrollToTop(app, until: app.navigationBars.firstMatch)
        var seen = assertVisibleIconsAreInHeaders(app)
        for _ in 0..<steps {
            if !UITestKit.swipeUpIfPossible(app) {
                break
            }
            seen.formUnion(assertVisibleIconsAreInHeaders(app))
        }
        return seen
    }

    /// Settings: the account card has a small header that carries the icon of account deletion, and the other icons
    /// are in their headers (or beside the consent switch).
    @MainActor
    func testNoInfoIconIsAloneInARowInSettings() throws {
        let app = openSettings()
        let seen = sweepIcons(app, steps: 20)
        XCTAssertTrue(seen.contains("info-account-deletion-settings-footer"), "the account card's icon was not reached: \(seen)")
        XCTAssertTrue(seen.contains("info-settings-consent"), "the consent icon was not reached: \(seen)")
        XCTAssertTrue(app.staticTexts["Account"].exists || app.staticTexts["Konto"].exists, "the account card has its header")
    }

    /// The bag's screen with its brews: the bean card, the repeat-brew card, the characteristics, the averages and
    /// the finished switch.
    @MainActor
    func testNoInfoIconIsAloneInARowOnTheBagScreen() throws {
        let app = UITestKit.launch(screen: "shelf")
        XCTAssertTrue(UITestKit.expandBags(in: app), "the bag section did not open")
        let rows = app.buttons.matching(identifier: "shelf-entry-row")
        XCTAssertTrue(rows.firstMatch.waitForExistence(timeout: 30), "the shelf has no bag")
        XCTAssertTrue(UITestKit.scrollShelfRowIntoReach(rows.element(boundBy: 0), in: app), "a bag card did not come into view")
        rows.element(boundBy: 0).tap()
        XCTAssertTrue(element("shelf-entry-brews", in: app).waitForExistence(timeout: 10), "the bag screen did not open")
        let seen = sweepIcons(app)
        for required in ["info-shelf-entry-attributes-footer", "info-coffee-averages-footer"] {
            XCTAssertTrue(seen.contains(required), "\(required) was not on the bag screen: \(seen)")
        }
    }

    /// The describe screen and the confirm screen.
    @MainActor
    func testNoInfoIconIsAloneInARowOnTheAddBagScreens() throws {
        let describeApp = UITestKit.launch(screen: "scanner-fallback", extraArguments: ["-CupmarkUITestBeanCreated"])
        let describe = describeApp.buttons["scanner-pick-list"]
        XCTAssertTrue(describe.waitForExistence(timeout: 30), "the scanner did not appear")
        describe.tap()
        XCTAssertTrue(describeApp.buttons["bean-entry-save"].waitForExistence(timeout: 30), "the describe screen did not appear")
        let describeSeen = sweepIcons(describeApp)
        XCTAssertTrue(describeSeen.contains("info-bean-entry-picks-footer"), "the picks icon was not reached: \(describeSeen)")
        XCTAssertFalse(describeApp.staticTexts["On the Bag (Optional)"].exists, "the header has no (optional)")
        describeApp.terminate()

        let confirmApp = UITestKit.launch(screen: "lookup-result", extraArguments: ["-CupmarkUITestOpenFoodFactsHit"])
        XCTAssertTrue(confirmApp.buttons["lookup-confirm"].waitForExistence(timeout: 30), "the lookup did not show the confirm screen")
        _ = sweepIcons(confirmApp)
    }

    /// The recipe screens: the reference recipes of a method and one recipe, the headers carry the icons.
    @MainActor
    func testNoInfoIconIsAloneInARowOnTheReferenceRecipeScreens() throws {
        let app = UITestKit.launch(screen: "recipes")
        XCTAssertTrue(element("recipe-row", in: app).waitForExistence(timeout: 30), "the recipe list did not appear")
        let list = sweepIcons(app)
        XCTAssertTrue(list.contains("info-starting-points-footer"), "the reference recipes' icon was not reached: \(list)")
        let group = element("starting-point-group", in: app)
        XCTAssertTrue(UITestKit.scrollToMiddle(group, in: app, band: 0.15...0.8), "a method of the reference recipes is not in reach")
        group.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
        let row = element("starting-point-row", in: app)
        XCTAssertTrue(row.waitForExistence(timeout: 10), "the method did not open")
        let methodSeen = assertVisibleIconsAreInHeaders(app)
        XCTAssertTrue(methodSeen.contains("info-starting-points-footer"), "the method screen's icon: \(methodSeen)")
        XCTAssertEqual(element("info-starting-points-footer", in: app).label, "More about Reference Recipes", "the section is named Reference Recipes")
        row.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
        XCTAssertTrue(element("starting-point-dose", in: app).waitForExistence(timeout: 10), "the recipe did not open")
        let recipeSeen = assertVisibleIconsAreInHeaders(app)
        XCTAssertTrue(recipeSeen.contains("info-starting-point-footer"), "the recipe screen's icon: \(recipeSeen)")
    }
}
