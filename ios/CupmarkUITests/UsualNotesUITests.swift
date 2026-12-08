import XCTest

/// "Your usual notes" (M14-T16) on the `rating` screen of the fixture, whose rated brews carry five notes each with
/// `-CupmarkUITestUsualNotes`: five flavour notes are picked in five taps, one per chip, without opening the category
/// list; a sixth chip is disabled at the limit; a tap on a picked chip removes its note. Nothing is typed.
final class UsualNotesUITests: XCTestCase {
    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    @MainActor
    private func scrollTo(_ element: XCUIElement, in app: XCUIApplication) {
        var found = element.waitForExistence(timeout: 10)
        for _ in 0..<12 where !found || !element.isHittable {
            guard UITestKit.swipeUpIfPossible(app) else { break }
            found = element.waitForExistence(timeout: 2)
        }
    }

    @MainActor
    func testFiveUsualNotesArePickedInFiveTaps() throws {
        let app = UITestKit.launch(screen: "rating", extraArguments: ["-CupmarkUITestUsualNotes"])
        let title = UITestKit.element("rating-usual-notes-title", in: app)
        scrollTo(title, in: app)
        XCTAssertTrue(title.exists, "the row of usual notes is missing")
        XCTAssertEqual(title.label, "Your usual notes")

        let chips = app.buttons.matching(identifier: "rating-usual-note")
        XCTAssertGreaterThanOrEqual(chips.count, 6, "the fixture gives more usual notes than can be picked")
        XCTAssertLessThanOrEqual(chips.count, 8)
        let picked = app.buttons.matching(identifier: "rating-picked-note")
        XCTAssertEqual(picked.count, 0)

        // The chips into the middle of the screen, clear of the Save pill at the bottom: no scrolling between taps.
        XCTAssertTrue(UITestKit.scrollToMiddle(chips.element(boundBy: 5), in: app, band: 0.3...0.6), "the chips did not scroll into view")

        var taps = 0
        var names: [String] = []
        for index in 0..<5 {
            let chip = chips.element(boundBy: index)
            XCTAssertTrue(chip.isHittable, "chip \(index) is not on the screen")
            XCTAssertFalse(chip.label.isEmpty, "a chip is read with its note's name")
            XCTAssertFalse(chip.isSelected)
            names.append(chip.label)
            chip.tap()
            taps += 1
            // The fifth pick also disables the other chips: the trait may arrive a moment after the tap.
            let selected = expectation(for: NSPredicate(format: "isSelected == true"), evaluatedWith: chips.element(boundBy: index))
            XCTAssertEqual(XCTWaiter.wait(for: [selected], timeout: 5), .completed, "chip \(index) did not take the selected trait")
        }
        XCTAssertEqual(taps, 5)
        XCTAssertTrue(picked.element(boundBy: 4).waitForExistence(timeout: 5), "five notes are picked")
        XCTAssertEqual(picked.count, 5)
        XCTAssertEqual(Set(names).count, 5, "five different notes")

        // The limit of five: the next chip cannot be tapped.
        let sixth = chips.element(boundBy: 5)
        XCTAssertFalse(sixth.isEnabled, "a sixth note is not offered at the limit")

        // A picked chip removes its note again, and the sixth is free.
        let first = chips.element(boundBy: 0)
        XCTAssertTrue(first.isHittable)
        first.tap()
        XCTAssertFalse(chips.element(boundBy: 0).isSelected)
        XCTAssertEqual(picked.count, 4)
        XCTAssertTrue(chips.element(boundBy: 5).isEnabled)
    }

    /// Without the argument the fixture's ratings share two notes: the row shows those two, and no more.
    @MainActor
    func testTheRowShowsOnlyNotesThePersonPicked() throws {
        let app = UITestKit.launch(screen: "rating")
        let title = UITestKit.element("rating-usual-notes-title", in: app)
        scrollTo(title, in: app)
        XCTAssertTrue(title.exists)
        XCTAssertEqual(app.buttons.matching(identifier: "rating-usual-note").count, 2)
    }
}
