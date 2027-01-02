import XCTest

/// The title screen (M2-T55, reworked in M2-T59) on the `shelf` launch: the scan tile first in the
/// carousel, the two pill buttons, the gear at the top right, and the last photos at the bottom of
/// the scrolling list. The fixture store holds bags and three brew photos. The existing identifiers
/// `shelf-scan`, `shelf-statistics` (now a row of Settings) and `shelf-settings` (now the gear) stay,
/// so the other tests keep finding them. Nothing is typed (invariant 1).
final class HomeScreenUITests: XCTestCase {
    /// 44 points, less a hair: a scrolled row's frame can be 43.99999999999997.
    private static let minimumTarget: CGFloat = 44 - 0.01

    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    @MainActor
    private func requireShelf() -> XCUIApplication {
        // A page is three tiles (M2-T107), so the two seeded bags (three tiles) fit on one
        // page and show no arrows. Two tiles per page (the scan tile and the first bag, then the
        // second bag) keep the arrows and dots on this shelf; tiles of another page are hidden
        // from the accessibility tree.
        let app = UITestKit.launch(screen: "shelf", extraArguments: ["-CupmarkTilesPerPage", "2"])
        // The title screen: its bags are tiles; the cards are on "All bags" (M14-T20).
        XCTAssertTrue(app.buttons["shelf-scan"].waitForExistence(timeout: 30), "the shelf did not appear")
        return app
    }

    /// M14-T20 (ADR 0089; it was M2-T82, "Your bags" collapsed on the title screen): the list of bags is one row,
    /// "All bags", at the end of the title screen; no bag card is on the title screen, the row is a 44-point button,
    /// and one tap opens the list with the cards. One launch.
    @MainActor
    func testAllBagsIsOneRowThatOpensTheListOfBags() throws {
        let app = UITestKit.launch(screen: "shelf")
        let link = app.buttons["shelf-all-bags"]
        XCTAssertTrue(app.buttons["shelf-scan"].waitForExistence(timeout: 30), "the shelf did not appear")
        XCTAssertEqual(app.buttons.matching(identifier: "shelf-entry-row").count, 0, "no bag card on the title screen")
        XCTAssertFalse(app.buttons["shelf-bags-header"].exists, "the collapsible group is gone")
        XCTAssertTrue(app.buttons.matching(identifier: "home-bag-tile").firstMatch.exists, "the carousel is still there")
        XCTAssertTrue(UITestKit.scrollUntilHittable(link, in: app), "the All bags row did not come into view")
        XCTAssertEqual(link.label, "All bags")
        XCTAssertGreaterThanOrEqual(link.frame.height, Self.minimumTarget)
        link.tap()
        XCTAssertTrue(app.navigationBars["All bags"].waitForExistence(timeout: 15), "the list did not open")
        let rows = app.buttons.matching(identifier: "shelf-entry-row")
        XCTAssertTrue(rows.firstMatch.waitForExistence(timeout: 10), "the bag cards did not appear")
        XCTAssertEqual(app.navigationBars.buttons.firstMatch.label, "Mokiva", "back returns to the title screen")
    }

    @MainActor
    private func stepTheScanTileIsFirstAndTheArrowsPageTheCarousel(_ app: XCUIApplication) throws {
        let scan = app.buttons["shelf-scan"]
        XCTAssertTrue(scan.waitForExistence(timeout: 10))
        XCTAssertEqual(scan.label, "Add a bag", "the tile names the way in, with and without a barcode (M14-T9)")
        XCTAssertGreaterThanOrEqual(scan.frame.height, Self.minimumTarget)

        let pages = UITestKit.element("home-carousel-pages", in: app)
        XCTAssertTrue(pages.waitForExistence(timeout: 10), "the fixture has bags, so the carousel is paged")
        XCTAssertTrue((pages.value as? String ?? "").hasPrefix("1 of "), "the scan tile is page 1: \(pages.value as? String ?? "none")")

        let previous = app.buttons["home-carousel-previous"]
        let next = app.buttons["home-carousel-next"]
        XCTAssertFalse(previous.isEnabled, "nothing before the scan tile")
        next.tap()
        let moved = NSPredicate(format: "value BEGINSWITH '2 of '")
        let reached = expectation(for: moved, evaluatedWith: pages)
        XCTAssertEqual(XCTWaiter().wait(for: [reached], timeout: 10), .completed, "the next arrow moved to page 2")
        XCTAssertTrue(previous.isEnabled)
        XCTAssertTrue(app.buttons["home-bag-tile"].firstMatch.exists, "a bag tile is there after the scan tile")
    }

