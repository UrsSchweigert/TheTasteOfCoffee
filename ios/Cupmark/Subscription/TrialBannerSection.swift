import Combine
import SwiftUI

/// The place of the give-to-get teaser for a user whose trial is over (M4-T23, ADR 0046: "rate
/// this coffee to see what the community thinks", with a way to the paywall). M4-T22 only keeps the
/// place and the rule that after the trial no number is shown; M4-T23 fills it.
struct GiveToGetTeaserSlot: View {
    var body: some View {
        // TODO(M4-T23): the give-to-get teaser.
        EmptyView()
    }
}

/// The trial banner at the top of the title screen's list (M4-T22, ADR 0039): the days left of
/// the first month from the server's entitlement (the dates it sent, the provider's answer, no
/// request of its own); in the last `TrialBannerState.choiceWindowDays` days the choice between
/// "Stay free" and "Subscribe"; after the trial the teaser slot and no number. Nothing when
/// subscribed. "Subscribe" opens the paywall; nothing is sent when the banner is shown or chosen.
///
/// Identifiers: `trial-banner`, `trial-banner-stay-free`, `trial-banner-subscribe`.
struct TrialBannerSection: View {
    @Environment(\.entitlementProvider) private var provider
    @Environment(\.subscriptionStore) private var store
    @Environment(\.locale) private var locale
    @State private var entitlement: Entitlement = .free
    @State private var stayedFree = false
    @State private var isShowingPaywall = false

    private let choice = TrialChoice()

    var body: some View {
        content
            .sheet(isPresented: $isShowingPaywall) {
                PaywallSheet(store: store)
            }
            .task {
                await reload()
            }
            .onReceive(NotificationCenter.default.publisher(for: ServerEntitlementProvider.didChangeNotification).receive(on: DispatchQueue.main)) { _ in
                Task {
                    await reload()
                }
            }
    }

    private var state: TrialBannerState {
        guard let today = API.CalendarDate.utcDay(of: Date()) else {
            return .hidden
        }
        return TrialBannerState(entitlement: entitlement, today: today, stayedFree: stayedFree)
    }

    @ViewBuilder
    private var content: some View {
        switch state {
        case .hidden:
            EmptyView()
        case .afterTrial:
            GiveToGetTeaserSlot()
        case .trial(let daysLeft):
            Section {
                Label {
                    Text(verbatim: L10n.trialBannerDays(daysLeft.formatted(.number.locale(locale))))
                } icon: {
                    ThemeGlyph(Theme.Art.iconHourglass)
                        .accessibilityHidden(true)
                }
                .foregroundStyle(Theme.textPrimary)
                .frame(maxWidth: .infinity, alignment: .leading)
                .minimumTapTarget()
                .accessibilityElement(children: .combine)
                .accessibilityIdentifier("trial-banner")
            }
            .cardRow()
        case .trialEnding(let daysLeft):
            Section {
                VStack(alignment: .leading, spacing: 8) {
                    Text(L10n.trialBannerEndingTitle)
                        .font(.headline)
                        .foregroundStyle(Theme.textPrimary)
                        .accessibilityAddTraits(.isHeader)
                    Text(verbatim: L10n.trialBannerEndingBody(daysLeft.formatted(.number.locale(locale))))
                        .font(.subheadline)
                        .secondaryText()
                    HStack(spacing: 12) {
                        Button {
                            stayFree()
                        } label: {
                            Text(L10n.trialBannerStayFree)
                                .frame(maxWidth: .infinity)
                                .minimumTapTarget()
                        }
                        .buttonStyle(.bordered)
                        .accessibilityHint(Text(L10n.trialBannerStayFreeHint))
                        .accessibilityIdentifier("trial-banner-stay-free")
                        Button {
                            isShowingPaywall = true
                        } label: {
                            Text(L10n.trialBannerSubscribe)
                                .frame(maxWidth: .infinity)
                                .minimumTapTarget()
                        }
                        .buttonStyle(.borderedProminent)
                        .accessibilityIdentifier("trial-banner-subscribe")
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .accessibilityIdentifier("trial-banner")
            }
            .cardRow()
        }
    }

    private func reload() async {
        if let provider {
            entitlement = await provider.current()
        } else {
            entitlement = .free
        }
        stayedFree = choice.hasStayedFree(for: entitlement.trialEndsOn)
    }

    private func stayFree() {
        guard let endsOn = entitlement.trialEndsOn else {
            return
        }
        choice.stayFree(endsOn: endsOn)
        stayedFree = true
    }
}
