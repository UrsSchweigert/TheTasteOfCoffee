import Foundation

// Freshness reminders (M12-T26, ADR 0083 point h, paid): one local notification per open bag that has a roast date, a
// closed choice of days after that date. Everything stays on the phone: no request, no store write, no outbox entry.
// The text is generic (no bag name on a lock screen) and never carries an offer (Apple 2.5.18, ADR 0081).

/// The closed choice of days after the roast date. A device setting, never sent anywhere, so it is not part of the
/// vocabulary contract (no API field carries it).
enum FreshnessReminderDays: Int, CaseIterable, Hashable, Sendable, Identifiable {
    case seven = 7
    case fourteen = 14
    case twentyOne = 21
    case thirtyFive = 35

    var id: Int { rawValue }

    /// The choice a person starts with.
    static let standard: FreshnessReminderDays = .fourteen

    /// "14 days after roasting", in the person's language.
    var label: String {
        L10n.freshnessRemindersDaysOption(days: rawValue.formatted())
    }
}

/// The reminder setting on this device (off by default), kept in the app's defaults (privacy manifest reason `CA92.1`).
/// Not synced and not sent: a second phone of the same person has its own.
struct FreshnessReminderSetting: @unchecked Sendable {
    // `UserDefaults` is thread-safe.
    static let isOnKey = "freshnessReminders.isOn"
    static let daysKey = "freshnessReminders.days"
    /// Posted when the switch or the days change, so the upkeep plans again.
    static let didChangeNotification = Notification.Name("app.cupmark.FreshnessReminderSetting.didChange")

    private let defaults: UserDefaults

    init(defaults: UserDefaults) {
        self.defaults = defaults
    }

    static var standard: FreshnessReminderSetting { FreshnessReminderSetting(defaults: .standard) }

    var isOn: Bool {
        defaults.bool(forKey: FreshnessReminderSetting.isOnKey)
    }

    var days: FreshnessReminderDays {
        guard defaults.object(forKey: FreshnessReminderSetting.daysKey) != nil else {
            return .standard
        }
        return FreshnessReminderDays(rawValue: defaults.integer(forKey: FreshnessReminderSetting.daysKey)) ?? .standard
    }

    func setOn(_ value: Bool) {
        defaults.set(value, forKey: FreshnessReminderSetting.isOnKey)
        NotificationCenter.default.post(name: FreshnessReminderSetting.didChangeNotification, object: nil)
    }

    func setDays(_ value: FreshnessReminderDays) {
        defaults.set(value.rawValue, forKey: FreshnessReminderSetting.daysKey)
        NotificationCenter.default.post(name: FreshnessReminderSetting.didChangeNotification, object: nil)
    }

    /// Forgets the setting (account deletion): the next account starts with the reminders off.
    func forget() {
        defaults.removeObject(forKey: FreshnessReminderSetting.isOnKey)
        defaults.removeObject(forKey: FreshnessReminderSetting.daysKey)
    }
}

/// What the planner needs of a bag: its local id, its roast date and whether it is open (on the shelf, not finished,
/// not removed). No name, no maker, no bean.
struct FreshnessBag: Equatable, Sendable {
    var localID: UUID
    var roastDate: API.CalendarDate?
    var isOpen: Bool
}

/// One reminder to be on the phone: the bag's identifier and the local day and time it shows.
struct PlannedFreshnessReminder: Equatable, Sendable {
    var identifier: String
    /// Year, month, day, hour and minute in the person's calendar (a calendar trigger, so a change of time zone keeps
    /// the local time).
    var fireDate: DateComponents
}

/// The pure planner: which reminders should exist now. A test drives it with a fixed clock and calendar.
enum FreshnessReminderPlanner {
    /// Every reminder identifier starts with this, so the app never touches another notification.
    static let identifierPrefix = "freshness."
    /// The local time of day a reminder shows: the morning, when the next cup is made.
    static let hour = 9

    static func identifier(for bag: UUID) -> String {
        identifierPrefix + bag.uuidString
    }

    static func isReminderIdentifier(_ identifier: String) -> Bool {
        identifier.hasPrefix(identifierPrefix)
    }

    /// The day `days` after `roastDate`, at `hour` local time, in `calendar`; nil when the date cannot be made.
    static func fireDate(roastDate: API.CalendarDate, days: FreshnessReminderDays, calendar: Calendar) -> DateComponents? {
        let roast = DateComponents(year: roastDate.year, month: roastDate.month, day: roastDate.day)
        guard let roastDay = calendar.date(from: roast),
              let day = calendar.date(byAdding: .day, value: days.rawValue, to: roastDay) else {
            return nil
        }
        var components = calendar.dateComponents([.year, .month, .day], from: day)
        components.hour = hour
        components.minute = 0
        return components
    }

    /// At most this many reminders are pending at once. iOS keeps only 64 pending notifications per app and drops the
    /// rest without telling which, so the app keeps the soonest 60 itself and the choice is always the same.
    static let maximumPending = 60

