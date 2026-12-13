import XCTest

/// The method list of the brew form and the wheels of the machine methods (M9-T5, M9-T6, ADR 0071). A launch starts
/// with the basic list (`UITestBrewMethods`: a throwaway settings suite, emptied at every launch). Methods and steps
/// are picked by their English vocabulary label from a menu; nothing is typed (invariant 1).
final class BrewMethodsUITests: XCTestCase {
    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    /// Opens the menu of the picker `identifier`.
    @MainActor
    private func openMenu(_ identifier: String, in app: XCUIApplication) {
        let picker = UITestKit.element(identifier, in: app)
        XCTAssertTrue(UITestKit.scrollUntilHittable(picker, in: app), "\(identifier) is not in reach")
        picker.tap()
    }

    /// Picks `choice` in the menu of the picker `identifier` and waits until the picker shows it. A menu moves
    /// into place as it opens, and a tap sent while it moves can land on the row next to the one meant: the tap
    /// waits for the row to stand still, and a pick that did not take is made once more.
    @MainActor
    private func pick(_ choice: String, from identifier: String, in app: XCUIApplication) {
        for _ in 0..<3 {
            openMenu(identifier, in: app)
            let button = app.buttons[choice].firstMatch
            XCTAssertTrue(button.waitForExistence(timeout: 10), "the menu of \(identifier) does not offer \(choice)")
            var frame = button.frame
            for _ in 0..<10 {
                Thread.sleep(forTimeInterval: 0.2)
                if button.frame == frame { break }
                frame = button.frame
            }
            button.tap()
            if waitForValue(choice, of: identifier, in: app, timeout: 4) { return }
        }
        XCTFail("\(identifier) does not show \(choice): \(value(of: identifier, in: app))")
    }

    /// What a pick list shows as chosen. A menu picker in a list row reads as "<title>, <choice>" in its label
    /// or carries the choice as its value, depending on the system; both are read here.
    @MainActor
    private func value(of identifier: String, in app: XCUIApplication) -> String {
        let element = UITestKit.element(identifier, in: app)
        let value = element.value as? String ?? ""
        return value.isEmpty ? element.label : value
    }

    @MainActor
    private func waitForValue(_ expected: String, of identifier: String, in app: XCUIApplication, timeout: TimeInterval = 10) -> Bool {
        let shown = NSPredicate(format: "value == %@ OR label ENDSWITH %@", expected, ", " + expected)
        let wait = XCTNSPredicateExpectation(predicate: shown, object: UITestKit.element(identifier, in: app))
        return XCTWaiter().wait(for: [wait], timeout: timeout) == .completed
    }

    @MainActor
    private func attach(_ app: XCUIApplication, _ name: String) {
        let screenshot = XCTAttachment(screenshot: app.screenshot())
        screenshot.name = name
        screenshot.lifetime = .keepAlways
        add(screenshot)
    }

    /// Settings > Brewing methods from the title screen, the master switch set to `on`, and back to the title screen.
    @MainActor
    private func setAdvanced(_ on: Bool, in app: XCUIApplication) {
        let gear = app.buttons["shelf-settings"]
        XCTAssertTrue(UITestKit.scrollUntilHittable(gear, in: app), "the gear is not in reach")
        gear.tap()
        let row = UITestKit.element("settings-methods-row", in: app)
        XCTAssertTrue(row.waitForExistence(timeout: 15), "Settings has no Brewing methods row")
        XCTAssertTrue(UITestKit.scrollUntilHittable(row, in: app), "the Brewing methods row is not in reach")
        row.tap()
        let toggle = app.switches["settings-methods-advanced"]
        XCTAssertTrue(toggle.waitForExistence(timeout: 15), "Brewing methods did not open")
        XCTAssertEqual(toggle.label, "Advanced brewing techniques")
        XCTAssertEqual(toggle.value as? String, on ? "0" : "1", "the switch before the change")
        toggle.coordinate(withNormalizedOffset: CGVector(dx: 0.9, dy: 0.5)).tap()
        let changed = XCTNSPredicateExpectation(predicate: NSPredicate(format: "value == %@", on ? "1" : "0"), object: toggle)
        XCTAssertEqual(XCTWaiter().wait(for: [changed], timeout: 5), .completed, "the switch did not change")
        // One row per advanced method; with the master switch on they all show on and cannot be changed.
        let v60 = app.switches["settings-method-v60"]
        XCTAssertTrue(v60.waitForExistence(timeout: 5), "no row for V60")
        XCTAssertEqual(v60.label, "V60")
        XCTAssertEqual(v60.value as? String, on ? "1" : "0")
        XCTAssertEqual(v60.isEnabled, !on)
        XCTAssertFalse(app.switches["settings-method-espresso"].exists, "a basic method has no row")
        attach(app, on ? "brewing methods, advanced on" : "brewing methods, advanced off")
        app.navigationBars.buttons.firstMatch.tap()
        XCTAssertTrue(row.waitForExistence(timeout: 10), "back in Settings")
        app.navigationBars.buttons.firstMatch.tap()
        XCTAssertTrue(app.buttons["home-add-brew"].waitForExistence(timeout: 15), "back on the title screen")
    }

