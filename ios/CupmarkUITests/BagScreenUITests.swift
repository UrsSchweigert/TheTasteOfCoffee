import XCTest

/// The bag screen (M2-T110, M2-T118, M2-T130): the name and score, one row of action buttons, then the groups with a
/// one-line header each, of which the information (with the last brew) and the
/// characteristics start open, and the reference card between them; and a wrongly scanned bag
/// (the owner's orange juice) can be removed or swapped for another bean from the screen itself, in plain sight, while
/// a bag with brews keeps the rule of D14 (both off, the reason below). Runs on the `shelf` launch with the Debug-only
/// fixture store: one fixture bag has brews, the other has none. Nothing is typed (invariant 1); elements are found by
/// identifier.
final class BagScreenUITests: XCTestCase {
    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    @MainActor
    private func element(_ identifier: String, in app: XCUIApplication) -> XCUIElement {
        app.descendants(matching: .any).matching(identifier: identifier).firstMatch
    }

    /// Opens the shelf's bags one after the other until one has (or lacks) brews; true when it is open.
    @MainActor
    private func openBag(withBrews wanted: Bool, in app: XCUIApplication) -> Bool {
        guard UITestKit.expandBags(in: app) else {
            return false
        }
        let rows = app.buttons.matching(identifier: "shelf-entry-row")
        guard rows.firstMatch.waitForExistence(timeout: 30) else {
            return false
        }
        for index in 0..<rows.count {
            guard UITestKit.scrollShelfRowIntoReach(rows.element(boundBy: index), in: app) else {
                return false
            }
            rows.element(boundBy: index).tap()
            guard element("shelf-entry-brew", in: app).waitForExistence(timeout: 10) else {
                return false
            }
            let delete = element("shelf-entry-delete", in: app)
            // In the action row at the top.
            guard delete.exists else {
                return false
            }
            if UITestKit.isOff(delete) == wanted {
                return true
            }
            app.navigationBars.buttons.firstMatch.tap()
            guard rows.firstMatch.waitForExistence(timeout: 10) else {
                return false
            }
        }
        return false
    }

    /// The order (M2-T118): the name, the largest text, with the score; the buttons side by side in one row; then
    /// the criteria diagram (M2-T198), "Information", then the characteristics. One launch on the bag with brews.
    @MainActor
    func testTheBagScreenIsNameAndScoreThenActionsThenInformation() throws {
        let app = UITestKit.launch(screen: "shelf")
        XCTAssertTrue(openBag(withBrews: true, in: app), "a bag with brews did not open")

        let name = element("shelf-entry-bean", in: app)
        let score = app.buttons["coffee-summary"]
        let brew = app.buttons["shelf-entry-brew"]
        let information = app.buttons["form-information-header"]
        XCTAssertEqual(name.label, "Cupmark Test Blend")
        XCTAssertTrue(score.isHittable, "the score is on the first screen")
        XCTAssertLessThanOrEqual(name.frame.maxY, score.frame.minY + 1, "the score is under the name")
        XCTAssertLessThanOrEqual(score.frame.maxY, brew.frame.minY + 1, "the actions follow")
        // The criteria diagram is first under the action bar (M2-T198), then "Information".
        let radar = element("criteria-radar", in: app)
        XCTAssertTrue(radar.waitForExistence(timeout: 10), "the diagram follows the actions")
        XCTAssertLessThanOrEqual(brew.frame.maxY, radar.frame.minY + 1, "the diagram follows the actions")
        if information.exists {
            XCTAssertLessThanOrEqual(radar.frame.maxY, information.frame.minY + 1, "the information follows the diagram")
        }

        let window = app.windows.firstMatch.frame
        let identifiers = ["shelf-entry-brew", "shelf-entry-repeat-last", "shelf-entry-finished", "shelf-entry-delete"]
        var right = window.minX
        for identifier in identifiers {
            let button = app.descendants(matching: .any).matching(identifier: identifier).firstMatch
            XCTAssertTrue(button.exists, "\(identifier) is in the row")
            XCTAssertEqual(button.frame.midY, brew.frame.midY, accuracy: 1, "\(identifier) is not in the one row")
            XCTAssertGreaterThanOrEqual(button.frame.minX, right - 1, "\(identifier) overlaps the button before it")
            XCTAssertGreaterThanOrEqual(button.frame.width, 44 - 0.01, "\(identifier) is narrower than 44 points: \(button.frame)")
            XCTAssertGreaterThanOrEqual(button.frame.height, 44 - 0.01, "\(identifier) is lower than 44 points: \(button.frame)")
            right = button.frame.maxX
        }
        XCTAssertLessThanOrEqual(right, window.maxX, "the row runs off the screen")
        XCTAssertEqual(app.buttons["shelf-entry-brew"].label, "Add Brew", "the one word for starting a brew (M14-T11)")
        XCTAssertEqual(app.buttons["shelf-entry-repeat-last"].label, "Repeat Last Brew")
        let screenshot = XCTAttachment(screenshot: app.screenshot())
        screenshot.name = "bag-screen-top"
        screenshot.lifetime = .keepAlways
        add(screenshot)
    }

