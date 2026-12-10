import XCTest

/// The title screen in one column (M14-T40, `docs/design/home-element-system.md`): every head, row and the Add Brew
/// pill start 16 points from the window's left edge and end 16 points from its right edge; the heads are equally
/// high, and so are the rows with a one-line title; the three Highlight cards fill the column; the strips start on
/// the column at rest and run past it, to the window's edge, when scrolled. At the standard text size, at the
/// largest accessibility size (rows, heads and cards at column width, stacked) and in German. The size of the phone
/// is the simulator's: on the smallest phone (375 points) the same checks run against the narrower column.
/// Nothing is typed (invariant 1).
final class HomeColumnUITests: XCTestCase {
    private static let tolerance: CGFloat = 0.5
    private static let heads = [
        "home-your-week-header", "nearby-roasters-header", "nearby-coffee-shops-header", "home-new-today-header",
        "home-community-header", "home-collection-header",
    ].map { "\($0)-plate" }
    private static let rows = ["home-your-week", "home-explore-community", "shelf-photo-gallery", "shelf-all-bags"].map { "\($0)-plate" }
    private static let others = ["home-explore-near", "home-explore-browse", "home-explore-near-plate", "home-explore-browse-plate", "home-pills-plate", "home-new-today-card", "home-community-bag"]

    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    @MainActor
    private func launch(language: String, size: String) -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = [
            UITestKit.screenArgument, "shelf", UITestKit.noAnimationsArgument, "-CupmarkNoParticles",
            "-CupmarkUITestNearby", "places", "-CupmarkUITestCataloguePick", "ok",
            "-CupmarkUITestEntitlement", "subscribed", "-CupmarkUITestRankings", "ok",
            "-UIPreferredContentSizeCategoryName", size,
            "-AppleLanguages", "(\(language))", "-AppleLocale", language == "de" ? "de_DE" : "en_US",
        ]
        app.launch()
        return app
    }

    /// Every frame of `identifier` seen while the list scrolls from the top to its end.
    @MainActor
    private func collectFrames(_ app: XCUIApplication) -> [String: [CGRect]] {
        var frames: [String: [CGRect]] = [:]
        let identifiers = Self.heads + Self.rows + Self.others
        for _ in 0..<40 {
            for identifier in identifiers {
                let matches = app.descendants(matching: .any).matching(identifier: identifier)
                for index in 0..<matches.count {
                    let element = matches.element(boundBy: index)
                    // A list cell takes the identifier of what it holds and spans the window: it is not the plate.
                    if element.elementType == .cell {
                        continue
                    }
                    let frame = element.frame
                    if !frame.isEmpty, !(frames[identifier] ?? []).contains(frame) {
                        frames[identifier, default: []].append(frame)
                    }
                }
            }
            if !UITestKit.swipeUpIfPossible(app) {
                break
            }
        }
        return frames
    }

    @MainActor
    private func checkColumn(language: String, size: String) {
        let context = "\(language) \(size)"
        let app = launch(language: language, size: size)
        XCTAssertTrue(app.buttons["shelf-scan"].waitForExistence(timeout: 30), "\(context): the shelf did not appear")
        let window = app.windows.firstMatch.frame
        let left = window.minX + 16
        let right = window.maxX - 16
        let large = size.contains("Accessibility")
        let frames = collectFrames(app)

        func onColumn(_ frame: CGRect, _ name: String) {
            XCTAssertEqual(frame.minX, left, accuracy: Self.tolerance, "\(context): \(name) starts 16 pt from the window's edge")
            XCTAssertEqual(frame.maxX, right, accuracy: Self.tolerance, "\(context): \(name) ends 16 pt from the window's edge")
        }

        // Heads and rows: column width. The head's frame is its plate (one element).
        for identifier in Self.heads + Self.rows + ["home-pills-plate"] {
            guard let seen = frames[identifier], !seen.isEmpty else {
                // The coffee shops head needs a second strip; every other one is in this launch.
                XCTAssertEqual(identifier, "nearby-coffee-shops-header-plate", "\(context): \(identifier) was not on the screen")
                continue
            }
            for frame in seen {
                onColumn(frame, identifier)
            }
        }
        // "More Artisans" with the globe: one plate around both, or two rows at accessibility sizes.
        let near = frames["home-explore-near"] ?? []
        let globe = frames["home-explore-browse"] ?? []
        XCTAssertFalse(near.isEmpty, "\(context): More Artisans")
        XCTAssertFalse(globe.isEmpty, "\(context): the globe")
        if large {
            // Two rows of the column's width; each is a list row of its own, so its plate is the marker.
            (frames["home-explore-near-plate"] ?? []).forEach { onColumn($0, "home-explore-near") }
            (frames["home-explore-browse-plate"] ?? []).forEach { onColumn($0, "home-explore-browse") }
            XCTAssertFalse((frames["home-explore-near-plate"] ?? []).isEmpty, "\(context): the plate of More Artisans")
        } else if let first = near.first, let last = globe.first {
            XCTAssertEqual(first.minX, left, accuracy: Self.tolerance, "\(context): the plate starts on the column")
            XCTAssertEqual(last.maxX, right, accuracy: Self.tolerance, "\(context): the plate ends on the column")
            XCTAssertEqual(first.height, last.height, accuracy: Self.tolerance, "\(context): both parts of the plate are as high as it is")
            XCTAssertEqual(first.maxX, last.minX, accuracy: 1, "\(context): the globe follows the main part")
        }

        // Equal heights: the heads, and the rows with a one-line title (not in German or at accessibility sizes,
        // where a long title may take a second line and the row grows).
        let headHeights = Self.heads.flatMap { frames[$0] ?? [] }.map(\.height)
        if !large, let first = headHeights.first {
            for height in headHeights {
                XCTAssertEqual(height, first, accuracy: Self.tolerance, "\(context): the heads are equally high")
            }
        }
        if !large, language == "en" {
            // "Rankings and community numbers" takes a second line on the 375 pt phone; then its row grows. The two
            // rows with short titles are equally high everywhere, and all three on a phone where the long one fits.
            let short = ["shelf-photo-gallery", "shelf-all-bags"].compactMap { frames["\($0)-plate"]?.first?.height }
            let community = frames["home-explore-community-plate"]?.first?.height ?? 0
            XCTAssertEqual(short.count, 2, "\(context): the two short rows")
            for height in short {
                XCTAssertGreaterThanOrEqual(height, 44, "\(context): a row is at least 44 pt high")
                XCTAssertEqual(height, short[0], accuracy: Self.tolerance, "\(context): the one-line rows are equally high")
            }
            // The long title may take a second line even on a wide phone (the nightly run of 2026-12-10 saw 62 pt on a
            // 402 pt phone), so the community row is never lower than the short rows and is not taller than two lines.
            XCTAssertGreaterThanOrEqual(community, short[0] - Self.tolerance, "\(context): the community row is not lower")
            XCTAssertLessThanOrEqual(community, short[0] * 2, "\(context): the community row takes at most two lines")
        }

        // The Highlight cards share the column exactly (stacked, each is as wide as the column).
        let cards = frames["home-new-today-card"] ?? []
        XCTAssertFalse(cards.isEmpty, "\(context): the Highlight cards")
        if large {
            cards.forEach { onColumn($0, "home-new-today-card") }
        } else {
            XCTAssertEqual(cards.map(\.minX).min() ?? 0, left, accuracy: Self.tolerance, "\(context): the first card starts on the column")
            XCTAssertEqual(cards.map(\.maxX).max() ?? 0, right, accuracy: Self.tolerance, "\(context): the last card ends on the column")
        }

        // The community shelf starts on the column at rest (stacked at accessibility sizes: on the column).
        let bags = frames["home-community-bag"] ?? []
        XCTAssertFalse(bags.isEmpty, "\(context): the community shelf")
        if large {
            bags.forEach { onColumn($0, "home-community-bag") }
        } else {
            // At rest the shelf's first tile is the leftmost one seen.
            XCTAssertEqual(bags.map(\.minX).min() ?? 0, left, accuracy: Self.tolerance, "\(context): the first community tile starts on the column")
        }

        // The nearby strip: starts on the column at rest, runs to the window's edge when scrolled.
        UITestKit.scrollToTop(app, until: app.buttons["shelf-scan"])
        // The roaster strip mixes the CoffeeDB tiles (`nearby-roaster-<id>`) with Apple's (`nearby-tile`).
        let tiles = app.buttons.matching(NSPredicate(format: "identifier == 'nearby-tile' OR (identifier BEGINSWITH 'nearby-roaster-' AND NOT identifier ENDSWITH '-credit')"))
        XCTAssertTrue(UITestKit.scrollUntilHittable(tiles.firstMatch, in: app), "\(context): a nearby tile")
        // A CoffeeDB tile's button sits 10 pt inside its card (the card's own padding); the card is the tile.
        func card(_ element: XCUIElement) -> CGRect {
            let inset: CGFloat = element.identifier.hasPrefix("nearby-roaster-") ? 10 : 0
            return element.frame.insetBy(dx: -inset, dy: 0)
        }
        var starts: [CGRect] = []
        for index in 0..<tiles.count {
            starts.append(card(tiles.element(boundBy: index)))
        }
        XCTAssertEqual(starts.map(\.minX).min() ?? 0, left, accuracy: Self.tolerance, "\(context): the first nearby tile starts on the column")
        let topmost = starts.min { ($0.minY, $0.minX) < ($1.minY, $1.minX) }
        let strip = tiles.allElementsBoundByIndex.first { card($0) == topmost }
        strip?.swipeLeft()
        var reachesEdge = false
        for index in 0..<tiles.count {
            let frame = card(tiles.element(boundBy: index))
            if frame.minX < left - 1, frame.maxX > window.minX {
                reachesEdge = true
            }
        }
        XCTAssertTrue(reachesEdge, "\(context): scrolled, a tile runs past the column")
    }

    @MainActor
    func testEveryElementStandsOnTheColumnAtTheStandardTextSize() throws {
        checkColumn(language: "en", size: "UICTContentSizeCategoryL")
    }

    @MainActor
    func testEveryElementStandsOnTheColumnAtTheLargestTextSize() throws {
        checkColumn(language: "en", size: "UICTContentSizeCategoryAccessibilityXXXL")
    }

    @MainActor
    func testEveryElementStandsOnTheColumnInGerman() throws {
        checkColumn(language: "de", size: "UICTContentSizeCategoryL")
    }
}
