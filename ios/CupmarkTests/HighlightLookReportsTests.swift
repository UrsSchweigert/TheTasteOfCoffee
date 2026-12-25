import XCTest
@testable import Cupmark

/// The Highlight's reports of looks and its idle tests (M7-T146, ADR 0095 addendum): one report per coffee and local day,
/// at most ten random candidates tried per day, the count reset at local midnight, and an old answer without the new
/// fields still read.
@MainActor
final class HighlightLookReportsTests: XCTestCase {
    private final class Clock: Sendable {
        private let current = Locked(Date(timeIntervalSince1970: 1_796_600_000))

        var now: Date {
            get { current.value }
            set { current.value = newValue }
        }
    }

    private final class Sent: @unchecked Sendable {
        private let lock = NSLock()
        private var items: [String] = []
        func add(_ item: String) {
            lock.lock()
            items.append(item)
            lock.unlock()
        }
        var all: [String] {
            lock.lock()
            defer { lock.unlock() }
            return items
        }
    }

    private let clock = Clock()
    private var suites: [String] = []

    private func ledger() -> HighlightDayLedger {
        let name = "cupmark.tests.highlight.\(UUID().uuidString)"
        suites.append(name)
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "UTC") ?? calendar.timeZone
        let clock = clock
        return HighlightDayLedger(defaults: UserDefaults(suiteName: name) ?? .standard, now: { clock.now }, calendar: calendar)
    }

    override func setUp() async throws {
        // No super call: XCTest's own async setUp does nothing, and calling it from the main actor is rejected by
        // Swift 6.1.
        executionTimeAllowance = 60
    }

    override func tearDown() async throws {
        for name in suites {
            UserDefaults().removePersistentDomain(forName: name)
        }
        // No super call: XCTest\'s own async tearDown only reports success (it does nothing else), and calling it
        // from the main actor would send `self` off it, which Swift 6.1 rejects.
    }

    private func reporter(_ ledger: HighlightDayLedger, sent: Sent) -> HighlightLookReporter {
        HighlightLookReporter(ledger: ledger) { id, result in
            sent.add("\(id):\(result.rawValue)")
        }
    }

    private func waitForSent(_ sent: Sent, count: Int) async {
        for _ in 0..<100 where sent.all.count < count {
            try? await Task.sleep(for: .milliseconds(20))
        }
    }

    func testAReportIsSentOncePerCoffeeAndDay() async {
        let sent = Sent()
        let reporter = reporter(ledger(), sent: sent)
        reporter.report(coffeeID: "a", good: true)
        reporter.report(coffeeID: "a", good: false)
        reporter.report(coffeeID: "b", good: false)
        await waitForSent(sent, count: 2)
        try? await Task.sleep(for: .milliseconds(100))
        XCTAssertEqual(sent.all.sorted(), ["a:good", "b:poor"])
    }

    func testAReportOfTheNextDayIsSentAgain() async {
        let sent = Sent()
        let ledger = ledger()
        let reporter = reporter(ledger, sent: sent)
        reporter.report(coffeeID: "a", good: true)
        clock.now = clock.now.addingTimeInterval(24 * 3600)
        reporter.report(coffeeID: "a", good: true)
        await waitForSent(sent, count: 2)
        XCTAssertEqual(sent.all, ["a:good", "a:good"])
    }

    func testASettledLookIsReportedUnderItsCoffee() async {
        let sent = Sent()
        let reporter = reporter(ledger(), sent: sent)
        reporter.know(imageID: "pic", coffeeID: "cof")
        reporter.settled(imageID: "pic", good: false)
        reporter.settled(imageID: "other", good: true)
        await waitForSent(sent, count: 1)
        XCTAssertEqual(sent.all, ["cof:poor"])
    }

    func testTheIdleTestStopsAtTenAndTheBudgetResetsTheNextDay() async throws {
        let sent = Sent()
        let ledger = ledger()
        let reporter = reporter(ledger, sent: sent)
        // A picture with no package in it: the maker makes no look, a poor one, reported as such (M7-T149).
        let looks = NewTodayLooks(maker: BagLookFixtures.maker(BagLookFixtures.vision(maskRect: nil)))
        let candidates = (0..<14).map { index in
            API.HighlightLookCandidate(catalogueCoffeeId: "c\(index)", imageId: "p\(index)")
        }
        let photo = try BagLookFixtures.uniformJpeg()
        let tester = HighlightIdleTester(ledger: ledger, reporter: reporter, looks: looks, read: { _ in photo }, isIdle: { true })
        let first = await tester.run(candidates)
        XCTAssertEqual(first.count, 10)
        XCTAssertEqual(Set(first).count, 10, "ten different coffees")
        XCTAssertEqual(ledger.remainingBudget, 0)
        let again = await tester.run(candidates)
        XCTAssertTrue(again.isEmpty, "the budget is used")

        clock.now = clock.now.addingTimeInterval(24 * 3600)
        XCTAssertEqual(ledger.remainingBudget, 10, "reset at local midnight")
        let next = await tester.run(candidates)
        XCTAssertEqual(next.count, 10)
        await waitForSent(sent, count: 14)
        XCTAssertTrue(sent.all.allSatisfy { $0.hasSuffix(":poor") }, "a picture with no look is reported poor")
    }

    /// M7-T152: a candidate whose picture gives only the fallback look (no outline) is tried and reported as poor, so the
    /// server never counts it as a good look, and the Highlight does not show it.
    func testAFallbackLookIsTriedAndReportedPoor() async throws {
        let sent = Sent()
        let ledger = ledger()
        let reporter = reporter(ledger, sent: sent)
        let looks = NewTodayLooks(maker: BagLookFixtures.maker(BagLookFixtures.vision(maskRect: nil)))
        let photo = try BagLookFixtures.whiteBackgroundJpeg()
        let candidate = API.HighlightLookCandidate(catalogueCoffeeId: "fallback", imageId: "white")
        let tester = HighlightIdleTester(ledger: ledger, reporter: reporter, looks: looks, read: { _ in photo }, isIdle: { true })
        let done = await tester.run([candidate])
        XCTAssertEqual(done, ["fallback"])
        await waitForSent(sent, count: 1)
        XCTAssertEqual(sent.all, ["fallback:poor"])
        // The Highlight's card for the same picture is left out once its look is poor.
        var card = NewTodayCard(id: "fallback", coffeeName: "Coffee", roasterName: "Roaster", imageID: "white", artIndex: 0)
        card.lookUnchecked = true
        XCTAssertTrue(looks.visible([card]).isEmpty)
    }

    /// M7-T149: a picture that did not load says nothing about the package. It is neither reported nor counted against
    /// the day's budget, so the server's flag is not flipped by a failed read.
    func testAPictureThatDidNotLoadIsNeitherReportedNorCounted() async {
        let sent = Sent()
        let ledger = ledger()
        let reporter = reporter(ledger, sent: sent)
        let looks = NewTodayLooks(maker: BagLookFixtures.maker(BagLookFixtures.vision()))
        let tester = HighlightIdleTester(ledger: ledger, reporter: reporter, looks: looks, read: { _ in nil }, isIdle: { true })
        let done = await tester.run([API.HighlightLookCandidate(catalogueCoffeeId: "c1", imageId: "p1")], shuffled: false)
        XCTAssertEqual(done, [])
        XCTAssertEqual(ledger.remainingBudget, HighlightDayLedger.dailyBudget)
        XCTAssertEqual(sent.all, [])
    }

    func testNothingIsTriedWhileTheHomeIsCovered() async {
        let ledger = ledger()
        let looks = NewTodayLooks(maker: BagLookFixtures.maker(BagLookFixtures.vision()))
        let reporter = reporter(ledger, sent: Sent())
        let tester = HighlightIdleTester(ledger: ledger, reporter: reporter, looks: looks, read: { _ in Data([1]) }, isIdle: { false })
        let done = await tester.run([API.HighlightLookCandidate(catalogueCoffeeId: "c", imageId: "p")])
        XCTAssertTrue(done.isEmpty)
        XCTAssertEqual(ledger.remainingBudget, 10)
    }

    func testAnOldAnswerWithoutTheNewFieldsStillWorks() throws {
        let json = """
        {"date":"2026-12-11","next_change_at":"2026-12-12T00:00:00Z","coffees":[]}
        """
        let daily = try JSONDecoder().decode(API.CatalogueDaily.self, from: Data(json.utf8))
        XCTAssertNil(daily.lookCandidates)
        XCTAssertNil(daily.countryId)
        let model = NewTodayModel()
        XCTAssertTrue(model.lookCandidates.isEmpty)
    }

    // MARK: - Rule version

    private static let ruleKey = "cupmark.highlight.rule"

    /// A ledger on one suite, so that a second ledger sees what the first one wrote (an app launch).
    private func ledgerOnSuite(_ name: String) -> HighlightDayLedger {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "UTC") ?? calendar.timeZone
        let clock = clock
        return HighlightDayLedger(defaults: UserDefaults(suiteName: name) ?? .standard, now: { clock.now }, calendar: calendar)
    }

    func testTheRuleVersionClearsTheTriedIdsOnceAndThenKeepsThem() {
        let name = "cupmark.tests.highlight.\(UUID().uuidString)"
        suites.append(name)
        let defaults = UserDefaults(suiteName: name) ?? .standard
        let first = ledgerOnSuite(name)
        XCTAssertTrue(first.markTried("c1"))
        XCTAssertTrue(first.markTried("c2"))
        // An install from before the rule version: no version stored, the old ids are there.
        defaults.removeObject(forKey: Self.ruleKey)
        let migrated = ledgerOnSuite(name)
        XCTAssertEqual(defaults.integer(forKey: Self.ruleKey), HighlightDayLedger.ruleVersion)
        XCTAssertEqual(HighlightDayLedger.ruleVersion, 2)
        XCTAssertTrue(migrated.tried.isEmpty, "the old daily ids are cleared")
        XCTAssertTrue(migrated.markTried("c1"))
        XCTAssertTrue(migrated.markTried("c2"))
        // The next launch at the same version clears nothing.
        let later = ledgerOnSuite(name)
        XCTAssertEqual(later.tried, ["c1", "c2"])
    }
}