    /// "Information" (M2-T130, M2-T148): no row for the coffee, whose name is at the top; the bag's last brew with its
    /// recipe, which opens the brew's rating; no "Wrong coffee?" row any more (M2-T189); the removal is off while the bag has
    /// brews, with no icon of its own; and (since M2-T180) the reference card, with no header, below the
    /// recipes and directly above "My brews". "My brews" has no card of its own any more.
    @MainActor
    func testInformationHoldsTheLastBrewAndTheReferenceFollowsIt() throws {
        let app = UITestKit.launch(screen: "shelf")
        XCTAssertTrue(openBag(withBrews: true, in: app), "a bag with brews did not open")

        let information = app.buttons["form-information-header"]
        XCTAssertFalse(element("shelf-entry-info-bean", in: app).exists, "no row repeats the coffee's name")
        let last = element("shelf-entry-last-brew", in: app)
        XCTAssertTrue(UITestKit.scrollToMiddle(last, in: app), "the last brew is in Information")
        // The header may have scrolled out of the built rows: the diagram stands above "Information" (M2-T198).
        if information.exists {
            XCTAssertGreaterThanOrEqual(last.frame.minY, information.frame.maxY - 1, "it is inside Information")
        }
        XCTAssertGreaterThan(last.frame.minY, 0, "the last brew is on the screen")
        XCTAssertTrue(last.label.contains("Last Brew"), "it is named: \(last.label)")
        XCTAssertTrue(last.label.contains(" g"), "with the recipe it used (the dose): \(last.label)")
        let screenshot = XCTAttachment(screenshot: app.screenshot())
        screenshot.name = "bag-screen-information"
        screenshot.lifetime = .keepAlways
        add(screenshot)
        last.tap()
        XCTAssertTrue(element("rating-bean", in: app).waitForExistence(timeout: 10), "the last brew did not open")
        app.navigationBars.buttons.firstMatch.tap()
        XCTAssertTrue(app.buttons["form-information-header"].waitForExistence(timeout: 10), "back did not show the bag")

        let status = element("shelf-entry-info-status", in: app)
        let card = element("reference-card", in: app)
        XCTAssertTrue(UITestKit.scrollToMiddle(status, in: app, attempts: 30), "the end of Information is in reach")
        XCTAssertFalse(app.buttons["shelf-entry-change-bean"].exists, "no Wrong coffee? row (M2-T189)")
        XCTAssertFalse(app.buttons["shelf-entry-bean-locked-reason"].exists, "no info icon of its own")
        XCTAssertTrue(UITestKit.scrollToMiddle(card, in: app, attempts: 30), "the reference card shows with every other group untouched")
        XCTAssertEqual(app.buttons["form-averages-header"].exists ? app.buttons["form-averages-header"].value as? String : "Collapsed", "Collapsed")
        XCTAssertTrue(app.buttons["info-reference-note"].exists, "the card keeps its explanation in its heading line")
        XCTAssertFalse(app.buttons["form-reference-header"].exists, "the card has no section header")
    }

    /// Scrolls down only, one swipe at a time, until `element` is built (a list builds the rows near the window, so it
    /// is then on the screen or just below it). False at the end of the list. Swipes at the usual speed: a slow drag in
    /// the right margin can take hold of the scroll indicator and scroll back to the top.
    @MainActor
    private func scrollDown(to element: XCUIElement, in app: XCUIApplication) -> Bool {
        for _ in 0..<40 {
            if element.exists {
                return true
            }
            if !UITestKit.swipeUpIfPossible(app) {
                return element.exists
            }
        }
        return false
    }

