import Foundation
import Observation
import os

/// One card of the "New today" section (M7-T102, ADR 0073 point 5): a coffee of the day as a picture of a bag with its
/// name and roaster. It is not a bag of the shelf: no rating, count, date or action. The strings are CoffeeDB's and are
/// shown verbatim.
struct NewTodayCard: Identifiable, Equatable {
    /// Our catalogue coffee id (never CoffeeDB's).
    let id: String
    let coffeeName: String
    let roasterName: String
    /// The coffee's picture (M7-T94); nil shows the bag art.
    let imageID: String?
    /// Which of the shelf's bag pictures the card wears (`HomeBagArt.names`), by its place in the section.
    let artIndex: Int
    /// True for a coffee the server added to top the list up (M7-T146): nobody has flagged its picture good, so the phone
    /// tries its look and leaves the card out when the look fails.
    var lookUnchecked = false

    /// What VoiceOver reads: "<coffee>, <roaster>, new today".
    var spokenLabel: String {
        L10n.homeNewTodaySpoken(coffeeName, roasterName)
    }

    var artName: String {
        HomeBagArt.names[artIndex % HomeBagArt.names.count]
    }
}

/// Opens the coffee page of one card of the section (M7-T102): pushed on the root path; the coffee itself is the
/// session's held answer, found again by its id.
struct NewTodayRoute: Hashable {
    let coffeeID: String
}

/// How far the "Highlight of the day" is. The title screen draws the section only for `shown`.
enum HighlightLoadState: Equatable, Sendable {
    /// No client (signed out, or a test without a server): nothing is asked, so the section is not there.
    case unavailable
    /// A load is under way (or about to start) and there is no list to show.
    case loading
    /// Up to three coffees are shown: the answer, or the kept list while the answer is awaited.
    case shown
    /// The server has no coffee, or every try failed and no list is kept. A later load can still bring some.
    case waiting
}

/// The "Highlight of the day" section of the title screen (M7-T102, ADR 0073 points 5 and 6; reworked in M14-T78, ADR 0095
/// addendum 2026-12-13).
///
/// - It reads `GET /catalogue_daily` once per sign-in and day. The answer is held in memory for as long as this model
///   lives and, after a good answer, also in `HighlightKeeper`'s file (at most 24 hours; CoffeeDB's strings only). On any
///   start the kept list is shown at once and a new answer is fetched behind it; the new list replaces it.
/// - One shared load: every call while a load is under way waits for that load and starts no request of its own, and a
///   caller that is cancelled (a view's task that ends) does not cancel the load.
/// - A failed request (no network, 429, 503, no answer within `deadline`) is tried again after 2, 5 and 15
///   seconds (`retryDelays`); each request is cancelled at `deadline` (12 s, above the server's own budget of 6.5 s).
/// - An answer without a coffee to show is an answer (ADR 0095 addendum 2026-12-21): the held and the kept list are
///   dropped, nothing is retried, and the next load asks again.
/// - `state` is `shown` while there are coffees and only then the section is drawn.
/// - Each try is logged on `HomeLoad` (an outcome word, the try's number and its duration; no id, no text).
@MainActor
@Observable
final class NewTodayModel {
    typealias Read = @MainActor () async throws -> API.CatalogueDaily
    typealias Sleep = @MainActor (Duration) async -> Void

    static let maximumCards = 3
    /// The daily coffees are German roasters' only (ADR 0073 point 1.8); the page's place line names the country.
    static let countryCode = "de"
    /// One request's limit: above the server's budget (6.5 s) and its first-request-of-the-day time (about 6 s).
    static let deadline: Duration = .seconds(12)
    /// The waits before the second, third and fourth try of one load.
    static let retryDelays: [Duration] = [.seconds(2), .seconds(5), .seconds(15)]

