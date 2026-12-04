import Foundation

extension API.CalendarDate {
    /// The UTC day that `date` falls on, or nil.
    static func utcDay(of date: Date) -> API.CalendarDate? {
        guard let utc = TimeZone(identifier: "UTC") else {
            return nil
        }
        return API.CalendarDate(date: date, timeZone: utc)
    }

    /// Whole days from this day to `other`: positive when `other` is later. Both are Gregorian
    /// days, so the count does not depend on the device's time zone or on daylight saving time.
    func days(until other: API.CalendarDate) -> Int {
        var calendar = Calendar(identifier: .gregorian)
        guard let utc = TimeZone(identifier: "UTC") else {
            return 0
        }
        calendar.timeZone = utc
        guard let from = calendar.date(from: DateComponents(year: year, month: month, day: day, hour: 12)),
              let to = calendar.date(from: DateComponents(year: other.year, month: other.month, day: other.day, hour: 12)) else {
            return 0
        }
        return calendar.dateComponents([.day], from: from, to: to).day ?? 0
    }

    /// The day written for `locale` ("2 Dec 2026", "2. Dez. 2026"), the calendar day as the server
    /// sent it, not shifted by the device's time zone.
    func formatted(locale: Locale) -> String {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "UTC") ?? .gmt
        guard let date = calendar.date(from: DateComponents(year: year, month: month, day: day, hour: 12)) else {
            return description
        }
        var style = Date.FormatStyle(date: .abbreviated, time: .omitted, locale: locale, calendar: calendar, timeZone: calendar.timeZone)
        style.locale = locale
        return date.formatted(style)
    }
}

/// What the trial banner of the title screen shows (M4-T22, ADR 0039): the days left of the
/// first month from the server's entitlement, near its end the choice between staying free and
/// subscribing, and after it no number, only the place of the give-to-get teaser.
enum TrialBannerState: Equatable, Sendable {
    /// Nothing: subscribed, a trial without its end date, or the user chose to stay free.
    case hidden
    /// The trial runs and has more than `choiceWindowDays` days left.
    case trial(daysLeft: Int)
    /// The last `choiceWindowDays` days: "Stay free" is offered beside "View plans" and "Hide".
    case trialEnding(daysLeft: Int)
    /// The trial is over (expired) or there never was one (free): no number is shown, the locked
    /// states and the teaser (TODO(M4-T23): the give-to-get teaser fills `GiveToGetTeaserSlot`).
    case afterTrial

    /// The last days in which the banner offers the choice.
    static let choiceWindowDays = 5

    /// Whether the banner can be collapsed to the hourglass chip: in every state in which it is shown
    /// (owner decision 2026-12-02, M4-T44; before it the last days could not be collapsed), so "Hide"
    /// is always one of the two choices and the chip always brings it back.
    var isCollapsible: Bool {
        switch self {
        case .trial, .trialEnding:
            return true
        case .hidden, .afterTrial:
            return false
        }
    }

    /// The form the banner takes: the chip when it is collapsible and the user collapsed it.
    func form(collapsed: Bool) -> TrialBannerForm {
        isCollapsible && collapsed ? .chip : .banner
    }

    /// The banner for `entitlement` on `today` (a UTC day). `stayedFree`: the user chose "Stay free".
    init(entitlement: Entitlement, today: API.CalendarDate, stayedFree: Bool) {
        switch entitlement.state {
        case .subscribed:
            self = .hidden
        case .expired, .free:
            self = .afterTrial
        case .trial:
            guard let endsOn = entitlement.trialEndsOn else {
                self = .hidden
                return
            }
            // `trialEndsOn` is the last day of the trial, so on that day one day is left. The server
            // says the state is `trial`, so never less than one.
            let daysLeft = max(1, today.days(until: endsOn) + 1)
            if daysLeft > TrialBannerState.choiceWindowDays {
                self = .trial(daysLeft: daysLeft)
            } else {
                self = stayedFree ? .hidden : .trialEnding(daysLeft: daysLeft)
            }
        }
    }
}

/// How the trial banner is drawn (M4-T44): the full banner with its two choices, or the small chip with the
/// hourglass that expands it again.
enum TrialBannerForm: Equatable, Sendable {
    case banner
    case chip
}
