import XCTest
@testable import Cupmark

/// The Highlight's reports of looks and its idle tests (M7-T146, ADR 0095 addendum): one report per coffee and local day,
/// at most ten random candidates tried per day, the count reset at local midnight, and an old answer without the new
/// fields still read.
@MainActor
final class HighlightLookReportsTests: XCTestCase {
    private final class Clock: @unchecked Sendable {
        var now = Date(timeIntervalSince1970: 1_796_600_000)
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

    override func tearDown() {
        for name in suites {
            UserDefaults().removePersistentDomain(forName: name)
        }
        super.tearDown()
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

    /// M7-T152 (review): the Test data row must not count a fallback look as good either.
    func testTheRowReportsAFallbackLookAsPoor() async throws {
        let sent = Sent()
        let ledger = ledger()
        let looks = NewTodayLooks(maker: BagLookFixtures.maker(BagLookFixtures.vision(maskRect: nil)))
        let photo = try BagLookFixtures.whiteBackgroundJpeg()
        let test = HighlightBulkTest(ledger: ledger, reporter: reporter(ledger, sent: sent), looks: looks, read: { _ in photo }, fetch: { [API.HighlightLookCandidate(catalogueCoffeeId: "fallback", imageId: "white")] })
        await test.run()
        await waitForSent(sent, count: 1)
        XCTAssertEqual(sent.all, ["fallback:poor"])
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

    // MARK: - The Test data row "Test 100 coffees" (M7-T147)

    private func candidates(_ range: Range<Int>) -> [API.HighlightLookCandidate] {
        range.map { index in API.HighlightLookCandidate(catalogueCoffeeId: "c\(index)", imageId: "p\(index)") }
    }

    /// The default picture is a real photo with an outline and a label: a good look (M7-T154). A picture that is no
    /// picture is work that could not run, and is not reported (M7-T149).
    private func bulk(_ ledger: HighlightDayLedger, sent: Sent, offered: [API.HighlightLookCandidate], read: NewTodayLooks.ReadPicture? = nil) -> HighlightBulkTest {
        let looks = NewTodayLooks(maker: BagLookFixtures.maker(BagLookFixtures.vision()))
        let picture = try? BagLookFixtures.jpeg()
        return HighlightBulkTest(ledger: ledger, reporter: reporter(ledger, sent: sent), looks: looks, read: read ?? { _ in picture }, fetch: { offered })
    }

    func testTheRowStopsAtOneHundredAndReportsEachCoffeeOnce() async {
        let sent = Sent()
        let ledger = ledger()
        let test = bulk(ledger, sent: sent, offered: candidates(0..<130))
        await test.run()
        XCTAssertEqual(test.done, 100)
        XCTAssertEqual(test.total, 100)
        XCTAssertEqual(test.phase, .finished(stopped: false))
        await waitForSent(sent, count: 100)
        try? await Task.sleep(for: .milliseconds(100))
        XCTAssertEqual(sent.all.count, 100)
        XCTAssertEqual(Set(sent.all).count, 100, "one report per coffee")
        await bulk(ledger, sent: sent, offered: candidates(0..<130)).run()
        XCTAssertEqual(ledger.bulkTried.count, 100, "the limit holds on a later run")
    }

    func testTheRowSkipsIdsAlreadyTriedByTheBudgetOrTheRow() async {
        let sent = Sent()
        let ledger = ledger()
        XCTAssertTrue(ledger.markTried("c0"))
        XCTAssertTrue(ledger.markBulkTried("c1"))
        let test = bulk(ledger, sent: sent, offered: candidates(0..<5))
        await test.run()
        XCTAssertEqual(ledger.bulkTried, ["c1", "c2", "c3", "c4"])
        XCTAssertEqual(test.total, 4)
        await waitForSent(sent, count: 3)
        XCTAssertEqual(Set(sent.all.map { $0.prefix(2) }), ["c2", "c3", "c4"])
    }

    func testAStoppedRunResumesWithoutTestingACoffeeTwice() async {
        let sent = Sent()
        let ledger = ledger()
        let offered = candidates(0..<20)
        let test = bulk(ledger, sent: sent, offered: offered)
        test.start()
        test.stop()
        for _ in 0..<100 where test.isRunning {
            try? await Task.sleep(for: .milliseconds(20))
        }
        XCTAssertEqual(test.phase, .finished(stopped: true))
        let first = ledger.bulkTried
        let resumed = bulk(ledger, sent: sent, offered: offered)
        XCTAssertEqual(resumed.done, first.count, "a new session starts from what the ledger holds")
        await resumed.run()
        XCTAssertEqual(ledger.bulkTried.count, 20)
        await waitForSent(sent, count: 20)
        try? await Task.sleep(for: .milliseconds(100))
        XCTAssertEqual(sent.all.count, 20)
        XCTAssertEqual(Set(sent.all).count, 20, "no coffee twice")
    }

    func testFewerThanOneHundredCandidatesTestWhatIsThere() async {
        let sent = Sent()
        let test = bulk(ledger(), sent: sent, offered: candidates(0..<7))
        await test.run()
        XCTAssertEqual(test.done, 7)
        XCTAssertEqual(test.total, 7)
        XCTAssertEqual(test.phase, .finished(stopped: false))
    }

    func testTheRowDoesNotUseTheDailyBudget() async throws {
        let ledger = ledger()
        await bulk(ledger, sent: Sent(), offered: candidates(0..<30)).run()
        XCTAssertEqual(ledger.remainingBudget, 10)
        XCTAssertTrue(ledger.tried.isEmpty)
        // The idle test skips what the row tried and still has its ten.
        let looks = NewTodayLooks(maker: BagLookFixtures.maker(BagLookFixtures.vision()))
        let photo = try BagLookFixtures.jpeg()
        let tester = HighlightIdleTester(ledger: ledger, reporter: reporter(ledger, sent: Sent()), looks: looks, read: { _ in photo }, isIdle: { true })
        let done = await tester.run(candidates(0..<40))
        XCTAssertEqual(done.count, 10)
        XCTAssertTrue(Set(done).isDisjoint(with: ledger.bulkTried))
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

    // MARK: - Rule version and "Start over" (M7-T155)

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
        XCTAssertTrue(first.markBulkTried("c1"))
        XCTAssertTrue(first.markTried("c2"))
        // An install from before the rule version: no version stored, the old ids are there.
        defaults.removeObject(forKey: Self.ruleKey)
        let migrated = ledgerOnSuite(name)
        XCTAssertEqual(defaults.integer(forKey: Self.ruleKey), HighlightDayLedger.ruleVersion)
        XCTAssertEqual(HighlightDayLedger.ruleVersion, 2)
        XCTAssertTrue(migrated.bulkTried.isEmpty, "the old row ids are cleared")
        XCTAssertTrue(migrated.tried.isEmpty, "the old daily ids are cleared")
        XCTAssertTrue(migrated.markBulkTried("c1"))
        XCTAssertTrue(migrated.markTried("c2"))
        // The next launch at the same version clears nothing.
        let later = ledgerOnSuite(name)
        XCTAssertEqual(later.bulkTried, ["c1"])
        XCTAssertEqual(later.tried, ["c2"])
    }

    func testStartOverClearsTheTriedIdsButNotTheReports() {
        let ledger = ledger()
        XCTAssertTrue(ledger.markBulkTried("c1"))
        XCTAssertTrue(ledger.markTried("c2"))
        XCTAssertTrue(ledger.markReported("c3"))
        ledger.startOver()
        XCTAssertTrue(ledger.bulkTried.isEmpty)
        XCTAssertTrue(ledger.tried.isEmpty)
        XCTAssertEqual(ledger.remainingBudget, HighlightDayLedger.dailyBudget)
        XCTAssertTrue(ledger.markBulkTried("c1"), "a coffee can be tried again")
        XCTAssertFalse(ledger.markReported("c3"), "a report already sent stays counted")
    }

    func testStartOverResetsTheRowAndTheRowTestsAgain() async {
        let sent = Sent()
        let ledger = ledger()
        for index in 0..<5 {
            XCTAssertTrue(ledger.markTried("c\(index)"))
        }
        let test = bulk(ledger, sent: sent, offered: candidates(0..<5))
        await test.run()
        XCTAssertTrue(test.allOfferedAlreadyTested)
        XCTAssertEqual(test.done, 0)
        XCTAssertEqual(test.total, 0)
        XCTAssertTrue(sent.all.isEmpty)
        test.startOver()
        XCTAssertFalse(test.allOfferedAlreadyTested)
        XCTAssertEqual(test.done, 0)
        XCTAssertEqual(test.total, HighlightDayLedger.bulkLimit)
        XCTAssertEqual(test.phase, .idle)
        XCTAssertTrue(ledger.tried.isEmpty)
        await test.run()
        XCTAssertEqual(test.done, 5)
        XCTAssertEqual(test.total, 5)
        await waitForSent(sent, count: 5)
        XCTAssertEqual(Set(sent.all).count, 5)
    }

    func testNothingOfferedIsNotAllAlreadyTested() async {
        let test = bulk(ledger(), sent: Sent(), offered: [])
        await test.run()
        XCTAssertFalse(test.allOfferedAlreadyTested)
        XCTAssertEqual(test.done, 0)
        XCTAssertEqual(test.total, 0)
    }

    func testSomethingLeftIsNotAllAlreadyTested() async {
        let ledger = ledger()
        XCTAssertTrue(ledger.markBulkTried("c0"))
        let test = bulk(ledger, sent: Sent(), offered: candidates(0..<3))
        await test.run()
        XCTAssertFalse(test.allOfferedAlreadyTested)
        XCTAssertEqual(test.total, 3)
    }

    func testTheCountsAreWhatTheServerOfferedAndWhatThePhoneSkipped() async {
        let ledger = ledger()
        XCTAssertTrue(ledger.markBulkTried("c1"))
        XCTAssertTrue(ledger.markTried("c2"))
        let test = bulk(ledger, sent: Sent(), offered: candidates(0..<5))
        XCTAssertNil(test.offered, "nothing is shown before a run")
        await test.run()
        XCTAssertEqual(test.offered, 5)
        XCTAssertEqual(test.alreadyTested, 2)
        XCTAssertEqual(test.newCount, 3)
        XCTAssertFalse(test.fetchFailed)
        XCTAssertFalse(test.allOfferedAlreadyTested)
    }

    func testAFailedFetchIsReportedAsAFailureNotAsNoneOffered() async {
        let test = HighlightBulkTest(ledger: ledger(), reporter: reporter(ledger(), sent: Sent()), looks: NewTodayLooks(maker: BagLookFixtures.maker(BagLookFixtures.vision())), read: { _ in Data([1]) }, fetch: { nil })
        await test.run()
        XCTAssertTrue(test.fetchFailed)
        XCTAssertNil(test.offered)
        XCTAssertFalse(test.allOfferedAlreadyTested)
        XCTAssertEqual(test.phase, .finished(stopped: false))
    }

    func testStartOverClearsTheCounts() async {
        let test = bulk(ledger(), sent: Sent(), offered: candidates(0..<3))
        await test.run()
        XCTAssertEqual(test.offered, 3)
        test.startOver()
        XCTAssertNil(test.offered)
        XCTAssertEqual(test.alreadyTested, 0)
        XCTAssertEqual(test.newCount, 0)
        XCTAssertFalse(test.fetchFailed)
    }
}
