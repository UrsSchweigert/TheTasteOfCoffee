import XCTest

/// The bag pop-in on the Home (M14-T60): a bag whose look is finished shows no ghost, also after the app goes to the
/// background and comes back. The ghost is a DEBUG-only element `<prefix>-ghost` (`BagPopInMarker`), present only while
/// a bag shows its ghost outline; the bags' looks come from the same fixture as the look tests.
final class BagPopInUITests: XCTestCase {
    /// The fixture of the look tests: the bags have their own label photo and a package look.
    private static let lookArguments = ["-CupmarkUITestLabelPhoto", "-CupmarkUITestPackageLook"]
    /// The UI-test switch that draws the markers of the bag views (`BagFigureMarker.argument`, DEBUG only).
    private static let markers = "-CupmarkUITestBagMarkers"
    private static let ghostIdentifier = "home-bag-ghost"
    private static let slowLook = "-CupmarkUITestSlowLook"

    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    @MainActor
    func testAFinishedLookShowsNoGhostAfterTheAppComesBack() throws {
        let app = UITestKit.launch(
            screen: "shelf",
            extraArguments: BagPopInUITests.lookArguments + [BagPopInUITests.markers]
        )
        let first = app.descendants(matching: .any).matching(identifier: "home-bag-tile").firstMatch
        XCTAssertTrue(first.waitForExistence(timeout: 30), "the Home shows no bag")

        // The looks settle: no ghost stays on the page for two seconds in a row.
        XCTAssertTrue(waitForNoGhost(app, seconds: 2, timeout: 60), "a bag with a finished look still shows its ghost")

        // The app goes to the background and comes back: the finished bags show no ghost again, and nothing is replayed.
        XCUIDevice.shared.press(.home)
        XCTAssertTrue(app.wait(for: .runningBackgroundSuspended, timeout: 10) || app.wait(for: .runningBackground, timeout: 10))
        app.activate()
        XCTAssertTrue(first.waitForExistence(timeout: 30), "the Home is not back after the return")
        XCTAssertTrue(waitForNoGhost(app, seconds: 3, timeout: 15), "a ghost came back after the app returned")
    }

    @MainActor
    func testAGhostShowsWhileABagsLookIsStillMadeAndGoesAfterIt() throws {
        // The looks are held for three seconds (`-CupmarkUITestSlowLook`, DEBUG only): the bags wear their ghost meanwhile.
        let app = UITestKit.launch(
            screen: "shelf",
            extraArguments: BagPopInUITests.lookArguments + [BagPopInUITests.markers, BagPopInUITests.slowLook]
        )
        let ghost = app.descendants(matching: .any).matching(identifier: BagPopInUITests.ghostIdentifier).firstMatch
        XCTAssertTrue(ghost.waitForExistence(timeout: 20), "no ghost while a look is still made")
        XCTAssertTrue(waitForNoGhost(app, seconds: 2, timeout: 60), "the ghost stays after the look is made")
    }

    /// True when no ghost element is on the screen for `seconds` in a row, within `timeout`.
    ///
    /// The dwell is the claim itself ("no ghost comes back"), so it stays a bounded wait for a gap in the ghost's
    /// presence: the ghost is a DEBUG element that exists only while a bag shows it, and no positive sign of "the look is
    /// finished" exists without a change of the app outside the UI-test support. It polls on the run loop, no sleep.
    @MainActor
    private func waitForNoGhost(_ app: XCUIApplication, seconds: TimeInterval, timeout: TimeInterval) -> Bool {
        var clearSince: Date?
        return UITestKit.poll(timeout: timeout, interval: 0.25) {
            let ghosts = app.descendants(matching: .any).matching(identifier: BagPopInUITests.ghostIdentifier).count
            guard ghosts == 0 else {
                clearSince = nil
                return false
            }
            let since = clearSince ?? Date()
            clearSince = since
            return Date().timeIntervalSince(since) >= seconds
        }
    }
}
