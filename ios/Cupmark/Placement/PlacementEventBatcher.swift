import Foundation

// Placement events (M4-T28, ADR 0043): how often a placed or affiliate entry was shown, tapped or opened in the store,
// counted anonymously. An event is a placement id and an event id from the vocabulary, nothing else: no user id, no
// device id and no time is part of it (the server counts per UTC day and stores no user). No placement surface exists
// yet; the first one records through `record` and calls `sendIfDue` when the app comes to the foreground.

/// Whether the person accepted that taps on placed entries are counted anonymously: the line M4-T29 adds to the
/// onboarding consent. Until that text exists nobody has accepted it, so the app's answer is `notAsked` and nothing
/// is ever recorded or sent.
enum PlacementCountingConsent: Equatable, Sendable {
    case notAsked
    case accepted
    case declined

    /// The app's answer: `notAsked` until M4-T29 adds the line to the consent and stores the person's choice.
    static var app: PlacementCountingConsent {
        .notAsked
    }
}

/// The one call the batcher makes (`APIClient.postPlacementEvents`); a fake in the tests.
protocol PlacementEventSending: Sendable {
    func postPlacementEvents(_ request: API.PlacementEventsRequest) async throws
}

extension APIClient: PlacementEventSending {}

/// One held event: what is sent (the placement and the event) and the UTC day it happened, which stays on the device
/// (for the once-per-day rule and the 7-day limit) and is never sent.
struct HeldPlacementEvent: Codable, Equatable, Sendable {
    let placementID: API.PlacementId
    let event: Vocabulary.PlacementEvent
    let day: String
}

/// Collects placement events and sends them in batches.
///
/// - De-duplicated per placement, event and UTC day: a second "shown" of the same entry on the same day is not kept.
/// - One batch of at most `batchLimit` items, at most once a UTC day, on the next foreground (`sendIfDue`), oldest
///   first. A failed batch keeps its events for the next day's try; events older than `maximumAgeDays` days are
///   dropped, and at most `holdLimit` are held (the oldest go first).
/// - Nothing is recorded or sent unless the consent is `accepted`; a consent that is not (any more) accepted drops
///   what is held.
/// - Held in memory and in one defaults key (`key`), not in the SwiftData store, so the events are in neither the
///   export nor the store's backup. "Remove local data" and account deletion forget the key (`forget`).
@MainActor
final class PlacementEventBatcher {
    nonisolated static let key = "placementEventsHeld"
    /// The contract's limit of one request (`PlacementEventsRequest.items`, `maxItems`).
    static let batchLimit = 20
    /// Older events are dropped.
    static let maximumAgeDays = 7
    /// At most this many events are held: a week of full batches.
    static let holdLimit = batchLimit * maximumAgeDays

    /// What is kept in the defaults key: the held events and the UTC day of the last try.
    struct Held: Codable, Equatable, Sendable {
        var events: [HeldPlacementEvent] = []
        var lastTryDay: String?
        /// The events already sent and accepted today, kept until the UTC day changes, so the same placement and
        /// event on the same day is not held and counted a second time.
        var sentToday: [HeldPlacementEvent] = []

        init() {}

        init(from decoder: Decoder) throws {
            let container = try decoder.container(keyedBy: CodingKeys.self)
            events = try container.decodeIfPresent([HeldPlacementEvent].self, forKey: .events) ?? []
            lastTryDay = try container.decodeIfPresent(String.self, forKey: .lastTryDay)
            sentToday = try container.decodeIfPresent([HeldPlacementEvent].self, forKey: .sentToday) ?? []
        }
    }

    private let client: any PlacementEventSending
    private let defaults: UserDefaults
    private let now: @Sendable () -> Date
    private let consent: @MainActor () -> PlacementCountingConsent
    /// The vocabulary version the event ids are from (the request's `vocabulary_version`).
    private let eventsVersion: Int
    private(set) var held: Held
    private var isSending = false

    init(
        client: any PlacementEventSending,
        defaults: UserDefaults = .standard,
        now: @escaping @Sendable () -> Date = { Date() },
        consent: @escaping @MainActor () -> PlacementCountingConsent,
        eventsVersion: Int = Vocabulary.version
    ) {
        self.client = client
        self.defaults = defaults
        self.now = now
        self.consent = consent
        self.eventsVersion = eventsVersion
        held = PlacementEventBatcher.load(from: defaults)
    }

