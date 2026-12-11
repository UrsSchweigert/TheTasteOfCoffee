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

    typealias Fetch = @MainActor () async -> [API.HighlightLookCandidate]

    /// The live fetch of the row: `GET /catalogue_daily` with `look_limit=100` (M7-T150), and nothing else.
    static func liveFetch(client: APIClient) -> Fetch {
        {
            (try? await client.getCatalogueDaily(lookLimit: HighlightDayLedger.bulkLimit))?.lookCandidates ?? []
        }
    }

    private(set) var phase: Phase = .idle
    /// Coffees tested so far, over all runs on this phone.
    private(set) var done = 0
    /// The aim of this run: at most 100, fewer when the server offered fewer.
    private(set) var total = HighlightDayLedger.bulkLimit

    @ObservationIgnored private let ledger: HighlightDayLedger
    @ObservationIgnored private let reporter: HighlightLookReporter
    @ObservationIgnored private let looks: NewTodayLooks
    @ObservationIgnored private let read: NewTodayLooks.ReadPicture?
    @ObservationIgnored private let fetch: Fetch
    @ObservationIgnored private var task: Task<Void, Never>?

    init(ledger: HighlightDayLedger, reporter: HighlightLookReporter, looks: NewTodayLooks, read: NewTodayLooks.ReadPicture?, fetch: @escaping Fetch) {
        self.ledger = ledger
        self.reporter = reporter
        self.looks = looks
        self.read = read
        self.fetch = fetch
        done = ledger.bulkTried.count
    }

    var isRunning: Bool {
        phase == .running
    }

    func start() {
        guard !isRunning else {
            return
        }
        phase = .running
        task = Task { @MainActor in
            await run()
        }
    }

    func stop() {
        task?.cancel()
    }

    /// Runs to the end of the candidates, the limit or a stop. Returns when finished (tests await it).
    func run() async {
        phase = .running
        done = ledger.bulkTried.count
        let candidates = await fetch()
        let skip = ledger.bulkTried.union(ledger.tried)
        let pool = candidates.filter { candidate in !skip.contains(candidate.catalogueCoffeeId) }
        total = min(HighlightDayLedger.bulkLimit, done + pool.count)
        var stopped = false
        if read != nil {
            for candidate in pool {
                guard done < HighlightDayLedger.bulkLimit else {
                    break
                }
                guard !Task.isCancelled else {
                    stopped = true
                    break
                }
                reporter.know(imageID: candidate.imageId, coffeeID: candidate.catalogueCoffeeId)
                await looks.load(candidate.imageId, read: read)
                looks.flushPending()
                // Cancelled, still pending, or a picture or the work that failed (no verdict, M7-T149): not counted and not
                // reported, so a later run tries it again.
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
