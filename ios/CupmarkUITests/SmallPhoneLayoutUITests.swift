import XCTest

/// The layout on the smallest supported phone (M2-T114, an iPhone SE class simulator, 375 points wide): the headers of
/// Settings are one line each, an info icon sits inside the header or the row of what it explains and never alone under
/// a card, and the consent text is one summary sentence beside its switch with the full text behind the icon in the same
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
        let app = UITestKit.launch(screen: "settings")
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
        var checked = 0
        for title in ["Privacy", "Private Notes", "Brew Photos", "Subscription", "Data on This Device", "Nearby places"] {
            let header = app.staticTexts[title].firstMatch
            guard UITestKit.scrollToMiddle(header, in: app, band: 0.1...0.9, attempts: 12) || header.exists else {
                continue
            }
            checked += 1
            if header.frame.width < 300 {
                // The text of a header with an icon or a rule beside it is its own element: one line is 27 points.
                XCTAssertLessThan(header.frame.height, 38, "the header \(title) is two lines: \(header.frame)")
            }
            XCTAssertLessThanOrEqual(header.frame.height, 84, "the header \(title) is two lines: \(header.frame)")
            XCTAssertLessThanOrEqual(header.frame.maxX, window.maxX, "the header \(title) runs off the screen")
        }
        XCTAssertGreaterThanOrEqual(checked, 4, "too few headers were found on Settings: \(checked)")
    }

    /// The icons of Settings sit in the header of their section (the text of Private Notes, the brew photos backup,
    /// the subscription) and inside the window; none floats under a card.
    @MainActor
    func testTheInfoIconsOfSettingsSitInTheirHeaders() throws {
        let app = openSettings()
        let window = app.windows.firstMatch.frame
        let pairs: [(icon: String, header: String)] = [
            ("info-settings-notes-note", "Private Notes"),
            ("info-settings-photo-backup-footer", "Brew Photos"),
            ("info-settings-subscription-footer", "Subscription"),
        ]
        var checked = 0
        for pair in pairs {
            let icon = element(pair.icon, in: app)
            guard UITestKit.scrollToMiddle(icon, in: app, band: 0.1...0.9, attempts: 15) else {
                continue
            }
            checked += 1
            let header = app.staticTexts[pair.header].firstMatch
            XCTAssertTrue(header.exists, "the header \(pair.header) is not on screen with its icon")
            XCTAssertGreaterThanOrEqual(icon.frame.minX, window.minX, "\(pair.icon) is off the screen")
            XCTAssertLessThanOrEqual(icon.frame.maxX, window.maxX, "\(pair.icon) is off the screen")
            XCTAssertEqual(icon.frame.midY, header.frame.midY, accuracy: 30, "\(pair.icon) is not in the header \(pair.header)")
            XCTAssertGreaterThanOrEqual(icon.frame.height, 44 - 0.01, "\(pair.icon) is at least 44 points high")
        }
        XCTAssertGreaterThanOrEqual(checked, 2, "too few icons were found on Settings: \(checked)")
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
}