    /// M9-T5: the first start offers the basic list; with the switch on V60 can be picked and saved; with the switch
    /// off again the saved V60 brew still opens with its method, which stays on the list for it.
    @MainActor
    func testAdvancedSwitchOffersV60AndTheSavedV60BrewStillOpensWithTheSwitchOff() throws {
        let app = UITestKit.launch(screen: "shelf")
        let addBrew = app.buttons["home-add-brew"]
        XCTAssertTrue(addBrew.waitForExistence(timeout: 30), "the home screen did not appear")

        // The first start: the basic methods, in the vocabulary's order, and no advanced one.
        addBrew.tap()
        XCTAssertTrue(app.buttons["brew-save"].waitForExistence(timeout: 15), "the brew form did not open")
        openMenu("brew-method", in: app)
        let automatic = app.buttons["Fully automatic machine"].firstMatch
        XCTAssertTrue(automatic.waitForExistence(timeout: 10), "the menu did not open")
        XCTAssertTrue(app.buttons["Pod or capsule machine"].firstMatch.exists)
        XCTAssertTrue(app.buttons["Moka pot"].firstMatch.exists)
        XCTAssertFalse(app.buttons["V60"].exists, "an advanced method is offered on the first start")
        XCTAssertFalse(app.buttons["Chemex"].exists, "an advanced method is offered on the first start")
        attach(app, "method menu, basic")
        // Close the menu by choosing what is chosen: the repeat's espresso.
        app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Espresso")).firstMatch.tap()
        app.buttons["brew-cancel"].tap()
        XCTAssertTrue(addBrew.waitForExistence(timeout: 15))

        setAdvanced(true, in: app)

        // The picker has the advanced methods at once; V60 is picked and the brew saved.
        addBrew.tap()
        XCTAssertTrue(app.buttons["brew-save"].waitForExistence(timeout: 15), "the brew form did not open")
        pick("V60", from: "brew-method", in: app)
        app.buttons["brew-save"].tap()
        let later = app.buttons["rating-later"]
        XCTAssertTrue(later.waitForExistence(timeout: 15), "the rating did not follow the save")
        later.tap()
        XCTAssertTrue(addBrew.waitForExistence(timeout: 15), "the rating did not close")

        setAdvanced(false, in: app)

        // The saved V60 brew still opens: the next Add Brew copies it, with its method, which stays on the list for
        // it while no other advanced method is offered.
        XCTAssertTrue(UITestKit.scrollUntilHittable(addBrew, in: app), "Add Brew is not in reach")
        addBrew.tap()
        XCTAssertTrue(app.buttons["brew-save"].waitForExistence(timeout: 15), "the brew form did not open again")
        XCTAssertTrue(UITestKit.element("brew-started-from", in: app).waitForExistence(timeout: 10), "the form does not say it was copied")
        XCTAssertTrue(waitForValue("V60", of: "brew-method", in: app), "the saved brew's method: \(value(of: "brew-method", in: app))")
        openMenu("brew-method", in: app)
        XCTAssertTrue(app.buttons["V60"].firstMatch.waitForExistence(timeout: 10), "the brew's own method left the list")
        XCTAssertFalse(app.buttons["Chemex"].exists, "the switch is off: no other advanced method")
        attach(app, "method menu, V60 brew, advanced off")
        app.buttons["V60"].firstMatch.tap()
        XCTAssertTrue(app.buttons["brew-save"].isEnabled, "the V60 repeat can be saved")
    }

    /// M9-T6, the fully automatic machine: two pick lists, strength and amount, in place of dose, water, grinder
    /// and grind setting; a blank form starts both at the middle step; the saved positions are the next start values.
    @MainActor
    func testAFullyAutomaticBrewHasTheTwoWheelsAndTheNextBrewStartsFromThem() throws {
        try machineBrew(method: "Fully automatic machine")
    }

    /// M9-T6, the pod or capsule machine: the same two wheels.
    @MainActor
    func testAPodMachineBrewHasTheTwoWheelsAndTheNextBrewStartsFromThem() throws {
        try machineBrew(method: "Pod or capsule machine")
    }

