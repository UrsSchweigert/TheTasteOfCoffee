import XCTest

/// The cupping reference as text under each criterion of the rating (M2-T141, ADR 0057): hidden until the criterion
/// is set, then "Cuppers: 3.8 (3.6 to 4.0)" under its row, read by VoiceOver with the scale; nothing under
/// sweetness. The fixture's bag is an arabica, so the bundled reference has a group for it. Free user, no community
/// answer (the stub's 503): the reference needs neither. Run it on the small phone too (`cupmark-se`).
/// Nothing is typed (invariant 1).
final class RatingReferenceUITests: XCTestCase {
    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    @MainActor
    private func element(_ identifier: String, in app: XCUIApplication) -> XCUIElement {
        UITestKit.element(identifier, in: app)
    }

    @MainActor
    private func attachTree(_ app: XCUIApplication, _ name: String) {
        let attachment = XCTAttachment(string: app.debugDescription)
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }

    /// Taps a bean of `row` until `target` appears (a tap can be swallowed while the list settles).
    @MainActor
    private func set(_ row: XCUIElement, until target: XCUIElement) -> Bool {
        for _ in 0..<3 where !target.exists {
            AccessibilityVoiceOverTests.tap(bean: 4, of: row)
            _ = target.waitForExistence(timeout: 5)
        }
        return target.exists
    }

    @MainActor
    func testTheReferenceAppearsUnderACriterionOnlyAfterItIsSet() throws {
        let app = UITestKit.launch(screen: "rating", extraArguments: ["-CupmarkUITestEntitlement", "free"])
        XCTAssertTrue(app.buttons["rating-save"].waitForExistence(timeout: 30), "rating did not appear")
        let row = element("rating-score-aroma", in: app)
        XCTAssertTrue(row.waitForExistence(timeout: 10), "the aroma row is missing")
        XCTAssertTrue(UITestKit.scrollToMiddle(row, in: app, band: 0.15...0.75), "the aroma row did not scroll into view")
        let reference = element("rating-reference-aroma", in: app)
        XCTAssertFalse(reference.exists, "the reference is shown before the criterion was set")

        if !set(row, until: reference) {
            attachTree(app, "missing: the reference under aroma")
        }
        XCTAssertTrue(reference.exists, "no reference under aroma after it was set")
        XCTAssertNotNil(
            reference.label.range(of: #"^Cupping reference, \d(\.\d)? of 5, range \d(\.\d)? to \d(\.\d)?$"#, options: .regularExpression),
            "the reference is read as '\(reference.label)'"
        )
        XCTAssertFalse(reference.label.contains("raters"), "the reference speaks of raters")
        XCTAssertGreaterThan(reference.frame.height, 0, "the reference has no place on screen")
        XCTAssertLessThanOrEqual(reference.frame.maxX, app.windows.firstMatch.frame.maxX + 1, "the reference runs off the screen")
        XCTAssertEqual(
            app.descendants(matching: .any).matching(NSPredicate(format: "identifier BEGINSWITH %@", "rating-reference-")).count, 1,
            "only the row that was set shows its reference"
        )
    }

    @MainActor
    func testSweetnessShowsNoReference() throws {
        let app = UITestKit.launch(screen: "rating", extraArguments: ["-CupmarkUITestEntitlement", "free"])
        XCTAssertTrue(app.buttons["rating-save"].waitForExistence(timeout: 30), "rating did not appear")
        let row = element("rating-score-sweetness", in: app)
        XCTAssertTrue(UITestKit.scrollToMiddle(row, in: app, band: 0.15...0.75), "the sweetness row did not scroll into view")
        // The row's own value says it is set; then there must still be no reference.
        for _ in 0..<3 where (row.value as? String ?? "").contains("Not rated") {
            AccessibilityVoiceOverTests.tap(bean: 4, of: row)
            UITestKit.poll(timeout: 3, interval: 0.2) { !(row.value as? String ?? "").contains("Not rated") }
        }
        XCTAssertFalse((row.value as? String ?? "Not rated").contains("Not rated"), "sweetness was not set")
        XCTAssertFalse(element("rating-reference-sweetness", in: app).exists, "sweetness has a reference")
    }
}
