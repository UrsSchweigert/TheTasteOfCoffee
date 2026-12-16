import XCTest

/// The brew path of the home screen after the design review's quick wins (M14-T2 to T5, ADR 0074) on the `shelf`,
/// `rating` and bag screens of the fixture: Add Brew repeats the last brew of its bag in four taps, the Brew Shot
/// pill exists only while a brew of the last 20 minutes does, Add Brew names its bag, a first brew starts from the
/// method's reference recipe, and the rating has Save at the thumb. The rules are unit tests (`AddBrewStartTests`,
/// `CupShotModelTests`, `BrewReferenceSeedTests`, `RatingSavePillTests`). Nothing is typed (invariant 1).
final class BrewPathUITests: XCTestCase {
    private var taps = 0

    override func setUpWithError() throws {
        continueAfterFailure = false
        taps = 0
    }

    /// One counted tap.
    @MainActor
    private func tap(_ element: XCUIElement) {
        element.tap()
        taps += 1
    }

    /// The bag's name in a tile's label ("Name, Overall 6.9").
    private func name(_ label: String) -> String {
        label.components(separatedBy: ", Overall").first ?? label
    }

    @MainActor
    private func tilesInOrder(_ app: XCUIApplication) -> [XCUIElement] {
        app.buttons.matching(identifier: "home-bag-tile").allElementsBoundByIndex.sorted { $0.frame.minX < $1.frame.minX }
    }

    /// The number a stepper's value starts with ("18 g", "18.5 g").
    private func leadingNumber(_ value: String) -> Double? {
        let number = value.prefix { character in character.isNumber || character == "." || character == "," }
        return Double(number.replacingOccurrences(of: ",", with: "."))
    }

    @MainActor
    private func value(of identifier: String, in app: XCUIApplication) -> String {
        let stepper = app.steppers[identifier]
        XCTAssertTrue(stepper.waitForExistence(timeout: 15), "\(identifier) is not on the form")
        return stepper.value as? String ?? ""
    }

    @MainActor
    private func attach(_ app: XCUIApplication, _ name: String) {
        let screenshot = XCTAttachment(screenshot: app.screenshot())
        screenshot.name = name
        screenshot.lifetime = .keepAlways
        add(screenshot)
    }

    // MARK: - M14-T2: Add Brew repeats the last brew of its bag

