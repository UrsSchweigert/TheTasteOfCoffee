import SwiftUI

/// "Deals and Roaster of the month" in Settings (ADR 0123), labelled "Werbung". Only a person with paid access can turn
/// it off; for a free person it stands on and disabled, with a line that opens the plans. Identifiers: `settings-deals`,
/// `settings-deals-plans`.
struct DealsSettingsRows: View {
    let subscriptions: (any SubscriptionStore)?
    @State private var isOff = DealsShelfSetting.isTurnedOff()
    @Environment(\.entitlementProvider) private var entitlementProvider
    @State private var isPaid = false
    @State private var isShowingPaywall = false

    var body: some View {
        Toggle(isOn: Binding(
            get: { !(isOff && isPaid) },
            set: { value in
                DealsShelfSetting.set(shown: value)
                isOff = !value
            }
        )) {
            Label {
                VStack(alignment: .leading, spacing: 4) {
                    WerbungLabel()
                    Text(L10n.settingsDealsSwitch)
                        .fixedSize(horizontal: false, vertical: true)
                }
            } icon: {
                ThemeIcon(.system("tag"), family: .row)
            }
        }
        .tint(Theme.accent)
        .minimumTapTarget()
        .disabled(!isPaid)
        .accessibilityIdentifier("settings-deals")
        .task { await readEntitlement() }
        .onReceive(NotificationCenter.default.publisher(for: ServerEntitlementProvider.didChangeNotification).receive(on: DispatchQueue.main)) { _ in
            Task { await readEntitlement() }
        }
        if !isPaid {
            Button {
                isShowingPaywall = true
            } label: {
                Label {
                    Text(L10n.settingsDealsSubscription)
                        .multilineTextAlignment(.leading)
                        .fixedSize(horizontal: false, vertical: true)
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
            .accessibilityHint(Text(L10n.settingsSubscriptionPlansHint))
            .accessibilityIdentifier("settings-deals-plans")
            .sheet(isPresented: $isShowingPaywall) {
                PaywallSheet(store: subscriptions)
            }
        }
    }

    private func readEntitlement() async {
        isPaid = await entitlementProvider?.current().canAddOrEditPaidContent() == true
    }
}