    @MainActor
    private func machineBrew(method: String) throws {
        let app = UITestKit.launch(screen: "shelf")
        XCTAssertTrue(app.buttons.matching(identifier: "home-bag-tile").firstMatch.waitForExistence(timeout: 30), "the shelf did not appear")
        // The fixture's second bag has no brew: a blank form, with nothing to copy.
        let tiles = app.buttons.matching(identifier: "home-bag-tile").allElementsBoundByIndex.sorted { $0.frame.minX < $1.frame.minX }
        XCTAssertEqual(tiles.count, 2, "the fixture has two bags")
        XCTAssertTrue(UITestKit.openBag(fromTile: tiles[1], in: app), "one tap on the tile did not open the bag")
        let addBrew = UITestKit.element("shelf-entry-brew", in: app)
        XCTAssertTrue(UITestKit.scrollUntilHittable(addBrew, in: app), "the bag screen has no Add Brew in reach")
        addBrew.tap()
        let save = app.buttons["brew-save"]
        XCTAssertTrue(save.waitForExistence(timeout: 15), "the brew form did not open")
        XCTAssertFalse(UITestKit.element("brew-started-from", in: app).exists, "a first brew copies nothing")
        XCTAssertFalse(UITestKit.element("brew-machine-strength", in: app).exists, "no wheel before a machine method is chosen")

        pick(method, from: "brew-method", in: app)
        let strength = UITestKit.element("brew-machine-strength", in: app)
        let amount = UITestKit.element("brew-machine-amount", in: app)
        XCTAssertTrue(strength.waitForExistence(timeout: 10), "\(method): no strength wheel")
        XCTAssertTrue(amount.exists, "\(method): no amount wheel")
        for gone in ["brew-dose", "brew-water", "brew-ratio", "brew-grinder", "brew-grind"] {
            XCTAssertFalse(UITestKit.element(gone, in: app).exists, "\(method): \(gone) is still on the form")
        }
        // VoiceOver reads the title and the step's name; the middle step is the start of a blank form (inferred:
        // the reference set has no recipe for a machine method).
        XCTAssertTrue(strength.label.hasPrefix("Strength"), strength.label)
        XCTAssertTrue(amount.label.hasPrefix("Amount"), amount.label)
        XCTAssertTrue(waitForValue("Medium", of: "brew-machine-strength", in: app), "strength: \(value(of: "brew-machine-strength", in: app))")
        XCTAssertTrue(waitForValue("Coffee", of: "brew-machine-amount", in: app), "amount: \(value(of: "brew-machine-amount", in: app))")
        attach(app, "wheels, \(method)")

        // Closed values only: a menu of the vocabulary's steps.
        openMenu("brew-machine-strength", in: app)
        XCTAssertTrue(app.buttons["Extra strong"].firstMatch.waitForExistence(timeout: 10), "the strength menu did not open")
        XCTAssertTrue(app.buttons["Mild"].firstMatch.exists)
        // Close the menu by choosing what is chosen, then pick another step on each wheel.
        app.buttons["Medium"].firstMatch.tap()
        pick("Strong", from: "brew-machine-strength", in: app)
        pick("Long", from: "brew-machine-amount", in: app)
        XCTAssertEqual(app.textFields.count + app.textViews.count + app.secureTextFields.count + app.searchFields.count, 0, "no typed text")

        XCTAssertTrue(save.isEnabled, "a machine brew can be saved")
        save.tap()
        let later = app.buttons["rating-later"]
        XCTAssertTrue(later.waitForExistence(timeout: 15), "the rating did not follow the save")
        later.tap()

        // The previous brew's wheel positions are the start values of the next: "Repeat Last Brew" copies them. (The
        // bag screen's Add Brew opens a blank form with the bag's last method, M14-T36, so its wheels start at the
        // middle step like the reference values of the other methods; ADR 0071 addendum M9-T5 to M9-T7, point 3.)
        let repeatLast = UITestKit.element("shelf-entry-repeat-last", in: app)
        XCTAssertTrue(repeatLast.waitForExistence(timeout: 15), "the rating did not close, or the bag has no Repeat")
        XCTAssertTrue(UITestKit.scrollUntilHittable(repeatLast, in: app), "Repeat Last Brew is not in reach")
        repeatLast.tap()
        XCTAssertTrue(save.waitForExistence(timeout: 15), "the brew form did not open again")
        XCTAssertTrue(UITestKit.element("brew-started-from", in: app).waitForExistence(timeout: 10), "the form does not say it was copied")
        XCTAssertTrue(waitForValue(method, of: "brew-method", in: app), "the method of the repeat: \(value(of: "brew-method", in: app))")
        XCTAssertTrue(waitForValue("Strong", of: "brew-machine-strength", in: app), "strength: \(value(of: "brew-machine-strength", in: app))")
        XCTAssertTrue(waitForValue("Long", of: "brew-machine-amount", in: app), "amount: \(value(of: "brew-machine-amount", in: app))")
        XCTAssertTrue(save.isEnabled, "the repeat can be saved with no further input")
        app.buttons["brew-cancel"].tap()

        // M9-T7: the bag's brew list names the steps where another brew has its numbers.
        let brews = UITestKit.element("shelf-entry-brews", in: app)
        XCTAssertTrue(brews.waitForExistence(timeout: 15), "the bag has no link to its brews")
        XCTAssertTrue(UITestKit.scrollUntilHittable(brews, in: app), "the link to the brews is not in reach")
        brews.tap()
        let row = app.buttons.matching(identifier: "brew-list-row").firstMatch
        XCTAssertTrue(row.waitForExistence(timeout: 15), "the brew list did not open")
        XCTAssertTrue(row.label.contains("Strong, Long"), "the newest brew's row: \(row.label)")
        attach(app, "brew list, \(method)")
    }
}
