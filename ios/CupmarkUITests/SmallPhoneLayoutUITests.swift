import XCTest

/// The layout on the smallest supported phone (M2-T114; the bag screens and the paywall M2-T115, an iPhone SE class simulator, 375 points wide): Settings
/// has four headed groups (M14-T22), an info icon sits inside the header or the row of what it explains and never alone under
/// a card (M2-T116: in a header plate, or beside its own control, never alone in a row; right of a header's glyph, M2-T120), and the consent text is one summary sentence beside its switch with the full text behind the icon in the same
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
        XCTAssertTrue(UITestKit.element("settings-heading-your-data", in: app).waitForExistence(timeout: 30), "Settings did not appear")
        return app
    }

    /// Settings has exactly four headings (M14-T22, review N10; it was "no section headings", M2-T122): Your data,
    /// Privacy, Subscription and About, in this order from the top to the end of the screen, each once, and each a
    /// header trait for VoiceOver. No "Settings" row under the title. The nearby box is on in this launch, so all
    /// its rows are there.
    @MainActor
    func testSettingsHasExactlyTheFourHeadings() throws {
        let app = openSettings()
        XCTAssertTrue(app.navigationBars["Settings"].exists, "the title is in the navigation bar")
        let expected = [
            ("settings-heading-your-data", "Your data"), ("settings-heading-privacy", "Privacy"),
            ("settings-heading-subscription", "Subscription"), ("settings-heading-about", "About")
        ]
        var seen: [String: CGFloat] = [:]
        var reachedStatus = false
        for _ in 0..<25 {
            for (identifier, title) in expected {
                let heading = element(identifier, in: app)
                if heading.exists {
                    seen[identifier] = heading.frame.minY
                    XCTAssertTrue(heading.label == title || app.staticTexts[title].exists, "the heading \(title) reads \(heading.label)")
                }
            }
            reachedStatus = reachedStatus || (element("settings-subscription-state", in: app).exists && element("settings-subscription-state", in: app).label.hasPrefix("Subscription Status"))
            let barTitles = app.navigationBars.staticTexts.matching(identifier: "Settings").count
            XCTAssertEqual(app.staticTexts.matching(identifier: "Settings").count, barTitles, "a second \"Settings\" is below the title")
            guard UITestKit.swipeUpIfPossible(app) else { break }
        }
        XCTAssertEqual(Set(seen.keys), Set(expected.map(\.0)), "every one of the four headings was on the screen at some point: \(seen.keys.sorted())")
        XCTAssertTrue(reachedStatus, "the status row names the subscription")
        // Exactly four heading plates exist across the whole list (the lazy list builds those near the window, so go to
        // the top and count what is built there, then at the end).
        XCTAssertLessThanOrEqual(app.descendants(matching: .any).matching(identifier: "header-frame").count, 4, "more than four header plates")
    }

    /// Add Brew is the first pill; "Same again" and Brew Shot stand under it, equally high: side by side at the default
    /// size and at a large one, one under the other at an accessibility size; a long own name of the bag is cut or
    /// shrunk in its line. Every pill is at least 44 points high and inside the window.
    @MainActor
    func testTheBrewShotAndAddBrewPillsAreEquallyHigh() throws {
        let sizes = ["UICTContentSizeCategoryL", "UICTContentSizeCategoryXXXL", "UICTContentSizeCategoryAccessibilityL"]
        for language in ["en", "de"] {
            for size in sizes {
                let context = "\(language) \(size)"
                let app = XCUIApplication()
                app.launchArguments = [
                    UITestKit.screenArgument, "shelf", UITestKit.noAnimationsArgument,
                    "-CupmarkUITestRecentBrew", "-CupmarkUITestOwnBagName",
                    "-UIPreferredContentSizeCategoryName", size, "-AppleLanguages", "(\(language))",
                ]
                app.launch()
                let cupShot = app.buttons["home-cup-shot"]
                let addBrew = app.buttons["home-add-brew"]
                XCTAssertTrue(addBrew.waitForExistence(timeout: 30), "\(context): the shelf did not appear")
                XCTAssertTrue(cupShot.waitForExistence(timeout: 10), "\(context): a recent brew exists, the Brew Shot pill is missing")
                XCTAssertTrue(UITestKit.scrollUntilHittable(addBrew, in: app), "\(context): Add Brew did not come into view")
                let sameAgain = app.buttons["home-same-again"]
                XCTAssertTrue(sameAgain.exists, "\(context): Same again is missing")
                let window = app.windows.firstMatch.frame
                let main = addBrew.frame
                let first = sameAgain.frame
                let second = cupShot.frame
                XCTAssertEqual(first.height, second.height, accuracy: 0.5, "\(context): the second row's pills differ in height: \(first) and \(second)")
                XCTAssertEqual(first.width, second.width, accuracy: 0.5, "\(context): equal widths")
                for frame in [main, first, second] {
                    XCTAssertGreaterThanOrEqual(frame.height, 44 - 0.01, context)
                    XCTAssertGreaterThanOrEqual(frame.minX, window.minX, context)
                    XCTAssertLessThanOrEqual(frame.maxX, window.maxX, context)
                }
                XCTAssertGreaterThanOrEqual(first.minY, main.maxY, "\(context): Add Brew is first")
                if size == "UICTContentSizeCategoryAccessibilityL" {
                    XCTAssertGreaterThanOrEqual(second.minY, first.maxY, "\(context): one under the other")
                } else {
                    XCTAssertEqual(first.minY, second.minY, accuracy: 0.5, "\(context): side by side on one line")
                    XCTAssertLessThanOrEqual(first.maxX, second.minX, context)
                }
                let screenshot = XCTAttachment(screenshot: app.screenshot())
                screenshot.name = "pills \(context)"
                screenshot.lifetime = .keepAlways
                add(screenshot)
                app.terminate()
            }
        }
    }

    /// Each info icon of Settings is at the right end of the row it explains (M2-T122): beside the row's control, not
    /// over it and not in a row of its own; VoiceOver names the row; the icon takes its own tap.
    @MainActor
    func testTheInfoIconsOfSettingsAreAtTheRightEndOfTheirRows() throws {
        let app = openSettings()
        let window = app.windows.firstMatch.frame
        // In the order of the screen: the scrolling goes down only.
        let rows: [(icon: String, row: XCUIElement, name: String)] = [
            ("info-settings-nearby-footer", app.switches["settings-nearby-toggle"], "Show nearby places on Home"),
            ("info-settings-photo-backup-footer", app.switches["settings-photo-backup"], "Include Brew Shots in the device backup"),
            ("info-settings-consent", app.switches["settings-consent"], "Share Ratings Anonymously"),
            ("info-settings-notes-note", app.staticTexts["Private Notes"], "Private Notes"),
            ("info-account-deletion-settings-footer", element("settings-delete-account", in: app), "Delete Account"),
            ("info-settings-subscription-footer", app.buttons["settings-subscription-manage"], "Manage subscription"),
        ]
        for entry in rows {
            let icon = app.buttons[entry.icon]
            XCTAssertTrue(UITestKit.scrollToMiddle(icon, in: app, band: 0.15...0.85, attempts: 25), "the icon \(entry.icon) was not reached")
            XCTAssertEqual(icon.label, "More about \(entry.name)", "the label of \(entry.icon) names its row")
            let row = entry.row.firstMatch
            XCTAssertTrue(row.exists, "the row of \(entry.icon) is not on screen")
            XCTAssertTrue(icon.frame.minY < row.frame.maxY && icon.frame.maxY > row.frame.minY, "\(entry.icon) is not in its row: \(icon.frame), \(row.frame)")
            XCTAssertGreaterThanOrEqual(icon.frame.minX, row.frame.maxX - 1, "\(entry.icon) covers its row: \(icon.frame), \(row.frame)")
            XCTAssertGreaterThanOrEqual(icon.frame.maxX, window.maxX - 48, "\(entry.icon) is not at the right end: \(icon.frame)")
            XCTAssertLessThanOrEqual(icon.frame.maxX, window.maxX, "\(entry.icon) is off the screen")
            XCTAssertGreaterThanOrEqual(icon.frame.height, 44 - 0.01, "\(entry.icon) is at least 44 points high")
            // The tap opens the explanation and nothing else (no push, no system sheet, no switch).
            let value = row.value as? String
            icon.tap()
            XCTAssertTrue(element("\(entry.icon)-text", in: app).waitForExistence(timeout: 10), "\(entry.icon) did not open its explanation")
            app.buttons["\(entry.icon)-close"].tap()
            XCTAssertTrue(UITestKit.waitUntilClosed(element("\(entry.icon)-text", in: app), behind: icon), "\(entry.icon) did not close")
            XCTAssertTrue(app.navigationBars["Settings"].exists && row.exists, "the tap on \(entry.icon) left the screen")
            XCTAssertEqual(row.value as? String, value, "the tap on \(entry.icon) changed its row")
        }
    }

    /// The Delete Account row shares its list row with its icon (M2-T125): its label takes the whole width left of the
    /// icon, so a tap on the blank part beside the words opens the screen and not the explanation. (This launch has no
    /// deletion model, so the pushed screen is the "not configured" one: what counts is that Settings is left.)
    @MainActor
    func testATapOnTheBlankPartOfTheDeleteAccountRowOpensIt() throws {
        let app = openSettings()
        let icon = app.buttons["info-account-deletion-settings-footer"]
        XCTAssertTrue(UITestKit.scrollToMiddle(icon, in: app, band: 0.15...0.85, attempts: 25), "the icon was not reached")
        let row = element("settings-delete-account", in: app)
        let window = app.windows.firstMatch.frame
        XCTAssertGreaterThanOrEqual(row.frame.height, 44 - 0.01, "the row's target is at least 44 points high: \(row.frame)")
        XCTAssertGreaterThan(row.frame.width, window.width * 0.6, "the row's target spans the row: \(row.frame)")
        XCTAssertLessThanOrEqual(row.frame.maxX, icon.frame.minX + 1, "the row's target covers the icon: \(row.frame), \(icon.frame)")
        // Just left of the icon (and left of the link's chevron): no words there.
        app.coordinate(withNormalizedOffset: .zero)
            .withOffset(CGVector(dx: icon.frame.minX - 40, dy: icon.frame.midY))
            .tap()
        // The pushed screen's back button, named for Settings, is the positive sign that the row's screen opened.
        XCTAssertTrue(app.navigationBars.buttons["Settings"].waitForExistence(timeout: 10), "a tap on the blank part did not open Delete Account")
        XCTAssertFalse(row.exists, "the row is still on screen")
        XCTAssertFalse(element("info-account-deletion-settings-footer-text", in: app).exists, "the tap opened the explanation")
    }

    /// A plain info popover shows its whole text (M2-T162), in German at the largest text size that still gets a
    /// popover: either all of it is in sight at once, or it fills the screen's height and scrolls to its end.
    @MainActor
    func testTheInfoPopoversShowTheirWholeTextInGermanAtALargeTextSize() throws {
        let app = XCUIApplication()
        app.launchArguments = [
            UITestKit.screenArgument, "settings", UITestKit.noAnimationsArgument,
            "-CupmarkUITestNearby", "places",
            "-AppleLanguages", "(de)", "-AppleLocale", "de_DE",
            "-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryXXXL",
        ]
        app.launch()
        XCTAssertTrue(UITestKit.element("settings-heading-your-data", in: app).waitForExistence(timeout: 30), "Settings did not appear")
        // Every popover is measured, so one that fails does not hide the others.
        continueAfterFailure = true
        let window = app.windows.firstMatch.frame
        let icons = [
            "info-settings-nearby-footer", "info-settings-photo-backup-footer", "info-settings-consent",
            "info-settings-notes-note", "info-account-deletion-settings-footer", "info-settings-subscription-footer",
        ]
        for identifier in icons {
            let icon = app.buttons[identifier]
            XCTAssertTrue(UITestKit.scrollToMiddle(icon, in: app, band: 0.15...0.85, attempts: 25), "the icon \(identifier) was not reached")
            icon.tap()
            let text = element("\(identifier)-text", in: app)
            XCTAssertTrue(text.waitForExistence(timeout: 10), "\(identifier) did not open its explanation")
            let scroll = app.scrollViews.containing(.staticText, identifier: "\(identifier)-text").firstMatch
            XCTAssertTrue(scroll.exists, "\(identifier): the text is not in a scroll view")
            // The popover settles before it is measured.
            UITestKit.waitUntilSettled(text)
            let shot = XCTAttachment(screenshot: app.screenshot())
            shot.name = "popover-\(identifier)"
            shot.lifetime = .keepAlways
            add(shot)
            XCTAssertGreaterThanOrEqual(text.frame.minX, window.minX, "\(identifier): the text starts off the screen")
            XCTAssertLessThanOrEqual(text.frame.maxX, window.maxX, "\(identifier): the text is wider than the screen")
            XCTAssertGreaterThanOrEqual(text.frame.minX, scroll.frame.minX - 1, "\(identifier): cut on the left")
            XCTAssertLessThanOrEqual(text.frame.maxX, scroll.frame.maxX + 1, "\(identifier): cut on the right")
            if text.frame.height > scroll.frame.height + 1 {
                // Longer than the popover: it must have taken the room there is, and scroll to the end.
                XCTAssertGreaterThan(scroll.frame.height, window.height * 0.6, "\(identifier): the popover is smaller than it could be: \(scroll.frame) for \(text.frame)")
                // A drag by coordinates: the system reports no visible frame for a scroll view in a popover.
                for _ in 0..<8 where text.frame.maxY > scroll.frame.maxY + 1 {
                    let start = app.coordinate(withNormalizedOffset: .zero)
                        .withOffset(CGVector(dx: scroll.frame.midX, dy: scroll.frame.maxY - 30))
                    start.press(forDuration: 0.05, thenDragTo: start.withOffset(CGVector(dx: 0, dy: -scroll.frame.height * 0.7)))
                }
            }
            XCTAssertLessThanOrEqual(text.frame.maxY, scroll.frame.maxY + 1, "\(identifier): the end of the text is out of sight: \(text.frame) in \(scroll.frame)")
            XCTAssertLessThanOrEqual(scroll.frame.maxY, window.maxY, "\(identifier): the popover reaches off the screen")
            app.buttons["\(identifier)-close"].tap()
            XCTAssertTrue(UITestKit.waitUntilClosed(text, behind: icon), "\(identifier) did not close")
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

    /// The top of the describe screen (M2-T117, M2-T125): the label photo, then the description, neither with a
    /// header. The photo card's icon sits beside its control, in the control's row; the origin row has none, so its
    /// value and chevron end where those of the rows below end. The simulator has no camera, so a launch argument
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

        XCTAssertFalse(app.buttons["info-bean-entry-picks-footer"].exists, "the origin row has no info icon")
        let species = app.buttons["bean-entry-species"]
        XCTAssertTrue(species.exists, "the species row is on the screen")
        XCTAssertEqual(origin.frame.maxX, species.frame.maxX, accuracy: 1, "the origin row ends where the rows below end")
        XCTAssertEqual(origin.frame.minX, species.frame.minX, accuracy: 1, "the origin row starts where the rows below start")

        let identifier = "info-label-photo-footer"
        let icon = app.buttons[identifier]
        XCTAssertTrue(icon.isHittable, "\(identifier) is not on the screen")
        XCTAssertEqual(icon.label, "More about Photographing the Label")
        XCTAssertGreaterThanOrEqual(icon.frame.height, 44 - 0.01, "\(identifier) is at least 44 points high")
        XCTAssertLessThanOrEqual(icon.frame.maxX, window.maxX, "\(identifier) is off the screen")
        XCTAssertTrue(icon.frame.minY < take.frame.maxY && icon.frame.maxY > take.frame.minY, "\(identifier) is not in the row of its control: \(icon.frame), \(take.frame)")
        XCTAssertGreaterThanOrEqual(icon.frame.minX, take.frame.maxX - 1, "\(identifier) covers its control: \(icon.frame), \(take.frame)")
        // The icon takes its own tap: it opens the explanation and nothing else.
        icon.tap()
        XCTAssertTrue(element("\(identifier)-text", in: app).waitForExistence(timeout: 10), "\(identifier) did not open its explanation")
        app.buttons["\(identifier)-close"].tap()
        XCTAssertTrue(UITestKit.waitUntilClosed(element("\(identifier)-text", in: app), behind: icon), "\(identifier) did not close")
        XCTAssertTrue(app.buttons["bean-entry-save"].exists && origin.exists, "the tap on \(identifier) left the screen")

        // The whole origin row opens its list.
        origin.tap()
        XCTAssertTrue(app.navigationBars["Origin"].waitForExistence(timeout: 10), "the origin row did not open its list")
    }

    /// With a photo attached the first card is small (M2-T125): a preview of at most 96 points, compact retake and
    /// remove buttons of at least 44 points beside it, and the icon at the right end; in English and German.
    @MainActor
    func testTheAttachedLabelPhotoCardIsSmall() throws {
        for (language, retakeLabel, removeLabel) in [("en", "Retake Photo", "Remove Photo"), ("de", "Foto neu aufnehmen", "Foto entfernen")] {
            let app = XCUIApplication()
            app.launchArguments = [
                UITestKit.screenArgument, "bean-entry", "-CupmarkUITestLabelCamera", "-CupmarkUITestLabelPhoto",
                UITestKit.noAnimationsArgument, "-AppleLanguages", "(\(language))",
            ]
            app.launch()
            let window = app.windows.firstMatch.frame
            let preview = app.images["label-photo-preview"]
            XCTAssertTrue(preview.waitForExistence(timeout: 30), "\(language): the attached photo did not appear")
            XCTAssertLessThanOrEqual(preview.frame.height, 96 + 0.5, "\(language): the preview is large: \(preview.frame)")
            XCTAssertLessThanOrEqual(preview.frame.width, 96 + 0.5, "\(language): the preview is wide: \(preview.frame)")
            let retake = app.buttons["label-photo-retake"]
            let remove = app.buttons["label-photo-remove"]
            let icon = app.buttons["info-label-photo-footer"]
            XCTAssertEqual(retake.label, retakeLabel)
            XCTAssertEqual(remove.label, removeLabel)
            for button in [retake, remove] {
                XCTAssertTrue(button.isHittable, "\(language): \(button.identifier) is not hittable")
                XCTAssertGreaterThanOrEqual(button.frame.height, 44 - 0.01, "\(language): \(button.identifier) is under 44 points: \(button.frame)")
                XCTAssertGreaterThanOrEqual(button.frame.width, 44 - 0.01, "\(language): \(button.identifier) is under 44 points: \(button.frame)")
                XCTAssertGreaterThanOrEqual(button.frame.minX, preview.frame.maxX - 1, "\(language): \(button.identifier) is not beside the preview")
                XCTAssertLessThanOrEqual(button.frame.maxX, icon.frame.minX + 1, "\(language): \(button.identifier) runs under the icon")
            }
            XCTAssertLessThanOrEqual(retake.frame.maxY, remove.frame.minY + 1, "\(language): the buttons overlap")
            XCTAssertLessThanOrEqual(icon.frame.maxX, window.maxX, "\(language): the icon is off the screen")
            let top = min(preview.frame.minY, retake.frame.minY)
            let bottom = max(preview.frame.maxY, remove.frame.maxY)
            XCTAssertLessThanOrEqual(bottom - top, 140, "\(language): the card's content is tall: \(bottom - top)")
            let screenshot = XCTAttachment(screenshot: app.screenshot())
            screenshot.name = "label-photo-attached-\(language)"
            screenshot.lifetime = .keepAlways
            add(screenshot)
            // Remove takes its own tap (not the retake button's, which would open the camera).
            remove.tap()
            XCTAssertTrue(app.buttons["label-photo-take"].waitForExistence(timeout: 10), "\(language): Remove did not take the photo away")
            XCTAssertFalse(preview.exists, "\(language): the preview is still there")
            app.terminate()
        }
    }

    /// The reference on the describe screen (M2-T125): no section header and nothing to open, the card and its ranges
    /// are there; the card's own icon is in its heading line; the roast swatches are not drawn a second time.
    @MainActor
    func testTheDescribeScreenShowsTheReferenceDirectly() throws {
        let app = UITestKit.launch(screen: "bean-entry")
        XCTAssertTrue(app.buttons["bean-entry-save"].waitForExistence(timeout: 30), "the describe screen did not appear")
        let card = element("reference-card", in: app)
        XCTAssertTrue(UITestKit.scrollToMiddle(card, in: app), "the reference card is there without a tap")
        XCTAssertTrue(card.label.contains("Reference"), "the card names itself: \(card.label)")
        XCTAssertFalse(app.buttons["form-reference-header"].exists, "the reference has no collapsing header")
        XCTAssertEqual(app.descendants(matching: .any).matching(identifier: "header-frame").count, 0, "the reference has no header plate")
        XCTAssertTrue(app.buttons["info-reference-note"].exists, "the card keeps its explanation")
        XCTAssertFalse(element("reference-roast-scale", in: app).exists, "no second roast scale")
        XCTAssertTrue(UITestKit.scrollToMiddle(element("reference-band-aroma", in: app), in: app), "the ranges follow")
    }

    /// The confirm screen (a barcode Open Food Facts knows): the headers have one-line headers, and the icons of
    /// each group, once it is open, are inside the window.
    @MainActor
    func testTheConfirmScreenHasOneLineHeaders() throws {
        let app = UITestKit.launch(screen: "lookup-result", extraArguments: ["-CupmarkUITestOpenFoodFactsHit"])
        XCTAssertTrue(app.buttons["lookup-confirm"].waitForExistence(timeout: 30), "the lookup did not show the confirm screen")
        XCTAssertFalse(app.buttons["form-picks-header"].exists, "Details does not collapse (M2-T121)")
        XCTAssertTrue(element("lookup-product-name", in: app).isHittable, "the name is on the first screen")
        for (group, name) in [("form-dates", "the dates"), ("form-bag", "the bag")] {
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
        XCTAssertTrue(element("shelf-entry-brew", in: app).waitForExistence(timeout: 10), "the bag screen did not open")
        let groups = [
            ("form-information", "the information"), ("form-characteristics", "the characteristics"), ("form-repeat", "the repeats"),
            ("form-averages", "the averages"), ("form-photos", "the photos"), ("form-details", "the details"),
        ]
        for (group, name) in groups {
            assertOneLineHeader(app.buttons["\(group)-header"], named: name, in: app)
        }
        // Back up to the characteristics, which are open.
        UITestKit.scrollToTop(app, until: app.buttons["shelf-entry-brew"])
        XCTAssertTrue(UITestKit.expandFormSection("form-characteristics", in: app), "the characteristics are open")
        assertInfoIconsInside(app, below: app.buttons["form-characteristics-header"], expecting: ["info-shelf-entry-attributes-footer"])
        XCTAssertEqual(element("info-shelf-entry-attributes-footer", in: app).label, "More about Characteristics")
    }

    /// The bag screen's action row (M2-T118) in English and German: every button in one row inside the window, at
    /// least 44 points each way, with the lock reason's icon at the row's end on the bag with brews; the name is on
    /// the first screen and the information follows.
    @MainActor
    func testTheBagScreensActionRowFitsTheSmallPhone() throws {
        for language in ["en", "de"] {
            let app = XCUIApplication()
            app.launchArguments = [UITestKit.screenArgument, "shelf", UITestKit.noAnimationsArgument, "-AppleLanguages", "(\(language))"]
            app.launch()
            XCTAssertTrue(language == "en" ? UITestKit.expandBags(in: app) : openGermanBags(app), "\(language): the bag section did not open")
            let rows = app.buttons.matching(identifier: "shelf-entry-row")
            XCTAssertTrue(rows.firstMatch.waitForExistence(timeout: 30), "\(language): the shelf has no bag")
            XCTAssertTrue(UITestKit.scrollShelfRowIntoReach(rows.element(boundBy: 0), in: app), "\(language): a bag card did not come into view")
            rows.element(boundBy: 0).tap()
            let brew = app.buttons["shelf-entry-brew"]
            XCTAssertTrue(brew.waitForExistence(timeout: 10), "\(language): the bag screen did not open")
            let window = app.windows.firstMatch.frame
            var identifiers = ["shelf-entry-brew", "shelf-entry-finished", "shelf-entry-delete"]
            if app.buttons["shelf-entry-repeat-last"].exists {
                identifiers.insert("shelf-entry-repeat-last", at: 1)
            }
            var right = window.minX
            for identifier in identifiers {
                let button = element(identifier, in: app)
                XCTAssertEqual(button.frame.midY, brew.frame.midY, accuracy: 1, "\(language): \(identifier) is not in the one row")
                XCTAssertGreaterThanOrEqual(button.frame.minX, right - 1, "\(language): \(identifier) overlaps")
                XCTAssertGreaterThanOrEqual(button.frame.width, 44 - 0.01, "\(language): \(identifier) is under 44 points: \(button.frame)")
                XCTAssertGreaterThanOrEqual(button.frame.height, 44 - 0.01, "\(language): \(identifier) is under 44 points: \(button.frame)")
                right = button.frame.maxX
            }
            XCTAssertLessThanOrEqual(right, window.maxX, "\(language): the row runs off the screen")
            XCTAssertFalse(element("shelf-entry-locked-reason", in: app).exists, "\(language): the icon at the row's end is gone")
            XCTAssertTrue(element("shelf-entry-bean", in: app).isHittable, "\(language): the name is on the first screen")
            // The criteria diagram of a rated bag follows the action row (M2-T198); "Information" comes after it.
            let radar = element("criteria-radar", in: app)
            XCTAssertTrue(radar.waitForExistence(timeout: 10), "\(language): the diagram follows the action row")
            XCTAssertLessThan(radar.frame.minY, window.maxY, "\(language): the diagram starts on the first screen")
            XCTAssertGreaterThanOrEqual(radar.frame.minX, window.minX - 0.5, "\(language): the diagram runs off the left edge")
            XCTAssertLessThanOrEqual(radar.frame.maxX, window.maxX + 0.5, "\(language): the diagram runs off the right edge")
            // The width `BagPolishTests` assumes for the captions' one size (M2-T130): the row is no narrower.
            if window.width <= 375 {
                let rowWidth = right - brew.frame.minX
                XCTAssertGreaterThanOrEqual(rowWidth, 327 - 1, "\(language): the action row is \(rowWidth) points")
            }
            // A greyed-out removal says why on a tap (M2-T147), inside the window.
            let remove = app.buttons["shelf-entry-delete"]
            // Read now: once "Wrong coffee?" is scrolled to, the list no longer builds the action row. Not with
            // `UITestKit.isOff`, which knows the English value only: the first bag of the fixture has brews, so the
            // removal carries its reason as its value in both languages, and the alert below always runs.
            let hasBrews = (remove.value as? String ?? "").isEmpty == false
            XCTAssertTrue(hasBrews, "\(language): the first bag of the fixture has brews")
            if (remove.value as? String ?? "").isEmpty == false {
                remove.tap()
                let reason = element("shelf-entry-delete-reason-text", in: app)
                XCTAssertTrue(reason.waitForExistence(timeout: 10), "\(language): the reason did not show")
                XCTAssertGreaterThanOrEqual(reason.frame.minX, window.minX, "\(language): the reason is off the screen")
                XCTAssertLessThanOrEqual(reason.frame.maxX, window.maxX, "\(language): the reason runs off the screen")
                // The whole reason is on screen, without scrolling: it ends inside its own scroll view.
                let frame = app.scrollViews.containing(.staticText, identifier: "shelf-entry-delete-reason-text").allElementsBoundByIndex.last?.frame ?? .zero
                XCTAssertLessThanOrEqual(reason.frame.maxY, frame.maxY + 1, "\(language): the end of the reason is cut off: \(reason.frame) in \(frame)")
                let shot = XCTAttachment(screenshot: app.screenshot())
                shot.name = "bag-screen-off-reason-small-\(language)"
                shot.lifetime = .keepAlways
                add(shot)
                app.buttons["shelf-entry-delete-reason-close"].tap()
                XCTAssertTrue(UITestKit.waitUntilClosed(reason, behind: remove), "\(language): the reason did not close")
            }
            XCTAssertFalse(app.buttons["shelf-entry-change-bean"].exists, "\(language): there is no Wrong coffee? control (M2-T189)")
            XCTAssertFalse(element("shelf-entry-info-bean", in: app).exists, "\(language): no row repeats the coffee's name")
            let screenshot = XCTAttachment(screenshot: app.screenshot())
            screenshot.name = "bag-screen-small-\(language)"
            screenshot.lifetime = .keepAlways
            add(screenshot)
            app.terminate()
        }
    }

    /// The package photo (M2-T129) on the small phone, in English and German: the bag with its own photo shows it left
    /// of the name, inside the window; the name keeps room beside it; the action row and the start of what follows it (the
    /// criteria diagram of a rated bag since M2-T198, else "Information") are still on the first screen.
    @MainActor
    func testTheBagGraphicFitsTheSmallPhone() throws {
        for language in ["en", "de"] {
            let app = XCUIApplication()
            app.launchArguments = [
                UITestKit.screenArgument, "shelf", UITestKit.noAnimationsArgument, "-CupmarkUITestLabelPhoto",
                "-AppleLanguages", "(\(language))",
            ]
            app.launch()
            XCTAssertTrue(language == "en" ? UITestKit.expandBags(in: app) : openGermanBags(app), "\(language): the bag section did not open")
            let rows = app.buttons.matching(identifier: "shelf-entry-row")
            XCTAssertTrue(rows.firstMatch.waitForExistence(timeout: 30), "\(language): the shelf has no bag")
            // The fixture's first bag is the one with its own photo (and brews).
            var opened = false
            for index in 0..<rows.count {
                XCTAssertTrue(UITestKit.scrollShelfRowIntoReach(rows.element(boundBy: index), in: app), "\(language): bag \(index) is in reach")
                rows.element(boundBy: index).tap()
                XCTAssertTrue(app.buttons["shelf-entry-brew"].waitForExistence(timeout: 10), "\(language): the bag screen did not open")
                if element("shelf-entry-bag-graphic", in: app).waitForExistence(timeout: 3) {
                    opened = true
                    break
                }
                app.navigationBars.buttons.firstMatch.tap()
                XCTAssertTrue(rows.firstMatch.waitForExistence(timeout: 10))
            }
            XCTAssertTrue(opened, "\(language): no bag shows its graphic")
            let window = app.windows.firstMatch.frame
            let photo = element("shelf-entry-bag-graphic", in: app)
            let name = element("shelf-entry-bean", in: app)
            XCTAssertGreaterThanOrEqual(photo.frame.minX, window.minX, "\(language): the photo is off the screen")
            XCTAssertLessThanOrEqual(photo.frame.maxX, name.frame.minX + 1, "\(language): the photo covers the name")
            XCTAssertLessThanOrEqual(name.frame.maxX, window.maxX, "\(language): the name runs off the screen")
            // The name's column (from the name's start to the window's end) keeps more than half the width.
            XCTAssertGreaterThanOrEqual(window.maxX - name.frame.minX, window.width * 0.5, "\(language): the name is squeezed: \(name.frame)")
            XCTAssertLessThanOrEqual(photo.frame.width, window.width / 3, "\(language): the photo takes too much of the row")
            XCTAssertTrue(name.isHittable, "\(language): the name is on the first screen")
            for identifier in ["shelf-entry-brew", "shelf-entry-finished", "shelf-entry-delete"] {
                let button = element(identifier, in: app)
                XCTAssertTrue(button.isHittable, "\(language): \(identifier) is on the first screen")
                XCTAssertGreaterThanOrEqual(button.frame.minY, photo.frame.maxY - 1, "\(language): \(identifier) overlaps the photo")
            }
            // What follows the action row starts on the first screen: the criteria diagram of a rated bag (M2-T198),
            // else "Information".
            let radar = element("criteria-radar", in: app)
            let next = radar.exists ? radar : app.buttons["form-information-header"]
            XCTAssertTrue(next.exists, "\(language): nothing follows the action row")
            XCTAssertLessThan(next.frame.minY, window.maxY, "\(language): what follows the action row starts on the first screen")
            let screenshot = XCTAttachment(screenshot: app.screenshot())
            screenshot.name = "bag-screen-bag-graphic-small-\(language)"
            screenshot.lifetime = .keepAlways
            add(screenshot)
            app.terminate()
        }
    }

    /// "Set as primary" (M2-T178) in the top box of the second bag, in English and German, at the default and at an
    /// accessibility text size: the button is inside the window, at least 44 points high, and under the name (it wraps
    /// below it, never cut).
    @MainActor
    func testTheSetAsPrimaryButtonFitsTheTopBoxAtLargeTextSizes() throws {
        for (language, size) in [("en", "UICTContentSizeCategoryL"), ("de", "UICTContentSizeCategoryAccessibilityXL")] {
            let app = XCUIApplication()
            app.launchArguments = [
                UITestKit.screenArgument, "shelf", UITestKit.noAnimationsArgument,
                "-AppleLanguages", "(\(language))", "-UIPreferredContentSizeCategoryName", size,
            ]
            app.launch()
            let tiles = app.buttons.matching(identifier: "home-bag-tile")
            XCTAssertTrue(tiles.firstMatch.waitForExistence(timeout: 30), "\(language): the shelf has no bag")
            let ordered = tiles.allElementsBoundByIndex.sorted { $0.frame.minX < $1.frame.minX }
            XCTAssertEqual(ordered.count, 2, "\(language): the fixture has two bags")
            XCTAssertTrue(UITestKit.scrollUntilHittable(ordered[1], in: app), "\(language): the second bag is not in reach")
            XCTAssertTrue(UITestKit.openBag(fromTile: ordered[1], in: app), "\(language): one tap on the tile did not open the bag")
            let button = app.buttons["shelf-entry-make-primary"]
            XCTAssertTrue(button.waitForExistence(timeout: 15), "\(language): the second bag has no Set as primary")
            let window = app.windows.firstMatch.frame
            let name = element("shelf-entry-bean", in: app)
            XCTAssertGreaterThanOrEqual(button.frame.height, 44 - 0.01, "\(language): the button is under 44 points")
            XCTAssertGreaterThanOrEqual(button.frame.minX, window.minX, "\(language): it starts off the screen")
            XCTAssertLessThanOrEqual(button.frame.maxX, window.maxX, "\(language): it runs off the screen")
            XCTAssertGreaterThanOrEqual(button.frame.minY, name.frame.maxY - 1, "\(language): it is under the name, not over it")
            app.terminate()
        }
    }

    /// The row "All bags" is tapped by its identifier, so the language does not matter (M14-T20).
    @MainActor
    private func openGermanBags(_ app: XCUIApplication) -> Bool {
        let link = app.buttons["shelf-all-bags"]
        _ = app.buttons["shelf-scan"].waitForExistence(timeout: 30)
        guard UITestKit.scrollUntilHittable(link, in: app, attempts: 25) else {
            return false
        }
        link.tap()
        return app.buttons["shelf-entry-row"].firstMatch.waitForExistence(timeout: 10)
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
        "info-rating-use-last-footer",
        // The header-less photo card at the top of the describe screen (M2-T117).
        "info-label-photo-footer",
        // The bag screen (M2-T118): the "Status" row carries its own icon.
        "info-shelf-entry-finished-footer",
        // The bag screen's diagram card (M2-T198): the icon sits in the corner of the diagram it explains.
        "info-criteria-diagram",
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
            // The element's frame is only as wide as its widest line, which can end a few points before the card does;
            // the heading line reaches as far right of the window's centre as it starts left of it.
            let width = max(card.frame.width, window.maxX - 2 * (card.frame.minX - window.minX))
            frames.append(CGRect(x: card.frame.minX, y: card.frame.minY, width: width, height: min(60, card.frame.height)))
        }
        var checked: Set<String> = []
        let icons = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'info-' OR identifier ENDSWITH 'locked-reason'"))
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

    /// The bag's screen with its brews: the information card, the repeat-brew card, the characteristics, the averages and
    /// the finished switch.
    @MainActor
    func testNoInfoIconIsAloneInARowOnTheBagScreen() throws {
        let app = UITestKit.launch(screen: "shelf")
        XCTAssertTrue(UITestKit.expandBags(in: app), "the bag section did not open")
        let rows = app.buttons.matching(identifier: "shelf-entry-row")
        XCTAssertTrue(rows.firstMatch.waitForExistence(timeout: 30), "the shelf has no bag")
        XCTAssertTrue(UITestKit.scrollShelfRowIntoReach(rows.element(boundBy: 0), in: app), "a bag card did not come into view")
        rows.element(boundBy: 0).tap()
        XCTAssertTrue(element("shelf-entry-brew", in: app).waitForExistence(timeout: 10), "the bag screen did not open")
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
        XCTAssertTrue(describeSeen.contains("info-reference-note"), "the reference's icon was not reached: \(describeSeen)")
        XCTAssertFalse(describeSeen.contains("info-bean-entry-picks-footer"), "the picks icon is gone: \(describeSeen)")
        XCTAssertFalse(describeApp.staticTexts["On the Bag (Optional)"].exists, "the header has no (optional)")
        describeApp.terminate()

        let confirmApp = UITestKit.launch(screen: "lookup-result", extraArguments: ["-CupmarkUITestOpenFoodFactsHit"])
        XCTAssertTrue(confirmApp.buttons["lookup-confirm"].waitForExistence(timeout: 30), "the lookup did not show the confirm screen")
        _ = sweepIcons(confirmApp)
    }

    /// A header with a bean glyph puts its icon to the glyph's RIGHT (M2-T120): the icon ends the plate (16 points of
    /// padding), with no room after it for the glyph (40 points and more).
    @MainActor
    private func assertIconIsRightOfTheGlyph(_ identifier: String, in app: XCUIApplication) {
        let icon = app.buttons[identifier]
        let plates = app.descendants(matching: .any).matching(identifier: "header-frame").allElementsBoundByIndex
        guard let plate = plates.first(where: { $0.exists && $0.frame.insetBy(dx: -2, dy: -2).contains(icon.frame) }) else {
            XCTFail("\(identifier) is in no header plate")
            return
        }
        XCTAssertLessThanOrEqual(plate.frame.maxX - icon.frame.maxX, 20, "\(identifier) is not at the end of its header, right of the glyph: \(icon.frame) in \(plate.frame)")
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
        assertIconIsRightOfTheGlyph("info-starting-points-footer", in: app)
        XCTAssertEqual(element("info-starting-points-footer", in: app).label, "More about Reference Recipes", "the section is named Reference Recipes")
        row.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
        XCTAssertTrue(element("starting-point-dose", in: app).waitForExistence(timeout: 10), "the recipe did not open")
        let recipeSeen = assertVisibleIconsAreInHeaders(app)
        XCTAssertTrue(recipeSeen.contains("info-starting-point-footer"), "the recipe screen's icon: \(recipeSeen)")
    }

    /// The brew form (M2-T119) in English and German: no section header; the rows in the order of a brew; each
    /// explanation icon inside the window, beside its row, and opening only its explanation.
    @MainActor
    func testTheBrewFormHasNoHeadersAndFollowsTheBrew() throws {
        for (language, timerName, recipeName) in [("en", "Brew time", "Also Save as a Recipe"), ("de", "Brühzeit", "Auch als Rezept speichern")] {
            let app = XCUIApplication()
            app.launchArguments = [UITestKit.screenArgument, "brew-form", UITestKit.noAnimationsArgument, "-AppleLanguages", "(\(language))"]
            app.launch()
            XCTAssertTrue(element("brew-method", in: app).waitForExistence(timeout: 30), "\(language): the brew form did not appear")
            let window = app.windows.firstMatch.frame
            let shot = XCTAttachment(screenshot: app.screenshot())
            shot.name = "brew-form-top-\(language)"
            shot.lifetime = .keepAlways
            add(shot)
            func assertNoHeader() {
                XCTAssertEqual(app.descendants(matching: .any).matching(identifier: "header-frame").count, 0, "\(language): a header plate is on the brew form")
            }
            // Top to bottom: each row is reached, and where the one before it is still on screen it is above.
            let order = [
                "brew-bean", "brew-method", "brew-dose", "brew-water", "brew-ratio", "brew-grinder", "brew-grind",
                "brew-temperature-choice", "brew-water-type", "brew-timer-readout", "brew-timer-start", "brew-milk",
                "brew-keep-recipe", "brew-save-pill",
            ]
            var before: String?
            for identifier in order {
                let row = element(identifier, in: app)
                // A number row is reached when its plus button can be tapped: the system reports a stepper whose label
                // is on two lines as not hittable, although its buttons and its value take taps.
                let isNumberRow = ["brew-dose", "brew-water", "brew-grind"].contains(identifier)
                let target = isNumberRow ? app.buttons["\(identifier)-Increment"] : row
                XCTAssertTrue(UITestKit.scrollToMiddle(target, in: app, band: 0.15...0.8, attempts: 25) || row.exists, "\(language): \(identifier) was not reached")
                if isNumberRow {
                    XCTAssertTrue(target.isHittable, "\(language): the buttons of \(identifier) cannot be tapped")
                }
                assertNoHeader()
                if let before, element(before, in: app).exists {
                    XCTAssertLessThan(element(before, in: app).frame.minY, row.frame.minY, "\(language): \(before) comes before \(identifier)")
                }
                XCTAssertLessThanOrEqual(row.frame.maxX, window.maxX, "\(language): \(identifier) runs off the screen")
                before = identifier
            }
            UITestKit.scrollToTop(app, until: element("brew-method", in: app))
            for (identifier, rowIdentifier, name) in [("info-brew-timer-footer", "brew-timer-readout", timerName), ("info-recipe-footer", "brew-keep-recipe", recipeName)] {
                let icon = app.buttons[identifier]
                XCTAssertTrue(UITestKit.scrollToMiddle(icon, in: app, band: 0.15...0.8, attempts: 25), "\(language): \(identifier) was not reached")
                let row = element(rowIdentifier, in: app)
                XCTAssertTrue(icon.frame.minY < row.frame.maxY && icon.frame.maxY > row.frame.minY, "\(language): \(identifier) is not in its row: \(icon.frame), \(row.frame)")
                XCTAssertGreaterThanOrEqual(icon.frame.minX, row.frame.maxX - 1, "\(language): \(identifier) covers its row")
                XCTAssertGreaterThanOrEqual(icon.frame.height, 44 - 0.01)
                XCTAssertLessThanOrEqual(icon.frame.maxX, window.maxX)
                XCTAssertTrue(icon.label.hasSuffix(name), "\(language): \(identifier) names its row: \(icon.label)")
                let value = row.value as? String
                icon.tap()
                XCTAssertTrue(element("\(identifier)-text", in: app).waitForExistence(timeout: 10), "\(language): \(identifier) did not open")
                app.buttons["\(identifier)-close"].tap()
                XCTAssertTrue(UITestKit.waitUntilClosed(element("\(identifier)-text", in: app), behind: icon))
                XCTAssertEqual(row.value as? String, value, "\(language): the tap on \(identifier) changed its row")
                XCTAssertFalse(app.buttons["brew-timer-stop"].exists, "\(language): the tap on \(identifier) started the timer")
                let after = XCTAttachment(screenshot: app.screenshot())
                after.name = "brew-form-\(identifier)-\(language)"
                after.lifetime = .keepAlways
                add(after)
            }
            app.terminate()
        }
    }

    /// The screens that took the bag screen's type hierarchy (M2-T155), one test per language: every header plate on
    /// them is one line and inside the window. The screenshots are kept for a look.
    @MainActor
    private func assertSmallerSectionTitlesFit(language: String) {
        for (screen, ready) in [("rating", "rating-score-overall"), ("recipes", "recipe-row"), ("bean-entry", "bean-entry-save")] {
            let app = XCUIApplication()
            app.launchArguments = [UITestKit.screenArgument, screen, UITestKit.noAnimationsArgument, "-AppleLanguages", "(\(language))"]
            if screen == "rating" {
                app.launchArguments.append(UITestKit.ratingRowsOpenArgument)
            }
            app.launch()
            XCTAssertTrue(element(ready, in: app).waitForExistence(timeout: 30), "\(language): \(screen) did not appear")
            let window = app.windows.firstMatch.frame
            let plates = app.descendants(matching: .any).matching(identifier: "header-frame")
            var sweeps = 0
            repeat {
                for plate in plates.allElementsBoundByIndex where plate.exists && window.contains(plate.frame) {
                    XCTAssertLessThanOrEqual(plate.frame.height, 84, "\(language): a header of \(screen) is two lines: \(plate.frame)")
                }
                if sweeps < 2 {
                    let shot = XCTAttachment(screenshot: app.screenshot())
                    shot.name = "type-hierarchy-\(screen)-\(language)-\(sweeps)"
                    shot.lifetime = .keepAlways
                    add(shot)
                }
                sweeps += 1
            } while sweeps < 4 && UITestKit.swipeUpIfPossible(app)
            app.terminate()
        }
    }

    @MainActor
    func testTheSmallerSectionTitlesFitTheSmallPhoneInEnglish() throws {
        assertSmallerSectionTitlesFit(language: "en")
    }

    @MainActor
    func testTheSmallerSectionTitlesFitTheSmallPhoneInGerman() throws {
        assertSmallerSectionTitlesFit(language: "de")
    }

    /// The title screen's top row and what a tap on a bag tile opens (M14-T6: the bag screen, with "Set as primary" in
    /// its top box; until then a small menu, M2-T123): the name at the left and the gear at the right do not overlap,
    /// the shelf starts below them, and "Set as primary" is inside the window and at least 44 points high, at the
    /// standard and the largest text size. The screenshots are kept for a look.
    @MainActor
    func testTheTitleRowFitsAndATileOpensTheBagWithSetAsPrimaryInReach() throws {
        for size in ["UICTContentSizeCategoryL", "UICTContentSizeCategoryAccessibilityXXXL"] {
            let app = UITestKit.launch(screen: "shelf", extraArguments: ["-UIPreferredContentSizeCategoryName", size])
            let scan = app.buttons["shelf-scan"]
            XCTAssertTrue(scan.waitForExistence(timeout: 30), "the shelf did not appear")
            let window = app.windows.firstMatch.frame
            let name = element("shelf-title", in: app)
            let gear = app.buttons["shelf-settings"]
            XCTAssertTrue(name.exists && gear.exists)
            XCTAssertGreaterThanOrEqual(name.frame.minX, window.minX)
            XCTAssertLessThanOrEqual(name.frame.maxX, gear.frame.minX, "the name runs into the gear: \(name.frame), \(gear.frame)")
            XCTAssertLessThanOrEqual(gear.frame.maxX, window.maxX)
            XCTAssertGreaterThanOrEqual(scan.frame.minY, max(name.frame.maxY, gear.frame.maxY) - 1, "the shelf is under the row")

            let bags = app.buttons.matching(identifier: "home-bag-tile").allElementsBoundByIndex.sorted { $0.frame.minX < $1.frame.minX }
            let second = try XCTUnwrap(bags.last)
            XCTAssertTrue(UITestKit.scrollUntilHittable(second, in: app))
            XCTAssertTrue(UITestKit.openBag(fromTile: second, in: app), "one tap did not open the bag at \(size)")
            let entry = app.buttons["shelf-entry-make-primary"]
            XCTAssertTrue(entry.waitForExistence(timeout: 15), "Set as primary is missing on the bag screen at \(size)")
            XCTAssertTrue(UITestKit.scrollUntilHittable(entry, in: app), "Set as primary is not in reach at \(size)")
            XCTAssertGreaterThanOrEqual(entry.frame.height, 44 - 0.01)
            XCTAssertGreaterThanOrEqual(entry.frame.minX, window.minX)
            XCTAssertLessThanOrEqual(entry.frame.maxX, window.maxX)
            XCTAssertLessThanOrEqual(entry.frame.maxY, window.maxY)
            let screenshot = XCTAttachment(screenshot: app.screenshot())
            screenshot.name = "title row and the bag a tile opens \(size)"
            screenshot.lifetime = .keepAlways
            add(screenshot)
            app.terminate()
        }
    }
}
