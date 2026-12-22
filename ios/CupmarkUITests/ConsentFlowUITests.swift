import XCTest

/// The consent screen of the lawyer preview (ADR 0112, 0113; `-CupmarkUITestLawyerPreview on`) on the stubbed network
/// (`-CupmarkUITestSharingNetwork`): where it stands in the flow, that nothing is ticked at first, that one box never ticks
/// another, that Continue works with nothing ticked and leaves a working local-only app that uploads nothing, and that all
/// three ticked start the uploads. Every write the stub gets is a marker (`/shelf#post`, `/profile#put-answers-000`).
/// Nothing is typed (invariant 1).
final class ConsentFlowUITests: XCTestCase {
    private let build = ["-CupmarkUITestLawyerPreview", "on"]
    private let empty = "-CupmarkUITestEmptyShelf"
    private var taps = 0

    override func setUpWithError() throws {
        continueAfterFailure = false
        taps = 0
    }

    @MainActor
    private func traffic(_ app: XCUIApplication) -> String {
        UITestKit.element("ui-test-stub-traffic", in: app).label
    }

    @MainActor
    private func box(_ name: String, in app: XCUIApplication) -> XCUIElement {
        UITestKit.element("consent-box-\(name)", in: app)
    }

    @MainActor
    private func state(_ element: XCUIElement) -> String {
        element.value as? String ?? ""
    }

    /// The consent screen is up with its title and every control, nothing ticked, no Skip and no "agree all".
    @MainActor
    private func assertScreenAndNothingTicked(_ app: XCUIApplication) {
        let title = UITestKit.element("consent-title", in: app)
        XCTAssertTrue(title.waitForExistence(timeout: 30), "the consent screen did not appear")
        XCTAssertEqual(title.label, "Coffee gets better together")
        XCTAssertTrue(UITestKit.element("consent-mission", in: app).exists)
        for line in ["add", "shelf", "who", "use", "change"] {
            XCTAssertTrue(UITestKit.element("consent-line-\(line)", in: app).exists, "the line \(line)")
        }
        XCTAssertTrue(UITestKit.element("consent-line-who", in: app).label.contains("at least 5 different people"))
        for name in ["community", "shelf", "roasters"] {
            XCTAssertEqual(state(box(name, in: app)), "Not ticked", "\(name) is unticked at first")
        }
        XCTAssertEqual(UITestKit.element("consent-offers", in: app).value as? String, "0", "the offers switch is off at first")
        let proceed = app.buttons["consent-continue"]
        XCTAssertTrue(proceed.exists)
        XCTAssertTrue(proceed.isEnabled, "Continue is always possible")
        XCTAssertFalse(app.buttons["onboarding-skip"].exists, "no Skip")
        XCTAssertFalse(app.buttons.matching(NSPredicate(format: "label CONTAINS[c] 'agree to all' OR label CONTAINS[c] 'accept all'")).firstMatch.exists, "no agree-all control")
        XCTAssertFalse(app.textFields.firstMatch.exists, "nothing is typed")
    }

    // MARK: - The order, and nothing ticked

    @MainActor
    func testTheScreenComesBeforeSignInAndNothingTickedGivesAWorkingLocalOnlyApp() throws {
        let app = UITestKit.launch(
            screen: "sign-in",
            extraArguments: [UITestKit.signInSucceedsArgument, empty, UITestKit.trafficArgument] + build + ["-CupmarkUITestSharingNetwork", "new"]
        )

        // Onboarding page one first; no sign-in button and no request yet.
        let next = app.buttons["onboarding-next"]
        XCTAssertTrue(next.waitForExistence(timeout: 30), "onboarding page one is first")
        XCTAssertFalse(app.buttons["sign-in-with-apple"].exists, "Sign in with Apple comes after the consent screen")
        next.tap()

        assertScreenAndNothingTicked(app)
        XCTAssertFalse(app.buttons["sign-in-with-apple"].exists, "no sign-in before the screen is left")
        XCTAssertTrue(traffic(app).hasPrefix("0/0"), "no request before the screen is left: \(traffic(app))")

        // One box never ticks another.
        let community = box("community", in: app)
        community.tap()
        XCTAssertEqual(state(community), "Ticked")
        XCTAssertEqual(state(box("shelf", in: app)), "Not ticked")
        XCTAssertEqual(state(box("roasters", in: app)), "Not ticked")
        XCTAssertEqual(UITestKit.element("consent-offers", in: app).value as? String, "0")
        community.tap()
        XCTAssertEqual(state(community), "Not ticked")

        // Continue with nothing ticked: the sign-in screen follows, still no request.
        app.buttons["consent-continue"].tap()
        let signIn = app.buttons["sign-in-with-apple"]
        XCTAssertTrue(signIn.waitForExistence(timeout: 15), "the sign-in screen follows the consent screen")
        XCTAssertTrue(traffic(app).hasPrefix("0/0"), "no request before sign-in: \(traffic(app))")
        signIn.tap()

        // Signed in: the profile is made from the answers on the phone, with no screen in between.
        XCTAssertTrue(app.buttons["shelf-settings"].waitForExistence(timeout: 30), "the home screen did not follow")
        XCTAssertFalse(UITestKit.element("consent", in: app).exists, "the screen is not asked twice")
        XCTAssertTrue(UITestKit.waitForStubAnswers(paths: ["put-answers-000": 1, "put-offers-0": 1], in: app), "the profile write carries the answers: \(traffic(app))")
        XCTAssertFalse(traffic(app).contains("#post"), "no coffee, bag or brew was uploaded: \(traffic(app))")
    }