    /// Add Brew, Save, "start from the last rating", Save: exactly four taps from the home screen to a rated brew
    /// with the numbers of the bag's last brew. The last tap is the Save pill at the bottom of the rating (M14-T5).
    /// The brew that was stored is the bag's newest now: the Brew Shot pill appears on the home screen without a
    /// relaunch (M14-T3: a brew of the last 20 minutes exists), and the next Add Brew copies it, with the same numbers.
    @MainActor
    func testAddBrewSaveLastRatingSaveIsFourTapsAndStoresTheEarlierNumbers() throws {
        let app = UITestKit.launch(screen: "shelf")
        let addBrew = app.buttons["home-add-brew"]
        XCTAssertTrue(addBrew.waitForExistence(timeout: 30), "the home screen did not appear")
        XCTAssertFalse(app.buttons["home-cup-shot"].exists, "the fixture's newest brew is an hour old: no Brew Shot yet")

        // Tap 1: Add Brew. The form is prefilled from the bag's last brew and says so.
        tap(addBrew)
        let save = app.buttons["brew-save"]
        XCTAssertTrue(save.waitForExistence(timeout: 15), "the brew form did not open")
        XCTAssertTrue(UITestKit.element("brew-started-from", in: app).waitForExistence(timeout: 10), "the form does not say it was copied")
        let method = UITestKit.element("brew-method", in: app).value as? String
        let dose = value(of: "brew-dose", in: app)
        let water = value(of: "brew-water", in: app)
        // The fixture's newest brew of the first bag: 21 g of coffee and 360 g of water.
        XCTAssertEqual(leadingNumber(dose), 21, "the dose of the last brew: \(dose)")
        XCTAssertEqual(leadingNumber(water), 360, "the water of the last brew: \(water)")
        XCTAssertTrue(save.isEnabled, "the repeat can be saved with no further input")
        attach(app, "add brew prefilled")

        // Tap 2: Save. The rating follows.
        tap(save)
        // The seven other scores are the last rating's and folded (M14-T18); the pill of the last rating is gone.
        let fold = app.buttons["rating-fold"]
        XCTAssertTrue(fold.waitForExistence(timeout: 15), "the rating does not fold the seven scores of the last rating")
        XCTAssertFalse(app.buttons["rating-use-last"].exists, "the fold replaces the last-rating pill")
        let pill = app.buttons["rating-save-pill"]
        XCTAssertTrue(pill.waitForExistence(timeout: 10), "the rating has no Save pill")
        XCTAssertFalse(pill.isEnabled, "Overall is not scored yet")

        // Tap 3: Overall.
        UITestKit.scoreOverall(in: app)
        taps += 1
        let enabled = XCTNSPredicateExpectation(predicate: NSPredicate(format: "isEnabled == true"), object: pill)
        XCTAssertEqual(XCTWaiter().wait(for: [enabled], timeout: 10), .completed, "Overall did not enable Save")

        // Tap 4: Save, at the thumb.
        XCTAssertTrue(pill.isHittable, "the Save pill is not in reach")
        tap(pill)
        // Positive sign: the result card shows (the rating is saved and covered); then the pill is not on the screen.
        XCTAssertTrue(UITestKit.element("rating-result", in: app).waitForExistence(timeout: 15), "the rating did not close")
        XCTAssertFalse(pill.exists, "the rating did not close")
        XCTAssertEqual(taps, 4, "the repeat with the last numbers is four taps")

        // A new brew is stored: the Brew Shot pill is there now, without a relaunch.
        let cupShot = app.buttons["home-cup-shot"]
        XCTAssertTrue(cupShot.waitForExistence(timeout: 15), "the Brew Shot pill did not appear after the brew")

        // It has the earlier numbers: the next Add Brew copies the bag's newest brew, which is the one just saved.
        XCTAssertTrue(UITestKit.scrollUntilHittable(addBrew, in: app), "Add Brew is not in reach")
        addBrew.tap()
        XCTAssertTrue(save.waitForExistence(timeout: 15), "the brew form did not open again")
        XCTAssertTrue(UITestKit.element("brew-started-from", in: app).waitForExistence(timeout: 10))
        XCTAssertEqual(UITestKit.element("brew-method", in: app).value as? String, method)
        XCTAssertEqual(value(of: "brew-dose", in: app), dose)
        XCTAssertEqual(value(of: "brew-water", in: app), water)
        app.buttons["brew-cancel"].tap()
    }

    // MARK: - M14-T12: the Repeat icon of a bag's row

