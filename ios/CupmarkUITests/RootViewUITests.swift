import XCTest

/// The app started through `RootView` on a stub network (M19-T57, assessment C7). Every other UI test shows one screen
/// on its own; these four start where the app starts and walk the real chain: `RootView`, `AuthGate`, `AuthModel` and
/// `AuthSession`, `SyncHost`, onboarding, the shelf and the brew and rating screens, on an in-memory store and the stub
/// API (`UITestAPI`: recorded answers, compiled in Debug builds only, no network). The launches are the `sign-in` and
/// `shelf` screens plus `UITestRootMode`'s arguments (`-CupmarkUITestSignInSucceeds`, `-CupmarkUITestSessionExpired`,
/// `-CupmarkUITestOffline`). Nothing is typed (invariant 1); nothing waits for a fixed time: each step waits for the
/// next screen's own element.
final class RootViewUITests: XCTestCase {
    private let empty = "-CupmarkUITestEmptyShelf"
    private let pick = ["-CupmarkUITestCataloguePick", "ok"]
    private let pickCountry = "01JD00000000000000000000K5"
    private let pickRoaster = "01JD00000000000000000000R5"
    private let pickCoffee = "01JD00000000000000000000P1"

    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    /// Add Brew, Save, Overall, Save on the home screen: the brew is written to the local store and rated, and the
    /// result card shows. The first brew of a bag has no earlier brew to copy, so it picks the method first (two more
    /// taps: the menu and Espresso). Returns the number of taps it took.
    @MainActor
    private func rateOneBrew(in app: XCUIApplication, firstBrewOfTheBag: Bool = false) -> Int {
        var taps = 0
        let addBrew = app.buttons["home-add-brew"]
        XCTAssertTrue(UITestKit.scrollUntilHittable(addBrew, in: app) || addBrew.isHittable, "Add Brew is out of reach")
        addBrew.tap()
        taps += 1
        let save = app.buttons["brew-save"]
        XCTAssertTrue(save.waitForExistence(timeout: 15), "the brew form did not open")
        if firstBrewOfTheBag {
            XCTAssertFalse(save.isEnabled, "a first brew has no method yet")
            let method = UITestKit.element("brew-method", in: app)
            XCTAssertTrue(method.waitForExistence(timeout: 10), "the form has no method picker")
            method.tap()
            taps += 1
            let espresso = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Espresso")).firstMatch
            XCTAssertTrue(espresso.waitForExistence(timeout: 10), "the menu does not offer Espresso")
            UITestKit.waitUntilSettled(espresso, timeout: 2)
            espresso.tap()
            taps += 1
        }
        let enabled = XCTNSPredicateExpectation(predicate: NSPredicate(format: "isEnabled == true"), object: save)
        XCTAssertEqual(XCTWaiter().wait(for: [enabled], timeout: 10), .completed, "the brew cannot be saved")
        save.tap()
        taps += 1
        let pill = app.buttons["rating-save-pill"]
        XCTAssertTrue(pill.waitForExistence(timeout: 15), "the rating did not follow the brew")
        if firstBrewOfTheBag {
            // A first rating of a bag has no earlier scores to fold: every criterion is scored.
            taps += scoreEveryCriterion(in: app, pill: pill)
        } else {
            UITestKit.scoreOverall(in: app)
            taps += 1
        }
        let ready = XCTNSPredicateExpectation(predicate: NSPredicate(format: "isEnabled == true"), object: pill)
        XCTAssertEqual(XCTWaiter().wait(for: [ready], timeout: 10), .completed, "Overall did not enable Save")
        pill.tap()
        taps += 1
        XCTAssertTrue(UITestKit.element("rating-result", in: app).waitForExistence(timeout: 15), "the rating did not close on its result")
        XCTAssertFalse(pill.exists, "the rating did not close")
        return taps
    }