    /// Keeps one event, unless the consent is not accepted or the same placement and event are held or were sent today.
    func record(_ event: Vocabulary.PlacementEvent, placement: API.PlacementId) {
        guard consent() == .accepted else {
            dropAllUnlessAccepted()
            return
        }
        guard PlacementEventBatcher.isPlacementID(placement) else {
            return
        }
        let today = PlacementEventBatcher.utcDay(of: now())
        let item = HeldPlacementEvent(placementID: placement, event: event, day: today)
        trim(today: today)
        guard !held.events.contains(item), !held.sentToday.contains(item) else {
            save()
            return
        }
        held.events.append(item)
        trim(today: today)
        save()
    }

    /// The foreground: sends one batch if the consent is accepted, something is held and nothing was tried today. Returns
    /// whether a batch was sent and accepted.
    @discardableResult
    func sendIfDue() async -> Bool {
        guard consent() == .accepted else {
            dropAllUnlessAccepted()
            return false
        }
        let today = PlacementEventBatcher.utcDay(of: now())
        trim(today: today)
        guard !isSending, held.lastTryDay != today, !held.events.isEmpty else {
            save()
            return false
        }
        isSending = true
        defer { isSending = false }
        let batch = Array(held.events.prefix(PlacementEventBatcher.batchLimit))
        held.lastTryDay = today
        save()
        let request = API.PlacementEventsRequest(
            vocabularyVersion: eventsVersion,
            items: batch.map { item in API.PlacementEventItem(placementId: item.placementID, event: item.event) }
        )
        do {
            try await client.postPlacementEvents(request)
        } catch {
            // Kept for the next day's try.
            return false
        }
        held.events.removeAll { item in batch.contains(item) }
        held.sentToday.append(contentsOf: batch.filter { item in item.day == today })
        save()
        return true
    }

    /// Forgets every held event and the day of the last try (in this instance too).
    func forgetAll() {
        held = Held()
        PlacementEventBatcher.forget(in: defaults)
    }

    /// Removes the defaults key: "Remove local data" and account deletion.
    nonisolated static func forget(in defaults: UserDefaults = .standard) {
        defaults.removeObject(forKey: key)
    }

    // MARK: - Rules

    /// The contract's pattern of a placement id (`PlacementId`): a lowercase letter, then 2 to 39 lowercase letters,
    /// digits or underscores. The ids come from the operator's registered placements, never from typed text.
    nonisolated static func isPlacementID(_ value: String) -> Bool {
        value.range(of: "^[a-z][a-z0-9_]{2,39}$", options: .regularExpression) != nil
    }

    /// The UTC calendar day of `date`, as `yyyy-MM-dd`.
    nonisolated static func utcDay(of date: Date) -> String {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "UTC") ?? .gmt
        let parts = calendar.dateComponents([.year, .month, .day], from: date)
        let year = parts.year ?? 0
        let month = parts.month ?? 0
        let day = parts.day ?? 0
        return String(format: "%04d-%02d-%02d", year, month, day)
    }

    /// Whole days from `from` to `to`, both `yyyy-MM-dd` UTC days; nil for a day that does not read.
    nonisolated static func days(from: String, to: String) -> Int? {
        let formatter = DateFormatter()
        formatter.calendar = Calendar(identifier: .gregorian)
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = TimeZone(identifier: "UTC")
        formatter.dateFormat = "yyyy-MM-dd"
        guard let start = formatter.date(from: from), let end = formatter.date(from: to) else {
            return nil
        }
        return Int((end.timeIntervalSince(start) / 86_400).rounded())
    }

    /// Drops events older than the age limit (and any whose day does not read), then the oldest above the hold limit.
    private func trim(today: String) {
        held.sentToday.removeAll { item in item.day != today }
        held.events.removeAll { item in
            guard let age = PlacementEventBatcher.days(from: item.day, to: today) else {
                return true
            }
            return age > PlacementEventBatcher.maximumAgeDays
        }
        let excess = held.events.count - PlacementEventBatcher.holdLimit
        if excess > 0 {
            held.events.removeFirst(excess)
        }
    }

    private func dropAllUnlessAccepted() {
        if !held.events.isEmpty || held.lastTryDay != nil {
            forgetAll()
        }
    }

    private func save() {
        guard let data = try? JSONEncoder().encode(held) else {
            return
        }
        defaults.set(data, forKey: PlacementEventBatcher.key)
    }

    private static func load(from defaults: UserDefaults) -> Held {
        guard let data = defaults.data(forKey: key), let held = try? JSONDecoder().decode(Held.self, from: data) else {
            return Held()
        }
        return held
    }
}
