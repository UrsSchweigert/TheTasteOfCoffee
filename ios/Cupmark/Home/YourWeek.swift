import Foundation
import Observation

/// "Your week" (M14-T20, ADR 0089): three numbers from the person's own brews of the last seven days, a rolling window
/// that ends now. Computed on the phone from the local store; nothing is sent, stored or aggregated, so the minimum
/// of raters (ADR 0079) does not apply. Pure, so it is tested without a store.
struct YourWeek: Equatable, Sendable {
    /// The length of the window, in days.
    static let windowDays = 7

    /// The brews of the window (rated or not, not removed).
    let brewCount: Int
    /// The mean Overall score of the window's rated brews, on the shown scale (M2-T138); nil without one.
    let averageOverall: Double?
    /// The most used flavour note of the window's ratings; equal counts keep the vocabulary order. Nil without notes.
    let topNote: Vocabulary.FlavourNote?

    /// No brew in the window: the card is an invitation, not three zeros.
    var isEmpty: Bool { brewCount == 0 }

    static let empty = YourWeek(brewCount: 0, averageOverall: nil, topNote: nil)

    /// The window's start at `now`.
    static func windowStart(now: Date) -> Date {
        now.addingTimeInterval(-Double(windowDays) * 24 * 60 * 60)
    }

    static func compute(_ brews: [StatisticsBrew], now: Date) -> YourWeek {
        let start = windowStart(now: now)
        let inWindow = brews.filter { brew in !brew.isRemoved && brew.brewedAt >= start && brew.brewedAt <= now }
        guard !inWindow.isEmpty else {
            return .empty
        }
        let ratings = inWindow.compactMap { brew in brew.shownRating }
        let overall = ratings.compactMap { rating in rating.score(for: .overall) }
        let average = overall.isEmpty ? nil : overall.reduce(0, +) / Double(overall.count)
        return YourWeek(
            brewCount: inWindow.count,
            averageOverall: average,
            topNote: PersonalStatistics.rankedFlavourNotes(of: ratings).first?.note
        )
    }
}

/// The card's state: the week of the account's local store, read again whenever the title screen reloads.
@MainActor
@Observable
final class YourWeekModel {
    private(set) var week = YourWeek.empty
    private let store: AccountStore
    private let now: () -> Date

    init(store: AccountStore, now: @escaping () -> Date = { Date() }) {
        self.store = store
        self.now = now
    }

    func reload() {
        guard let stored = try? store.brewsNewestFirst() else {
            return
        }
        week = YourWeek.compute(StatisticsBrew.values(of: stored), now: now())
    }
}