    /// The next arrow reaches every tile, the last ones too:
    /// the page value follows what is seen, and the last bag ends at the leading side of the
    /// carousel instead of being stuck at the right.
    @MainActor
    private func stepTheNextArrowReachesTheLastBagAndThePageValueFollows(_ app: XCUIApplication) throws {
        let pages = UITestKit.element("home-carousel-pages", in: app)
        XCTAssertTrue(pages.waitForExistence(timeout: 10))
        let start = pages.value as? String ?? ""
        let total = try XCTUnwrap(Int(start.components(separatedBy: " of ").last ?? ""), "the page value is '1 of N': \(start)")
        XCTAssertGreaterThan(total, 1)

        let bags = app.buttons.matching(identifier: "home-bag-tile")
        XCTAssertTrue(bags.firstMatch.waitForExistence(timeout: 10))
        for _ in 0..<(total + 1) {
            if (pages.value as? String ?? "") == "\(total) of \(total)" {
                break
            }
            let next = app.buttons["home-carousel-next"]
            let before = pages.value as? String ?? ""
            XCTAssertTrue(next.isEnabled, "the next arrow stops before the last page: \(before)")
            next.tap()
            let moved = expectation(for: NSPredicate(format: "value != %@", before), evaluatedWith: pages)
            XCTAssertEqual(XCTWaiter().wait(for: [moved], timeout: 10), .completed, "the next arrow did not move the page from \(before)")
            print("PAGES", before, "->", pages.value as? String ?? "none")
        }
        let reached = expectation(for: NSPredicate(format: "value == %@", "\(total) of \(total)"), evaluatedWith: pages)
        XCTAssertEqual(XCTWaiter().wait(for: [reached], timeout: 10), .completed, "the arrows did not reach the last tile: \(pages.value as? String ?? "none")")
        // Two pages: the last page shows the second bag only (the first one is on the page before).
        // Ordered by position (the query's order is not the visual one).
        let visible = bags.allElementsBoundByIndex.sorted { $0.frame.minX < $1.frame.minX }
        let last = try XCTUnwrap(visible.last, "no bag tile on the last page")
        XCTAssertTrue(last.isHittable, "the last bag is in view")
        // At the leading side of the shelf (the margin before the first tile, the list's margin and a
        // tolerance), which is what the selection reports: in the left third of the window.
        let window = app.windows.firstMatch.frame
        XCTAssertLessThanOrEqual(last.frame.minX, window.minX + window.width / 3, "the last bag is at the leading edge, which is what the selection reports")
        XCTAssertFalse(app.buttons["home-carousel-next"].isEnabled)
    }

    /// M2-T76: the five tests that only read the title screen run on ONE launch (they were five launches).
    /// Their bodies are the `step...` functions below, unchanged, in an order in which none of them changes
    /// what the next one reads: the geometry first (the carousel on its first page), then the paging (the
    /// arrows move the carousel to its last page, which the geometry steps would not tolerate), and the
    /// step that leaves the screen (Add Brew opens the brew sheet) last. Every step is a named activity, so
    /// a failure says which of the five old tests it came from; `continueAfterFailure` is false, so a failing
    /// step ends the test, as the first failing assertion ended each old test.
    @MainActor
    func testTheTitleScreenReadOnlyChecksOnOneLaunch() throws {
        let app = requireShelf()
        try XCTContext.runActivity(named: "the arrows are not cut off at the edges") { _ in
            try stepTheArrowsAreNotCutOffAtTheEdges(app)
        }
        try XCTContext.runActivity(named: "the shelf scene is at most a fifth of the screen") { _ in
            try stepTheShelfSceneIsAtMostAFifthOfTheScreen(app)
        }
        try XCTContext.runActivity(named: "the scan tile is first and the arrows page the carousel") { _ in
            try stepTheScanTileIsFirstAndTheArrowsPageTheCarousel(app)
        }
        try XCTContext.runActivity(named: "the next arrow reaches the last bag and the page value follows") { _ in
            try stepTheNextArrowReachesTheLastBagAndThePageValueFollows(app)
        }
        try XCTContext.runActivity(named: "the Cup Shot and Add Brew are there, Add Brew opens the brew form") { _ in
            try stepCupShotAndAddBrewAreThere(app)
        }
    }