    /// Scores every criterion that still says "Not rated" with the fourth bean, until the Save pill is enabled; the rows
    /// are found by their identifiers, so no list of criteria is written here. Returns the number of taps.
    @MainActor
    private func scoreEveryCriterion(in app: XCUIApplication, pill: XCUIElement) -> Int {
        let unrated = app.descendants(matching: .any)
            .matching(NSPredicate(format: "identifier BEGINSWITH %@", "rating-score-"))
            .matching(NSPredicate(format: "value CONTAINS %@", "Not rated"))
        var taps = 0
        for _ in 0..<30 where !pill.isEnabled {
            let row = unrated.firstMatch
            guard row.exists else {
                // The rows below are not built yet (a lazy list): move down.
                guard UITestKit.swipeUpIfPossible(app) else { break }
                continue
            }
            let identifier = row.identifier
            guard UITestKit.scrollToMiddle(row, in: app, band: 0.15...0.8) else {
                XCTFail("the row \(identifier) did not scroll into view")
                return taps
            }
            AccessibilityVoiceOverTests.tap(bean: 4, of: row)
            taps += 1
            let scored = XCTNSPredicateExpectation(
                predicate: NSPredicate(format: "NOT (value CONTAINS %@)", "Not rated"),
                object: UITestKit.element(identifier, in: app)
            )
            XCTAssertEqual(XCTWaiter().wait(for: [scored], timeout: 10), .completed, "the tap did not score \(identifier)")
        }
        return taps
    }

    /// First launch: signed out, Sign in with Apple (the fake web sheet answers, the token endpoint redeems the code),
    /// the two onboarding screens, then the first-run home screen of the account's empty store. Three taps.
    @MainActor
    func testFirstLaunchSignsInGoesThroughOnboardingAndReachesHome() throws {
        let app = UITestKit.launch(screen: "sign-in", extraArguments: [UITestKit.signInSucceedsArgument, empty] + pick)
        let signIn = app.buttons["sign-in-with-apple"]
        XCTAssertTrue(signIn.waitForExistence(timeout: 30), "the sign-in screen did not appear")
        XCTAssertFalse(app.buttons["onboarding-next"].exists)
        var taps = 0
        signIn.tap()
        taps += 1

        // Onboarding shows once the root has waited for the server's profile (5 s, no pull here).
        let next = app.buttons["onboarding-next"]
        XCTAssertTrue(next.waitForExistence(timeout: 30), "onboarding did not follow the sign-in")
        XCTAssertFalse(signIn.exists, "the sign-in screen is still there")
        next.tap()
        taps += 1
        let finish = app.buttons["onboarding-finish"]
        XCTAssertTrue(finish.waitForExistence(timeout: 10), "the second onboarding screen did not appear")
        finish.tap()
        taps += 1

        let invitation = app.buttons["shelf-scan"]
        XCTAssertTrue(invitation.waitForExistence(timeout: 15), "the home screen did not follow onboarding")
        XCTAssertEqual(invitation.label, "Add your first bag", "a new account starts on the first-run home screen")
        XCTAssertFalse(finish.exists)
        XCTAssertFalse(app.buttons["sign-in-with-apple"].exists)
        XCTAssertFalse(app.textFields.firstMatch.exists, "nothing is typed")
        XCTAssertEqual(taps, 3, "Sign in, Next, Get started")
    }

