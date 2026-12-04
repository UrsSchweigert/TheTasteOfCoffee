import XCTest

/// The taste reference card on the confirm-a-bag screen (M2-T92, ADR 0050). The launch argument
/// `-CupmarkUITestOpenFoodFactsHit` makes the stub API answer the fixture barcode with an Open Food Facts hit
/// (no catalogue bean), so the lookup shows the confirm screen, with the first species and process and the
/// last roast level of the vocabulary already picked. The card shows the ranges as rows (there are no own
/// averages here), the roast scale and the acidity and bitterness tendencies. Nothing is typed (invariant 1).
/// Elements are found by identifier, not by order.
final class ReferenceConfirmUITests: XCTestCase {
    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    @MainActor
    private func element(_ identifier: String, in app: XCUIApplication) -> XCUIElement {
        app.descendants(matching: .any).matching(identifier: identifier).firstMatch
    }

    @MainActor
    func testTheConfirmScreenShowsTheReferenceCardForTheBeanPickedSoFar() throws {
        let app = UITestKit.launch(screen: "lookup-result", extraArguments: ["-CupmarkUITestOpenFoodFactsHit"])
        XCTAssertTrue(app.buttons["lookup-confirm"].waitForExistence(timeout: 30), "the lookup did not show the confirm screen")

        // The reference group starts closed (M2-T110).
        XCTAssertTrue(UITestKit.scrollToMiddle(app.buttons["form-reference-header"], in: app), "the reference header")
        XCTAssertFalse(element("reference-card", in: app).exists, "the card is inside the closed group")
        XCTAssertTrue(UITestKit.expandFormSection("form-reference", in: app), "the reference opens")
        let card = element("reference-card", in: app)
        XCTAssertTrue(UITestKit.scrollToMiddle(card, in: app), "the reference card is on the confirm screen")
        XCTAssertTrue(card.label.contains("Reference"), "the card is headed Reference: \(card.label)")
        XCTAssertTrue(card.label.contains("any origin"), "the caption says no origin matched: \(card.label)")

        // The ranges as plain rows: one per criterion that has one, each read as "reference range x to y".
        let aroma = element("reference-band-aroma", in: app)
        XCTAssertTrue(UITestKit.scrollToMiddle(aroma, in: app), "the aroma range row is on the screen")
        XCTAssertEqual(aroma.label, "Aroma")
        XCTAssertTrue((aroma.value as? String ?? "").hasPrefix("reference range "), "read as a range: \(String(describing: aroma.value))")
        XCTAssertFalse(element("reference-band-sweetness", in: app).exists, "sweetness has no reference row")

        // The roast level is shown once (M2-T110): the card has no read-only copy of the swatches the user sets in
        // the picks; the tendencies still follow the roast level picked.
        XCTAssertFalse(element("reference-roast-scale", in: app).exists, "the card does not draw the roast swatches again")
        let acidity = element("reference-tendency-acidity", in: app)
        XCTAssertTrue(UITestKit.scrollToMiddle(acidity, in: app), "the acidity tendency is on the screen")
        XCTAssertTrue(acidity.label.contains("estimate"), "the tendency is labelled an estimate: \(acidity.label)")
        XCTAssertTrue(element("reference-tendency-bitterness", in: app).exists, "the bitterness tendency is shown")
        XCTAssertFalse(element("reference-tendency-body", in: app).exists, "body does not depend on the roast: no tendency row")
    }

    /// M2-T111: a hit the server marks `looks_like_coffee: no` draws the notice with its way out; an ordinary hit
    /// does not.
    @MainActor
    func testANotCoffeeHitShowsTheNoticeAndAnOrdinaryHitDoesNot() throws {
        let app = UITestKit.launch(screen: "lookup-result", extraArguments: ["-CupmarkUITestOpenFoodFactsHit", "-CupmarkUITestNotCoffee"])
        XCTAssertTrue(app.buttons["lookup-confirm"].waitForExistence(timeout: 30), "the lookup did not show the confirm screen")
        XCTAssertTrue(element("lookup-not-coffee", in: app).waitForExistence(timeout: 5), "the not-coffee notice is missing")
        let cancel = app.buttons["lookup-cancel"]
        XCTAssertTrue(cancel.exists, "the way out is missing")
        // Centred in the notice (M2-T120): the button spans the row, its text in the middle.
        XCTAssertEqual(cancel.frame.midX, app.windows.firstMatch.frame.midX, accuracy: 8, "\"Don't add this bag\" is not centred: \(cancel.frame)")
        let screenshot = XCTAttachment(screenshot: app.screenshot())
        screenshot.name = "not-coffee-notice"
        screenshot.lifetime = .keepAlways
        add(screenshot)
        app.terminate()

        let plain = UITestKit.launch(screen: "lookup-result", extraArguments: ["-CupmarkUITestOpenFoodFactsHit"])
        XCTAssertTrue(plain.buttons["lookup-confirm"].waitForExistence(timeout: 30), "the lookup did not show the confirm screen")
        XCTAssertFalse(element("lookup-not-coffee", in: plain).exists, "no notice for an ordinary hit")
    }