    @MainActor
    func testAPersonWhoLeavesOnTheScreenSeesItAgainAtTheNextStart() throws {
        let args = [UITestKit.signInSucceedsArgument, empty, UITestKit.trafficArgument] + build + ["-CupmarkUITestSharingNetwork", "new"]
        let first = UITestKit.launch(screen: "sign-in", extraArguments: args)
        XCTAssertTrue(first.buttons["onboarding-next"].waitForExistence(timeout: 30))
        first.buttons["onboarding-next"].tap()
        assertScreenAndNothingTicked(first)
        first.terminate()

        // Nothing is kept before Continue: the same start, from page one.
        let second = UITestKit.launch(screen: "sign-in", extraArguments: args)
        XCTAssertTrue(second.buttons["onboarding-next"].waitForExistence(timeout: 30), "page one again")
        XCTAssertFalse(second.buttons["sign-in-with-apple"].exists)
    }

    // MARK: - A person who is signed in already

    @MainActor
    private func launchSignedInWithoutAnswers() -> XCUIApplication {
        UITestKit.launch(
            screen: "shelf",
            extraArguments: [UITestKit.trafficArgument] + build + ["-CupmarkUITestSharingNetwork", "existing"]
        )
    }

    @MainActor
    func testAPersonWithOldAnswersSeesTheScreenAndNotTheShelfStatisticsSheet() throws {
        let app = UITestKit.launch(
            screen: "shelf",
            extraArguments: [UITestKit.trafficArgument, "-CupmarkUITestShelfStatisticsChoice", "on"] + build
                + ["-CupmarkUITestSharingNetwork", "old-answers"]
        )
        assertScreenAndNothingTicked(app)
        XCTAssertFalse(UITestKit.element("shelf-statistics-choice", in: app).exists, "the screen asks it")
        app.buttons["consent-continue"].tap()
        XCTAssertTrue(UITestKit.waitForStubAnswers(paths: ["put-answers-000": 1], in: app), "the answers were written: \(traffic(app))")
        XCTAssertTrue(app.buttons["home-add-brew"].waitForExistence(timeout: 30), "the home screen did not follow")
        XCTAssertFalse(UITestKit.element("shelf-statistics-choice-title", in: app).waitForExistence(timeout: 3), "no second question")
        XCTAssertFalse(traffic(app).contains("#post"), "nothing was uploaded: \(traffic(app))")
    }

    @MainActor
    private func brewAndRate(_ app: XCUIApplication) {
        let addBrew = app.buttons["home-add-brew"]
        XCTAssertTrue(addBrew.waitForExistence(timeout: 30), "the home screen did not appear")
        addBrew.tap()
        taps += 1
        let save = app.buttons["brew-save"]
        XCTAssertTrue(save.waitForExistence(timeout: 15), "the brew form did not open")
        save.tap()
        taps += 1
        let pill = app.buttons["rating-save-pill"]
        XCTAssertTrue(pill.waitForExistence(timeout: 15), "the rating did not open")
        UITestKit.scoreOverall(in: app)
        taps += 1
        let enabled = XCTNSPredicateExpectation(predicate: NSPredicate(format: "isEnabled == true"), object: pill)
        XCTAssertEqual(XCTWaiter().wait(for: [enabled], timeout: 10), .completed, "Overall did not enable Save")
        pill.tap()
        taps += 1
        XCTAssertTrue(UITestKit.element("rating-result", in: app).waitForExistence(timeout: 15), "the rating did not close")
    }

    @MainActor
    func testAPersonWithNoAnswerSeesTheScreenOnceThenLogsAndRatesWithoutAnyUpload() throws {
        let app = launchSignedInWithoutAnswers()
        assertScreenAndNothingTicked(app)
        app.buttons["consent-continue"].tap()

        // The shelf, local-only: the repeat brew path is still four taps and nothing leaves the phone.
        XCTAssertTrue(UITestKit.waitForStubAnswers(paths: ["put-answers-000": 1], in: app), "the answers were written: \(traffic(app))")
        brewAndRate(app)
        XCTAssertEqual(taps, 4, "the repeat brew path is four taps")
        XCTAssertTrue(UITestKit.waitForCalm { traffic(app) }, "the stub's traffic did not come to rest")
        for upload in ["/brews#post", "/brews#put", "/shelf#post", "/shelf#put", "/beans#post", "/recipes#post"] {
            XCTAssertFalse(traffic(app).contains(upload), "\(upload) was sent in local-only mode: \(traffic(app))")
        }
        XCTAssertFalse(UITestKit.element("consent", in: app).exists)
    }

    @MainActor
    func testAllThreeBoxesStartTheUploads() throws {
        let app = launchSignedInWithoutAnswers()
        assertScreenAndNothingTicked(app)
        for name in ["community", "shelf", "roasters"] {
            box(name, in: app).tap()
            XCTAssertEqual(state(box(name, in: app)), "Ticked")
        }
        app.buttons["consent-continue"].tap()
        XCTAssertTrue(UITestKit.waitForStubAnswers(paths: ["put-answers-111": 1], in: app), "the answers were written: \(traffic(app))")

        brewAndRate(app)
        XCTAssertEqual(taps, 4)
        XCTAssertTrue(UITestKit.waitForStubAnswers(paths: ["/brews#post": 1], in: app), "with all three the brew is uploaded: \(traffic(app))")
    }
}
