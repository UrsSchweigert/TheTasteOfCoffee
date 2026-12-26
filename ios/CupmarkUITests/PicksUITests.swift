import XCTest

/// "Picks" on Explore with the made-up lists of `-CupmarkUITestLists`: a free person opens the newest list and one of
/// its coffees, and a locked older list opens the plans.
final class PicksUITests: XCTestCase {
    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    @MainActor
    func testAFreePersonOpensTheFreeListAndTheLockedListOpensThePlans() throws {
        let app = UITestKit.launch(screen: "explore", extraArguments: [
            "-CupmarkUITestEntitlement", "free", "-CupmarkUITestRankings", "ok", "-CupmarkUITestLists", "ok",
        ])
        let free = app.buttons["picks-row"]
        XCTAssertTrue(UITestKit.scrollUntilHittable(free, in: app), "no free list")
        XCTAssertTrue(free.label.contains("Test pick, newest"), free.label)
        XCTAssertTrue(free.label.contains("Editorial"), free.label)
        let locked = app.buttons["picks-row-locked"]
        XCTAssertTrue(UITestKit.scrollUntilHittable(locked, in: app), "no locked list")
        XCTAssertEqual(locked.value as? String, "Locked", "VoiceOver says the list is locked")
        locked.tap()
        let notNow = app.buttons["paywall-not-now"]
        XCTAssertTrue(notNow.waitForExistence(timeout: 15), "the plans did not open")
        let editorial = UITestKit.element("paywall-features-editorial", in: app)
        XCTAssertTrue(editorial.waitForExistence(timeout: 10), "the plans do not name the lists")
        XCTAssertTrue(editorial.label.contains("Older Picks lists"), editorial.label)
        notNow.tap()

        XCTAssertTrue(UITestKit.scrollUntilHittable(free, in: app), "back on Explore")
        free.tap()
        let coffees = app.buttons.matching(identifier: "picks-coffee")
        XCTAssertTrue(coffees.firstMatch.waitForExistence(timeout: 15), "the list did not open")
        XCTAssertEqual(coffees.count, 2)
        let named = NSPredicate(format: "label CONTAINS %@", "Cupmark Test Blend")
        expectation(for: named, evaluatedWith: coffees.firstMatch)
        waitForExpectations(timeout: 15)
        coffees.firstMatch.tap()
        XCTAssertTrue(UITestKit.element("explore-bean", in: app).waitForExistence(timeout: 15), "the coffee page did not open")
    }
}