    /// M2-T107: a tile of another page is neither there nor hittable, so none peeks in at the shelf's edge:
    /// page 1 (two tiles per page here: the scan tile and the first bag) has no second bag, page 2 has no
    /// scan tile and shows the second bag at the leading margin, and going back restores page 1.
    @MainActor
    func testATileOfAnotherPageIsNotThereAndNothingPeeksIn() throws {
        let app = requireShelf()
        let tiles = app.buttons.matching(identifier: "home-bag-tile")
        let scan = app.buttons["shelf-scan"]
        let next = app.buttons["home-carousel-next"]
        let previous = app.buttons["home-carousel-previous"]
        XCTAssertTrue(tiles.firstMatch.waitForExistence(timeout: 10))
        XCTAssertEqual(tiles.count, 1, "page 1 shows the scan tile and one bag, not the second bag")
        XCTAssertTrue(scan.isHittable)
        let firstLabel = tiles.firstMatch.label

        next.tap()
        // Positive sign: the bag of page 2 has arrived (its label changed) and stands still; the scan tile is then gone.
        XCTAssertTrue(UITestKit.poll(timeout: 10) { tiles.firstMatch.exists && tiles.firstMatch.label != firstLabel }, "page 2 did not arrive")
        UITestKit.waitUntilSettled(tiles.firstMatch)
        XCTAssertFalse(scan.exists, "the scan tile is still there on page 2")
        let oneTile = expectation(for: NSPredicate(format: "count == 1"), evaluatedWith: tiles)
        XCTAssertEqual(XCTWaiter().wait(for: [oneTile], timeout: 10), .completed, "page 2 shows the second bag only, not the first")
        XCTAssertNotEqual(tiles.firstMatch.label, firstLabel)
        XCTAssertTrue(tiles.firstMatch.isHittable)

        previous.tap()
        let scanBack = expectation(for: NSPredicate(format: "exists == true"), evaluatedWith: scan)
        XCTAssertEqual(XCTWaiter().wait(for: [scanBack], timeout: 10), .completed, "the scan tile did not come back")
        let oneAgain = expectation(for: NSPredicate(format: "count == 1"), evaluatedWith: tiles)
        XCTAssertEqual(XCTWaiter().wait(for: [oneAgain], timeout: 10), .completed, "page 1 shows one bag again")
        XCTAssertEqual(tiles.firstMatch.label, firstLabel)
    }

    /// M2-T108: with the animations on (the other tests switch them off) a page change still lands on the right
    /// page: the leaving page's tiles are gone after the slide, the arriving page's are there
    /// and can be tapped, in both directions.
    @MainActor
    func testAnAnimatedPageChangeLandsOnTheRightPage() throws {
        let app = XCUIApplication()
        app.launchArguments = [UITestKit.screenArgument, "shelf", "-CupmarkNoParticles", "-CupmarkTilesPerPage", "2", "-AppleLanguages", "(en)", "-AppleLocale", "en_US"]
        app.launch()
        let tiles = app.buttons.matching(identifier: "home-bag-tile")
        let scan = app.buttons["shelf-scan"]
        let next = app.buttons["home-carousel-next"]
        let previous = app.buttons["home-carousel-previous"]
        XCTAssertTrue(tiles.firstMatch.waitForExistence(timeout: 30), "the shelf did not appear")
        let firstLabel = tiles.firstMatch.label

        next.tap()
        // Positive sign: the bag of page 2 has arrived (its label changed) and stands still; the scan tile is then gone.
        XCTAssertTrue(UITestKit.poll(timeout: 10) { tiles.firstMatch.exists && tiles.firstMatch.label != firstLabel }, "page 2 did not arrive")
        UITestKit.waitUntilSettled(tiles.firstMatch)
        XCTAssertFalse(scan.exists, "the scan tile is still there after the slide")
        let oneTile = expectation(for: NSPredicate(format: "count == 1"), evaluatedWith: tiles)
        XCTAssertEqual(XCTWaiter().wait(for: [oneTile], timeout: 10), .completed, "page 2 shows the second bag only")
        XCTAssertNotEqual(tiles.firstMatch.label, firstLabel)
        XCTAssertTrue(tiles.firstMatch.isHittable, "the arrived tile can be tapped")

        previous.tap()
        let scanBack = expectation(for: NSPredicate(format: "exists == true"), evaluatedWith: scan)
        XCTAssertEqual(XCTWaiter().wait(for: [scanBack], timeout: 10), .completed, "the scan tile did not come back")
        let oneAgain = expectation(for: NSPredicate(format: "count == 1"), evaluatedWith: tiles)
        XCTAssertEqual(XCTWaiter().wait(for: [oneAgain], timeout: 10), .completed, "page 1 shows one bag again")
        XCTAssertEqual(tiles.firstMatch.label, firstLabel)
        XCTAssertTrue(scan.isHittable)
    }

