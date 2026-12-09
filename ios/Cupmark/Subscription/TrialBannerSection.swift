import Observation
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

/// The trial banner at the top of the title screen's list (M4-T22, ADR 0039, M4-T44): the days left of
/// the first month from the server's entitlement (the dates it sent, the provider's answer, no
/// request of its own). It always offers two choices: "View plans" (opens the paywall; it opens the
/// plans, not a purchase) and "Hide" (collapses the banner to a small chip with the hourglass, at any
/// time, also in the last `TrialBannerState.choiceWindowDays` days; the chip expands it again). In the
/// last days "Stay free" is a third choice. After the trial the teaser slot and no number. Nothing when
/// subscribed. Nothing is sent when the banner is shown or chosen.
///
/// The collapsed state is kept per trial end date (`TrialChoice`) and forgotten at sign-out. The
/// collapse and the expansion animate shortly; with Reduce Motion nothing moves.
///
/// Identifiers: `trial-banner`, `trial-banner-chip`, `trial-banner-hide`, `trial-banner-stay-free`,
/// `trial-banner-view-plans`.
struct TrialBannerSection: View {
    @Environment(\.subscriptionStore) private var store
    @Environment(\.locale) private var locale
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.dynamicTypeSize) private var typeSize
    /// Owned by the title screen, which loads it: a modifier on this view never runs while the banner is
    /// empty, which is the state before the entitlement is read (found in M4-T44).
    let model: TrialBannerModel
    @State private var isShowingPaywall = false

    var body: some View {
        content
            .sheet(isPresented: $isShowingPaywall) {
                PaywallSheet(store: store)
            }
    }

    private var state: TrialBannerState {
        model.state(today: API.CalendarDate.utcDay(of: Date()))
    }

    @ViewBuilder
    private var content: some View {
        let current = state
        switch current {
        case .hidden:
            EmptyView()
        case .afterTrial:
            GiveToGetTeaserSlot()
        case .trial(let daysLeft), .trialEnding(let daysLeft):
            Section {
                Group {
                    switch current.form(collapsed: model.collapsed) {
                    case .chip:
                        chip(daysLeft: daysLeft)
                            .transition(transition)
                    case .banner:
                        banner(current, daysLeft: daysLeft)
                            .transition(transition)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(HomeColumn.contentPadding)
                .homeRowPlate()
                .marbleRow(horizontal: HomeColumn.inset)
            }
        }
    }

    /// The short movement of the collapse and the expansion; none with Reduce Motion.
    private var transition: AnyTransition {
        reduceMotion ? .identity : .scale(scale: 0.5, anchor: .topLeading).combined(with: .opacity)
    }

    private var animation: Animation? {
        reduceMotion ? nil : .easeInOut(duration: 0.25)
    }

    private func chip(daysLeft: Int) -> some View {
        // The whole row is the button's target: a plain button in a list row fills the row, and without a
        // content shape only the drawn capsule takes taps.
        Button {
            setCollapsed(false)
        } label: {
            HStack {
                ThemeGlyph(Theme.Art.iconHourglass)
                    .accessibilityHidden(true)
                    .padding(.horizontal, 12)
                    .frame(minHeight: 44)
                    .background(Capsule().fill(Theme.accent.opacity(0.2)))
                Spacer(minLength: 0)
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(Text(verbatim: L10n.trialBannerDays(daysLeft.formatted(.number.locale(locale)))))
        .accessibilityHint(Text(L10n.trialBannerChipHint))
        .accessibilityIdentifier("trial-banner-chip")
    }

    @ViewBuilder
    private func banner(_ current: TrialBannerState, daysLeft: Int) -> some View {
        let days = daysLeft.formatted(.number.locale(locale))
        VStack(alignment: .leading, spacing: 8) {
            if case .trialEnding = current {
                Text(L10n.trialBannerEndingTitle)
                    .font(.headline)
                    .foregroundStyle(Theme.textPrimary)
                    .accessibilityAddTraits(.isHeader)
                Text(verbatim: L10n.trialBannerEndingBody(days))
                    .font(.subheadline)
                    .secondaryText()
            } else {
                Label {
                    Text(verbatim: L10n.trialBannerDays(days))
                } icon: {
                    ThemeGlyph(Theme.Art.iconHourglass)
                        .accessibilityHidden(true)
                }
                .foregroundStyle(Theme.textPrimary)
            }
            layout {
                if case .trialEnding = current {
                    Button {
                        model.stayFree()
                    } label: {
                        Text(L10n.trialBannerStayFree)
                            .frame(maxWidth: .infinity)
                            .minimumTapTarget()
                    }
                    .buttonStyle(.bordered)
                    .accessibilityHint(Text(L10n.trialBannerStayFreeHint))
                    .accessibilityIdentifier("trial-banner-stay-free")
                }
                Button {
                    isShowingPaywall = true
                } label: {
                    Text(L10n.trialBannerViewPlans)
                        .frame(maxWidth: .infinity)
                        .minimumTapTarget()
                }
                .buttonStyle(.borderedProminent)
                .accessibilityHint(Text(L10n.trialBannerViewPlansHint))
                .accessibilityIdentifier("trial-banner-view-plans")
                Button {
                    setCollapsed(true)
                } label: {
                    Text(L10n.trialBannerHide)
                        .frame(maxWidth: .infinity)
                        .minimumTapTarget()
                }
                .buttonStyle(.bordered)
                .accessibilityHint(Text(L10n.trialBannerHideHint))
                .accessibilityIdentifier("trial-banner-hide")
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("trial-banner")
    }

    /// Side by side; stacked at the accessibility text sizes, so a button's label never truncates.
    private var layout: AnyLayout {
        typeSize.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading, spacing: 8)) : AnyLayout(HStackLayout(spacing: 8))
    }

    private func setCollapsed(_ value: Bool) {
        withAnimation(animation) {
            model.setCollapsed(value)
        }
    }
}

/// What the trial banner knows (M4-T44): the entitlement the provider answered and the two remembered
/// choices (`TrialChoice`). Owned by the title screen, which calls `reload` when it appears and when the
/// cached entitlement changes.
@MainActor
@Observable
final class TrialBannerModel {
    private(set) var entitlement: Entitlement = .free
    private(set) var stayedFree = false
    private(set) var collapsed = false
    private let choice: TrialChoice

    init(choice: TrialChoice = TrialChoice()) {
        self.choice = choice
    }

    /// The banner on `today`; nothing when the day is unknown.
    func state(today: API.CalendarDate?) -> TrialBannerState {
        guard let today else {
            return .hidden
        }
        return TrialBannerState(entitlement: entitlement, today: today, stayedFree: stayedFree)
    }

    func reload(from provider: (any EntitlementProvider)?) async {
        if let provider {
            entitlement = await provider.current()
        } else {
            entitlement = .free
        }
        stayedFree = choice.hasStayedFree(for: entitlement.trialEndsOn)
        collapsed = choice.isCollapsed(for: entitlement.trialEndsOn)
    }

    /// Collapses the banner to the chip or expands it; remembered against the trial's end date.
    func setCollapsed(_ value: Bool) {
        guard let endsOn = entitlement.trialEndsOn else {
            return
        }
        if value {
            choice.collapse(endsOn: endsOn)
        } else {
            choice.expand()
        }
        collapsed = value
    }

    func stayFree() {
        guard let endsOn = entitlement.trialEndsOn else {
            return
        }
        choice.stayFree(endsOn: endsOn)
        stayedFree = true
    }
}