    /// The order of the groups of a stored bag (M2-T180): top box, actions, the criteria diagram (M2-T198), Information, Merkmale, the recipes, the
    /// reference card, My brews, the photos, then "Details". Read by scrolling down only: each header is reached after
    /// the one before it, so a header that stood far above its predecessor would never be built again; where both are
    /// built at once their vertical positions are compared.
    @MainActor
    func testTheGroupsComeInTheNewOrder() throws {
        let app = UITestKit.launch(screen: "shelf")
        XCTAssertTrue(openBag(withBrews: true, in: app), "a bag with brews did not open")

        let order: [(String, XCUIElement)] = [
            ("the actions", app.buttons["shelf-entry-brew"]),
            // The criteria diagram of a bag with rated brews, in no group (M2-T198).
            ("the diagram", element("criteria-radar", in: app)),
            ("Information", app.buttons["form-information-header"]),
            ("Merkmale", app.buttons["form-characteristics-header"]),
            ("the recipes", app.buttons["form-repeat-header"]),
            ("the reference card", element("reference-card", in: app)),
            ("Your brews", app.buttons["form-averages-header"]),
            ("the photos", app.buttons["form-photos-header"]),
            ("Details", app.buttons["form-details-header"]),
        ]
        assertOrder(order, in: app)
        XCTAssertFalse(app.buttons["form-dates-header"].exists)
    }