    /// An account with an empty shelf adds a bag through the pick flow (the stub answers the countries, roasters and
    /// coffees), then brews and rates it: the bag and the brew are in the local store, and the home screen shows them.
    @MainActor
    func testAddABagThenBrewAndRateItThroughTheRealRoot() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: [empty, UITestKit.trafficArgument] + pick)
        let tile = app.buttons["shelf-scan"]
        XCTAssertTrue(tile.waitForExistence(timeout: 30), "the home screen did not appear")
        XCTAssertFalse(app.buttons["home-bag-tile"].exists, "the shelf starts empty")
        tile.tap()
        let entry = app.buttons["scanner-pick-roaster"]
        XCTAssertTrue(entry.waitForExistence(timeout: 30), "the add flow did not offer the pick entry")
        entry.tap()
        let country = app.buttons["catalogue-country-\(pickCountry)"]
        XCTAssertTrue(country.waitForExistence(timeout: 15), "the country list did not appear")
        country.tap()
        let roaster = app.buttons["catalogue-roaster-\(pickRoaster)"]
        XCTAssertTrue(roaster.waitForExistence(timeout: 15), "the roaster list did not appear")
        roaster.tap()
        let coffee = app.buttons["catalogue-coffee-\(pickCoffee)"]
        XCTAssertTrue(coffee.waitForExistence(timeout: 15), "the coffee list did not appear")
        coffee.tap()
        let save = app.buttons["catalogue-confirm-save"]
        XCTAssertTrue(save.waitForExistence(timeout: 15), "the confirm screen did not appear")
        XCTAssertTrue(save.isHittable || UITestKit.scrollUntilHittable(save, in: app), "Add to Shelf is out of reach")
        save.tap()

        // Positive sign: the flow closed and the bag is on the shelf, written to the local store.
        XCTAssertTrue(app.buttons["home-bag-tile"].waitForExistence(timeout: 30), "the new bag is not on the home screen")
        XCTAssertFalse(save.exists, "the add flow did not close")
        XCTAssertFalse(app.buttons["home-cup-shot"].exists, "no brew yet")

        // Add Brew, the method menu, Espresso, Save, one tap for each criterion, Save.
        XCTAssertGreaterThanOrEqual(rateOneBrew(in: app, firstBrewOfTheBag: true), 7)
        XCTAssertTrue(app.buttons["home-cup-shot"].waitForExistence(timeout: 15), "the stored brew did not reach the home screen")
        XCTAssertFalse(app.buttons["sign-in-with-apple"].exists, "the account was signed out on the way")
        XCTAssertFalse(app.textFields.firstMatch.exists, "nothing is typed")
    }

    /// The saved sign-in can no longer be refreshed (Cognito answers `invalid_grant`): the first request of the home
    /// screen ends the session through the real `AuthSession`, and the app shows the sign-in screen with the note that
    /// the sign-in has expired, instead of the shelf.
    @MainActor
    func testAnExpiredSignInEndsOnTheSignInScreenWithItsNote() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: [UITestKit.sessionExpiredArgument, UITestKit.trafficArgument])
        let signIn = app.buttons["sign-in-with-apple"]
        XCTAssertTrue(signIn.waitForExistence(timeout: 30), "the expired session did not lead to the sign-in screen")
        let note = UITestKit.element("sign-in-failure", in: app)
        XCTAssertTrue(note.waitForExistence(timeout: 10), "the sign-in screen does not say why")
        XCTAssertEqual(note.label, "Your sign-in has expired. Please sign in again.")
        XCTAssertFalse(app.buttons["home-bag-tile"].exists, "the shelf is still shown")
        XCTAssertFalse(app.buttons["shelf-scan"].exists, "the home screen is still shown")
        XCTAssertFalse(app.textFields.firstMatch.exists, "nothing is typed")
    }

    /// Start with no connection (every request fails as on a phone without a network): the shelf comes from the local
    /// store, the app stays signed in, and a brew can be saved and rated; nothing waits for the server.
    @MainActor
    func testAnOfflineStartShowsTheLocalShelfAndStillLogsABrew() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: [UITestKit.offlineArgument, UITestKit.trafficArgument])
        XCTAssertTrue(app.buttons["home-bag-tile"].waitForExistence(timeout: 30), "the local shelf did not appear")
        // Positive sign that the network was asked and failed: the stub counted requests, all answered (failed).
        XCTAssertTrue(UITestKit.waitForStubAnswers(in: app), "the app made no request, or one never ended")
        let addBrew = app.buttons["home-add-brew"]
        XCTAssertTrue(UITestKit.isAbsentOnceSettled(app.buttons["sign-in-with-apple"], anchor: addBrew), "the failed requests signed the account out")
        XCTAssertFalse(UITestKit.element("sign-in-failure", in: app).exists)

        XCTAssertEqual(rateOneBrew(in: app), 4, "Add Brew, Save, Overall, Save")
        XCTAssertTrue(app.buttons["home-cup-shot"].waitForExistence(timeout: 15), "the brew written offline did not reach the home screen")
        XCTAssertFalse(app.buttons["sign-in-with-apple"].exists)
    }
}
