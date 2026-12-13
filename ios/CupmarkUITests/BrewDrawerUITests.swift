import XCTest

/// The Add Brew drawer (M14-T69) and the countdown of its timer (M14-T68) on the `shelf` launch, in English (`UITestKit`).
/// The target is picked on a wheel and the timer counts down from it; nothing is typed (invariant 1). The drawer's
/// screenshot is attached (`lifetime` kept) so the result can be read from the test's result bundle.
final class BrewDrawerUITests: XCTestCase {
    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    /// Add Brew opens the drawer; the timer's target is picked on the wheel; Start counts down from it; Reset keeps it.
    @MainActor
    func testTheCountdownTargetIsPickedOnTheWheelAndTheTimerCountsDownFromIt() throws {
        let app = UITestKit.launch(screen: "shelf")
        let addBrew = app.buttons["home-add-brew"]
        XCTAssertTrue(addBrew.waitForExistence(timeout: 30), "the home screen did not appear")
        addBrew.tap()
        let save = app.buttons["brew-save"]
        XCTAssertTrue(save.waitForExistence(timeout: 15), "the brew form did not open")
        UITestKit.waitUntilSettled(save)
        let opened = XCTAttachment(screenshot: app.screenshot())
        opened.name = "brew-drawer-open"
        opened.lifetime = .keepAlways
        add(opened)

        // The target row: open the wheel of the target and pick one minute.
        let target = UITestKit.element("brew-timer-target", in: app)
        XCTAssertTrue(UITestKit.scrollUntilHittable(target, in: app), "the target row is not in reach")
        target.tap()
        // The sheet's own Done button shows that it is open; its one picker wheel is the target's.
        let done = app.buttons["brew-countdown-done"]
        XCTAssertTrue(done.waitForExistence(timeout: 10), "the wheel of the target did not open")
        let wheel = app.pickerWheels.firstMatch
        XCTAssertTrue(wheel.waitForExistence(timeout: 10), "the target sheet has no wheel")
        wheel.adjust(toPickerWheelValue: "1:00")
        done.tap()
        let chosen = UITestKit.element("brew-timer-target", in: app)
        XCTAssertTrue(chosen.waitForExistence(timeout: 10))
        XCTAssertTrue((chosen.value as? String ?? "").contains("1 minute"), "the target row shows the chosen minute: \(String(describing: chosen.value))")

        // Start: the readout says time left, and it is less than the target after a moment.
        let start = app.buttons["brew-timer-start"]
        XCTAssertTrue(UITestKit.scrollUntilHittable(start, in: app), "Start is not in reach")
        start.tap()
        let stop = app.buttons["brew-timer-stop"]
        XCTAssertTrue(stop.waitForExistence(timeout: 10), "the timer did not start")
        let readout = UITestKit.element("brew-timer-readout", in: app)
        XCTAssertTrue((readout.value as? String ?? "").contains("left"), "the readout counts down: \(String(describing: readout.value))")
        let started = readout.value as? String
        XCTAssertTrue(UITestKit.poll(timeout: 10, interval: 0.5) { (readout.value as? String) != started }, "the readout did not count down")
        let drawer = XCTAttachment(screenshot: app.screenshot())
        drawer.name = "brew-drawer-counting-down"
        drawer.lifetime = .keepAlways
        add(drawer)
        stop.tap()

        // Stop: the brew time is the elapsed time, shown without "left".
        XCTAssertTrue(UITestKit.element("brew-timer-start", in: app).waitForExistence(timeout: 10), "Stop did not stop the timer")
        XCTAssertFalse((UITestKit.element("brew-timer-readout", in: app).value as? String ?? "").contains("left"))
        // The target stays after a stop, and the target row is only changed before the start.
        XCTAssertTrue((UITestKit.element("brew-timer-target", in: app).value as? String ?? "").contains("1 minute"))
    }
}
