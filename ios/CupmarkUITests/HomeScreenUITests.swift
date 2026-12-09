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
        XCTAssertTrue(UITestKit.expandBags(in: app), "the bag section did not open")
        XCTAssertTrue(app.buttons.matching(identifier: "shelf-entry-row").firstMatch.waitForExistence(timeout: 30), "the shelf did not appear")
        return app
    }

    /// M2-T82: "Your bags" starts collapsed (the header says so, the bag cards are not built), the header is a
    /// 44-point button that opens and closes the group, and the carousel above it does not change. One launch.
    @MainActor
    func testYourBagsStartsCollapsedAndTheHeaderOpensAndClosesIt() throws {
        let app = UITestKit.launch(screen: "shelf")
        let header = app.buttons["shelf-bags-header"]
        XCTAssertTrue(header.waitForExistence(timeout: 30), "the bag section header did not appear")
        XCTAssertEqual(header.label, "Your bags")
        XCTAssertEqual(header.value as? String, "Collapsed", "collapsed by default")
        XCTAssertGreaterThanOrEqual(header.frame.height, Self.minimumTarget)
        let rows = app.buttons.matching(identifier: "shelf-entry-row")
        XCTAssertEqual(rows.count, 0, "no bag card while the group is collapsed")
        XCTAssertTrue(app.buttons.matching(identifier: "home-bag-tile").firstMatch.exists, "the carousel is not part of the group")

        XCTAssertTrue(UITestKit.scrollUntilHittable(header, in: app), "the header did not come into view")
        header.tap()
        XCTAssertEqual(header.value as? String, "Expanded")
        XCTAssertTrue(rows.firstMatch.waitForExistence(timeout: 10), "the bag cards did not appear")

        header.tap()
        XCTAssertEqual(header.value as? String, "Collapsed")
        let gone = expectation(for: NSPredicate(format: "count == 0"), evaluatedWith: rows)
        XCTAssertEqual(XCTWaiter().wait(for: [gone], timeout: 10), .completed, "the bag cards did not go away")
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
        let scanGone = expectation(for: NSPredicate(format: "exists == false"), evaluatedWith: scan)
        XCTAssertEqual(XCTWaiter().wait(for: [scanGone], timeout: 10), .completed, "the scan tile is still there on page 2")
        XCTAssertTrue(tiles.firstMatch.waitForExistence(timeout: 10))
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
        let scanGone = expectation(for: NSPredicate(format: "exists == false"), evaluatedWith: scan)
        XCTAssertEqual(XCTWaiter().wait(for: [scanGone], timeout: 10), .completed, "the scan tile is still there after the slide")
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
        tiles.firstMatch.swipeLeft(velocity: .fast)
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
        let scanGone = expectation(for: NSPredicate(format: "exists == false"), evaluatedWith: scan)
        XCTAssertEqual(XCTWaiter().wait(for: [scanGone], timeout: 10), .completed, "the scan tile is not on page 2")
        let lastTwoBags = expectation(for: NSPredicate(format: "count == 2"), evaluatedWith: tiles)
        XCTAssertEqual(XCTWaiter().wait(for: [lastTwoBags], timeout: 10), .completed, "page 2 is the last two bags")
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

    @MainActor
    func testTheLastPhotoTilesOpenTheViewer() throws {
        let app = requireShelf()
        // Whatever element type SwiftUI picks for a link (as the gallery tests do).
        let tiles = app.descendants(matching: .any).matching(identifier: "home-recent-photo")
        let first = tiles.firstMatch

        // The strip is the last part of the scrolling list (M2-T59): scroll to it, and it must be inside
        // the window with nothing over it.
        XCTAssertTrue(UITestKit.scrollUntilHittable(first, in: app), "the photo strip did not come into view; the shelf tree:\n\(Self.treeSummary(app))")
        let window = app.windows.firstMatch.frame
        XCTAssertTrue(
            window.contains(first.frame),
            "the photo tile is not inside the window (tile \(first.frame), window \(window)); the shelf tree:\n\(Self.treeSummary(app))"
        )
        XCTAssertEqual(tiles.count, 3, "the fixture holds three photos, so three tiles")
        let label = first.label
        XCTAssertTrue(label.contains(" bag, "), "the tile is labelled with method, bag and date: \(label)")
        // Taps that do not land are retried, as the gallery tests do (BrewPhotoViewerUITests.tap):
        // a tap at the tile's centre, then the element's own tap when it is hittable, then a tap
        // off the centre. The attempt that opened the viewer is recorded in the activity name, so a
        // tile that needs more than one attempt is visible in the log.
        // Attached, not asserted: what XCUITest thinks of the tile and which images are on screen.
        let images = app.images.allElementsBoundByIndex.map { "\($0.label) \($0.frame)" }.joined(separator: "\n")
        let note = XCTAttachment(string: "tile hittable before tap: \(first.isHittable)\nimages:\n\(images)")
        note.name = "the photo tile before the tap"
        note.lifetime = .keepAlways
        add(note)
        let viewer = UITestKit.element("gallery-viewer-photo", in: app)
        var openedOnAttempt: Int?
        var attempts: [String] = []
        for attempt in 1...3 {
            switch attempt {
            case 1:
                first.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
            case 2:
                if first.isHittable {
                    first.tap()
                } else {
                    attempts.append("attempt 2: the tile is not hittable, tapped off the centre instead")
                    first.coordinate(withNormalizedOffset: CGVector(dx: 0.4, dy: 0.4)).tap()
                }
            default:
                first.coordinate(withNormalizedOffset: CGVector(dx: 0.3, dy: 0.3)).tap()
            }
            if viewer.waitForExistence(timeout: 4) {
                openedOnAttempt = attempt
                break
            }
            // Pushed at all? A pushed screen's bar has a back button that is not the shelf's gallery link.
            let back = app.navigationBars.buttons
                .matching(NSPredicate(format: "label != 'Photo Gallery'")).firstMatch
            attempts.append("attempt \(attempt): viewer missing, a back button is present: \(back.exists)")
        }
        guard let opened = openedOnAttempt else {
            let galleryIDs = app.descendants(matching: .any)
                .matching(NSPredicate(format: "identifier BEGINSWITH 'gallery-'"))
                .allElementsBoundByIndex.map(\.identifier)
            let bars = app.navigationBars.allElementsBoundByIndex.map(\.identifier)
            XCTFail("""
                tapping the photo tile did not open the viewer in three attempts.
                \(attempts.joined(separator: "\n"))
                navigation bars: \(bars);
                'gallery-' identifiers present: \(galleryIDs);
                the shelf tree:\n\(Self.treeSummary(app))
                """)
            return
        }
        XCTContext.runActivity(named: "the photo tile opened the viewer on attempt \(opened)") { _ in }
        // The label is method, bag and date. The newest photo is on the first brew, whose two photos
        // share it, so the label tells the newest tile's brew from the third photo's (another
        // method) but cannot tell the two photos of one brew apart.
        XCTAssertEqual(viewer.label, label)
        // M2-T98: the viewer's first row names the bag and its bean, then the photo (method and day).
        let title = UITestKit.element("gallery-viewer-title", in: app)
        XCTAssertTrue(title.waitForExistence(timeout: 5), "the viewer has a title row")
        XCTAssertFalse(title.label.isEmpty, "the title names the bean")
        // The title is the bag's text (bean, then the purchase date and place); the tile's label names the bean too.
        let beanText = title.label.components(separatedBy: ", ").first ?? "?"
        XCTAssertTrue(label.contains(beanText), "the title starts with the bean of the tile's bag: \(title.label) in \(label)")
        let caption = UITestKit.element("gallery-viewer-caption", in: app)
        XCTAssertTrue(caption.exists, "the caption names the photo")
        XCTAssertTrue(label.hasPrefix(caption.label.components(separatedBy: ", ").first ?? "?"), "the caption starts with the method: \(caption.label)")
        XCTAssertLessThan(title.frame.minY, viewer.frame.minY, "the title comes before the photo")
    }

    /// M2-T59: Settings is a gear alone at the top right, inside the safe area; the bottom bar is gone and
    /// Statistics is a row in Settings (identifier `shelf-statistics`).
    @MainActor
    func testTheGearOpensSettingsAndStatisticsIsARowInSettings() throws {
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
        // M2-T123: the logo and "Cupmark" are at the left of the gear's row, the shelf starts below it.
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
        XCTAssertEqual(heading.label, "Cupmark")
        // No bottom bar and no Statistics on the title screen itself.
        XCTAssertFalse(app.buttons["shelf-statistics"].exists, "Statistics is not on the title screen")
        // The gallery icon is gone from the navigation bar (the gallery link is in the photo section).
        XCTAssertFalse(app.navigationBars.buttons.matching(identifier: "shelf-photo-gallery").firstMatch.exists)

        settings.tap()
        XCTAssertTrue(app.navigationBars["Settings"].waitForExistence(timeout: 15), "Settings did not open")
        // The navigation title of the title screen is the back button's label.
        let back = app.navigationBars.buttons.firstMatch
        XCTAssertEqual(back.label, "Cupmark", "the back button of Settings; identifier \(back.identifier)")
        // M2-T76: the smoke check of the settings screen (it was AccessibilityVoiceOverTests.testSettingsAppear,
        // a launch of its own): the consent switch is on the screen, which is what that test waited for.
        XCTAssertTrue(app.switches["settings-consent"].waitForExistence(timeout: 15), "Settings did not show its consent switch")
        let statistics = UITestKit.element("shelf-statistics", in: app)
        XCTAssertTrue(UITestKit.scrollUntilHittable(statistics, in: app), "the Statistics row did not come into view")
        XCTAssertGreaterThanOrEqual(statistics.frame.height, Self.minimumTarget)
        statistics.tap()
        XCTAssertTrue(UITestKit.element("statistics", in: app).waitForExistence(timeout: 15), "Statistics did not open")
        // M2-T76: the smoke check of the statistics (it was AccessibilityVoiceOverTests.testStatisticsAppear): the
        // first row of the list, the total of brews, is built (the fixture has brews).
        XCTAssertTrue(UITestKit.element("statistics-brews-total", in: app).waitForExistence(timeout: 15), "Statistics did not show the total of brews")
        // M2-T64: the list's own first-section gap is gone (at most 4 points of rounding and margin).
        XCTAssertLessThanOrEqual(listGap, 4, report)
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
        XCTAssertEqual(pages.frame.minY, sceneBottom + 8, accuracy: 2, "the controls follow the scene directly: the bags start at its top")
    }

    /// M2-T59: the photo section has its header and the gallery link, which opens the gallery (the icon
    /// is not in the navigation bar any more); tiles carry a caption (the tile's label is the long one).
    @MainActor
    func testThePhotoSectionHasAHeaderAndALinkToTheGallery() throws {
        let app = requireShelf()
        let link = UITestKit.element("shelf-photo-gallery", in: app)
        XCTAssertTrue(UITestKit.scrollUntilHittable(link, in: app), "the gallery link did not come into view")
        XCTAssertEqual(link.label, "Photo Gallery")
        XCTAssertGreaterThanOrEqual(link.frame.height, Self.minimumTarget)
        XCTAssertTrue(app.staticTexts["Your Brew Shots"].exists, "the section header")
        link.tap()
        XCTAssertTrue(UITestKit.element("gallery-count", in: app).waitForExistence(timeout: 15), "the gallery did not open")
    }

    /// M2-T59: at the largest accessibility text size nothing is cut off or left out: both pills are
    /// there and inside the window, and the photos are rows of a vertical list.
    @MainActor
    func testAtTheLargestTextSizeThePillsAndThePhotosAreStillThere() throws {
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
        // The photos are not left out any more: the first photo row comes into view at the bottom.
        let photo = app.descendants(matching: .any).matching(identifier: "home-recent-photo").firstMatch
        XCTAssertTrue(UITestKit.scrollUntilHittable(photo, in: app), "the photo list did not come into view at the large size")
        XCTAssertGreaterThanOrEqual(photo.frame.minX, window.minX)
        XCTAssertLessThanOrEqual(photo.frame.maxX, window.maxX)
    }

    /// M2-T173 (it was M2-T90: the last section): the "Finished" sub-header is inside "Your bags", after the last current bag
    /// card and before the cup shots section (its header and its tiles). Frames are compared where both are in the window.
    @MainActor
    func testTheFinishedSubsectionIsInYourBagsAboveTheBrewShots() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: ["-CupmarkUITestFinishedBag"])
        XCTAssertTrue(app.buttons["shelf-scan"].waitForExistence(timeout: 30), "the shelf did not appear")
        // The sub-header is a part of "Your bags": it is not built while that group is closed.
        XCTAssertTrue(UITestKit.expandBags(in: app), "the bag section did not open")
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
        // The cup shots come after the finished cards.
        let link = UITestKit.element("shelf-photo-gallery", in: app)
        XCTAssertTrue(UITestKit.scrollUntilHittable(link, in: app), "the gallery header did not come into view")
        XCTAssertGreaterThan(link.frame.minY, card.frame.minY, "the gallery header (\(link.frame)) is above the finished card (\(card.frame))")
    }

    /// The distinct rows of the tiles: their tops, 2 points apart or more.
    @MainActor
    private static func tileRows(_ tiles: [XCUIElement]) -> [CGFloat] {
        var tops: [CGFloat] = []
        for top in tiles.map({ $0.frame.minY }).sorted() where !tops.contains(where: { abs($0 - top) < 2 }) {
            tops.append(top)
        }
        return tops
    }

    /// M2-T90: with 18 photos the title screen shows two rows of tiles at most (as many as fit the width),
    /// and the gallery link is still the way to the rest.
    @MainActor
    func testWithManyPhotosTheTitleScreenShowsTwoRowsOfTilesAtMost() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: ["-CupmarkUITestManyPhotos"])
        XCTAssertTrue(app.buttons["shelf-scan"].waitForExistence(timeout: 30), "the shelf did not appear")
        UITestKit.scrollToEnd(app)
        let query = app.descendants(matching: .any).matching(identifier: "home-recent-photo")
        XCTAssertTrue(query.firstMatch.waitForExistence(timeout: 10), "no photo tile; the tree:\n\(Self.treeSummary(app))")
        let tiles = query.allElementsBoundByIndex
        let rows = Self.tileRows(tiles)
        XCTAssertEqual(rows.count, 2, "two rows of tiles, not more and not one: \(rows)")
        let firstRow = tiles.filter { abs($0.frame.minY - (rows.first ?? 0)) < 2 }.count
        XCTAssertEqual(tiles.count, firstRow * 2, "both rows are full: \(tiles.count) tiles, \(firstRow) in the first row")
        XCTAssertLessThan(tiles.count, 18, "18 photos exist, the screen shows fewer")
        let window = app.windows.firstMatch.frame
        for tile in tiles {
            XCTAssertLessThanOrEqual(tile.frame.maxX, window.maxX + 0.5, "a tile is cut off at the right: \(tile.frame)")
        }
        let link = UITestKit.element("shelf-photo-gallery", in: app)
        XCTAssertTrue(UITestKit.scrollUntilHittable(link, in: app), "the gallery link did not come into view")
        link.tap()
        XCTAssertTrue(UITestKit.element("gallery-count", in: app).waitForExistence(timeout: 15), "the gallery did not open")
    }

    /// M2-T90: at the largest accessibility text size (one row per photo) at most two photo rows show.
    @MainActor
    func testAtTheLargestTextSizeAtMostTwoPhotoRowsShow() throws {
        let app = UITestKit.launch(
            screen: "shelf",
            extraArguments: ["-CupmarkUITestManyPhotos", "-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"]
        )
        XCTAssertTrue(app.buttons["shelf-scan"].waitForExistence(timeout: 30), "the shelf did not appear")
        UITestKit.scrollToEnd(app)
        let query = app.descendants(matching: .any).matching(identifier: "home-recent-photo")
        XCTAssertTrue(query.firstMatch.waitForExistence(timeout: 10), "no photo row; the tree:\n\(Self.treeSummary(app))")
        XCTAssertEqual(query.allElementsBoundByIndex.count, 2, "two photo rows at most, with 18 photos")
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
