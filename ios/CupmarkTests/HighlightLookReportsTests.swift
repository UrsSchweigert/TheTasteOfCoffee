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

    private func ledger(bulkStep: Int = HighlightDayLedger.bulkLimit, bulkCeiling: Int = HighlightDayLedger.bulkMaxLimit) -> HighlightDayLedger {
        let name = "cupmark.tests.highlight.\(UUID().uuidString)"
        suites.append(name)
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "UTC") ?? calendar.timeZone
        let clock = clock
        return HighlightDayLedger(defaults: UserDefaults(suiteName: name) ?? .standard, now: { clock.now }, calendar: calendar, bulkStep: bulkStep, bulkCeiling: bulkCeiling)
    }

    override func setUp() async throws {
        // No super call: XCTest's own async setUp does nothing, and calling it from the main actor is rejected by
        // Swift 6.1. The 100-coffee test looks at a hundred pictures, which takes well over a minute on a slow
        // runner; CI caps the allowance at 180 s.
        executionTimeAllowance = name.contains("testTheRowStopsAtOneHundred") ? 170 : 60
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

    // MARK: - The look log (M7-T155)

    private func look(_ log: BagLookLog, imageID: String?, share: Int? = 62, run: BagLookRun? = nil, gaveUp: Bool = false) {
        let made = run ?? BagLookRun(record: BagLookRecord(source: "s", bag: Data([1]), label: Data([2])), stage: nil, packageShare: share)
        log.add(imageID: imageID, run: made, gaveUp: gaveUp, now: Date(timeIntervalSince1970: 0))
    }

    func testALookLineHasItsFixedFieldsInOrder() {
        let log = BagLookLog()
        log.know(imageID: "p1", coffeeID: "c1")
        look(log, imageID: "p1", share: 62)
        XCTAssertEqual(log.all.count, 1)
        XCTAssertEqual(
            BagLookLog.format(log.all[0]),
            "00:00:00 shelf coffee=c1 image=p1 outcome=good package=62% far=- label=yes reported=- server=-"
        )
    }

    func testTheLogKeepsAtMostThreeHundredLinesAndDropsTheOldest() {
        let log = BagLookLog()
        for index in 0..<(BagLookLog.capacity + 5) {
            log.note("n\(index)", now: Date(timeIntervalSince1970: 0))
        }
        XCTAssertEqual(log.all.count, 300)
        XCTAssertEqual(BagLookLog.format(log.all[0]), "00:00:00 n5")
        XCTAssertEqual(BagLookLog.format(log.all[299]), "00:00:00 n304")
    }

    func testTheHeaderAndTheCopyTextHaveTheFixedLines() {
        let log = BagLookLog()
        log.note("daily fetch: offered 18, skipped 12, new 6, look_limit 100", now: Date(timeIntervalSince1970: 0))
        let header = BagLookLogHeader(
            appVersion: "1.2",
            build: "107",
            systemVersion: "26.1",
            device: "iPhone17,3",
            ruleVersion: 2,
            row: BagLookLogHeader.rowText(offered: 18, alreadyTested: 12, newCount: 6, fetchFailed: false),
            looks: "pictures read 3"
        )
        XCTAssertEqual(header.lines(entries: 1), [
            "Mokiva look log",
            "app 1.2 (107)",
            "iOS 26.1",
            "device iPhone17,3",
            "rule version 2",
            "row: offered 18, already tested 12, new 6",
            "bag looks: pictures read 3",
            "entries: 1 of 300",
        ])
        let text = log.text(header: header)
        XCTAssertTrue(text.hasPrefix("Mokiva look log\n"))
        XCTAssertTrue(text.contains("\n---\n00:00:00 daily fetch: offered 18, skipped 12, new 6, look_limit 100\n"))
        XCTAssertTrue(text.hasSuffix("\n"))
        XCTAssertEqual(BagLookLogHeader.rowText(offered: nil, alreadyTested: 0, newCount: 0, fetchFailed: false), "no run yet")
        XCTAssertEqual(BagLookLogHeader.rowText(offered: nil, alreadyTested: 0, newCount: 0, fetchFailed: true), "fetch failed")
    }

    func testTheOutcomeWordsOfTheRuns() {
        let bag = Data([1])
        XCTAssertEqual(BagLookLog.outcome(of: BagLookRun(record: BagLookRecord(source: "s", bag: bag, label: Data([2])), stage: nil), gaveUp: false), "good")
        XCTAssertEqual(BagLookLog.outcome(of: BagLookRun(record: BagLookRecord(source: "s", bag: bag, label: Data([2]), fallback: true), stage: nil), gaveUp: false), "fallback")
        XCTAssertEqual(BagLookLog.outcome(of: BagLookRun(record: BagLookRecord(source: "s", bag: bag), stage: nil), gaveUp: false), "poor: colours only")
        XCTAssertEqual(BagLookLog.outcome(of: BagLookRun(record: BagLookRecord(source: "s", bag: bag), stage: nil, frontRejection: "noText"), gaveUp: false), "poor: no front (noText)")
        XCTAssertEqual(BagLookLog.outcome(of: BagLookRun(record: BagLookRecord(source: "s"), stage: nil), gaveUp: false), "poor: empty (uniform)")
        XCTAssertEqual(BagLookLog.outcome(of: BagLookRun(record: BagLookRecord(source: "s"), stage: .pixels), gaveUp: false), "poor: empty (pixels)")
        XCTAssertEqual(BagLookLog.outcome(of: BagLookRun(record: nil, stage: .art), gaveUp: false), "could not run: art")
        XCTAssertEqual(BagLookLog.outcome(of: BagLookRun(record: nil, stage: .visionError(code: 3)), gaveUp: true), "gave up after 3")
    }

    func testTheServerAnswerIsOnlyAStatusClass() {
        XCTAssertEqual(BagLookLog.serverClass(of: APIError.badRequest), "4xx")
        XCTAssertEqual(BagLookLog.serverClass(of: APIError.serviceUnavailable), "5xx")
        XCTAssertEqual(BagLookLog.serverClass(of: APIError.unexpectedStatus(302)), "3xx")
        XCTAssertEqual(BagLookLog.serverClass(of: APIError.transport(.timedOut)), "failed")
        XCTAssertEqual(BagLookLog.serverClass(of: URLError(.notConnectedToInternet)), "failed")
        XCTAssertEqual(BagLookLog.errorClass(of: APIError.notFound), "notFound")
    }

    func testAReportAndItsServerAnswerNameTheNewestLookOfTheCoffee() {
        let log = BagLookLog()
        log.know(imageID: "p1", coffeeID: "c1")
        look(log, imageID: "p1")
        log.reported(coffeeID: "c1", state: "yes")
        XCTAssertTrue(BagLookLog.format(log.all[0]).hasSuffix("reported=yes server=pending"))
        log.serverAnswered(coffeeID: "c1", status: "2xx")
        XCTAssertTrue(BagLookLog.format(log.all[0]).hasSuffix("reported=yes server=2xx"))
        look(log, imageID: "p1")
        log.reported(coffeeID: "c1", state: "no (reported today)")
        XCTAssertTrue(BagLookLog.format(log.all[1]).hasSuffix("reported=no (reported today) server=-"))
    }

    /// The Test 100 row's run writes its fetch line and one look line per candidate: good, colours only, not read.
    func testTheBulkRunWritesItsFetchAndItsLooks() async {
        BagLookLog.shared.removeAll()
        let picture = try? BagLookFixtures.jpeg()
        let good = bulk(ledger(), sent: Sent(), offered: candidates(0..<2), read: { id in id == "p1" ? nil : picture })
        await good.run()
        let lines = BagLookLog.shared.all.map { BagLookLog.format($0) }
        XCTAssertTrue(lines.contains { $0.hasSuffix("daily fetch: offered 2, skipped 0, new 2, look_limit 100") }, "the fetch line: \(lines)")
        XCTAssertTrue(lines.contains { $0.contains(" bulk coffee=c0 image=p0 outcome=good package=") && $0.contains("label=yes reported=yes server=pending") }, "a good look: \(lines)")
        XCTAssertTrue(lines.contains { $0.contains(" bulk coffee=- image=p1 outcome=picture not read") }, "a picture not read: \(lines)")
        // Colours only: the front is not found (no words), so the look has a bag and no label.
        let looks = NewTodayLooks(maker: BagLookFixtures.maker(BagLookFixtures.vision(words: [])))
        let colours = HighlightBulkTest(ledger: ledger(), reporter: reporter(ledger(), sent: Sent()), looks: looks, read: { _ in picture }, fetch: { [API.HighlightLookCandidate(catalogueCoffeeId: "c9", imageId: "p9")] })
        await colours.run()
        let after = BagLookLog.shared.all.map { BagLookLog.format($0) }
        XCTAssertTrue(after.contains { $0.contains(" bulk coffee=c9 image=p9 outcome=poor: no front") && $0.contains("label=no") }, "colours only: \(after)")
        BagLookLog.shared.removeAll()
    }

    // MARK: - The Test 100 row waits while pictures are paused (M7-T157)

    /// A fake clock for the wait: a sleep moves it on, and the picture loader is paused until `pausedUntil`.
    private final class PausedClock {
        var elapsed: TimeInterval = 0
        var pausedUntil: TimeInterval = 0
        var readAt: [TimeInterval] = []
        var isPaused: Bool { elapsed < pausedUntil }
        func sleep(_ seconds: TimeInterval) {
            elapsed += seconds
        }
    }

    private func pausedBulk(_ ledger: HighlightDayLedger, clock: PausedClock, offered: [API.HighlightLookCandidate], budget: TimeInterval = 40, read: NewTodayLooks.ReadPicture? = nil) -> HighlightBulkTest {
        let looks = NewTodayLooks(maker: BagLookFixtures.maker(BagLookFixtures.vision()))
        let picture = try? BagLookFixtures.jpeg()
        let reading: NewTodayLooks.ReadPicture = read ?? { _ in
            clock.readAt.append(clock.elapsed)
            return picture
        }
        return HighlightBulkTest(
            ledger: ledger,
            reporter: reporter(ledger, sent: Sent()),
            looks: looks,
            read: reading,
            fetch: { offered },
            isPaused: { clock.isPaused },
            sleep: { seconds in clock.sleep(seconds) },
            pauseBudget: budget,
            pauseStep: 1
        )
    }

    /// A pause at the start: the run waits for it to end, then asks each coffee; no picture is asked during the pause.
    func testTheRowWaitsForAPauseToEndAndThenAsksEachCoffee() async {
        let clock = PausedClock()
        clock.pausedUntil = 5
        let ledger = ledger()
        let test = pausedBulk(ledger, clock: clock, offered: candidates(0..<3))
        await test.run()
        XCTAssertEqual(clock.readAt, [5, 5, 5], "no picture is asked while paused")
        XCTAssertEqual(test.done, 3)
        XCTAssertEqual(test.phase, .finished(stopped: false))
    }

    /// A pause longer than the budget: the run waits at most the budget (40 s), then stops; it burns through no list.
    func testTheRowStopsAfterTheWaitBudgetWhenThePauseOutlastsIt() async {
        let clock = PausedClock()
        clock.pausedUntil = 1_000
        let ledger = ledger()
        let test = pausedBulk(ledger, clock: clock, offered: candidates(0..<3))
        await test.run()
        XCTAssertEqual(clock.elapsed, HighlightBulkTest.pauseBudget)
        XCTAssertTrue(clock.readAt.isEmpty)
        XCTAssertEqual(test.done, 0)
        XCTAssertTrue(ledger.bulkTried.isEmpty, "nothing counted as tested")
        XCTAssertEqual(test.phase, .finished(stopped: true))
    }

    /// A pause that starts during a load: that coffee is not counted (its picture was not read), and the run waits for
    /// the pause before it asks the next one, which is counted.
    func testACoffeeNotReadDuringAPauseIsNotCountedAndTheNextWaits() async {
        let clock = PausedClock()
        let ledger = ledger()
        let picture = try? BagLookFixtures.jpeg()
        var calls = 0
        let test = pausedBulk(ledger, clock: clock, offered: candidates(0..<2), read: { _ in
            calls += 1
            if calls == 1 {
                clock.pausedUntil = 30
                return nil
            }
            clock.readAt.append(clock.elapsed)
            return picture
        })
        await test.run()
        XCTAssertEqual(ledger.bulkTried, ["c1"], "the coffee whose picture was not read is not tried")
        XCTAssertEqual(clock.readAt, [30], "the next coffee is asked once the pause has ended")
        XCTAssertEqual(test.done, 1)
    }

    // MARK: - "Next 100" (M7-T162)

    @MainActor
    private final class Asked {
        var limits: [Int] = []
    }

    /// The server's answer to `GET /catalogue_daily` for the row's limit: the newest `look_limit` of `pool`, as the server gives them.
    private func serving(_ ledger: HighlightDayLedger, pool: [API.HighlightLookCandidate], asked: Asked) -> HighlightBulkTest.Fetch {
        {
            let limit = ledger.currentBulkLimit
            asked.limits.append(limit)
            return Array(pool.prefix(limit))
        }
    }

    private func bulkServing(_ ledger: HighlightDayLedger, sent: Sent, pool: [API.HighlightLookCandidate], asked: Asked) -> HighlightBulkTest {
        let looks = NewTodayLooks(maker: BagLookFixtures.maker(BagLookFixtures.vision()))
        let picture = try? BagLookFixtures.jpeg()
        return HighlightBulkTest(ledger: ledger, reporter: reporter(ledger, sent: sent), looks: looks, read: { _ in picture }, fetch: serving(ledger, pool: pool, asked: asked))
    }

    /// The row's run is started by a button, so a test waits until it is over.
    private func waitUntilIdle(_ test: HighlightBulkTest) async {
        for _ in 0..<12_000 where test.isRunning {
            try? await Task.sleep(for: .milliseconds(5))
        }
    }

    private func waitForReports(_ sent: Sent, count: Int) async {
        for _ in 0..<12_000 where sent.all.count < count {
            try? await Task.sleep(for: .milliseconds(5))
        }
    }

    /// The row's step and ceiling are small here (2 and 6) so that the run is quick; the production values (100 and 300)
    /// are pinned by `testTheRowLimitIsKeptOnThisPhoneAndNeverPassesThreeHundred`.
    func testNextStepRaisesTheLimitAndSkipsTheCoffeesAlreadyTested() async {
        let sent = Sent()
        let ledger = ledger(bulkStep: 2, bulkCeiling: 6)
        let asked = Asked()
        let test = bulkServing(ledger, sent: sent, pool: candidates(0..<8), asked: asked)
        test.start()
        await waitUntilIdle(test)
        XCTAssertEqual(test.done, 2)
        XCTAssertEqual(test.limit, 2)
        XCTAssertTrue(test.canRaiseLimit, "the limit is reached: Next is offered")
        test.raiseLimit()
        XCTAssertEqual(test.limit, 4)
        XCTAssertTrue(test.isRunning, "Next runs at once")
        await waitUntilIdle(test)
        XCTAssertEqual(asked.limits, [2, 4], "the second fetch asks for the raised limit")
        XCTAssertEqual(test.offered, 4)
        XCTAssertEqual(test.alreadyTested, 2, "the first two are skipped")
        XCTAssertEqual(test.newCount, 2)
        XCTAssertEqual(test.done, 4)
        XCTAssertEqual(test.total, 4)
        XCTAssertEqual(ledger.bulkTried, Set(candidates(0..<4).map(\.catalogueCoffeeId)), "the next two are tested, once each")
        await waitForReports(sent, count: 4)
        XCTAssertEqual(Set(sent.all).count, 4, "one report per coffee over both runs")
        XCTAssertEqual(test.phase, .finished(stopped: false))
    }

    func testTheRowStopsAtTheCeilingAndStartOverBringsTheNewestBack() async {
        let sent = Sent()
        let ledger = ledger(bulkStep: 2, bulkCeiling: 6)
        let asked = Asked()
        let test = bulkServing(ledger, sent: sent, pool: candidates(0..<8), asked: asked)
        test.start()
        await waitUntilIdle(test)
        test.raiseLimit()
        await waitUntilIdle(test)
        test.raiseLimit()
        await waitUntilIdle(test)
        XCTAssertEqual(asked.limits, [2, 4, 6])
        XCTAssertEqual(test.limit, 6)
        XCTAssertEqual(test.done, 6)
        XCTAssertFalse(test.canRaiseLimit, "at the ceiling there is no Next")
        test.raiseLimit()
        XCTAssertFalse(test.isRunning, "nothing runs past the ceiling")
        XCTAssertEqual(test.limit, 6)
        test.start()
        XCTAssertFalse(test.isRunning, "a reached limit does not start a run")
        XCTAssertEqual(ledger.bulkTried.count, 6)
        test.startOver()
        XCTAssertEqual(test.limit, 2)
        XCTAssertEqual(test.done, 0)
        XCTAssertTrue(ledger.bulkTried.isEmpty)
        test.start()
        await waitUntilIdle(test)
        XCTAssertEqual(asked.limits.last, 2, "after Start over the row asks for the first step again")
        XCTAssertEqual(ledger.bulkTried, Set(candidates(0..<2).map(\.catalogueCoffeeId)), "the newest two are offered again")
    }

    /// The production values: 100 at first, Next 100 adds 100, 300 at most (contract look_limit 0.32.0).
    func testTheRowLimitIsKeptOnThisPhoneAndNeverPassesThreeHundred() {
        XCTAssertEqual(HighlightDayLedger.bulkLimit, 100)
        XCTAssertEqual(HighlightDayLedger.bulkMaxLimit, 300)
        let name = "cupmark.tests.highlight.\(UUID().uuidString)"
        suites.append(name)
        let defaults = UserDefaults(suiteName: name) ?? .standard
        let first = HighlightDayLedger(defaults: defaults)
        XCTAssertEqual(first.bulkStep, 100)
        XCTAssertEqual(first.bulkCeiling, 300)
        XCTAssertEqual(first.currentBulkLimit, 100)
        XCTAssertEqual(first.raiseBulkLimit(), 200)
        XCTAssertEqual(HighlightDayLedger(defaults: defaults).currentBulkLimit, 200, "kept after a restart of the app")
        XCTAssertEqual(first.raiseBulkLimit(), 300)
        XCTAssertEqual(first.raiseBulkLimit(), 300, "never above 300")
        XCTAssertEqual(first.currentBulkLimit, 300)
        first.startOver()
        XCTAssertEqual(first.currentBulkLimit, 100)
    }
}