    /// Waits briefly until `element` has (or lacks) the selected trait: the tap's effect is not instant.
    @MainActor
    private func waitForSelected(_ element: XCUIElement, _ expected: Bool, timeout: TimeInterval = 5) -> Bool {
        let wait = XCTNSPredicateExpectation(predicate: NSPredicate(format: "isSelected == %@", NSNumber(value: expected)), object: element)
        return XCTWaiter().wait(for: [wait], timeout: timeout) == .completed
    }

    /// M2-T97: the roast level is chosen on the five swatches (one adjustable element for VoiceOver, so touch taps
    /// land by position, and VoiceOver steps by swiping); the card follows, and "Not set" takes it away again.
    @MainActor
    func testTheRoastLevelIsChosenOnTheSwatchesAndTheCardFollows() throws {
        let app = UITestKit.launch(screen: "lookup-result", extraArguments: ["-CupmarkUITestOpenFoodFactsHit"])
        XCTAssertTrue(app.buttons["lookup-confirm"].waitForExistence(timeout: 30), "the lookup did not show the confirm screen")

        XCTAssertTrue(UITestKit.expandFormSection("form-reference", in: app), "the reference opens")
        let row = element("roast-swatch-row", in: app)
        XCTAssertTrue(UITestKit.scrollToMiddle(row, in: app), "the roast swatch row is on the screen")
        XCTAssertEqual(row.label, "Roast Level")
        // The fixture picked the last level; tap the first of the five swatches.
        row.coordinate(withNormalizedOffset: CGVector(dx: 0.1, dy: 0.5)).tap()
        let first = row.value as? String ?? ""
        XCTAssertFalse(first.isEmpty || first == "Not set", "a level is chosen: \(first)")
        // One place for the swatches: there is exactly one swatch row on the screen and no copy in the card.
        XCTAssertEqual(app.descendants(matching: .any).matching(identifier: "roast-swatch-row").count, 1, "one swatch row")
        XCTAssertFalse(element("reference-roast-scale", in: app).exists, "no read-only copy in the card")
        XCTAssertTrue(UITestKit.scrollToMiddle(element("reference-tendency-acidity", in: app), in: app), "the tendencies follow the swatch")

        let none = app.buttons["roast-swatch-none"]
        // The card is below the pick lists: scroll back up to them.
        for _ in 0..<8 where !none.exists || !none.isHittable {
            app.swipeDown()
        }
        XCTAssertTrue(none.isHittable, "Not set is on the screen")
        XCTAssertEqual(none.label, "Not set")
        none.tap()
        XCTAssertTrue(waitForSelected(none, true), "Not set is selected")
        XCTAssertEqual(row.value as? String, "Not set", "the row reads Not set")
        XCTAssertTrue(UITestKit.scrollToMiddle(element("reference-card", in: app), in: app), "the card and its ranges stay")
        XCTAssertFalse(element("reference-tendency-acidity", in: app).exists, "no roast level: no tendency rows")
    }

    /// Where no bag is added (`BeanDetailView`) there is no swatch row to choose on, so the card draws the roast scale
    /// itself (M2-T163: the "draws no scale" checks of the other screens have their opposite).
    @MainActor
    func testTheBeanOnItsOwnStillDrawsTheRoastScale() throws {
        let app = UITestKit.launch(screen: "bean-detail")
        let scale = element("reference-roast-scale", in: app)
        XCTAssertTrue(UITestKit.scrollToMiddle(scale, in: app), "the card draws its roast scale")
        XCTAssertFalse(element("roast-swatch-row", in: app).exists, "nothing to choose here")
    }
}
