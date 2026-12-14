import SwiftUI
import UIKit

/// The freshness reminders in Settings (M12-T26, ADR 0083 point h, paid). A subscriber or a person in the trial gets the
/// switch (off by default) and, while it is on, the closed choice of days after the roast date; turning it on asks the
/// system permission then, never before. A free person sees the title and one locked line that opens the plans, read
/// the way "Your coffee year" reads it: the entitlement is read again before the plans show.
struct FreshnessReminderRows: View {
    let service: FreshnessReminderService
    let setting: FreshnessReminderSetting
    @Environment(\.entitlementProvider) private var entitlementProvider
    @Environment(\.subscriptionStore) private var subscriptionStore
    @Environment(\.openURL) private var openURL
    @Environment(\.scenePhase) private var scenePhase
    /// Nil until read, which counts as free (never as paid).
    @State private var entitlement: Entitlement?
    @State private var isOn = false
    @State private var days = FreshnessReminderDays.standard
    @State private var isAsking = false
    /// The system permission was refused (now or earlier), so the reminders cannot show.
    @State private var isRefused = false
    @State private var isShowingPaywall = false

    init(service: FreshnessReminderService = .live, setting: FreshnessReminderSetting = .standard) {
        self.service = service
        self.setting = setting
        _isOn = State(initialValue: setting.isOn)
        _days = State(initialValue: setting.days)
    }

    // In a List a modifier on a group of rows is copied to every row, so the reads sit on the first row of each state and
    // the plans' sheet on the locked line alone.
    var body: some View {
        if entitlement?.canAddOrEditPaidContent() == true {
            paidRows
        } else {
            lockedRows
        }
    }

    /// Reads the entitlement and the setting when the row appears, again when the plans close (so a purchase from the
    /// locked line shows the switch at once) and whenever the cached entitlement changes.
    private func readsEntitlement<Row: View>(_ row: Row) -> some View {
        row
            .task(id: isShowingPaywall) {
                guard !isShowingPaywall else { return }
                await reload()
            }
            .onReceive(NotificationCenter.default.publisher(for: ServerEntitlementProvider.didChangeNotification).receive(on: DispatchQueue.main)) { _ in
                Task { await reload() }
            }
            // Back from the iPhone Settings: the permission may have been given or taken there.
            .onChange(of: scenePhase) { _, phase in
                if phase == .active {
                    Task { await reload() }
                }
            }
    }

    // MARK: - Rows

    private var toggle: some View {
        Toggle(isOn: Binding(get: { isOn }, set: { value in switchChanged(to: value) })) {
            Label {
                VStack(alignment: .leading, spacing: 2) {
                    Text(L10n.settingsFreshnessToggle)
                    Text(L10n.settingsFreshnessSummary)
                        .font(.footnote)
                        .secondaryText()
                }
            } icon: {
                ThemeIcon(.system("bell"), family: .row)
            }
        }
        .tint(Theme.accent)
        .disabled(isAsking)
        .minimumTapTarget()
        .accessibilityHint(Text(L10n.settingsFreshnessHint))
        .accessibilityIdentifier("settings-freshness-toggle")
    }

    @ViewBuilder
    private var paidRows: some View {
        readsEntitlement(toggle)
        if isOn {
            MenuPickerRow(
                title: L10n.settingsFreshnessDays,
                valueText: Text(verbatim: days.label),
                identifier: "settings-freshness-days",
                selection: Binding(get: { days }, set: { value in
                    days = value
                    setting.setDays(value)
                })
            ) {
                ForEach(FreshnessReminderDays.allCases) { choice in
                    Text(verbatim: choice.label)
                        .tag(choice)
                }
            }
        }
        if isRefused {
            Label {
                Text(L10n.settingsFreshnessRefused)
            } icon: {
                ThemeGlyph(Theme.Icon.warning)
                    .accessibilityHidden(true)
            }
            .foregroundStyle(Theme.errorText)
            .accessibilityElement(children: .combine)
            .accessibilityIdentifier("settings-freshness-refused")
            Button {
                openNotificationSettings()
            } label: {
                Text(L10n.settingsFreshnessOpenSettings)
                    .foregroundStyle(Theme.accent)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .minimumTapTarget()
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("settings-freshness-open-settings")
        }
    }

    @ViewBuilder
    private var lockedRows: some View {
        readsEntitlement(
            Label {
                Text(L10n.settingsFreshnessToggle)
            } icon: {
                ThemeIcon(.system("bell"), family: .row)
            }
            .foregroundStyle(Theme.textPrimary)
            .minimumTapTarget()
            .accessibilityElement(children: .combine)
            .accessibilityAddTraits(.isHeader)
            .accessibilityIdentifier("settings-freshness-title")
        )
        Button {
            openLocked()
        } label: {
            Label {
                Text(L10n.settingsFreshnessLocked)
                    .multilineTextAlignment(.leading)
            } icon: {
                ThemeGlyph(Theme.Icon.lock)
                    .accessibilityHidden(true)
            }
            .font(.footnote)
            .foregroundStyle(Theme.accent)
            .frame(maxWidth: .infinity, alignment: .leading)
            .minimumTapTarget()
        }
        .buttonStyle(.plain)
        .accessibilityHint(Text(L10n.upgradeEntryHint))
        .accessibilityIdentifier("settings-freshness-locked")
        .sheet(isPresented: $isShowingPaywall) {
            PaywallSheet(store: subscriptionStore)
        }
    }

    // MARK: - Actions

    private func reload() async {
        entitlement = await entitlementProvider?.current() ?? .free
        isOn = setting.isOn
        days = setting.days
        isRefused = FreshnessRefusedLine.isShown(wasShown: isRefused, isOn: isOn, isAuthorized: await service.isAuthorized())
    }

    private func switchChanged(to value: Bool) {
        guard !isAsking else { return }
        if value {
            isAsking = true
            Task {
                let granted = await service.turnOn()
                isOn = granted
                isRefused = !granted
                isAsking = false
            }
        } else {
            isOn = false
            isRefused = false
            Task { await service.turnOff() }
        }
    }

    /// The locked line: the entitlement is read again first, so a subscriber who taps before it was known is not shown
    /// the plans; the line then turns into the switch.
    private func openLocked() {
        Task {
            let current = await entitlementProvider?.current() ?? .free
            entitlement = current
            if !current.canAddOrEditPaidContent() {
                isShowingPaywall = true
            }
        }
    }

    private func openNotificationSettings() {
        guard let url = URL(string: UIApplication.openNotificationSettingsURLString) else {
            return
        }
        openURL(url)
    }
}

/// Whether Settings shows the "notifications are off" line (M12-T26): gone as soon as the permission is given (also in
/// the iPhone Settings), shown while the switch is on without it, and otherwise as it was (a refusal just now).
enum FreshnessRefusedLine {
    static func isShown(wasShown: Bool, isOn: Bool, isAuthorized: Bool) -> Bool {
        if isAuthorized {
            return false
        }
        return isOn || wasShown
    }
}
