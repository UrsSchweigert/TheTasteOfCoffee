import Foundation
import Observation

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

/// The "New today" section of the title screen (M7-T102, ADR 0073 points 5 and 6).
///
/// - It reads `GET /catalogue_daily` once per sign-in and day: the answer is held in memory only, for as long as this
///   model lives (the title screen, so until sign-out or the app ends) and no longer than its `next_change_at`. Opening
///   the app or the title screen again asks nothing while the held answer is current. Nothing goes to the store, the
///   outbox, the sync or an export; the server keeps nothing of CoffeeDB longer than 24 hours, and nor does the app.
/// - The section is hidden (no cards) when there is no client, the answer is empty (also the lookup switch off or the
///   daily switch off on the server, which answer 503), or the request fails (429, 503, no network, no answer within
///   `deadline`). Never an error and never an empty frame.
/// - A read that failed, or one that was just made, is not repeated within `retryInterval`, so nothing loops.
@MainActor
@Observable
final class NewTodayModel {
    typealias Read = @MainActor () async throws -> API.CatalogueDaily

    static let maximumCards = 3
    /// The daily coffees are German roasters' only (ADR 0073 point 1.8); the page's place line names the country.
    static let countryCode = "de"
    static let deadline: Duration = .seconds(8)
    static let retryInterval: TimeInterval = 60

    private(set) var answer: API.CatalogueDaily?
    /// Until when the held answer is used: the earlier of its `next_change_at` and 24 hours after the request that got it
    /// (`CatalogueSession.maximumAge`), so a wrong or far-away `next_change_at` cannot keep CoffeeDB text longer.
    private var heldUntil: Date?
    private var lastRead: Date?
    private var isReading = false
    private let now: () -> Date

    init(now: @escaping () -> Date = { Date() }) {
        self.now = now
    }

    /// The cards to show: up to three, in the server's order, those with a name and a roaster; none once the held answer
    /// is past its `next_change_at`.
    var cards: [NewTodayCard] {
        guard let answer, isCurrent(answer) else {
            return []
        }
        return NewTodayModel.cards(from: answer)
    }

    var isShown: Bool {
        !cards.isEmpty
    }

    /// The coffees the phone may test in idle time (M7-T146); none past the held answer or from an older server.
    var lookCandidates: [API.HighlightLookCandidate] {
        guard let answer, isCurrent(answer) else {
            return []
        }
        return answer.lookCandidates ?? []
    }

    /// The pick of a card by its id, for the coffee page.
    func item(coffeeID: String) -> API.CatalogueDailyItem? {
        guard let answer, isCurrent(answer) else {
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

    private func isCurrent(_ answer: API.CatalogueDaily) -> Bool {
        guard let heldUntil else {
            return false
        }
        return now() < heldUntil
    }

    /// Reads the day's coffees when there is no current answer and none was asked for within `retryInterval`. At most one
    /// request per call. Without `read` (no client) nothing is shown.
    func load(read: Read?, deadline: Duration = NewTodayModel.deadline) async {
        guard let read else {
            answer = nil
            return
        }
        if let answer, isCurrent(answer) {
            return
        }
        // Past its day: not shown while the next answer is awaited.
        answer = nil
        if isReading {
            return
        }
        if let lastRead, now().timeIntervalSince(lastRead) < NewTodayModel.retryInterval {
            return
        }
        isReading = true
        defer {
            isReading = false
        }
        let started = now()
        let result = await NewTodayModel.answer(of: read, within: deadline)
        guard !Task.isCancelled else {
            // The view's task was replaced or ended: no answer, and the next call asks again.
            return
        }
        lastRead = started
        answer = result
        heldUntil = result.map { daily in
            min(daily.nextChangeAt.date, started.addingTimeInterval(CatalogueSession.maximumAge))
        }
    }

    /// The answer of `read`, or nil when it failed or took longer than `deadline` (the request is then cancelled).
    static func answer(of read: @escaping Read, within deadline: Duration) async -> API.CatalogueDaily? {
        let request = Task { @MainActor in
            try await read()
        }
        let timer = Task { @MainActor in
            try await Task.sleep(for: deadline)
            request.cancel()
        }
        defer {
            timer.cancel()
        }
        return await withTaskCancellationHandler {
            try? await request.value
        } onCancel: {
            request.cancel()
        }
    }
}
