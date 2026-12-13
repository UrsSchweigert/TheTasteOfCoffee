import XCTest

/// The title screen's vertical gaps (M14-T45, `docs/design/home-element-system.md`): the distance above every head is
/// `blockGap` (24 pt), and between a head and its first row, and between two rows of one block, `itemGap` (8 pt). It
/// is measured on the smallest supported phone (375 points wide: an iPhone SE class simulator) and holds on every
/// phone at the standard text size, because the tokens do not grow with the text. The scene's top under the gear row is not a
/// gap of the column and is not measured; under a row it is (the banner test). Nothing is typed (invariant 1).
final class HomeGapUITests: XCTestCase {
    private static let tolerance: CGFloat = 0.5
    private static let blockGap: CGFloat = 24
    private static let itemGap: CGFloat = 8

    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    @MainActor
    private func launch(trialBanner: Bool = false) -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = [
            UITestKit.screenArgument, "shelf", UITestKit.noAnimationsArgument, "-CupmarkNoParticles",
            "-CupmarkUITestNearby", "places", "-CupmarkUITestCataloguePick", "ok",
            "-CupmarkUITestEntitlement", trialBanner ? "trial" : "subscribed", "-CupmarkUITestRankings", "ok",
            "-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryL",
            "-AppleLanguages", "(en)", "-AppleLocale", "en_US",
        ]
        if trialBanner {
            // The banner shows with 20 days left; the launch is otherwise the same.
            app.launchArguments += ["-CupmarkUITestTrialDaysLeft", "20"]
        }
        app.launch()
        return app
    }

    /// The frame of the topmost element with this identifier that is not a list cell (a cell takes the identifier of
    /// what it holds and spans the window).
    @MainActor
    private func frame(_ identifier: String, in app: XCUIApplication) -> CGRect? {
        let matches = app.descendants(matching: .any).matching(identifier: identifier)
        var best: CGRect?
        for index in 0..<matches.count {
            let element = matches.element(boundBy: index)
            if element.elementType == .cell || element.frame.isEmpty {
                continue
            }
            if best == nil || element.frame.minY < (best?.minY ?? 0) {
                best = element.frame
            }
        }
        return best
    }

    /// Scrolls from the top until both elements are on the screen together, then returns the distance from the bottom
    /// of `upper` to the top of `lower`; nil when they were never seen together.
    @MainActor
    private func distance(from upper: String, to lower: String, in app: XCUIApplication) -> CGFloat? {
        UITestKit.scrollToTop(app, until: app.buttons["shelf-scan"])
        for _ in 0..<40 {
            if let top = frame(upper, in: app), let bottom = frame(lower, in: app),
               bottom.minY >= top.maxY - Self.tolerance, bottom.minY - top.maxY < 80 {
                return bottom.minY - top.maxY
            }
            if !UITestKit.swipeUpIfPossible(app) {
                break
            }
        }
        return nil
    }

    @MainActor
    func testTheGapsAboveHeadsAndBetweenRowsAreTheTokens() throws {
        let app = launch()
        XCTAssertTrue(app.buttons["shelf-scan"].waitForExistence(timeout: 30), "the shelf did not appear")
        // What is above, what is below, the token, what it is.
        let pairs: [(String, String, CGFloat, String)] = [
            // A head and its first row: itemGap.
            ("home-your-week-header-plate", "home-your-week-plate", Self.itemGap, "Your week head to its card"),
            ("home-new-today-header-plate", "home-new-today-shelf-plate", Self.itemGap, "New today head to its shelf"),
            ("home-collection-header-plate", "shelf-photo-gallery-plate", Self.itemGap, "Your collection head to its first row"),
            // Two rows of one block: itemGap.
            ("shelf-photo-gallery-plate", "shelf-all-bags-plate", Self.itemGap, "the two rows of Your collection"),
            // Above a head: blockGap.
            ("home-your-week-plate", "nearby-roasters-header-plate", Self.blockGap, "Your week to the nearby roasters head"),
            ("home-new-today-shelf-plate", "home-community-header-plate", Self.blockGap, "New today's shelf to the Community head"),
            ("home-community-header-plate", "home-community-shelf-plate", Self.itemGap, "the Community head to its shelf"),
            ("home-explore-community-plate", "home-collection-header-plate", Self.blockGap, "Community to Your collection head"),
            // The nearby block (M14-T45 review): head to strip, and the heads and blocks around it.
            ("nearby-roasters-header-plate", "nearby-roasters-strip-plate", Self.itemGap, "the nearby roasters head to its strip"),
            ("nearby-coffee-shops-header-plate", "nearby-coffee-shops-strip-plate", Self.itemGap, "the coffee shops head to its strip"),
            ("home-lookup-plate", "nearby-coffee-shops-header-plate", Self.blockGap, "the lookup row to the coffee shops head"),
            ("nearby-coffee-shops-strip-plate", "home-new-today-header-plate", Self.blockGap, "the coffee shop strip to the New today head"),
            // The scene and its pills are one block.
            ("home-scene-plate", "home-pills-plate", Self.itemGap, "the scene to the Add Brew pills"),
        ]
        // Every pair is measured, so one that fails does not hide the others.
        continueAfterFailure = true
        for (upper, lower, token, name) in pairs {
            guard let gap = distance(from: upper, to: lower, in: app) else {
                XCTFail("\(name): the two were never on the screen together")
                continue
            }
            XCTAssertEqual(gap, token, accuracy: Self.tolerance, "\(name): \(gap) pt, expected \(token)")
        }
    }

    /// A row above the scene (here the trial banner; the sync issues and the pending beans use the same inset) puts a
    /// block gap between them: the scene is a block like any other. Under the gear row it has none.
    @MainActor
    func testTheSceneIsABlockOfItsOwnUnderTheTrialBanner() throws {
        let app = launch(trialBanner: true)
        XCTAssertTrue(app.buttons["shelf-scan"].waitForExistence(timeout: 30), "the shelf did not appear")
        XCTAssertTrue(UITestKit.element("trial-banner", in: app).waitForExistence(timeout: 15), "the trial banner did not appear")
        guard let gap = distance(from: "trial-banner-card-plate", to: "home-scene-plate", in: app) else {
            XCTFail("the banner and the scene were never on the screen together")
            return
        }
        XCTAssertEqual(gap, Self.blockGap, accuracy: Self.tolerance, "the trial banner to the scene: \(gap) pt, expected \(Self.blockGap)")
    }
}
