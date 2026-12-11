import Foundation

/// What the phone did today for the Highlight's test of looks (M7-T146, ADR 0095 addendum): the coffee ids it reported and
/// the ids it tried from `look_candidates`, for one local day. Kept in `UserDefaults` (not the synced store; ids of
/// catalogue coffees only, no user data), and emptied at local midnight.
final class HighlightDayLedger: @unchecked Sendable {
    /// At most this many random candidates are tried per phone and local day.
    static let dailyBudget = 10

    private static let dayKey = "cupmark.highlight.day"
    private static let reportedKey = "cupmark.highlight.reported"
    private static let triedKey = "cupmark.highlight.tried"
    /// The ids tried by the Test data row "Test 100 coffees" (M7-T147): kept for good, not emptied at midnight.
    private static let bulkKey = "cupmark.highlight.bulk"
    /// The row's limit at first (M7-T147): it tests at most this many coffees on a phone. "Next 100" (M7-T162) adds this many.
    static let bulkLimit = 100
    /// The most the row tests on a phone in all (M7-T162): the contract's `look_limit` maximum (API 0.32.0).
    static let bulkMaxLimit = APIClient.lookLimitRange.upperBound
    /// The row's limit now, kept with the ids (M7-T162); absent until "Next 100" is used. "Start over" removes it.
    private static let bulkLimitKey = "cupmark.highlight.bulk.limit"
    /// The version of the rule that decides a look is good (M7-T154: a real photo label is needed). When the stored version
    /// is older, the tried ids are cleared once so that every coffee is tested again under the new rule (M7-T155).
    static let ruleVersion = 2
    private static let ruleKey = "cupmark.highlight.rule"

    private let defaults: UserDefaults
    private let now: () -> Date
    private let calendar: Calendar
    private let lock = NSLock()
    /// How much "Next 100" adds to the row's limit (M7-T162). Production: `bulkLimit`; tests use a small step.
    let bulkStep: Int
    /// The row's ceiling (M7-T162). Production: `bulkMaxLimit`; tests use a small ceiling.
    let bulkCeiling: Int

    init(
        defaults: UserDefaults = .standard,
        now: @escaping () -> Date = { Date() },
        calendar: Calendar = .current,
        bulkStep: Int = HighlightDayLedger.bulkLimit,
        bulkCeiling: Int = HighlightDayLedger.bulkMaxLimit
    ) {
        self.defaults = defaults
        self.now = now
        self.calendar = calendar
        self.bulkStep = bulkStep
        self.bulkCeiling = bulkCeiling
        migrateRuleIfNeeded()
    }

    /// Clears the tried ids once when the stored rule version is older than `ruleVersion`, then stores the new version.
    /// Reports already sent to the server are not touched.
    private func migrateRuleIfNeeded() {
        lock.lock()
        defer {
            lock.unlock()
        }
        guard defaults.integer(forKey: HighlightDayLedger.ruleKey) < HighlightDayLedger.ruleVersion else {
            return
        }
        defaults.removeObject(forKey: HighlightDayLedger.bulkKey)
        defaults.removeObject(forKey: HighlightDayLedger.bulkLimitKey)
        defaults.removeObject(forKey: HighlightDayLedger.triedKey)
        defaults.set(HighlightDayLedger.ruleVersion, forKey: HighlightDayLedger.ruleKey)
    }

    /// "Start over" on the Test data row (M7-T155): forgets the coffees tried by the row and by today's idle tests, so
    /// they can be tested again. The reports already sent stay.
    func startOver() {
        locked {
            defaults.removeObject(forKey: HighlightDayLedger.bulkKey)
            defaults.removeObject(forKey: HighlightDayLedger.bulkLimitKey)
            defaults.removeObject(forKey: HighlightDayLedger.triedKey)
        }
    }

    /// The row's limit now (M7-T162): `bulkLimit` at first, the most `bulkMaxLimit`.
    var currentBulkLimit: Int {
        locked { storedBulkLimit() }
    }

