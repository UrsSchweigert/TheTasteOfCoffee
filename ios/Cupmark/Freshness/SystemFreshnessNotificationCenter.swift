import Foundation
import UserNotifications

/// The system's notification centre for the freshness reminders (M12-T26). Local notifications only: nothing is sent to
/// a server and the app registers for no remote notifications.
struct SystemFreshnessNotificationCenter: FreshnessNotificationCenter {
    private var center: UNUserNotificationCenter { UNUserNotificationCenter.current() }

    func requestAuthorization() async -> Bool {
        (try? await center.requestAuthorization(options: [.alert, .sound])) ?? false
    }

    func isAuthorized() async -> Bool {
        switch await center.notificationSettings().authorizationStatus {
        case .authorized, .provisional, .ephemeral:
            return true
        case .denied, .notDetermined:
            return false
        @unknown default:
            return false
        }
    }

    func pendingIdentifiers() async -> [String] {
        await center.pendingNotificationRequests().map(\.identifier)
    }

    func deliveredIdentifiers() async -> [String] {
        await center.deliveredNotifications().map(\.request.identifier)
    }

    func add(_ reminder: PlannedFreshnessReminder, body: String) async throws {
        let content = UNMutableNotificationContent()
        content.body = body
        content.sound = .default
        let trigger = UNCalendarNotificationTrigger(dateMatching: reminder.fireDate, repeats: false)
        try await center.add(UNNotificationRequest(identifier: reminder.identifier, content: content, trigger: trigger))
    }

    func removePending(_ identifiers: [String]) {
        center.removePendingNotificationRequests(withIdentifiers: identifiers)
    }

    func removeDelivered(_ identifiers: [String]) {
        center.removeDeliveredNotifications(withIdentifiers: identifiers)
    }
}

extension FreshnessReminderService {
    /// The app's one service, with the system centre and the device setting.
    static let live = FreshnessReminderService(center: SystemFreshnessNotificationCenter())

    /// Removes every reminder and forgets the setting: sign-out and account deletion, so the next account starts with the
    /// reminders off and no reminder of an earlier account's bag stays. Callable from any context.
    nonisolated static func forgetAll(setting: FreshnessReminderSetting = .standard) {
        setting.forget()
        Task { @MainActor in
            await FreshnessReminderService.live.cancelAll()
        }
    }

    /// Removes every reminder and has the upkeep plan the signed-in account's again ("Remove local data"). Callable
    /// from any context.
    nonisolated static func cancelAndReplan() {
        Task { @MainActor in
            await FreshnessReminderService.live.cancelAll()
            NotificationCenter.default.post(name: FreshnessReminderSetting.didChangeNotification, object: nil)
        }
    }
}