    /// M2-T131: with the animations on, page changes that follow each other at once (before the slide of the one
    /// before has ended) end on the right page, with only that page's tile left in the tree. One tile per page, so
    /// the two seeded bags make three pages. The slide itself is not asserted (a UI test sees no frames).
    @MainActor
    func testQuickRepeatedAnimatedPageChangesLeaveOnlyTheLastPage() throws {
        let app = XCUIApplication()
        app.launchArguments = [UITestKit.screenArgument, "shelf", "-CupmarkNoParticles", "-CupmarkTilesPerPage", "1", "-AppleLanguages", "(en)", "-AppleLocale", "en_US"]
        app.launch()
        let scan = app.buttons["shelf-scan"]
        XCTAssertTrue(scan.waitForExistence(timeout: 30), "the shelf did not appear")
        let tiles = app.buttons.matching(identifier: "home-bag-tile")
        let pages = UITestKit.element("home-carousel-pages", in: app)
        let next = app.buttons["home-carousel-next"]
        let previous = app.buttons["home-carousel-previous"]

        func assertOnly(page: String, scanShown: Bool, bags: Int, _ after: String) {
            let value = expectation(for: NSPredicate(format: "value == %@", page), evaluatedWith: pages)
            let scanState = expectation(for: NSPredicate(format: "exists == %@", NSNumber(value: scanShown)), evaluatedWith: scan)
            let count = expectation(for: NSPredicate(format: "count == %d", bags), evaluatedWith: tiles)
            XCTAssertEqual(XCTWaiter().wait(for: [value, scanState, count], timeout: 10), .completed, "\(after): page \(pages.value as? String ?? "none"), \(tiles.count) bag tiles")
        }

        next.tap()
        next.tap()
        assertOnly(page: "3 of 3", scanShown: false, bags: 1, "two quick steps on")
        XCTAssertTrue(tiles.firstMatch.isHittable)
        previous.tap()
        next.tap()
        previous.tap()
        previous.tap()
        assertOnly(page: "1 of 3", scanShown: true, bags: 0, "back and forth")
        XCTAssertTrue(scan.isHittable)
        // A synthetic fast swipe is sometimes not taken as a flick by the page gesture (about one run in three, on a
        // build that is unchanged): the same swipe is made once more when the page did not turn. The page must still
        // turn by the swipe, and the second swipe starts on the arriving tile as soon as it is in the tree.
        func swipeToNextPage(from element: XCUIElement, turning to: String) {
            element.swipeLeft(velocity: .fast)
            let turned = expectation(for: NSPredicate(format: "value == %@", to), evaluatedWith: pages)
            if XCTWaiter().wait(for: [turned], timeout: 4) != .completed {
                element.swipeLeft(velocity: .fast)
            }
        }
        swipeToNextPage(from: scan, turning: "2 of 3")
        XCTAssertTrue(tiles.firstMatch.waitForExistence(timeout: 10), "the second page's tile did not appear")
        // The second swipe gets the same one retry (full run 2026-12-10: it was the one swipe without it, and the
        // test failed once with "page 2 of 3"; alone it passed three times out of three).
        swipeToNextPage(from: tiles.firstMatch, turning: "3 of 3")
        assertOnly(page: "3 of 3", scanShown: false, bags: 1, "two quick swipes")
    }

