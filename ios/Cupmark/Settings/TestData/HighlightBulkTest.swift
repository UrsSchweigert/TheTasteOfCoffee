import Foundation
import Observation

/// The Test data row "Test 100 coffees" (M7-T147, ADR 0095 addendum): a foreground test of up to 100 candidates of the
/// Highlight on this phone, one bag look at a time (`BagLookWorkGate`), each result reported with the same report as the
/// idle tests. The ids tried live in `HighlightDayLedger` (this phone only); a coffee tried by the row or by the day's
/// budget is not tried again, and the row does not use the day's budget. Stopping or leaving the app keeps what was done.
@MainActor
@Observable
final class HighlightBulkTest {
    enum Phase: Equatable {
        case idle
        case running
        case finished(stopped: Bool)
    }

    /// Nil when the fetch failed; an empty list when the server offered nothing.
    typealias Fetch = @MainActor () async -> [API.HighlightLookCandidate]?

    /// The live fetch of the row: `GET /catalogue_daily` with the row's limit as `look_limit` (M7-T150, M7-T162: 100, then
    /// 200 and 300 after "Next 100"), and nothing else.
    static func liveFetch(client: APIClient, ledger: HighlightDayLedger) -> Fetch {
        {
            let limit = ledger.currentBulkLimit
            do {
                let daily = try await client.getCatalogueDaily(lookLimit: limit)
                return daily.lookCandidates ?? []
            } catch {
                // The error's class only (the look log, M7-T155): never the server's text.
                BagLookLog.shared.note("daily fetch: failed, \(BagLookLog.errorClass(of: error)), look_limit \(limit)")
                return nil
            }
        }
    }

    private(set) var phase: Phase = .idle
    /// Coffees tested so far, over all runs on this phone.
    private(set) var done = 0
    /// The row's limit now (M7-T162): 100 at first, raised by 100 by "Next 100", 300 at most. Kept on this phone.
    private(set) var limit = HighlightDayLedger.bulkLimit
    /// The aim of this run: at most `limit`, fewer when the server offered fewer.
    private(set) var total = HighlightDayLedger.bulkLimit
    /// True when the server offered coffees and every one was skipped because this phone already tested it (M7-T155).
    private(set) var allOfferedAlreadyTested = false
    /// The last fetch of the row (M7-T155): nil before a run or after a start over, the coffees the server offered, the
    /// ones this phone already tested, and the new ones. `fetchFailed` when the fetch did not work.
    private(set) var offered: Int?
    private(set) var alreadyTested = 0
    private(set) var newCount = 0
    private(set) var fetchFailed = false

    @ObservationIgnored private let ledger: HighlightDayLedger
    @ObservationIgnored private let reporter: HighlightLookReporter
    @ObservationIgnored private let looks: NewTodayLooks
    @ObservationIgnored private let read: NewTodayLooks.ReadPicture?
    @ObservationIgnored private let fetch: Fetch
    @ObservationIgnored private var task: Task<Void, Never>?
    /// Whether the picture loader is paused (M7-T157): a 429 or a lost network. Then the run waits, it does not burn
    /// through the list with pictures that cannot be read.
    @ObservationIgnored private let isPaused: @MainActor () -> Bool
    @ObservationIgnored private let sleep: @MainActor (TimeInterval) async throws -> Void
    @ObservationIgnored private let pauseBudget: TimeInterval
    @ObservationIgnored private let pauseStep: TimeInterval

    /// The longest the run waits for one pause to end (M7-T157); after that the run stops and keeps what it did.
    static let pauseBudget: TimeInterval = 40
    /// The wait is made in steps of this length, so a stop or a cancel is seen at once.
    static let pauseStep: TimeInterval = 1

    /// The real wait: a cancellable sleep.
    static let sleepFor: @MainActor (TimeInterval) async throws -> Void = { seconds in
        try await Task.sleep(nanoseconds: UInt64(seconds * 1_000_000_000))
    }

    init(
        ledger: HighlightDayLedger,
        reporter: HighlightLookReporter,
        looks: NewTodayLooks,
        read: NewTodayLooks.ReadPicture?,
        fetch: @escaping Fetch,
        isPaused: @escaping @MainActor () -> Bool = { false },
        sleep: @escaping @MainActor (TimeInterval) async throws -> Void = HighlightBulkTest.sleepFor,
        pauseBudget: TimeInterval = HighlightBulkTest.pauseBudget,
        pauseStep: TimeInterval = HighlightBulkTest.pauseStep
    ) {
        self.ledger = ledger
        self.reporter = reporter
        self.looks = looks
        self.read = read
        self.fetch = fetch
        self.isPaused = isPaused
        self.sleep = sleep
        self.pauseBudget = pauseBudget
        self.pauseStep = max(pauseStep, 0.001)
        done = ledger.bulkTried.count
        limit = ledger.currentBulkLimit
        total = limit
    }