    /// Repeat from "All bags" without the hidden swipe: the All bags row, the Repeat icon of the bag's row, Save,
    /// Overall, Save: five taps (M14-T20: the list moved behind a row; it was the unfold of "Your bags"). Every current bag's row has the
    /// icon (label "Repeat", at least 44 points), and a tap on the rest of the row still opens the bag.
    @MainActor
    func testRepeatFromAllBagsIsFiveTapsWithTheRepeatIcon() throws {
        let app = UITestKit.launch(screen: "shelf")
        XCTAssertTrue(app.buttons["shelf-scan"].waitForExistence(timeout: 30), "the home screen did not appear")
        let link = app.buttons["shelf-all-bags"]
        XCTAssertTrue(UITestKit.scrollUntilHittable(link, in: app, attempts: 25), "the All bags row is out of reach")
        XCTAssertFalse(app.buttons["shelf-row-repeat"].exists, "no icon on the title screen")

        // Tap 1: All bags.
        tap(link)
        XCTAssertTrue(app.navigationBars["All bags"].waitForExistence(timeout: 15), "the list did not open")
        let rows = app.buttons.matching(identifier: "shelf-entry-row")
        XCTAssertTrue(rows.firstMatch.waitForExistence(timeout: 10), "the bag cards did not appear")
        let icons = app.buttons.matching(identifier: "shelf-row-repeat")
        let icon = icons.firstMatch
        XCTAssertTrue(icon.waitForExistence(timeout: 10), "the first bag's row has no Repeat icon")
        XCTAssertEqual(icon.label, "Repeat")
        XCTAssertGreaterThanOrEqual(icon.frame.width, 44 - 0.01, "the icon is narrower than 44 points")
        XCTAssertGreaterThanOrEqual(icon.frame.height, 44 - 0.01, "the icon is lower than 44 points")
        // The icon is at the end of its row and inside it.
        let row = rows.firstMatch
        XCTAssertGreaterThanOrEqual(icon.frame.minX, row.frame.midX, "the icon stands at the row's trailing end")
        XCTAssertLessThanOrEqual(icon.frame.maxX, app.windows.firstMatch.frame.maxX)
        attach(app, "all bags with the repeat icon")

        // Tap 2: the Repeat icon. The prefilled form of the last brew opens (the same as the swipe's action).
        XCTAssertTrue(icon.isHittable || UITestKit.scrollUntilHittable(icon, in: app), "the Repeat icon is out of reach")
        tap(icon)
        let save = app.buttons["brew-save"]
        XCTAssertTrue(save.waitForExistence(timeout: 15), "the brew form did not open")
        XCTAssertTrue(UITestKit.element("brew-started-from", in: app).waitForExistence(timeout: 10), "the form does not say it was copied")
        XCTAssertFalse(UITestKit.element("shelf-entry-finished", in: app).exists, "the icon did not open the bag")
        XCTAssertTrue(save.isEnabled, "the repeat can be saved with no further input")

        // Tap 3: Save. Tap 4: Overall. Tap 5: Save at the thumb.
        tap(save)
        XCTAssertTrue(app.buttons["rating-fold"].waitForExistence(timeout: 15), "the rating does not fold the last rating's scores")
        UITestKit.scoreOverall(in: app)
        taps += 1
        let pill = app.buttons["rating-save-pill"]
        let enabled = XCTNSPredicateExpectation(predicate: NSPredicate(format: "isEnabled == true"), object: pill)
        XCTAssertEqual(XCTWaiter().wait(for: [enabled], timeout: 10), .completed, "Overall did not enable Save")
        tap(pill)
        XCTAssertTrue(UITestKit.element("rating-result", in: app).waitForExistence(timeout: 15), "the rating did not close")
        XCTAssertFalse(pill.exists, "the rating did not close")
        XCTAssertEqual(taps, 5, "All bags, Repeat, Save, Overall, Save")

        // The rest of the row is still the link to the bag.
        XCTAssertTrue(rows.firstMatch.waitForExistence(timeout: 15), "back on the list")
        XCTAssertTrue(UITestKit.scrollUntilHittable(rows.firstMatch, in: app), "the row is out of reach")
        rows.firstMatch.coordinate(withNormalizedOffset: CGVector(dx: 0.25, dy: 0.5)).tap()
        XCTAssertTrue(UITestKit.element("shelf-entry-brew", in: app).waitForExistence(timeout: 15), "a tap on the row no longer opens the bag")
    }

