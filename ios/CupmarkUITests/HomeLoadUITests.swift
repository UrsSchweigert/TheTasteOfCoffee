import XCTest

/// The title screen settles in one step (M14-T48): what a read fills in after the first draw (the nearby strips, the
/// roaster row, "Highlight of the day", the community bags) is held back behind places of its final height and
/// appears together, once; the same answer again changes nothing; a section slower than the time limit fills its own
/// place without moving the others. These launches keep the animations on (the reveal is what they look at) and
/// switch Reduce Motion on through the launch argument, so the reveal is a plain fade with no slide. Nothing is typed
/// (invariant 1).
final class HomeLoadUITests: XCTestCase {
    private static let tolerance: CGFloat = 0.5

    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    @MainActor
    private func launch(extra: [String] = [], animations: Bool = true) -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = [
            UITestKit.screenArgument, "shelf", "-CupmarkNoParticles",
            "-CupmarkUITestNearby", "places", "-CupmarkUITestCataloguePick", "ok",
            "-CupmarkUITestEntitlement", "subscribed", "-CupmarkUITestRankings", "ok",
            "-CupmarkUITestReduceMotion", UITestKit.trafficArgument,
            "-AppleLanguages", "(en)", "-AppleLocale", "en_US",
        ] + extra + (animations ? [] : [UITestKit.noAnimationsArgument])
        app.launch()
        return app
    }

    @MainActor
    private func element(_ identifier: String, in app: XCUIApplication) -> XCUIElement {
        UITestKit.element(identifier, in: app)
    }

    /// The frames of `identifiers` now; a missing element is `.null`.
    @MainActor
    private func frames(_ identifiers: [String], in app: XCUIApplication) -> [String: CGRect] {
        var result: [String: CGRect] = [:]
        for identifier in identifiers {
            let found = element(identifier, in: app)
            result[identifier] = found.exists ? found.frame : .null
        }
        return result
    }

    @MainActor
    private func assertSame(_ first: [String: CGRect], _ later: [String: CGRect], _ what: String) {
        for (identifier, frame) in first {
            let other = later[identifier] ?? .null
            XCTAssertFalse(other.isNull, "\(what): \(identifier) went away")
            XCTAssertEqual(other.minX, frame.minX, accuracy: Self.tolerance, "\(what): \(identifier) moved sideways")
            XCTAssertEqual(other.minY, frame.minY, accuracy: Self.tolerance, "\(what): \(identifier) moved: \(frame) then \(other)")
            XCTAssertEqual(other.height, frame.height, accuracy: Self.tolerance, "\(what): \(identifier) changed its height")
        }
    }

    /// The nearby head, its strip and the roaster row come in the same step, and from then on nothing on the screen
    /// moves: the first frame seen is the last one (Reduce Motion: a fade, no slide).
    @MainActor
    func testTheHeldSectionsAppearTogetherOnceAndThenStayWhereTheyAre() throws {
        let app = launch()
        XCTAssertTrue(app.buttons["shelf-scan"].waitForExistence(timeout: 30), "the shelf did not appear")
        let lookup = element("home-explore-near", in: app)
        XCTAssertTrue(lookup.waitForExistence(timeout: 15), "the held group did not appear")
        // In the same step as the roaster row: the nearby head and its tiles.
        let head = element("nearby-roasters-header", in: app)
        let tiles = app.buttons.matching(NSPredicate(format: "identifier == 'nearby-tile' OR (identifier BEGINSWITH 'nearby-roaster-' AND NOT identifier ENDSWITH '-credit')"))
        XCTAssertTrue(head.exists, "the nearby head came after the roaster row")
        XCTAssertGreaterThan(tiles.count, 0, "the nearby tiles came after the roaster row")
        XCTAssertFalse(element("nearby-searching", in: app).exists, "a searching card showed: the strip was not held")
        let watched = ["home-your-week", "nearby-roasters-header", "home-explore-near"]
        let first = frames(watched, in: app)
        // Watched until the positive sign that the held answers are all in (the stub answered every request, the reveal
        // has run): the frames are the same at every look on the way, and at five looks (a second) in a row after it.
        var calm = 0
        UITestKit.poll(timeout: 10, interval: 0.2) {
            assertSame(first, frames(watched, in: app), "after the first draw")
            let answered = UITestKit.waitForStubAnswers(in: app, timeout: 0)
            calm = answered ? calm + 1 : 0
            return calm >= 5
        }
        XCTAssertGreaterThanOrEqual(calm, 5, "the stub did not finish its answers")
        // Further down, the rest of the group is there without a wait of its own.
        XCTAssertTrue(UITestKit.scrollUntilHittable(element("home-new-today-header", in: app), in: app), "Highlight of the day")
        XCTAssertGreaterThan(app.buttons.matching(identifier: "home-new-today-card").count, 0, "its bags")
        XCTAssertTrue(UITestKit.scrollUntilHittable(app.buttons["home-explore-community"], in: app), "Community")
        XCTAssertGreaterThan(app.buttons.matching(identifier: "home-community-bag").count, 0, "the community bags")
    }

    /// The app goes to the background and comes back the same day: the day's coffees are the held answer, so the
    /// highlight's bags are the same ones in the same places and nothing on the screen moves.
    @MainActor
    func testTheHighlightDoesNotChangeWhenTheAppComesBackTheSameDay() throws {
        let app = launch()
        let header = element("home-new-today-header", in: app)
        // The header can start below the rows the list has built (the community tags under the shelf make the top taller):
        // scroll until it is there, then to the middle.
        XCTAssertTrue(element("home-your-week", in: app).waitForExistence(timeout: 30), "the title screen")
        XCTAssertTrue(UITestKit.scrollUntilHittable(header, in: app), "Highlight of the day")
        XCTAssertTrue(UITestKit.scrollToMiddle(header, in: app), "Highlight of the day in reach")
        let cards = app.buttons.matching(identifier: "home-new-today-card")
        XCTAssertEqual(cards.count, 3)
        let labels = cards.allElementsBoundByIndex.map(\.label)
        let watched = ["home-new-today-header", "home-community-header"]
        let first = frames(watched, in: app)
        let cardFrames = cards.allElementsBoundByIndex.map(\.frame)
        // Watched until the positive sign that every request is answered, at five looks (a second) in a row.
        var calm = 0
        UITestKit.poll(timeout: 10, interval: 0.2) {
            assertSame(first, frames(watched, in: app), "while the screen stays")
            calm = UITestKit.waitForStubAnswers(in: app, timeout: 0) ? calm + 1 : 0
            return calm >= 5
        }
        XCTAssertGreaterThanOrEqual(calm, 5, "the stub did not finish its answers")

        XCUIDevice.shared.press(.home)
        XCTAssertTrue(app.wait(for: .runningBackground, timeout: 10) || app.wait(for: .runningBackgroundSuspended, timeout: 10))
        app.activate()
        XCTAssertTrue(app.wait(for: .runningForeground, timeout: 10))
        XCTAssertTrue(header.waitForExistence(timeout: 10))
        UITestKit.waitUntilSettled(timeout: 4) { frames(watched, in: app) }
        XCTAssertEqual(cards.allElementsBoundByIndex.map(\.label), labels, "the same coffees")
        for (index, frame) in cardFrames.enumerated() {
            let now = cards.element(boundBy: index).frame
            XCTAssertEqual(now.minX, frame.minX, accuracy: Self.tolerance, "bag \(index) moved")
            XCTAssertEqual(now.minY, frame.minY, accuracy: Self.tolerance, "bag \(index) moved")
        }
        assertSame(first, frames(watched, in: app), "back in the foreground")
    }

    /// "Highlight of the day" answers late (M14-T78): its place is never empty, a skeleton of the board stands there from
    /// the first draw (no spinner), and when its coffees come they fill that place: Community under it does not move.
    @MainActor
    func testASlowHighlightFillsItsOwnPlaceWithoutMovingCommunity() throws {
        let app = launch(extra: ["-CupmarkUITestSlowDaily", "11"])
        XCTAssertTrue(app.buttons["shelf-scan"].waitForExistence(timeout: 30), "the shelf did not appear")
        let community = element("home-community-header", in: app)
        XCTAssertTrue(UITestKit.scrollToMiddle(community, in: app), "Community appears at the time limit")
        let header = element("home-new-today-header", in: app)
        XCTAssertTrue(header.exists, "the head stays while the coffees are fetched")
        XCTAssertTrue(element("home-new-today-skeleton", in: app).exists, "the skeleton holds the place")
        XCTAssertEqual(app.buttons.matching(identifier: "home-new-today-card").count, 0)
        XCTAssertFalse(app.activityIndicators.firstMatch.exists, "no spinner in the held place")
        let before = community.frame
        XCTAssertTrue(app.buttons.matching(identifier: "home-new-today-card").firstMatch.waitForExistence(timeout: 30), "the highlight came")
        // Positive sign: the frame of Community stands still after the highlight came, then it is compared.
        XCTAssertEqual(UITestKit.settledFrame(of: community).minY, before.minY, accuracy: Self.tolerance, "Community moved when the highlight came")
    }
}
