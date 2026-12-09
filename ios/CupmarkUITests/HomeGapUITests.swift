import XCTest

/// The title screen's vertical gaps (M14-T45, `docs/design/home-element-system.md`): the distance above every head is
/// `blockGap` (24 pt), and between a head and its first row, and between two rows of one block, `itemGap` (8 pt). It
/// is measured on the smallest supported phone (375 points wide: an iPhone SE class simulator) and holds on every
/// phone at the standard text size, because the tokens do not grow with the text. The shelf scene's own top is not a
/// gap of the column and is not measured. Nothing is typed (invariant 1).
final class HomeGapUITests: XCTestCase {
    private static let tolerance: CGFloat = 0.5
    private static let blockGap: CGFloat = 24
    private static let itemGap: CGFloat = 8

    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    @MainActor
    private func launch() -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = [
            UITestKit.screenArgument, "shelf", UITestKit.noAnimationsArgument, "-CupmarkNoParticles",
            "-CupmarkUITestNearby", "places", "-CupmarkUITestCataloguePick", "ok",
            "-CupmarkUITestEntitlement", "subscribed", "-CupmarkUITestRankings", "ok",
            "-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryL",
            "-AppleLanguages", "(en)", "-AppleLocale", "en_US",
        ]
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
            ("home-new-today-header-plate", "home-new-today-card", Self.itemGap, "New today head to its cards"),
            ("home-collection-header-plate", "shelf-photo-gallery-plate", Self.itemGap, "Your collection head to its first row"),
            // Two rows of one block: itemGap.
            ("shelf-photo-gallery-plate", "shelf-all-bags-plate", Self.itemGap, "the two rows of Your collection"),
            // Above a head: blockGap.
            ("home-your-week-plate", "nearby-roasters-header-plate", Self.blockGap, "Your week to the nearby roasters head"),
            ("home-new-today-card", "home-community-header-plate", Self.blockGap, "New today to the Community head"),
            ("home-explore-community-plate", "home-collection-header-plate", Self.blockGap, "Community to Your collection head"),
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
}