    /// M2-T107: with more tiles than one page (four bags, five tiles) no bag is squeezed narrower than the scan
    /// tile (the row of tiles is as wide as all of them), and the first tile of every page starts where the scan
    /// tile does. Tiles of other pages are hidden from the accessibility tree, so each page shows its own.
    @MainActor
    func testWithManyBagsEveryTileKeepsItsWidthAndEveryPageStartsAtTheSamePlace() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: ["-CupmarkUITestManyBags"])
        let scan = app.buttons["shelf-scan"]
        XCTAssertTrue(scan.waitForExistence(timeout: 30), "the shelf did not appear")
        let pages = UITestKit.element("home-carousel-pages", in: app)
        XCTAssertTrue(pages.waitForExistence(timeout: 10), "five tiles are two pages")
        let tiles = app.buttons.matching(identifier: "home-bag-tile")
        let scanWidth = scan.frame.width
        let scanX = scan.frame.minX
        XCTAssertGreaterThan(scanWidth, 60)

        let twoBags = expectation(for: NSPredicate(format: "count == 2"), evaluatedWith: tiles)
        XCTAssertEqual(XCTWaiter().wait(for: [twoBags], timeout: 10), .completed, "page 1 is the scan tile and two bags")
        for tile in tiles.allElementsBoundByIndex {
            XCTAssertEqual(tile.frame.width, scanWidth, accuracy: 1, "a bag is as wide as the scan tile on page 1: \(tile.frame)")
        }

        app.buttons["home-carousel-next"].tap()
        let onSecond = expectation(for: NSPredicate(format: "value BEGINSWITH '2 of '"), evaluatedWith: pages)
        XCTAssertEqual(XCTWaiter().wait(for: [onSecond], timeout: 10), .completed, "page 2")
        let lastTwoBags = expectation(for: NSPredicate(format: "count == 2"), evaluatedWith: tiles)
        XCTAssertEqual(XCTWaiter().wait(for: [lastTwoBags], timeout: 10), .completed, "page 2 is the last two bags")
        // Positive sign: the two bags of page 2 are there and stand still; the scan tile is then not built.
        UITestKit.waitUntilSettled(tiles.firstMatch)
        XCTAssertFalse(scan.exists, "the scan tile is not on page 2")
        let visible = tiles.allElementsBoundByIndex.sorted { $0.frame.minX < $1.frame.minX }
        XCTAssertEqual(visible.first?.frame.minX ?? -1, scanX, accuracy: 1, "page 2 starts where page 1 did")
        for tile in visible {
            XCTAssertEqual(tile.frame.width, scanWidth, accuracy: 1, "a bag is as wide as the scan tile: \(tile.frame)")
        }
    }

    /// A bag tile opens the same entry screen as its card, with one tap (M14-T6; it was "More" in a tap menu, M2-T123).
    @MainActor
    func testABagTileOpensTheBagScreen() throws {
        let app = requireShelf()
        let tile = app.buttons.matching(identifier: "home-bag-tile").firstMatch
        XCTAssertTrue(tile.waitForExistence(timeout: 10), "no bag tile")
        tile.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
        XCTAssertTrue(UITestKit.element("shelf-entry-brew", in: app).waitForExistence(timeout: 15), "one tap on the bag tile did not open the bag screen")
        XCTAssertFalse(app.buttons["home-bag-menu-more"].exists, "the tile's menu is gone")
    }

    @MainActor
    private func stepCupShotAndAddBrewAreThere(_ app: XCUIApplication) throws {
        let cupShot = app.buttons["home-cup-shot"]
        let addBrew = app.buttons["home-add-brew"]
        XCTAssertTrue(addBrew.waitForExistence(timeout: 10))
        // "Add Brew, <bag>" (M14-T3): the action and the bag it is for.
        XCTAssertTrue(addBrew.label.hasPrefix("Add Brew, "), addBrew.label)
        XCTAssertGreaterThan(addBrew.label.count, "Add Brew, ".count, "the bag's name is part of the label")
        XCTAssertGreaterThanOrEqual(addBrew.frame.height, Self.minimumTarget)
        // The fixture's newest brew is an hour old, so no brew is from the last 20 minutes: the Cup Shot pill and the
        // note that said why it was dimmed are not in the layout (M14-T3, ADR 0074 b; `BrewPathUITests` has the
        // layout with a recent brew). The menu that chose the brew before the picture is gone (M2-T60).
        XCTAssertFalse(cupShot.exists, "no brew in the last 20 minutes: no Brew Shot pill")
        XCTAssertTrue(addBrew.isEnabled, "the fixture shelf has bags")
        XCTAssertFalse(UITestKit.element("home-cup-shot-target", in: app).exists, "no brew menu before the picture")
        XCTAssertFalse(UITestKit.element("home-cup-shot-note", in: app).exists, "the permanent note is gone")

        // Add Brew is the existing brew sheet.
        addBrew.tap()
        XCTAssertTrue(app.buttons["brew-save"].waitForExistence(timeout: 15), "the brew form did not open")
    }

    /// M14-T20: the grid of photos left the title screen; "Your Brew Shots" is one row that opens the Gallery, and a
    /// photo of the Gallery opens the viewer (two taps from the title screen, it was one).
    @MainActor
    func testTheBrewShotsRowOpensTheGalleryAndAPhotoOpensTheViewer() throws {
        let app = requireShelf()
        XCTAssertFalse(app.descendants(matching: .any).matching(identifier: "home-recent-photo").firstMatch.exists, "no photo tile on the title screen")
        let link = UITestKit.element("shelf-photo-gallery", in: app)
        XCTAssertTrue(UITestKit.scrollUntilHittable(link, in: app), "the Brew Shots row did not come into view")
        link.tap()
        XCTAssertTrue(UITestKit.element("gallery-count", in: app).waitForExistence(timeout: 15), "the gallery did not open")
        let photo = UITestKit.element("gallery-photo", in: app)
        XCTAssertTrue(photo.waitForExistence(timeout: 15), "the gallery shows no photo")
        photo.tap()
        XCTAssertTrue(UITestKit.element("gallery-viewer-title", in: app).waitForExistence(timeout: 15), "the viewer did not open")
    }

    /// M2-T59: Settings is a gear alone at the top right, inside the safe area; the bottom bar is gone. Statistics left
    /// Settings (M14-T20): the "Your week" card of the title screen opens it.
    @MainActor
    func testTheGearOpensSettingsAndStatisticsIsNotARowInSettings() throws {
        let app = requireShelf()
        let settings = app.buttons["shelf-settings"]
        XCTAssertTrue(settings.waitForExistence(timeout: 10), "the gear")
        XCTAssertEqual(settings.label, "Settings", "the gear has the VoiceOver label of the screen")
        XCTAssertGreaterThanOrEqual(settings.frame.height, Self.minimumTarget)
        XCTAssertGreaterThanOrEqual(settings.frame.width, Self.minimumTarget)
        // At the top right, inside the safe area, above the content.
        let window = app.windows.firstMatch.frame
        XCTAssertGreaterThan(settings.frame.midX, window.midX, "the gear is on the right")
        XCTAssertGreaterThanOrEqual(settings.frame.minY, window.minY + 20 - 0.01, "below the status bar (exactly 20 points high on the small phone)")
        let scan = app.buttons["shelf-scan"]
        XCTAssertTrue(scan.waitForExistence(timeout: 10), "the scan tile, to compare against")
        // M2-T123: the logo and "Mokiva" are at the left of the gear's row, the shelf starts below it.
        let name = app.descendants(matching: .any).matching(identifier: "shelf-title").firstMatch
        XCTAssertTrue(name.exists, "the app's name in the top row")
        XCTAssertLessThan(name.frame.maxX, settings.frame.minX, "the name is left of the gear: \(name.frame), \(settings.frame)")
        XCTAssertLessThanOrEqual(name.frame.minX, window.minX + 24, "the name is at the left edge: \(name.frame)")
        XCTAssertTrue(name.frame.minY < settings.frame.maxY && name.frame.maxY > settings.frame.minY, "one row: \(name.frame), \(settings.frame)")
        XCTAssertGreaterThanOrEqual(scan.frame.minY, name.frame.maxY - 1, "the shelf starts below the row: \(name.frame), \(scan.frame)")
        // M2-T64: the gear's row is reserved, so it is above the content (hard) and the scene starts right
        // under it: the gap is the list's own first-section gap G, which has not been measured. The message
        // prints it and both frames, so one run tells us G.
        XCTAssertGreaterThanOrEqual(scan.frame.minY, settings.frame.maxY - 1, "the scene is never above the gear's bottom; gear \(settings.frame), scan \(scan.frame)")
        let gap = scan.frame.minY - settings.frame.maxY
        // The scan tile has a bag's footprint (M2-T107), so the scene's top is the scan tile's top; what is left between the gear's bottom and the scene's top is the list's own
        // first-section gap G. It is reported on every run (log, xcresult activity, failure message), so
        // one macOS run tells us how well `contentMargins(.top, 0)` worked and which iOS runs.
        // A bag tile starts at the scene's top, so its top is the scene's top directly; the scan tile's
        // top is the same and the fallback if the fixture shows no bag.
        let bagTile = app.buttons.matching(identifier: "home-bag-tile").firstMatch
        let sceneTop = bagTile.exists ? bagTile.frame.minY : scan.frame.minY
        let listGap = sceneTop - settings.frame.maxY
        let report = "M2-T64 first-section gap G = \(listGap) pt (gap to the scan tile \(gap)); gear \(settings.frame), scan \(scan.frame); iOS \(ProcessInfo.processInfo.operatingSystemVersionString)"
        print(report)
        XCTContext.runActivity(named: report) { _ in }
        // The assertion on G itself is the LAST one of this test (continueAfterFailure is false: a failing
        // gap must not hide the navigation assertions below).
        // M2-T60: no navigation bar on the title screen; the name (M2-T123) and the gear are a
        // reserved row in the top safe-area inset.
        let barContents = app.navigationBars.descendants(matching: .any).allElementsBoundByIndex
            .map { "\($0.elementType.rawValue)|\($0.identifier)|\($0.label)|\($0.frame)" }
            .joined(separator: "; ")
        XCTAssertEqual(app.navigationBars.count, 0, "no navigation bar on the title screen; it holds: \(barContents)")
        let heading = app.descendants(matching: .any).matching(identifier: "shelf-title").firstMatch
        XCTAssertTrue(heading.exists, "the title heading")
        XCTAssertEqual(heading.label, "Mokiva")
        // No bottom bar and no Statistics on the title screen itself.
        XCTAssertFalse(app.buttons["shelf-statistics"].exists, "no Statistics row on the title screen; the Your week card opens it")
        // The gallery icon is gone from the navigation bar (the gallery link is in the photo section).
        XCTAssertFalse(app.navigationBars.buttons.matching(identifier: "shelf-photo-gallery").firstMatch.exists)

        settings.tap()
        XCTAssertTrue(app.navigationBars["Settings"].waitForExistence(timeout: 15), "Settings did not open")
        // The navigation title of the title screen is the back button's label.
        let back = app.navigationBars.buttons.firstMatch
        XCTAssertEqual(back.label, "Mokiva", "the back button of Settings; identifier \(back.identifier)")
        // M2-T76: the smoke check of the settings screen (it was AccessibilityVoiceOverTests.testSettingsAppear,
        // a launch of its own): the consent switch is on the screen, which is what that test waited for.
        // (Privacy is the second group since M14-T22: the first heading is there at once, the switch after a short scroll.)
        XCTAssertTrue(UITestKit.element("settings-heading-your-data", in: app).waitForExistence(timeout: 15), "Settings did not show its first group")
        XCTAssertTrue(UITestKit.scrollUntilHittable(app.switches["settings-consent"], in: app), "Settings did not show its consent switch")
        XCTAssertFalse(UITestKit.element("shelf-statistics", in: app).exists, "Statistics is not a row of Settings any more (M14-T20)")
        // The list's own first-section gap is gone: 4 points of the top bar and one 8-point gap stay under the gear
        // (and at most 4 points of rounding and margin).
        XCTAssertGreaterThanOrEqual(listGap, 12 - 0.5, report)
        XCTAssertLessThanOrEqual(listGap, 16, report)
    }

    /// M2-T60: the outline of both arrows is not cut off: each arrow lies completely inside the window,
    /// with the margin the row keeps, at the ends of the row.
    @MainActor
    private func stepTheArrowsAreNotCutOffAtTheEdges(_ app: XCUIApplication) throws {
        let window = app.windows.firstMatch.frame
        let previous = app.buttons["home-carousel-previous"]
        let next = app.buttons["home-carousel-next"]
        XCTAssertTrue(previous.waitForExistence(timeout: 10))
        XCTAssertTrue(next.exists)
        // The button's frame is its 44-point target, which is the circle: all of it is on screen, and
        // at least the 16-point inset away from the window's edge (the list's margin is more).
        XCTAssertGreaterThanOrEqual(previous.frame.minX, window.minX + 16 - 0.5, "previous arrow: left edge")
        XCTAssertLessThanOrEqual(next.frame.maxX, window.maxX - 16 + 0.5, "next arrow: right edge")
        XCTAssertGreaterThanOrEqual(previous.frame.width, Self.minimumTarget)
        XCTAssertGreaterThanOrEqual(next.frame.width, Self.minimumTarget)
    }

    /// M2-T59: the whole scene (bags, shelf) takes at most 20 % of the screen's height, and a bag stands on
    /// the shelf with the scan tile first.
    @MainActor
    private func stepTheShelfSceneIsAtMostAFifthOfTheScreen(_ app: XCUIApplication) throws {
        let window = app.windows.firstMatch.frame
        let scan = app.buttons["shelf-scan"]
        let bag = app.buttons.matching(identifier: "home-bag-tile").firstMatch
        XCTAssertTrue(scan.waitForExistence(timeout: 10))
        XCTAssertTrue(bag.waitForExistence(timeout: 10))
        XCTAssertLessThanOrEqual(bag.frame.height, window.height * 0.20, "a bag is smaller than the scene limit")
        XCTAssertLessThanOrEqual(scan.frame.height, window.height * 0.20)
        XCTAssertLessThan(scan.frame.minX, bag.frame.minX, "the scan tile is first")
        // The scan tile and the bag stand on the same line (the same bottom, within a few points).
        XCTAssertEqual(scan.frame.maxY, bag.frame.maxY, accuracy: 4)
        // The standing line. The bags start at the top of the scene, the scene
        // is 44 px of art higher than a bag, so the scene's bottom is the bag's top plus
        // bag.height * (bag + 44) / bag. The controls row (the arrows and the page dots) starts 8 pt under the
        // scene, directly: if the scroll view centred the tiles (the bug: 22 px of art, about 7 pt, too
        // low) the derived bottom would be 7 pt too low and this fails; the tolerance is under that.
        // (The bag's own frame cannot check itself: both ends of it come from the same frame.)
        // M2-T107: the bags are drawn a third larger than the art, the shelf layers are not: the scene is
        // the tile's height plus 44 art pixels (497.3 px of 453.3 px; the tile is 1000 / 3 px wide, 340 / 250 high).
        let tileArtHeight = 1000.0 / 3.0 * 340.0 / 250.0
        let sceneHeight = bag.frame.height * ((tileArtHeight + 44.0) / tileArtHeight)
        let sceneBottom = bag.frame.minY + sceneHeight
        let pages = UITestKit.element("home-carousel-pages", in: app)
        XCTAssertTrue(pages.waitForExistence(timeout: 10), "the seeded shelf shows the page dots")
        // The fixture's first bag has rated brews, so the row of community tags (a 4 pt gap and 44 pt at the default text
        // size) is reserved between the shelf board and the controls.
        let tagRow = 4.0 + 44.0
        XCTAssertEqual(pages.frame.minY, sceneBottom + tagRow + 8, accuracy: 2, "the controls follow the scene and its tag row directly: the bags start at its top")
    }

    /// M14-T20: "Your Brew Shots" is one row (no photo grid) that opens the gallery; it is a 44-point link.
    @MainActor
    func testTheBrewShotsRowIsALinkToTheGallery() throws {
        let app = requireShelf()
        let link = UITestKit.element("shelf-photo-gallery", in: app)
        XCTAssertTrue(UITestKit.scrollUntilHittable(link, in: app), "the gallery link did not come into view")
        XCTAssertEqual(link.label, "Your Brew Shots", "the label is the visible title")
        XCTAssertGreaterThanOrEqual(link.frame.height, Self.minimumTarget)
        link.tap()
        XCTAssertTrue(UITestKit.element("gallery-count", in: app).waitForExistence(timeout: 15), "the gallery did not open")
    }

    /// M14-T20 (ADR 0089): "Your week" stands right under Add Brew and above the nearby strips; a tap opens Statistics,
    /// in one tap from the title screen (it was two, through Settings). The fixture has brews, so the card shows numbers.
    @MainActor
    func testYourWeekIsUnderAddBrewAndOpensStatisticsInOneTap() throws {
        let app = requireShelf()
        let addBrew = app.buttons["home-add-brew"]
        XCTAssertTrue(addBrew.waitForExistence(timeout: 15))
        let card = UITestKit.element("home-your-week", in: app)
        XCTAssertTrue(UITestKit.scrollUntilHittable(card, in: app), "the Your week card did not come into view")
        XCTAssertGreaterThanOrEqual(card.frame.height, Self.minimumTarget)
        XCTAssertTrue(card.label.hasPrefix("Your week"), "VoiceOver starts with the title: \(card.label)")
        let header = UITestKit.element("home-your-week-header", in: app)
        XCTAssertTrue(header.exists, "the header stands over the card")
        XCTAssertLessThan(header.frame.minY, card.frame.minY)
        card.tap()
        XCTAssertTrue(UITestKit.element("statistics", in: app).waitForExistence(timeout: 15), "Statistics did not open in one tap")
        XCTAssertTrue(UITestKit.element("statistics-brews-total", in: app).waitForExistence(timeout: 15), "Statistics did not show the total of brews")
    }

    /// M2-T59: at the largest accessibility text size nothing is cut off or left out: both pills are
    /// there and inside the window, and so are the rows under them.
    @MainActor
    func testAtTheLargestTextSizeThePillsAndTheRowsAreStillThere() throws {
        // A brew of the last 20 minutes (M14-T3), so both pills are there: the Brew Shot pill exists only then.
        let app = UITestKit.launch(
            screen: "shelf",
            extraArguments: ["-CupmarkUITestRecentBrew", "-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"]
        )
        // The top of the list: at this size the first bag card is far below and not built yet.
        XCTAssertTrue(app.buttons["shelf-scan"].waitForExistence(timeout: 30), "the shelf did not appear")
        let window = app.windows.firstMatch.frame
        for identifier in ["home-cup-shot", "home-add-brew"] {
            let pill = app.buttons[identifier]
            XCTAssertTrue(UITestKit.scrollUntilHittable(pill, in: app), "\(identifier) did not come into view")
            XCTAssertGreaterThanOrEqual(pill.frame.height, 44, identifier)
            XCTAssertGreaterThanOrEqual(pill.frame.minX, window.minX, "\(identifier) is not cut off at the left")
            XCTAssertLessThanOrEqual(pill.frame.maxX, window.maxX, "\(identifier) is not cut off at the right")
        }
        XCTAssertEqual(app.buttons["home-cup-shot"].label, "Brew Shot")
        XCTAssertTrue(app.buttons["home-add-brew"].label.hasPrefix("Add Brew, "), app.buttons["home-add-brew"].label)
        // The rows are not left out: "Your week" and the two rows at the end are in reach and inside the window.
        for identifier in ["home-your-week", "shelf-photo-gallery", "shelf-all-bags"] {
            let element = UITestKit.element(identifier, in: app)
            XCTAssertTrue(UITestKit.scrollUntilHittable(element, in: app), "\(identifier) did not come into view at the large size")
            XCTAssertGreaterThanOrEqual(element.frame.minX, window.minX, "\(identifier) is not cut off at the left")
            XCTAssertLessThanOrEqual(element.frame.maxX, window.maxX, "\(identifier) is not cut off at the right")
        }
    }

    /// M2-T173, moved by M14-T20: the "Finished" sub-header is on the list "All bags", after the last current bag card.
    /// It is not on the title screen any more.
    @MainActor
    func testTheFinishedSubsectionIsOnTheListOfAllBagsAfterTheCurrentBags() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: ["-CupmarkUITestFinishedBag"])
        XCTAssertTrue(app.buttons["shelf-scan"].waitForExistence(timeout: 30), "the shelf did not appear")
        XCTAssertFalse(app.buttons["shelf-finished-header"].exists, "no finished group on the title screen")
        XCTAssertTrue(UITestKit.expandBags(in: app), "All bags did not open")
        let finished = app.buttons["shelf-finished-header"]
        XCTAssertTrue(UITestKit.scrollUntilHittable(finished, in: app), "the finished sub-header did not appear (the fixture finishes one bag)")
        XCTAssertEqual(finished.value as? String, "Collapsed", "collapsed by default")
        XCTAssertGreaterThanOrEqual(finished.frame.height, 44 - 0.01)
        let current = app.buttons.matching(identifier: "shelf-entry-row").firstMatch
        if current.exists {
            XCTAssertLessThanOrEqual(current.frame.maxY, finished.frame.minY + 1, "a current bag card is under the sub-header")
        }
        // The group opens, and its card is below the sub-header.
        finished.tap()
        XCTAssertEqual(finished.value as? String, "Expanded")
        let card = app.buttons.matching(identifier: "shelf-finished-row").firstMatch
        XCTAssertTrue(UITestKit.scrollUntilHittable(card, in: app), "the finished bag's card did not come into view")
        XCTAssertGreaterThan(card.frame.minY, finished.frame.minY, "the card is above its sub-header")
    }

    /// The lines of the accessibility tree that name a cell or an identifier, at most 200, so a
    /// failure shows what the list holds without a truncated dump.
    @MainActor
    private static func treeSummary(_ app: XCUIApplication) -> String {
        app.debugDescription
            .split(separator: "\n")
            .filter { $0.contains("identifier:") || $0.contains("Cell") }
            .prefix(200)
            .joined(separator: "\n")
    }
}