    /// "Next 100" (M7-T162): raises the row's limit by `bulkLimit`, up to `bulkMaxLimit`. Returns the limit now.
    @discardableResult
    func raiseBulkLimit() -> Int {
        locked {
            let raised = min(storedBulkLimit() + bulkStep, bulkCeiling)
            defaults.set(raised, forKey: HighlightDayLedger.bulkLimitKey)
            return raised
        }
    }

    /// The stored limit, read without the lock (callers hold it).
    private func storedBulkLimit() -> Int {
        let stored = defaults.integer(forKey: HighlightDayLedger.bulkLimitKey)
        guard stored != 0 else {
            return bulkStep
        }
        return min(max(stored, bulkStep), bulkCeiling)
    }

    /// The ids reported today.
    var reported: Set<String> {
        locked { Set(defaults.stringArray(forKey: HighlightDayLedger.reportedKey) ?? []) }
    }

    /// The ids tried from the candidate list today.
    var tried: Set<String> {
        locked { Set(defaults.stringArray(forKey: HighlightDayLedger.triedKey) ?? []) }
    }

    /// The ids the Test data row tried (M7-T147). They do not use the day's budget.
    var bulkTried: Set<String> {
        locked { Set(defaults.stringArray(forKey: HighlightDayLedger.bulkKey) ?? []) }
    }

    /// Marks the id tried by the row; false when it was tried by the row or by today's budget, or the row's limit is reached.
    func markBulkTried(_ id: String) -> Bool {
        locked {
            var ids = Set(defaults.stringArray(forKey: HighlightDayLedger.bulkKey) ?? [])
            let today = Set(defaults.stringArray(forKey: HighlightDayLedger.triedKey) ?? [])
            guard ids.count < storedBulkLimit(), !today.contains(id), ids.insert(id).inserted else {
                return false
            }
            defaults.set(Array(ids), forKey: HighlightDayLedger.bulkKey)
            return true
        }
    }

    var remainingBudget: Int {
        max(0, HighlightDayLedger.dailyBudget - tried.count)
    }

    /// Marks the id reported; false when it was already reported today.
    func markReported(_ id: String) -> Bool {
        locked {
            var ids = Set(defaults.stringArray(forKey: HighlightDayLedger.reportedKey) ?? [])
            guard ids.insert(id).inserted else {
                return false
            }
            defaults.set(Array(ids), forKey: HighlightDayLedger.reportedKey)
            return true
        }
    }

    /// Marks the id tried; false when it was tried already or the day's budget is used.
    func markTried(_ id: String) -> Bool {
        locked {
            var ids = Set(defaults.stringArray(forKey: HighlightDayLedger.triedKey) ?? [])
            guard ids.count < HighlightDayLedger.dailyBudget, ids.insert(id).inserted else {
                return false
            }
            defaults.set(Array(ids), forKey: HighlightDayLedger.triedKey)
            return true
        }
    }

    /// Runs `body` after the lists were emptied if the local day changed since they were written.
    private func locked<Value>(_ body: () -> Value) -> Value {
        lock.lock()
        defer {
            lock.unlock()
        }
        let components = calendar.dateComponents([.year, .month, .day], from: now())
        let today = "\(components.year ?? 0)-\(components.month ?? 0)-\(components.day ?? 0)"
        if defaults.string(forKey: HighlightDayLedger.dayKey) != today {
            defaults.set(today, forKey: HighlightDayLedger.dayKey)
            defaults.removeObject(forKey: HighlightDayLedger.reportedKey)
            defaults.removeObject(forKey: HighlightDayLedger.triedKey)
        }
        return body()
    }
}

/// Reports the result of a look for a catalogue coffee, once per coffee and local day (M7-T146). Fire and forget: it never
/// blocks the screen, and 403, 404, 429 or any failure is dropped quietly with no retry (the id counts as reported).
@MainActor
final class HighlightLookReporter {
    typealias Send = @Sendable (String, API.HighlightQuality) async -> Void