    /// The same order on a bag whose coffee was picked from the catalogue (M2-T196: the order test had no catalogue
    /// fixture): the catalogue record stands between the characteristics and the recipes. With
    /// `-CupmarkUITestCatalogueCoffee` the fixture's second bag (no brews, so no diagram) is such a bag.
    @MainActor
    func testTheCatalogueRecordStandsBetweenTheCharacteristicsAndTheRecipes() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: ["-CupmarkUITestCatalogueCoffee", "roaster"])
        XCTAssertTrue(openBag(withBrews: false, in: app), "the bag without brews did not open")

        let order: [(String, XCUIElement)] = [
            ("the actions", app.buttons["shelf-entry-brew"]),
            ("Information", app.buttons["form-information-header"]),
            ("Merkmale", app.buttons["form-characteristics-header"]),
            ("the catalogue record", element("catalogue-coffee", in: app)),
            ("the recipes", app.buttons["form-repeat-header"]),
            ("the reference card", element("reference-card", in: app)),
            ("Your brews", app.buttons["form-averages-header"]),
            ("the photos", app.buttons["form-photos-header"]),
            ("Details", app.buttons["form-details-header"]),
        ]
        assertOrder(order, in: app)
        XCTAssertFalse(element("criteria-radar", in: app).exists, "a bag without a rated brew has no diagram")
    }

    /// Reads `order` by scrolling down only: each element is reached after the one before it, so an element that stood
    /// far above its predecessor would never be built again; where both are built at once their vertical positions
    /// are compared.
    @MainActor
    private func assertOrder(_ order: [(String, XCUIElement)], in app: XCUIApplication) {
        var previous: (String, XCUIElement)?
        for (name, header) in order {
            XCTAssertTrue(scrollDown(to: header, in: app), "\(name) did not come into view after \(previous?.0 ?? "the top")")
            // An element that is still built has a frame, on the screen or scrolled off it: compare the positions.
            if let previous, previous.1.exists {
                XCTAssertLessThan(previous.1.frame.minY, header.frame.minY, "\(previous.0) is above \(name)")
            }
            previous = (name, header)
        }
    }

    /// The photos group is expanded on opening, with photos (M2-T180).
    @MainActor
    func testThePhotosGroupIsOpenOnOpeningWithPhotos() throws {
        let app = UITestKit.launch(screen: "shelf")
        XCTAssertTrue(openBag(withBrews: true, in: app), "a bag with brews did not open")
        let header = app.buttons["form-photos-header"]
        XCTAssertTrue(UITestKit.scrollToMiddle(header, in: app, attempts: 30), "the photos header is in reach")
        XCTAssertEqual(header.value as? String, "Expanded", "the photos start open")
        XCTAssertTrue(UITestKit.scrollToMiddle(app.buttons.matching(identifier: "bag-photo").firstMatch, in: app), "the photos show")
    }

    /// The photos group is there and expanded on a bag without photos too, with the empty line (M2-T180).
    @MainActor
    func testThePhotosGroupIsOpenOnOpeningWithoutPhotos() throws {
        let app = UITestKit.launch(screen: "shelf")
        XCTAssertTrue(openBag(withBrews: false, in: app), "a bag without brews did not open")
        let header = app.buttons["form-photos-header"]
        XCTAssertTrue(UITestKit.scrollToMiddle(header, in: app, attempts: 30), "the photos header is in reach")
        XCTAssertEqual(header.value as? String, "Expanded", "the photos start open")
        XCTAssertTrue(UITestKit.scrollToMiddle(element("bag-photos-empty", in: app), in: app), "the empty line shows")
    }

    /// The add and confirm screens keep their order (M2-T180): the dates group is above the bag-and-price group.
    @MainActor
    func testTheAddScreenKeepsItsGroups() throws {
        let app = UITestKit.launch(screen: "lookup-result", extraArguments: ["-CupmarkUITestOpenFoodFactsHit"])
        XCTAssertTrue(app.buttons["lookup-confirm"].waitForExistence(timeout: 30), "the lookup did not show the confirm screen")
        XCTAssertTrue(scrollDown(to: app.buttons["form-dates-header"], in: app), "Dates")
        XCTAssertTrue(scrollDown(to: app.buttons["form-bag-header"], in: app), "the bag group follows the dates")
        XCTAssertFalse(app.buttons["form-details-header"].exists, "no Details while adding")
    }

    /// The top box shows the bag graphic of the shelf, never a photo (M2-T177): on the fixture with photos and four
    /// bags, every bag, with its own photo or the catalogue picture or neither, has the graphic as wide as a bag on the
    /// title screen's shelf left of the name, and no package-photo view exists.
    @MainActor
    func testTheTopBoxShowsTheBagGraphicNeverAPhoto() throws {
        let app = UITestKit.launch(screen: "shelf", extraArguments: ["-CupmarkUITestLabelPhoto", "-CupmarkUITestManyBags"])
        let tile = app.buttons.matching(identifier: "home-bag-tile").firstMatch
        XCTAssertTrue(tile.waitForExistence(timeout: 30), "the shelf has no bag")
        let bagWidth = tile.frame.width
        XCTAssertTrue(UITestKit.expandBags(in: app), "the bag section did not open")
        let rows = app.buttons.matching(identifier: "shelf-entry-row")
        XCTAssertTrue(rows.firstMatch.waitForExistence(timeout: 30), "the shelf did not appear")

        var opened = Set<String>()
        var attempts = 0
        while opened.count < 4, attempts < 12 {
            attempts += 1
            guard let row = rows.allElementsBoundByIndex.first(where: { $0.exists && !opened.contains($0.label) }) else {
                _ = UITestKit.swipeUpIfPossible(app, velocity: .slow)
                continue
            }
            let label = row.label
            XCTAssertTrue(UITestKit.scrollShelfRowIntoReach(row, in: app), "\(label) is in reach")
            opened.insert(label)
            row.tap()
            let name = element("shelf-entry-bean", in: app)
            XCTAssertTrue(name.waitForExistence(timeout: 10), "\(label) did not open")
            let graphic = element("shelf-entry-bag-graphic", in: app)
            XCTAssertTrue(graphic.waitForExistence(timeout: 10), "\(label) has no bag graphic")
            XCTAssertFalse(element("shelf-entry-package-photo-own", in: app).exists, "no own photo view")
            XCTAssertFalse(element("shelf-entry-package-photo-catalogue", in: app).exists, "no catalogue picture view")
            XCTAssertLessThanOrEqual(graphic.frame.maxX, name.frame.minX + 1, "the graphic is left of the name")
            XCTAssertEqual(graphic.frame.width, bagWidth, accuracy: 2, "as wide as a bag on the shelf: \(graphic.frame) for \(bagWidth)")
            app.navigationBars.buttons.firstMatch.tap()
            XCTAssertTrue(rows.firstMatch.waitForExistence(timeout: 10), "back did not show the shelf")
        }
        XCTAssertEqual(opened.count, 4, "the four bags of the fixture, each with its own label: \(opened)")
    }

    /// A bag without brews has no "last brew" row.
    @MainActor
    func testABagWithoutBrewsShowsNoLastBrew() throws {
        let app = UITestKit.launch(screen: "shelf")
        XCTAssertTrue(openBag(withBrews: false, in: app), "a bag without brews did not open")
        XCTAssertTrue(UITestKit.scrollToMiddle(element("shelf-entry-info-status", in: app), in: app), "Information was reached")
        XCTAssertFalse(element("shelf-entry-last-brew", in: app).exists, "no brew, no row")
        XCTAssertFalse(app.buttons["shelf-entry-change-bean"].exists, "no Wrong coffee? control (M2-T189)")
    }

    /// "Information" and the characteristics are open when the screen opens, every other group is closed; each header is
    /// one line, and a group closes and opens on a tap.
    @MainActor
    func testTheInformationAndTheCharacteristicsStartOpenAndTheOtherGroupsClosed() throws {
        let app = UITestKit.launch(screen: "shelf")
        XCTAssertTrue(openBag(withBrews: true, in: app), "a bag with brews did not open")

        let groups: [(String, String)] = [
            ("form-information", "Expanded"), ("form-characteristics", "Expanded"), ("form-repeat", "Collapsed"),
            ("form-averages", "Collapsed"), ("form-photos", "Expanded"), ("form-details", "Collapsed"),
        ]
        for (group, value) in groups {
            let header = app.buttons["\(group)-header"]
            XCTAssertTrue(UITestKit.scrollUntilHittable(header, in: app, attempts: 25), "\(group): the header is on the bag screen")
            XCTAssertEqual(header.value as? String, value, "\(group) at the start")
            XCTAssertLessThan(header.frame.height, 90, "\(group): the header is one line: \(header.frame.height) points")
        }
        // The dates are in "Information" once (M2-T179): no group "Dates", no "Bag and price"; the size and the price
        // are inside the closed "Details".
        XCTAssertFalse(app.buttons["form-dates-header"].exists, "a stored bag has no group Dates")
        XCTAssertFalse(app.buttons["form-bag-header"].exists, "a stored bag has no group Bag and price")
        XCTAssertFalse(element("shelf-entry-bag-size", in: app).exists, "the pick lists are inside the closed group")
        XCTAssertTrue(UITestKit.expandFormSection("form-details", in: app), "the details open")
        XCTAssertTrue(UITestKit.scrollToMiddle(element("shelf-entry-bag-size", in: app), in: app), "the bag size shows once open")
        XCTAssertTrue(UITestKit.scrollToMiddle(element("shelf-entry-price-band", in: app), in: app), "the price band shows once open")
        // And closes again.
        let header = app.buttons["form-details-header"]
        XCTAssertTrue(UITestKit.scrollUntilHittable(header, in: app), "the details header is in reach")
        header.tap()
        let closed = XCTNSPredicateExpectation(predicate: NSPredicate(format: "value == %@", "Collapsed"), object: header)
        XCTAssertEqual(XCTWaiter().wait(for: [closed], timeout: 10), .completed, "the details close again")
    }

    /// The purchase date and the roast date are on a stored bag once, in "Information", editable (M2-T179): each exists
    /// once, the roast date can be set and cleared, and the state is kept after reopening the bag.
    @MainActor
    func testTheDatesAreShownOnceInInformationAndKeptAfterReopening() throws {
        let app = UITestKit.launch(screen: "shelf")
        XCTAssertTrue(openBag(withBrews: true, in: app), "a bag with brews did not open")
        let purchase = app.descendants(matching: .any).matching(identifier: "shelf-entry-purchase-date")
        let known = app.descendants(matching: .any).matching(identifier: "shelf-entry-roast-known")
        let roast = app.descendants(matching: .any).matching(identifier: "shelf-entry-roast-date")
        XCTAssertTrue(UITestKit.scrollToMiddle(purchase.firstMatch, in: app), "the purchase date is in Information")
        XCTAssertEqual(purchase.count, 1, "the purchase date exists once")
        XCTAssertEqual(known.count, 1, "the roast date switch exists once")
        XCTAssertFalse(element("shelf-entry-info-purchase-date", in: app).exists, "the read-only row is gone")
        XCTAssertFalse(element("shelf-entry-info-roast-date", in: app).exists, "the read-only row is gone")
        XCTAssertFalse(element("shelf-entry-info-bag-size", in: app).exists)
        XCTAssertFalse(element("shelf-entry-info-price-band", in: app).exists)

        let toggle = app.switches["shelf-entry-roast-known"]
        XCTAssertTrue(UITestKit.scrollToMiddle(toggle, in: app), "the roast switch is in reach")
        // Set, clear, set: each state shows the date picker exactly when the switch is on.
        var values: [String] = []
        for _ in 0..<3 {
            let before = toggle.value as? String
            toggle.switches.firstMatch.tap()
            let changed = XCTNSPredicateExpectation(predicate: NSPredicate(format: "value != %@", before ?? ""), object: toggle)
            XCTAssertEqual(XCTWaiter().wait(for: [changed], timeout: 10), .completed, "the switch did not change")
            let now = toggle.value as? String ?? ""
            values.append(now)
            XCTAssertEqual(roast.count, now == "1" ? 1 : 0, "the roast date exists once when set, not when cleared")
        }
        XCTAssertNotEqual(values[0], values[1], "the roast date was set and then cleared")
        XCTAssertEqual(values[0], values[2])
        let after = values[2]

        // Reopen: back to the shelf and into the same bag.
        app.navigationBars.buttons.firstMatch.tap()
        XCTAssertTrue(openBag(withBrews: true, in: app), "the bag did not open again")
        let again = app.switches["shelf-entry-roast-known"]
        XCTAssertTrue(UITestKit.scrollToMiddle(again, in: app), "the roast switch is in reach again")
        XCTAssertEqual(again.value as? String, after, "the change was kept")
        XCTAssertEqual(app.descendants(matching: .any).matching(identifier: "shelf-entry-purchase-date").count, 1)
    }

    /// What the pick list `identifier` shows as picked: its value, else its label.
    @MainActor
    private func picked(_ identifier: String, in app: XCUIApplication) -> String {
        let picker = element(identifier, in: app)
        guard UITestKit.scrollToMiddle(picker, in: app) else {
            return ""
        }
        return [picker.value as? String ?? "", picker.label].joined(separator: " ")
    }

    /// Picks `choice` in the pick list `identifier` (a menu) and waits until the row shows it.
    @MainActor
    private func pick(_ choice: String, in identifier: String, app: XCUIApplication) -> Bool {
        let picker = element(identifier, in: app)
        guard UITestKit.scrollToMiddle(picker, in: app) else {
            return false
        }
        picker.tap()
        let item = app.buttons[choice].firstMatch
        guard item.waitForExistence(timeout: 10) else {
            return false
        }
        item.tap()
        let deadline = Date().addingTimeInterval(10)
        while !picked(identifier, in: app).contains(choice), Date() < deadline {
            Thread.sleep(forTimeInterval: 0.3)
        }
        return picked(identifier, in: app).contains(choice)
    }

    /// Bag size and price band are picked in the collapsed "Details" and kept after reopening the bag (M2-T179). The
    /// fixture's bag has 250 g and the highest band, so both picks are changes.
    @MainActor
    func testTheSizeAndThePriceBandAreKeptAfterReopening() throws {
        let size = "1 kg"
        let band = "15 to 30 € per kg"
        let app = UITestKit.launch(screen: "shelf")
        XCTAssertTrue(openBag(withBrews: true, in: app), "a bag with brews did not open")
        XCTAssertTrue(UITestKit.expandFormSection("form-details", in: app), "the details open")
        XCTAssertFalse(picked("shelf-entry-bag-size", in: app).contains(size), "the fixture already has the size")
        XCTAssertFalse(picked("shelf-entry-price-band", in: app).contains(band), "the fixture already has the band")
        XCTAssertTrue(pick(size, in: "shelf-entry-bag-size", app: app), "the bag size could not be picked")
        XCTAssertTrue(pick(band, in: "shelf-entry-price-band", app: app), "the price band could not be picked")

        app.navigationBars.buttons.firstMatch.tap()
        XCTAssertTrue(openBag(withBrews: true, in: app), "the bag did not open again")
        XCTAssertTrue(UITestKit.expandFormSection("form-details", in: app), "the details open again")
        XCTAssertTrue(picked("shelf-entry-bag-size", in: app).contains(size), "the size was not kept: \(picked("shelf-entry-bag-size", in: app))")
        XCTAssertTrue(picked("shelf-entry-price-band", in: app).contains(band), "the price band was not kept: \(picked("shelf-entry-price-band", in: app))")
    }

    /// "Photos of this Bag" lists the photos of the bag's brews (three in the fixture, on the bag with brews) and a tap
    /// opens the viewer; a bag without brews says it has none.
    @MainActor
    func testThePhotosOfTheBagOpenInTheViewer() throws {
        let app = UITestKit.launch(screen: "shelf")
        XCTAssertTrue(openBag(withBrews: true, in: app), "a bag with brews did not open")
        XCTAssertTrue(UITestKit.expandFormSection("form-photos", in: app), "the photos open")
        let photos = app.buttons.matching(identifier: "bag-photo")
        XCTAssertTrue(UITestKit.scrollToMiddle(photos.firstMatch, in: app), "a photo is in reach")
        XCTAssertEqual(photos.count, 3, "the bag's three photos")
        XCTAssertFalse(photos.firstMatch.label.isEmpty, "a photo is named for VoiceOver")
        photos.firstMatch.tap()
        XCTAssertTrue(element("gallery-viewer-photo", in: app).waitForExistence(timeout: 10), "the viewer did not open")
        app.navigationBars.buttons.firstMatch.tap()
        XCTAssertTrue(app.buttons["form-photos-header"].waitForExistence(timeout: 10), "back did not show the bag")

        app.navigationBars.buttons.firstMatch.tap()
        XCTAssertTrue(openBag(withBrews: false, in: app), "a bag without brews did not open")
        XCTAssertTrue(UITestKit.expandFormSection("form-photos", in: app), "the photos open")
        XCTAssertTrue(UITestKit.scrollToMiddle(element("bag-photos-empty", in: app), in: app), "the empty note")
        XCTAssertFalse(element("bag-photo", in: app).exists)
    }

    /// Repeat-brew from the bag screen: the last brew is one tap, a recipe two (the group, then the recipe).
    @MainActor
    func testRepeatingFromTheBagScreen() throws {
        let app = UITestKit.launch(screen: "shelf")
        XCTAssertTrue(openBag(withBrews: true, in: app), "a bag with brews did not open")
        app.buttons["shelf-entry-repeat-last"].tap()
        XCTAssertTrue(app.buttons["brew-save"].waitForExistence(timeout: 10), "one tap did not open the brew form")
        XCTAssertTrue(element("brew-started-from", in: app).exists, "the form is prefilled from the last brew")
        app.buttons["brew-cancel"].tap()
        XCTAssertTrue(app.buttons["shelf-entry-brew"].waitForExistence(timeout: 10))
        XCTAssertTrue(UITestKit.expandFormSection("form-repeat", in: app), "the recipes open")
        let recipe = app.buttons.matching(identifier: "recipe-row").firstMatch
        XCTAssertTrue(UITestKit.scrollToMiddle(recipe, in: app), "a recipe is in reach")
        recipe.tap()
        XCTAssertTrue(app.buttons["brew-save"].waitForExistence(timeout: 10), "the recipe did not open the brew form")
    }

    /// A bag without brews can be removed from its screen: "Remove this bag" is a visible button near the top, asks
    /// first, and the bag is gone from the shelf afterwards. Cancelling keeps it.
    @MainActor
    func testABagWithoutBrewsCanBeRemovedAfterAskingFirst() throws {
        let app = UITestKit.launch(screen: "shelf")
        XCTAssertTrue(UITestKit.expandBags(in: app), "the bag section did not open")
        let rows = app.buttons.matching(identifier: "shelf-entry-row")
        XCTAssertTrue(rows.firstMatch.waitForExistence(timeout: 30), "the shelf did not appear")
        let before = rows.count
        let labelsBefore = rows.allElementsBoundByIndex.map(\.label)
        XCTAssertTrue(openBag(withBrews: false, in: app), "a bag without brews did not open")

        let remove = app.buttons["shelf-entry-delete"]
        XCTAssertEqual(remove.label, "Remove this bag")
        XCTAssertFalse(UITestKit.isOff(remove), "a bag without brews can be removed")
        XCTAssertTrue(remove.isHittable, "the removal is a visible button on the screen, no gesture needed")
        XCTAssertGreaterThanOrEqual(remove.frame.height, 44 - 0.01)
        // It asks first (Cancel is tested on its own below).
        remove.tap()
        let confirm = UITestKit.confirmationButton("Remove this bag", in: app)
        XCTAssertNotNil(confirm, "no confirmation")
        XCTAssertTrue(app.staticTexts["Remove this bag from your shelf?"].waitForExistence(timeout: 5), "the confirmation asks first")
        confirm?.tap()

        XCTAssertTrue(UITestKit.expandBags(in: app), "the bag section did not open again")
        XCTAssertTrue(rows.firstMatch.waitForExistence(timeout: 30), "the shelf did not return")
        let gone = XCTNSPredicateExpectation(predicate: NSPredicate(format: "count == %d", before - 1), object: rows)
        XCTAssertEqual(XCTWaiter().wait(for: [gone], timeout: 10), .completed, "the bag is still on the shelf: \(rows.count) of \(before)")
        // The other bags are still there, in their order (M2-T112: the cards below close the gap, none is redrawn away).
        let labelsAfter = rows.allElementsBoundByIndex.map(\.label)
        XCTAssertEqual(labelsAfter.count, before - 1)
        XCTAssertTrue(labelsAfter.allSatisfy { labelsBefore.contains($0) }, "a bag other than the removed one changed: \(labelsAfter) from \(labelsBefore)")
    }

    /// Cancel on the removal of a bag keeps it (M2-T113): the confirmation has its own Cancel button; the bag screen
    /// stays, and the shelf still has every bag after going back.
    @MainActor
    func testCancelOnTheBagRemovalKeepsTheBag() throws {
        let app = UITestKit.launch(screen: "shelf")
        XCTAssertTrue(UITestKit.expandBags(in: app), "the bag section did not open")
        let rows = app.buttons.matching(identifier: "shelf-entry-row")
        XCTAssertTrue(rows.firstMatch.waitForExistence(timeout: 30), "the shelf did not appear")
        let before = rows.count
        XCTAssertTrue(openBag(withBrews: false, in: app), "a bag without brews did not open")

        let remove = app.buttons["shelf-entry-delete"]
        remove.tap()
        XCTAssertTrue(UITestKit.waitForConfirmation(in: app), "no confirmation")
        XCTAssertTrue(UITestKit.confirmationCancel(in: app).exists, "the confirmation has a Cancel button")
        XCTAssertTrue(UITestKit.cancelConfirmation(in: app))
        let closed = XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == false"), object: UITestKit.confirmationCancel(in: app))
        XCTAssertEqual(XCTWaiter().wait(for: [closed], timeout: 10), .completed, "the confirmation did not close")
        XCTAssertTrue(app.buttons["shelf-entry-delete"].exists, "Cancel left the bag screen")

        app.navigationBars.buttons.firstMatch.tap()
        XCTAssertTrue(UITestKit.expandBags(in: app), "the bag section did not open again")
        XCTAssertTrue(rows.firstMatch.waitForExistence(timeout: 30))
        XCTAssertEqual(rows.count, before, "Cancel removed a bag")
    }

    /// A bag with brews keeps the rule of M2-T104 for the removal: it is off. Greyed out, a tap shows why instead of
    /// acting, VoiceOver reads the reason as the button's value, and the button row has no info icon (M2-T147). Since
    /// M2-T189 there is no "Wrong coffee?" control.
    @MainActor
    func testATapOnAGreyedOutButtonOfABagWithBrewsSaysWhy() throws {
        let app = UITestKit.launch(screen: "shelf")
        XCTAssertTrue(openBag(withBrews: true, in: app), "a bag with brews did not open")
        XCTAssertFalse(element("shelf-entry-locked-reason", in: app).exists, "the icon at the row's end is gone")

        let remove = app.buttons["shelf-entry-delete"]
        XCTAssertEqual(remove.label, "Remove this bag")
        XCTAssertTrue(UITestKit.isOff(remove), "the removal is off")
        XCTAssertTrue((remove.value as? String ?? "").contains("Brews are logged"), "VoiceOver reads why: \(remove.value ?? "")")
        remove.tap()
        let reason = element("shelf-entry-delete-reason-text", in: app)
        XCTAssertTrue(reason.waitForExistence(timeout: 10), "the tap did not show the reason")
        XCTAssertTrue(reason.label.contains("coffee and characteristics can still be changed"), "the lock reason: \(reason.label)")
        XCTAssertFalse(app.staticTexts["Remove this bag from your shelf?"].exists, "it must not ask to remove")
        let screenshot = XCTAttachment(screenshot: app.screenshot())
        screenshot.name = "bag-screen-off-reason"
        screenshot.lifetime = .keepAlways
        add(screenshot)
        app.buttons["shelf-entry-delete-reason-close"].tap()
        XCTAssertTrue(reason.waitForNonExistence(timeout: 10), "Close did not close it")
        // The tap outside closes it as well.
        remove.tap()
        XCTAssertTrue(reason.waitForExistence(timeout: 10), "the reason did not show again")
        app.coordinate(withNormalizedOffset: CGVector(dx: 0.03, dy: 0.97)).tap()
        XCTAssertTrue(reason.waitForNonExistence(timeout: 10), "a tap outside did not close it")

    }
}