    /// The Repeat paths that were there before still work: "Repeat Last Brew" on the bag screen opens the prefilled
    /// form, and the plain "Add Brew" of the bag screen is still the blank form with the method preselected.
    @MainActor
    func testTheBagScreensRepeatStillOpensThePrefilledFormAndItsAddBrewTheBlankOne() throws {
        let app = UITestKit.launch(screen: "shelf")
        let tiles = app.buttons.matching(identifier: "home-bag-tile")
        XCTAssertTrue(tiles.firstMatch.waitForExistence(timeout: 30), "the shelf did not appear")
        XCTAssertTrue(UITestKit.openBag(fromTile: tilesInOrder(app)[0], in: app), "one tap on the tile did not open the bag")

        let repeatLast = UITestKit.element("shelf-entry-repeat-last", in: app)
        XCTAssertTrue(UITestKit.scrollUntilHittable(repeatLast, in: app), "the bag screen has no Repeat Last Brew in reach")
        repeatLast.tap()
        XCTAssertTrue(app.buttons["brew-save"].waitForExistence(timeout: 15), "the repeat did not open the brew form")
        XCTAssertTrue(UITestKit.element("brew-started-from", in: app).waitForExistence(timeout: 10), "the repeat is not prefilled")
        XCTAssertEqual(leadingNumber(value(of: "brew-dose", in: app)), 21)
        app.buttons["brew-cancel"].tap()

        let brew = UITestKit.element("shelf-entry-brew", in: app)
        XCTAssertTrue(UITestKit.scrollUntilHittable(brew, in: app), "the bag screen has no Add Brew in reach")
        brew.tap()
        XCTAssertTrue(app.buttons["brew-save"].waitForExistence(timeout: 15), "the bag's Add Brew did not open the brew form")
        XCTAssertFalse(UITestKit.element("brew-started-from", in: app).exists, "the bag screen's Add Brew is the blank form")
        // Blank, not a copy: the method's reference dose (18 g, M14-T36), not the 21 g of the bag's last brew.
        XCTAssertEqual(leadingNumber(value(of: "brew-dose", in: app)), 18)
    }

    // MARK: - M14-T3: Brew Shot only when usable, Add Brew names its bag

    /// No brew of the last 20 minutes: neither the Brew Shot pill nor a note about it is in the layout, and Add Brew
    /// takes the full width, with the bag's name (here the catalogue's) as its second line and in its label.
    @MainActor
    func testWithoutARecentBrewAddBrewTakesTheFullWidthAndNamesItsBag() throws {
        let app = UITestKit.launch(screen: "shelf")
        let addBrew = app.buttons["home-add-brew"]
        XCTAssertTrue(addBrew.waitForExistence(timeout: 30), "the home screen did not appear")
        XCTAssertFalse(app.buttons["home-cup-shot"].exists, "no brew in the last 20 minutes: no Brew Shot pill")
        XCTAssertFalse(UITestKit.element("home-cup-shot-note", in: app).exists, "the permanent note is gone")
        XCTAssertFalse(app.staticTexts["Add a brew first (within the last 20 minutes)"].exists)

        let window = app.windows.firstMatch.frame
        XCTAssertGreaterThanOrEqual(addBrew.frame.height, 44 - 0.01)
        XCTAssertGreaterThan(addBrew.frame.width, window.width * 0.8, "Add Brew does not take the full width: \(addBrew.frame)")
        XCTAssertGreaterThanOrEqual(addBrew.frame.minX, window.minX)
        XCTAssertLessThanOrEqual(addBrew.frame.maxX, window.maxX)

        // The target is the primary (first) bag; its tile carries the same name.
        let first = name(tilesInOrder(app)[0].label)
        XCTAssertFalse(first.isEmpty)
        XCTAssertEqual(addBrew.label, "Add Brew, \(first)", "VoiceOver reads the action and the bag")
        XCTAssertTrue(addBrew.isEnabled)
        attach(app, "add brew alone")
    }