    private let ledger: HighlightDayLedger
    private let send: Send?
    /// The coffee of each picture the Highlight shows or tests, so a settled look can be named by its coffee.
    private var coffeeByImage: [String: String] = [:]

    init(ledger: HighlightDayLedger, send: Send?) {
        self.ledger = ledger
        self.send = send
    }

    func know(imageID: String, coffeeID: String) {
        coffeeByImage[imageID] = coffeeID
        BagLookLog.shared.know(imageID: imageID, coffeeID: coffeeID)
    }

    /// The look of a picture settled: reported when the picture belongs to a known coffee.
    func settled(imageID: String, good: Bool) {
        guard let coffeeID = coffeeByImage[imageID] else {
            return
        }
        report(coffeeID: coffeeID, good: good)
    }

    func report(coffeeID: String, good: Bool) {
        guard let send else {
            return
        }
        guard ledger.markReported(coffeeID) else {
            BagLookLog.shared.reported(coffeeID: coffeeID, state: "no (reported today)")
            return
        }
        BagLookLog.shared.reported(coffeeID: coffeeID, state: "yes")
        let result: API.HighlightQuality = good ? .good : .poor
        Task.detached(priority: .utility) {
            await send(coffeeID, result)
        }
    }

    /// The live sender: errors are swallowed. The look log (M7-T155) records the status class of the answer, and the
    /// class of a failure, never the server's text.
    static func live(client: APIClient?) -> Send? {
        guard let client else {
            return nil
        }
        return { coffeeID, result in
            guard let id = ResourceID(coffeeID) else {
                return
            }
            do {
                try await client.putCatalogueCoffeeLookResult(id, result: result)
                BagLookLog.shared.serverAnswered(coffeeID: coffeeID, status: "2xx")
            } catch {
                BagLookLog.shared.serverAnswered(coffeeID: coffeeID, status: BagLookLog.serverClass(of: error))
            }
        }
    }
}

/// Tries the looks of random candidates in idle time (M7-T146): at most the day's budget, one at a time (the looks go
/// through `BagLookWorkGate`), only while the Home is the visible screen, and reports each result.
@MainActor
struct HighlightIdleTester {
    let ledger: HighlightDayLedger
    let reporter: HighlightLookReporter
    let looks: NewTodayLooks
    let read: NewTodayLooks.ReadPicture?
    /// True while the Home is on screen with nothing pushed over it.
    let isIdle: @MainActor () -> Bool

    /// Tries candidates until the budget is used, the list ends, the Home is covered or the task is cancelled. Returns
    /// the ids tried to completion.
    @discardableResult
    func run(_ candidates: [API.HighlightLookCandidate], shuffled: Bool = true) async -> [String] {
        await BagLookLogSource.$current.withValue("idle") {
            await testCandidates(candidates, shuffled: shuffled)
        }
    }

    /// The looks of the candidates, named "idle" in the look log (M7-T155).
    private func testCandidates(_ candidates: [API.HighlightLookCandidate], shuffled: Bool) async -> [String] {
        guard read != nil else {
            return []
        }
        var done: [String] = []
        let tried = ledger.tried.union(ledger.bulkTried)
        let pool = candidates.filter { candidate in !tried.contains(candidate.catalogueCoffeeId) }
        for candidate in shuffled ? pool.shuffled() : pool {
            guard ledger.remainingBudget > 0, isIdle(), !Task.isCancelled else {
                break
            }
            reporter.know(imageID: candidate.imageId, coffeeID: candidate.catalogueCoffeeId)
            await looks.load(candidate.imageId, read: read)
            looks.flushPending()
            guard looks.isSettled(candidate.imageId), let good = looks.verdict(candidate.imageId) else {
                // Cancelled, pending, or its picture did not load: not counted and not reported (a failed read says
                // nothing about the package, M7-T149); tried again another time.
                continue
            }
            guard ledger.markTried(candidate.catalogueCoffeeId) else {
                continue
            }
            reporter.report(coffeeID: candidate.catalogueCoffeeId, good: good)
            done.append(candidate.catalogueCoffeeId)
        }
        return done
    }
}