    private(set) var answer: API.CatalogueDaily?
    /// Until when the answer counts as current, so no new read is made: the earlier of its `next_change_at` and 24 hours
    /// after the request that got it (`CatalogueSession.maximumAge`).
    private var freshUntil: Date?
    /// Until when the answer may be shown: 24 hours after the request that got it. Past `freshUntil` and before this, a
    /// list is shown while the next one is fetched.
    private var shownUntil: Date?
    private var hasClient = true
    /// The person has no paid access (ADR 0093 point 4): no list is shown, kept or asked for. The title screen's teaser
    /// stands in the place when the server says the path needs a subscription.
    private(set) var isLocked = false
    private var hasRead = false
    private var triedKept = false
    /// The load under way, shared by every caller.
    @ObservationIgnored private var run: Task<Void, Never>?
    private(set) var isLoading = false
    private let now: () -> Date
    private let keeper: HighlightKeeper?
    private let sleep: Sleep
    private let retryDelays: [Duration]
    private static let log = Logger(subsystem: "Cupmark", category: "HomeLoad")

    init(
        now: @escaping () -> Date = { Date() },
        keeper: HighlightKeeper? = nil,
        retryDelays: [Duration] = NewTodayModel.defaultRetryDelays,
        sleep: @escaping Sleep = { duration in try? await Task.sleep(for: duration) }
    ) {
        self.now = now
        self.keeper = keeper
        self.retryDelays = retryDelays
        self.sleep = sleep
    }

    /// The model of the title screen, with this launch's keeper (a function, not a stored-property expression in the
    /// screen: Xcode 16.4's compiler crashed on that one).
    static func forScreen() -> NewTodayModel {
        NewTodayModel(keeper: HighlightKeeper.forProcess)
    }

    /// `retryDelays`; a UI-test launch can ask for a fifth of a second each.
    static var defaultRetryDelays: [Duration] {
        #if DEBUG
        if ProcessInfo.processInfo.arguments.contains(fastRetriesArgument) {
            return retryDelays.map { _ in .milliseconds(200) }
        }
        #endif
        return retryDelays
    }

    #if DEBUG
    /// UI tests only: the waits between tries are short, so a test sees the second try without waiting 2 seconds.
    static let fastRetriesArgument = "-CupmarkUITestFastHighlightRetries"
    #endif

    var state: HighlightLoadState {
        if !hasClient || isLocked {
            return .unavailable
        }
        if !cards.isEmpty {
            return .shown
        }
        return isLoading || !hasRead ? .loading : .waiting
    }

    /// The cards to show: up to three, in the server's order, those with a name and a roaster. A list stays until it is
    /// 24 hours old, also past its day, while the next one is fetched.
    var cards: [NewTodayCard] {
        guard !isLocked, let answer, isShowable else {
            return []
        }
        return NewTodayModel.cards(from: answer)
    }

    var isShown: Bool {
        !cards.isEmpty
    }

    /// The coffees the phone may test in idle time (M7-T146); none past the held answer or from an older server.
    var lookCandidates: [API.HighlightLookCandidate] {
        guard !isLocked, let answer, isCurrent else {
            return []
        }
        return answer.lookCandidates ?? []
    }

    /// The pick of a card by its id, for the coffee page.
    func item(coffeeID: String) -> API.CatalogueDailyItem? {
        guard !isLocked, let answer, isShowable else {
            return nil
        }
        return answer.coffees.first { item in item.coffee.catalogueCoffeeId == coffeeID }
    }

    static func cards(from answer: API.CatalogueDaily) -> [NewTodayCard] {
        let usable = answer.coffees.filter { item in
            !item.coffee.name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                && !item.roaster.name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        }
        return usable.prefix(maximumCards).enumerated().map { index, item in
            NewTodayCard(
                id: item.coffee.catalogueCoffeeId,
                coffeeName: item.coffee.name,
                roasterName: item.roaster.name,
                imageID: item.coffee.imageId,
                artIndex: index,
                lookUnchecked: item.lookUnchecked ?? false
            )
        }
    }

    private var isCurrent: Bool {
        guard let freshUntil else {
            return false
        }
        return now() < freshUntil
    }

    private var isShowable: Bool {
        guard let shownUntil else {
            return false
        }
        return now() < shownUntil
    }

