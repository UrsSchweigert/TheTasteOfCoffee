import XCTest

/// The word after the app's name on Home (M7-T129): Trial in the server's free month, Premium with a subscription,
/// nothing on the free tier or after the subscription ended. The name is the heading's label; the word is its value.
final class HomeTitleStatusUITests: XCTestCase {
    @MainActor
    private func titleElement(entitlement: String) -> XCUIElement {
        let app = UITestKit.launch(screen: "shelf", extraArguments: ["-CupmarkUITestEntitlement", entitlement])
        let title = app.descendants(matching: .any).matching(identifier: "shelf-title").firstMatch
        XCTAssertTrue(title.waitForExistence(timeout: 15), "the title heading (\(entitlement))")
        return title
    }

    /// Waits until the heading's value is `value` (the cached entitlement arrives a moment after the first frame).
    @MainActor
    private func waitForValue(_ value: String, of title: XCUIElement) -> Bool {
        let predicate = NSPredicate(format: "value == %@", value)
        let expectation = XCTNSPredicateExpectation(predicate: predicate, object: title)
        return XCTWaiter().wait(for: [expectation], timeout: 15) == .completed
    }

    @MainActor
    func testTrialShowsTrialAfterTheName() throws {
        let title = titleElement(entitlement: "trial")
        XCTAssertEqual(title.label, "Mokiva")
        XCTAssertTrue(waitForValue("Trial", of: title), "the word of the free month, got \(String(describing: title.value))")
    }

    @MainActor
    func testSubscribedShowsPremiumAfterTheName() throws {
        let title = titleElement(entitlement: "subscribed")
        XCTAssertEqual(title.label, "Mokiva")
        XCTAssertTrue(waitForValue("Premium", of: title), "the word of a subscription, got \(String(describing: title.value))")
    }

    @MainActor
    func testTheFreeTierShowsTheNameAlone() throws {
        let title = titleElement(entitlement: "free")
        XCTAssertEqual(title.label, "Mokiva")
        // Let the first answer arrive, then check that no word followed.
        RunLoop.current.run(until: Date().addingTimeInterval(1))
        XCTAssertEqual(title.value as? String ?? "", "", "the free tier shows no word")
    }

    @MainActor
    func testAnEndedSubscriptionShowsTheNameAlone() throws {
        let title = titleElement(entitlement: "expired")
        XCTAssertEqual(title.label, "Mokiva")
        RunLoop.current.run(until: Date().addingTimeInterval(1))
        XCTAssertEqual(title.value as? String ?? "", "", "an ended subscription shows no word")
    }
}