    /// The reminders of `bags`: one per open bag with a roast date whose moment is still ahead of `now`, soonest first
    /// (ties by identifier), at most `maximumPending`. A bag without a roast date, a finished or removed bag and a moment
    /// already past get none.
    static func plan(bags: [FreshnessBag], days: FreshnessReminderDays, now: Date, calendar: Calendar) -> [PlannedFreshnessReminder] {
        let dated: [(moment: Date, reminder: PlannedFreshnessReminder)] = bags.compactMap { bag in
            guard bag.isOpen, let roastDate = bag.roastDate,
                  let components = fireDate(roastDate: roastDate, days: days, calendar: calendar),
                  let moment = calendar.date(from: components), moment > now else {
                return nil
            }
            return (moment, PlannedFreshnessReminder(identifier: identifier(for: bag.localID), fireDate: components))
        }
        let sorted = dated.sorted { lhs, rhs in
            lhs.moment != rhs.moment ? lhs.moment < rhs.moment : lhs.reminder.identifier < rhs.reminder.identifier
        }
        return sorted.prefix(maximumPending).map(\.reminder)
    }
}

/// The text of every reminder, one generic line: no bag name, no maker, no offer.
enum FreshnessReminderText {
    static var body: String { L10n.freshnessReminderBody }
}

/// What the app needs of the system's notification centre; a fake in tests, so no test needs the permission dialog.
protocol FreshnessNotificationCenter: Sendable {
    /// Asks the system permission (the dialog shows only the first time); true when notifications may be shown.
    func requestAuthorization() async -> Bool
    /// Whether notifications may be shown now, without asking.
    func isAuthorized() async -> Bool
    func pendingIdentifiers() async -> [String]
    func deliveredIdentifiers() async -> [String]
    func add(_ reminder: PlannedFreshnessReminder, body: String) async throws
    func removePending(_ identifiers: [String])
    func removeDelivered(_ identifiers: [String])
}

/// Keeps the phone's pending reminders equal to the plan. Runs one pass at a time.
@MainActor
final class FreshnessReminderService {
    private let center: any FreshnessNotificationCenter
    private let setting: FreshnessReminderSetting
    private let now: () -> Date
    private let calendar: () -> Calendar
    private var lastPass: Task<Void, Never>?

    init(
        center: any FreshnessNotificationCenter,
        setting: FreshnessReminderSetting = .standard,
        now: @escaping () -> Date = { Date() },
        calendar: @escaping () -> Calendar = { Calendar.current }
    ) {
        self.center = center
        self.setting = setting
        self.now = now
        self.calendar = calendar
    }

    /// Makes the pending reminders match `bags`, the setting and `isPaid` (a subscriber or the trial). Off, not paid or
    /// without the permission: every reminder goes. Passes run in order; the last call's bags win.
    func reconcile(bags: [FreshnessBag], isPaid: Bool) async {
        let previous = lastPass
        let pass = Task { @MainActor in
            await previous?.value
            await self.apply(bags: bags, isPaid: isPaid)
        }
        lastPass = pass
        await pass.value
    }

    /// Removes every reminder of the app, pending and delivered (sign-out, account deletion, "Remove local data").
    func cancelAll() async {
        let previous = lastPass
        let pass = Task { @MainActor in
            await previous?.value
            await self.removeAll()
        }
        lastPass = pass
        await pass.value
    }

    /// Turning the switch on: the system permission is asked now, not before. Granted: on, and true. Refused: stays
    /// off, and false.
    func turnOn() async -> Bool {
        guard await center.requestAuthorization() else {
            setting.setOn(false)
            return false
        }
        setting.setOn(true)
        return true
    }

    /// Whether notifications may show now, without asking (Settings shows the refused line when not).
    func isAuthorized() async -> Bool {
        await center.isAuthorized()
    }

    func turnOff() async {
        setting.setOn(false)
        await cancelAll()
    }

    // MARK: - Private

    private func apply(bags: [FreshnessBag], isPaid: Bool) async {
        guard setting.isOn, isPaid, await center.isAuthorized() else {
            await removeAll()
            return
        }
        let plan = FreshnessReminderPlanner.plan(bags: bags, days: setting.days, now: now(), calendar: calendar())
        let wanted = Set(plan.map(\.identifier))
        let pending = await center.pendingIdentifiers().filter(FreshnessReminderPlanner.isReminderIdentifier)
        let gone = pending.filter { !wanted.contains($0) }
        if !gone.isEmpty {
            center.removePending(gone)
        }
        // A shown reminder of a bag that is finished, removed or lost its roast date leaves the notification list too.
        let open = Set(bags.filter { $0.isOpen && $0.roastDate != nil }.map { FreshnessReminderPlanner.identifier(for: $0.localID) })
        let shownGone = await center.deliveredIdentifiers().filter { FreshnessReminderPlanner.isReminderIdentifier($0) && !open.contains($0) }
        if !shownGone.isEmpty {
            center.removeDelivered(shownGone)
        }
        // Adding with the same identifier replaces the pending one, so a changed roast date or day choice moves it.
        for reminder in plan {
            try? await center.add(reminder, body: FreshnessReminderText.body)
        }
    }

    private func removeAll() async {
        let pending = await center.pendingIdentifiers().filter(FreshnessReminderPlanner.isReminderIdentifier)
        if !pending.isEmpty {
            center.removePending(pending)
        }
        let shown = await center.deliveredIdentifiers().filter(FreshnessReminderPlanner.isReminderIdentifier)
        if !shown.isEmpty {
            center.removeDelivered(shown)
        }
    }
}