    var isRunning: Bool {
        phase == .running
    }

    /// True when this phone has tested as many coffees as the row's limit: the row then offers "Next 100" (M7-T162).
    var isLimitReached: Bool {
        !isRunning && done >= limit
    }

    /// "Next 100" (M7-T162): shown once the limit is reached and while it is below the server's 300.
    var canRaiseLimit: Bool {
        isLimitReached && limit < ledger.bulkCeiling
    }

    func start() {
        guard !isRunning, !isLimitReached else {
            return
        }
        phase = .running
        task = Task { @MainActor in
            await run()
        }
    }

    /// "Next 100" (M7-T162): raises the row's limit by the step (100; up to the ceiling, 300), then runs. The coffees already tested are skipped,
    /// so the run tests the next hundred.
    func raiseLimit() {
        guard canRaiseLimit else {
            return
        }
        limit = ledger.raiseBulkLimit()
        total = limit
        start()
    }

    func stop() {
        task?.cancel()
    }

    /// "Start over" (M7-T155): forgets the tried coffees on this phone and the progress. Not while a run is going.
    func startOver() {
        guard !isRunning else {
            return
        }
        ledger.startOver()
        done = 0
        limit = ledger.currentBulkLimit
        total = limit
        allOfferedAlreadyTested = false
        offered = nil
        alreadyTested = 0
        newCount = 0
        fetchFailed = false
        phase = .idle
    }

    /// Runs to the end of the candidates, the limit or a stop. Returns when finished (tests await it).
    func run() async {
        await BagLookLogSource.$current.withValue("bulk") {
            await runRows()
        }
    }

    /// Waits while the picture loader is paused, in steps, for at most `pauseBudget` (M7-T157). False when the run was
    /// cancelled or the pause outlasted the budget: the run then stops, and what it did is kept.
    private func waitForPauseToEnd() async -> Bool {
        var waited: TimeInterval = 0
        while isPaused() {
            guard waited < pauseBudget else {
                return false
            }
            do {
                try await sleep(pauseStep)
            } catch {
                return false
            }
            guard !Task.isCancelled else {
                return false
            }
            waited += pauseStep
        }
        return true
    }

    /// The row's run, named "bulk" in the look log (M7-T155).
    private func runRows() async {
        phase = .running
        done = ledger.bulkTried.count
        limit = ledger.currentBulkLimit
        let fetched = await fetch()
        let candidates = fetched ?? []
        let skip = ledger.bulkTried.union(ledger.tried)
        let pool = candidates.filter { candidate in !skip.contains(candidate.catalogueCoffeeId) }
        total = min(limit, done + pool.count)
        allOfferedAlreadyTested = !candidates.isEmpty && pool.isEmpty
        fetchFailed = fetched == nil
        offered = fetched == nil ? nil : candidates.count
        alreadyTested = candidates.count - pool.count
        newCount = pool.count
        if fetched != nil {
            BagLookLog.shared.note("daily fetch: offered \(candidates.count), skipped \(alreadyTested), new \(newCount), look_limit \(limit)")
        }
        var stopped = false
        if read != nil {
            for candidate in pool {
                guard done < limit else {
                    break
                }
                guard !Task.isCancelled else {
                    stopped = true
                    break
                }
                // A paused loader reads no picture (M7-T157): wait for the pause to end, then this coffee is asked.
                guard await waitForPauseToEnd() else {
                    stopped = true
                    break
                }
                reporter.know(imageID: candidate.imageId, coffeeID: candidate.catalogueCoffeeId)
                await looks.load(candidate.imageId, read: read)
                looks.flushPending()
                // Cancelled, still pending, a picture or the work that failed (no verdict, M7-T149), or a picture not read
                // because the loader was paused (M7-T157): not counted and not reported, so a later run tries it again.
                guard looks.isSettled(candidate.imageId), let good = looks.verdict(candidate.imageId), ledger.markBulkTried(candidate.catalogueCoffeeId) else {
                    continue
                }
                reporter.report(coffeeID: candidate.catalogueCoffeeId, good: good)
                done = ledger.bulkTried.count
            }
        }
        phase = .finished(stopped: stopped || Task.isCancelled)
    }
}