    /// A brew of the last 20 minutes: both pills, side by side, each at least 44 points high; the note that said
    /// "add a brew first" does not exist in this layout either.
    @MainActor
    func testWithARecentBrewBothPillsAreSideBySide() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: ["-CupmarkUITestRecentBrew"])
        let addBrew = app.buttons["home-add-brew"]
        let cupShot = app.buttons["home-cup-shot"]
        XCTAssertTrue(addBrew.waitForExistence(timeout: 30), "the home screen did not appear")
        XCTAssertTrue(cupShot.waitForExistence(timeout: 10), "a brew of the last 20 minutes exists: the Brew Shot pill is missing")
        XCTAssertEqual(cupShot.label, "Brew Shot")
        XCTAssertFalse(UITestKit.element("home-cup-shot-note", in: app).exists)

        let window = app.windows.firstMatch.frame
        for pill in [cupShot, addBrew] {
            XCTAssertGreaterThanOrEqual(pill.frame.height, 44 - 0.01, pill.identifier)
            XCTAssertGreaterThanOrEqual(pill.frame.minX, window.minX, pill.identifier)
            XCTAssertLessThanOrEqual(pill.frame.maxX, window.maxX, pill.identifier)
        }
        XCTAssertLessThanOrEqual(cupShot.frame.maxX, addBrew.frame.minX, "Brew Shot is before Add Brew, on one line")
        XCTAssertEqual(cupShot.frame.midY, addBrew.frame.midY, accuracy: 2, "the pills are on one line")
        XCTAssertEqual(cupShot.frame.width, addBrew.frame.width, accuracy: 2, "the pills share the width")
        XCTAssertTrue(addBrew.label.hasPrefix("Add Brew, "), addBrew.label)
        attach(app, "both pills")
    }

    /// The second line is the person's own name of the bag when it has one (ADR 0058: shown on the phone only).
    @MainActor
    func testAddBrewShowsTheOwnNameOfTheBag() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: ["-CupmarkUITestOwnBagName"])
        let addBrew = app.buttons["home-add-brew"]
        XCTAssertTrue(addBrew.waitForExistence(timeout: 30), "the home screen did not appear")
        XCTAssertEqual(addBrew.label, "Add Brew, Morning bag")
        XCTAssertGreaterThanOrEqual(addBrew.frame.height, 44 - 0.01)
        attach(app, "add brew with an own name")
    }

    /// At the largest text size the two pills stack, stay inside the window and keep their targets; alone, Add Brew
    /// with its second line fits too.
    @MainActor
    func testAtTheLargestTextSizeThePillsStackAndStayInsideTheWindow() throws {
        let size = ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"]
        let both = UITestKit.launch(screen: "shelf", extraArguments: ["-CupmarkUITestRecentBrew", "-CupmarkUITestOwnBagName"] + size)
        XCTAssertTrue(both.buttons["shelf-scan"].waitForExistence(timeout: 30), "the shelf did not appear")
        let window = both.windows.firstMatch.frame
        let cupShot = both.buttons["home-cup-shot"]
        let addBrew = both.buttons["home-add-brew"]
        XCTAssertTrue(UITestKit.scrollUntilHittable(cupShot, in: both), "Brew Shot did not come into view")
        XCTAssertTrue(UITestKit.scrollUntilHittable(addBrew, in: both), "Add Brew did not come into view")
        for pill in [cupShot, addBrew] {
            XCTAssertGreaterThanOrEqual(pill.frame.height, 44 - 0.01, pill.identifier)
            XCTAssertGreaterThanOrEqual(pill.frame.minX, window.minX, pill.identifier)
            XCTAssertLessThanOrEqual(pill.frame.maxX, window.maxX, pill.identifier)
        }
        XCTAssertLessThanOrEqual(cupShot.frame.maxY, addBrew.frame.minY + 1, "the pills stack at this size")
        XCTAssertEqual(addBrew.label, "Add Brew, Morning bag")
        attach(both, "pills at the largest text size")
        both.terminate()

        let alone = UITestKit.launch(screen: "shelf", extraArguments: ["-CupmarkUITestOwnBagName"] + size)
        XCTAssertTrue(alone.buttons["shelf-scan"].waitForExistence(timeout: 30), "the shelf did not appear")
        let only = alone.buttons["home-add-brew"]
        XCTAssertTrue(UITestKit.scrollUntilHittable(only, in: alone), "Add Brew did not come into view")
        XCTAssertFalse(alone.buttons["home-cup-shot"].exists)
        XCTAssertGreaterThanOrEqual(only.frame.height, 44 - 0.01)
        XCTAssertGreaterThanOrEqual(only.frame.minX, window.minX)
        XCTAssertLessThanOrEqual(only.frame.maxX, window.maxX)
        attach(alone, "add brew alone at the largest text size")
    }

    // MARK: - M14-T4: sensible first values

    /// The first brew of a bag (the fixture's second bag has none): the blank form, no method. Choosing espresso
    /// gives the dose of its reference recipe (18 g in the bundled set; the rule is in `BrewReferenceSeedTests`),
    /// although the phone has espresso brews on its other bag (M14-T33: every method is seeded in a blank form),
    /// and one tap on the plus is that value plus one step, not 0.1 g.
    @MainActor
    func testTheFirstBrewOfABagStartsAtTheReferenceDoseOfTheMethod() throws {
        let app = UITestKit.launch(screen: "shelf")
        let tiles = app.buttons.matching(identifier: "home-bag-tile")
        XCTAssertTrue(tiles.firstMatch.waitForExistence(timeout: 30), "the shelf did not appear")
        let ordered = tilesInOrder(app)
        XCTAssertEqual(ordered.count, 2, "the fixture has two bags")
        XCTAssertTrue(UITestKit.openBag(fromTile: ordered[1], in: app), "one tap on the tile did not open the bag")
        let brew = UITestKit.element("shelf-entry-brew", in: app)
        XCTAssertTrue(UITestKit.scrollUntilHittable(brew, in: app), "the bag screen has no Add Brew in reach")
        brew.tap()
        XCTAssertTrue(app.buttons["brew-save"].waitForExistence(timeout: 15), "the brew form did not open")
        XCTAssertFalse(UITestKit.element("brew-started-from", in: app).exists, "a first brew copies nothing")

        let picker = UITestKit.element("brew-method", in: app)
        XCTAssertTrue(UITestKit.scrollUntilHittable(picker, in: app), "the method is not in reach")
        picker.tap()
        // The fixture phone has espresso brews on its other bag; until M14-T33 that left espresso without first
        // values. Now the reference recipe gives them for every method of a blank form.
        // "Espresso (portafilter)" in the vocabulary's English labels.
        let method = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Espresso")).firstMatch
        XCTAssertTrue(method.waitForExistence(timeout: 10), "the menu does not offer espresso")
        method.tap()

        let stepper = app.steppers["brew-dose"]
        XCTAssertTrue(stepper.waitForExistence(timeout: 15), "the dose stepper is not on the form")
        let seeded = XCTNSPredicateExpectation(predicate: NSPredicate(format: "value != %@", "Not set"), object: stepper)
        XCTAssertEqual(XCTWaiter().wait(for: [seeded], timeout: 10), .completed, "choosing the method did not set a dose")
        let first = try XCTUnwrap(leadingNumber(stepper.value as? String ?? ""), "no number in the dose")
        XCTAssertEqual(first, 18, accuracy: 0.001, "the reference dose of an espresso")
        // The water and the label are the reference's too; the label says nothing of a recommendation.
        XCTAssertTrue(stepper.label.hasPrefix("Dose"), stepper.label)
        XCTAssertNotEqual(app.steppers["brew-water"].value as? String, "Not set", "the reference gives the water too")
        attach(app, "first brew, method seeded")

        // One tap on the plus: the reference value plus one step (0.1 g).
        let plus = app.buttons["brew-dose-Increment"]
        if plus.waitForExistence(timeout: 5) {
            XCTAssertTrue(UITestKit.scrollUntilHittable(plus, in: app), "the plus is not in reach")
            plus.tap()
        } else {
            // The plus without its button (iOS 27.2 sometimes lists the stepper's controls as plain elements): the
            // last child at its trailing quarter is the plus.
            let children = stepper.children(matching: .any)
            let count = children.count
            XCTAssertGreaterThan(count, 0, "the dose stepper has no control")
            children.element(boundBy: count - 1).coordinate(withNormalizedOffset: CGVector(dx: 0.75, dy: 0.5)).tap()
        }
        let raised = XCTNSPredicateExpectation(predicate: NSPredicate(format: "value BEGINSWITH %@", "18.1"), object: stepper)
        XCTAssertEqual(XCTWaiter().wait(for: [raised], timeout: 10), .completed, "one tap is not 18.1 g: \(stepper.value as? String ?? "")")
    }

    // MARK: - M14-T36: the form is seeded when it opens

    /// A blank form that opens with a method already chosen (the fixture's first bag: its latest brew is an espresso,
    /// so "Log a Brew" on the bag screen opens with espresso and copies nothing) has the reference dose at once:
    /// one tap on the plus is 18.1 g, without choosing a method. Until M14-T36 the dose was "Not set" there and the
    /// first tap started at an earlier brew's value.
    @MainActor
    func testABlankFormThatOpensWithAMethodHasTheReferenceDoseWithoutChoosingAMethod() throws {
        let app = UITestKit.launch(screen: "shelf")
        let tiles = app.buttons.matching(identifier: "home-bag-tile")
        XCTAssertTrue(tiles.firstMatch.waitForExistence(timeout: 30), "the shelf did not appear")
        let ordered = tilesInOrder(app)
        XCTAssertEqual(ordered.count, 2, "the fixture has two bags")
        XCTAssertTrue(UITestKit.openBag(fromTile: ordered[0], in: app), "one tap on the tile did not open the bag")
        let brew = UITestKit.element("shelf-entry-brew", in: app)
        XCTAssertTrue(UITestKit.scrollUntilHittable(brew, in: app), "the bag screen has no Add Brew in reach")
        brew.tap()
        XCTAssertTrue(app.buttons["brew-save"].waitForExistence(timeout: 15), "the brew form did not open")
        XCTAssertFalse(UITestKit.element("brew-started-from", in: app).exists, "the form copies no brew")

        // The method is there without a pick, and so is the dose.
        let stepper = app.steppers["brew-dose"]
        XCTAssertTrue(stepper.waitForExistence(timeout: 15), "the dose stepper is not on the form")
        XCTAssertNotEqual(stepper.value as? String, "Not set", "the form opened without a dose")
        let first = try XCTUnwrap(leadingNumber(stepper.value as? String ?? ""), "no number in the dose")
        XCTAssertEqual(first, 18, accuracy: 0.001, "the reference dose of an espresso, on opening")
        XCTAssertNotEqual(app.steppers["brew-water"].value as? String, "Not set", "the reference gives the water too")
        attach(app, "blank form, seeded on opening")

        // One tap on the plus: the reference value plus one step (0.1 g).
        let plus = app.buttons["brew-dose-Increment"]
        if plus.waitForExistence(timeout: 5) {
            XCTAssertTrue(UITestKit.scrollUntilHittable(plus, in: app), "the plus is not in reach")
            plus.tap()
        } else {
            // As in the test above: the stepper's controls as plain elements on some iOS versions.
            let children = stepper.children(matching: .any)
            let count = children.count
            XCTAssertGreaterThan(count, 0, "the dose stepper has no control")
            children.element(boundBy: count - 1).coordinate(withNormalizedOffset: CGVector(dx: 0.75, dy: 0.5)).tap()
        }
        let raised = XCTNSPredicateExpectation(predicate: NSPredicate(format: "value BEGINSWITH %@", "18.1"), object: stepper)
        XCTAssertEqual(XCTWaiter().wait(for: [raised], timeout: 10), .completed, "one tap is not 18.1 g: \(stepper.value as? String ?? "")")
    }

    // MARK: - M14-T5: Save at the thumb on the rating

    /// The Save pill at the bottom of the rating: it says how many criteria are missing, is off while the bar's Save
    /// is off and on when it is on, is at least 44 points high and clear of the home indicator, and it saves.
    @MainActor
    func testTheRatingHasASavePillAtTheBottomThatEnablesWithTheBarsSave() throws {
        let app = UITestKit.launch(screen: "rating")
        let bar = app.buttons["rating-save"]
        let pill = app.buttons["rating-save-pill"]
        XCTAssertTrue(bar.waitForExistence(timeout: 30), "the rating did not appear")
        XCTAssertTrue(pill.waitForExistence(timeout: 10), "the rating has no Save pill")

        // Nothing is scored: both are off, and the pill says how many are missing.
        XCTAssertFalse(bar.isEnabled)
        XCTAssertFalse(pill.isEnabled)
        let label = pill.label
        XCTAssertTrue(label.hasPrefix("Save, "), "VoiceOver reads Save and the count: \(label)")
        XCTAssertTrue(label.hasSuffix(" still to score"), label)
        let count = try XCTUnwrap(Int(label.dropFirst("Save, ".count).prefix { $0.isNumber }), "no count in \(label)")
        XCTAssertGreaterThan(count, 1, "every criterion of the vocabulary is missing")

        let window = app.windows.firstMatch.frame
        XCTAssertGreaterThanOrEqual(pill.frame.height, 44 - 0.01)
        XCTAssertGreaterThanOrEqual(pill.frame.minX, window.minX)
        XCTAssertLessThanOrEqual(pill.frame.maxX, window.maxX)
        XCTAssertGreaterThan(pill.frame.minY, window.midY, "the pill is in the lower half, at the thumb")
        // Clear of the home indicator: the simulator's phone has one, about 34 points high.
        XCTAssertLessThanOrEqual(pill.frame.maxY, window.maxY - 20, "the pill reaches into the home indicator: \(pill.frame)")
        attach(app, "rating save pill, criteria missing")

        // The last rating fills every criterion: both turn on at once, and the count is gone.
        let useLast = app.buttons["rating-use-last"]
        XCTAssertTrue(UITestKit.scrollUntilHittable(useLast, in: app), "the last rating is not offered")
        useLast.tap()
        let enabled = XCTNSPredicateExpectation(predicate: NSPredicate(format: "isEnabled == true"), object: pill)
        XCTAssertEqual(XCTWaiter().wait(for: [enabled], timeout: 10), .completed, "the pill did not turn on")
        XCTAssertTrue(bar.isEnabled, "the bar's Save turns on at the same moment")
        XCTAssertEqual(pill.label, "Save")
        XCTAssertTrue(pill.isHittable)
        attach(app, "rating save pill, ready")

        // It saves: the scores are stored and Save has nothing left to say.
        pill.tap()
        // Positive sign: the result card shows, so the save went through; no error is on the screen.
        XCTAssertTrue(UITestKit.element("rating-result", in: app).waitForExistence(timeout: 10), "the save did not show its result")
        XCTAssertFalse(UITestKit.element("rating-error", in: app).exists, "the save failed")
    }

    /// At the largest text size the pill's two texts stack: it stays inside the window, at least 44 points high and
    /// clear of the home indicator.
    @MainActor
    func testTheSavePillFitsAtTheLargestTextSize() throws {
        let app = UITestKit.launch(
            screen: "rating",
            extraArguments: ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"]
        )
        let pill = app.buttons["rating-save-pill"]
        XCTAssertTrue(pill.waitForExistence(timeout: 30), "the rating has no Save pill")
        let window = app.windows.firstMatch.frame
        XCTAssertTrue(pill.label.hasPrefix("Save, "), pill.label)
        XCTAssertGreaterThanOrEqual(pill.frame.height, 44 - 0.01)
        XCTAssertGreaterThanOrEqual(pill.frame.minX, window.minX)
        XCTAssertLessThanOrEqual(pill.frame.maxX, window.maxX)
        XCTAssertLessThanOrEqual(pill.frame.maxY, window.maxY - 20, "the pill reaches into the home indicator: \(pill.frame)")
        // The bar's Save is still there.
        XCTAssertTrue(app.buttons["rating-save"].exists)
        attach(app, "rating save pill at the largest text size")
    }
}