    /// Shows the kept list, once, before anything is asked (no request, no wait). Called by `load`; a view may call it
    /// first so the list is on the first frame.
    func showKept() {
        guard !triedKept, !isLocked else {
            return
        }
        triedKept = true
        guard answer == nil, let kept = keeper?.load(now: now()) else {
            return
        }
        answer = kept.answer
        shownUntil = kept.fetchedAt.addingTimeInterval(CatalogueSession.maximumAge)
        // The kept list is not current: a read follows. `freshUntil` stays nil.
        Self.log.info("kept list shown")
    }

    /// Reads the day's coffees when there is no current answer. At most one load runs at a time: a call during a load waits
    /// for it and makes no request. Returns when the load has an answer or every try failed. Without `read` (no client)
    /// nothing is shown.
    func load(read: Read?, deadline: Duration = NewTodayModel.deadline) async {
        guard !isLocked else {
            return
        }
        guard let read else {
            hasClient = false
            answer = nil
            return
        }
        hasClient = true
        showKept()
        if isCurrent, answer != nil {
            return
        }
        if let run {
            // The shared load; this caller's own cancellation does not touch it.
            await run.value
            return
        }
        isLoading = true
        let task = Task { @MainActor in
            await self.runTries(read: read, deadline: deadline)
        }
        run = task
        await task.value
    }

    /// No paid access: the held and the kept list are dropped, a load under way is cancelled and nothing is asked until
    /// `unlock()`. CoffeeDB's text is not kept for a person who may not see it.
    func lock() {
        guard !isLocked else {
            return
        }
        isLocked = true
        run?.cancel()
        answer = nil
        freshUntil = nil
        shownUntil = nil
        keeper?.remove()
    }

    /// Paid access again: the section reads as on any start.
    func unlock() {
        isLocked = false
    }

    private func runTries(read: @escaping Read, deadline: Duration) async {
        defer {
            isLoading = false
            hasRead = true
            run = nil
        }
        for attempt in 0...retryDelays.count {
            if attempt > 0 {
                await sleep(retryDelays[attempt - 1])
            }
            let started = now()
            let (result, outcome) = await NewTodayModel.attempt(of: read, within: deadline)
            let milliseconds = Int(now().timeIntervalSince(started) * 1000)
            if isLocked {
                return
            }
            if let result {
                if NewTodayModel.cards(from: result).isEmpty {
                    answer = nil
                    freshUntil = nil
                    shownUntil = nil
                    keeper?.remove()
                    Self.log.info("try \(attempt + 1, privacy: .public) empty after \(milliseconds, privacy: .public) ms")
                    return
                }
                answer = result
                freshUntil = min(result.nextChangeAt.date, started.addingTimeInterval(CatalogueSession.maximumAge))
                shownUntil = started.addingTimeInterval(CatalogueSession.maximumAge)
                keeper?.save(result, fetchedAt: started)
                Self.log.info("try \(attempt + 1, privacy: .public) loaded after \(milliseconds, privacy: .public) ms")
                return
            }
            Self.log.info("try \(attempt + 1, privacy: .public) \(outcome, privacy: .public) after \(milliseconds, privacy: .public) ms")
        }
        Self.log.error("all tries failed, kept list shown: \(self.isShown, privacy: .public)")
    }

    /// The answer of `read` and a word for the outcome (`failed` or `timeout` when there is none); the request is
    /// cancelled when it takes longer than `deadline`.
    static func attempt(of read: @escaping Read, within deadline: Duration) async -> (API.CatalogueDaily?, String) {
        let request = Task { @MainActor in
            try await read()
        }
        let timer = Task { @MainActor () -> Bool in
            guard (try? await Task.sleep(for: deadline)) != nil else {
                return false
            }
            request.cancel()
            return true
        }
        let result = try? await request.value
        timer.cancel()
        if let result {
            return (result, "loaded")
        }
        let timedOut = await timer.value
        return (nil, timedOut ? "timeout" : "failed")
    }
}
