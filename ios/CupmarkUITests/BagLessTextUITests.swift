import XCTest

/// Less text on the bag screen (M2-T183): the explanations that stood on a stored bag in its default state are behind
/// the info icon of the group or card they explain, and what stays is a short line. Runs on the `shelf` launch with
/// the Debug-only fixture store; the bag without brews has no species (so the reference is the assumed arabica one),
/// no rated brew and no brew photo, which is the state with the most sentences. Nothing is typed (invariant 1).
final class BagLessTextUITests: XCTestCase {
    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    /// The sentences that moved, as they read in English.
    private let movedSentences = [
        "Species not set: showing the arabica values (most coffee is arabica).",
        "The shaded band shows what most graders gave (the middle 80 percent); the tick is the median.",
        "Rate a brew to see your averages here",
        "No brew photos of this bag yet.",
    ]

    @MainActor
    private func element(_ identifier: String, in app: XCUIApplication) -> XCUIElement {
        UITestKit.element(identifier, in: app)
    }

    /// Opens the shelf's bag that has no brews (its removal is not off).
    @MainActor
    private func openBagWithoutBrews(in app: XCUIApplication) -> Bool {
        guard UITestKit.expandBags(in: app) else {
            return false
        }
        let rows = app.buttons.matching(identifier: "shelf-entry-row")
        guard rows.firstMatch.waitForExistence(timeout: 30) else {
            return false
        }
        for index in 0..<rows.count {
            guard UITestKit.scrollShelfRowIntoReach(rows.element(boundBy: index), in: app) else {
                return false
            }
            rows.element(boundBy: index).tap()
            guard element("shelf-entry-brews", in: app).waitForExistence(timeout: 10) else {
                return false
            }
            let delete = element("shelf-entry-delete", in: app)
            if delete.exists, !UITestKit.isOff(delete) {
                return true
            }
            app.navigationBars.buttons.firstMatch.tap()
            guard rows.firstMatch.waitForExistence(timeout: 10) else {
                return false
            }
        }
        return false
    }

    /// No moved sentence is a text of the screen as it is now, nor part of a label on it.
    @MainActor
    private func assertNoMovedSentence(_ app: XCUIApplication, _ place: String) {
        for sentence in movedSentences {
            let found = app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", sentence))
            XCTAssertEqual(found.count, 0, "\(place): \"\(sentence)\" is still on the screen")
        }
    }

    /// Opens the info `identifier`, returns its text and closes it again.
    @MainActor
    private func readInfo(_ identifier: String, in app: XCUIApplication) -> String {
        let icon = element(identifier, in: app)
        guard UITestKit.scrollToMiddle(icon, in: app, band: 0.12...0.8, attempts: 25) else {
            XCTFail("the info icon \(identifier) is not on the screen")
            return ""
        }
        XCTAssertGreaterThanOrEqual(icon.frame.width, 44, "\(identifier) is a 44 point target")
        XCTAssertGreaterThanOrEqual(icon.frame.height, 44, "\(identifier) is a 44 point target")
        XCTAssertTrue(icon.label.hasPrefix("More about "), "\(identifier) names its subject: \(icon.label)")
        icon.tap()
        let text = element("\(identifier)-text", in: app)
        guard text.waitForExistence(timeout: 10) else {
            XCTFail("the info \(identifier) did not open")
            return ""
        }
        let label = text.label
        element("\(identifier)-close", in: app).tap()
        let closed = XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == false"), object: text)
        XCTAssertEqual(XCTWaiter().wait(for: [closed], timeout: 10), .completed, "Close did not close \(identifier)")
        return label
    }

    /// The default state of a stored bag, from the top to the end: none of the moved sentences is on the screen, each
    /// is behind the info icon of its group or card, and the short lines are there instead.
    @MainActor
    func testTheMovedSentencesAreBehindTheInfoIconsAndNotOnTheScreen() throws {
        let app = UITestKit.launch(screen: "shelf")
        XCTAssertTrue(openBagWithoutBrews(in: app), "the bag without brews did not open")

        // The whole screen in its default state, step by step (the list builds only the rows near the window).
        assertNoMovedSentence(app, "the top")
        for step in 0..<20 {
            guard UITestKit.swipeUpIfPossible(app) else { break }
            assertNoMovedSentence(app, "step \(step + 1)")
        }
        UITestKit.scrollToTop(app, until: app.buttons["shelf-entry-brew"])

        // The reference card: what the numbers are, why arabica is assumed and how to read the band.
        let card = element("reference-card", in: app)
        XCTAssertTrue(UITestKit.scrollToMiddle(card, in: app, band: 0.12...0.8, attempts: 25), "the reference card is on the screen")
        XCTAssertTrue(card.label.contains("Assumed arabica"), "the card still says the species is assumed: \(card.label)")
        XCTAssertTrue(card.label.contains("Cupping scores"), "the card still says what matched: \(card.label)")
        XCTAssertTrue(UITestKit.scrollToMiddle(element("reference-band-aroma", in: app), in: app, band: 0.12...0.8, attempts: 12), "the ranges stay in the open")
        let reference = readInfo("info-reference-note", in: app)
        XCTAssertTrue(reference.contains("Not ratings"), "the note of the reference: \(reference)")
        XCTAssertTrue(reference.contains(movedSentences[0]), "why arabica is assumed: \(reference)")
        XCTAssertTrue(reference.contains(movedSentences[1]), "how to read the band: \(reference)")
        // The species cannot be set on the card of a stored bag's screen: the hint for the screens where it can is not here.
        XCTAssertFalse(reference.contains("Set the species"), "no hint to set the species: \(reference)")

        // "My brews": one short line, the sentence behind the header's icon.
        XCTAssertTrue(UITestKit.expandFormSection("form-averages", in: app), "My brews did not open")
        let noBrew = element("coffee-averages-empty", in: app)
        XCTAssertTrue(UITestKit.scrollToMiddle(noBrew, in: app, band: 0.12...0.85, attempts: 12), "the empty line of My brews")
        XCTAssertEqual(noBrew.label, "No rated brew yet")
        XCTAssertEqual(readInfo("info-coffee-averages-footer", in: app), movedSentences[2])

        // The photos: one short line, the sentence behind the header's icon.
        let noPhoto = element("bag-photos-empty", in: app)
        XCTAssertTrue(UITestKit.scrollToMiddle(noPhoto, in: app, band: 0.12...0.85, attempts: 12), "the empty line of the photos")
        XCTAssertEqual(noPhoto.label, "No photos yet")
        XCTAssertEqual(readInfo("info-bag-photos-empty", in: app), movedSentences[3])

        // Opening the groups brought none of the sentences back.
        assertNoMovedSentence(app, "after the infos")
    }
}
