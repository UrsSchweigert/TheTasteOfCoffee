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
/// plans, not a purchase) and "Hide" (the banner vanishes at once, no chip stays; M4-T57). Before the
/// last `TrialBannerState.choiceWindowDays` days Hide is remembered for the trial; in them it only hides
/// the banner until the next launch. In the last days "Stay free" is a third choice. The plans stay in
/// Settings > Subscription. After the trial the teaser slot and no number. Nothing when
/// subscribed. Nothing is sent when the banner is shown or chosen.
///
/// The hidden state is kept per trial end date (`TrialChoice`) and forgotten at sign-out. The fade
/// is short; with Reduce Motion nothing moves.
///
/// Identifiers: `trial-banner`, `trial-banner-hide`, `trial-banner-stay-free`,
/// `trial-banner-view-plans`.
struct TrialBannerSection: View {
    @Environment(\.subscriptionStore) private var store
    @Environment(\.locale) private var locale
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.sharingMode) private var sharingMode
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
                banner(current, daysLeft: daysLeft)
                    .transition(transition)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(HomeColumn.contentPadding)
                    .homeRowPlate()
                    .homeColumnMarker("trial-banner-card")
                    .homeRow(above: .block)
            }
        }
    }

    /// The short fade when the banner vanishes; none with Reduce Motion.
    private var transition: AnyTransition {
        reduceMotion ? .identity : .opacity
    }

    private var animation: Animation? {
        reduceMotion ? nil : .easeInOut(duration: 0.25)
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
                    ThemeGlyph(Theme.Icon.hourglass)
                        .accessibilityHidden(true)
                }
                .foregroundStyle(Theme.textPrimary)
            }
            // The personal features first, the community ones after (M12-T19).
            Text(verbatim: L10n.trialBannerIncluded(PaywallFeatureList.sentence(locale: locale, localOnly: sharingMode.isLocalOnly)))
                .font(.footnote)
                .secondaryText()
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityIdentifier("trial-banner-features")
            // Side by side only while every label fits on one line, else one under the other, so none is cut.
            if typeSize.isAccessibilitySize {
                VStack(alignment: .leading, spacing: 8) {
                    buttons(current)
                }
            } else {
                ViewThatFits(in: .horizontal) {
                    HStack(spacing: 8) {
                        buttons(current, oneLine: true)
                    }
                    VStack(spacing: 8) {
                        buttons(current)
                    }
                }
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("trial-banner")
    }

    @ViewBuilder
    private func buttons(_ current: TrialBannerState, oneLine: Bool = false) -> some View {
        if case .trialEnding = current {
            Button {
                model.stayFree()
            } label: {
                buttonLabel(L10n.trialBannerStayFree, oneLine: oneLine)
            }
            .buttonStyle(.bordered)
            .accessibilityHint(Text(L10n.trialBannerStayFreeHint))
            .accessibilityIdentifier("trial-banner-stay-free")
        }
        Button {
            isShowingPaywall = true
        } label: {
            buttonLabel(L10n.trialBannerViewPlans, oneLine: oneLine)
        }
        .buttonStyle(.prominent)
        .accessibilityHint(Text(L10n.trialBannerViewPlansHint))
        .accessibilityIdentifier("trial-banner-view-plans")
        Button {
            hide()
        } label: {
            buttonLabel(L10n.trialBannerHide, oneLine: oneLine)
        }
        .buttonStyle(.bordered)
        .accessibilityHint(Text(L10n.trialBannerHideHint))
        .accessibilityIdentifier("trial-banner-hide")
    }

    private func buttonLabel(_ title: LocalizedStringKey, oneLine: Bool) -> some View {
        Text(title)
            .fixedSize(horizontal: oneLine, vertical: false)
            .frame(maxWidth: .infinity)
            .minimumTapTarget()
    }

    private func hide() {
        withAnimation(animation) {
            model.hide(today: API.CalendarDate.utcDay(of: Date()))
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
    /// Hidden for good (before the last days), read from `TrialChoice`.
    private(set) var hidden = false
    /// Hidden in the last days: only until the next launch, so it lives in memory, not in the defaults.
    /// Kept per trial end date in `TrialChoice` (static, so a title screen built again in the same launch
    /// does not bring the banner back, and sign-out clears it). This is the model's observed copy, so the
    /// view redraws when it changes.
    private(set) var hiddenForLaunchAt: API.CalendarDate? = TrialChoice.hiddenThisLaunchEndsOn

    /// For tests: a new launch.
    static func startNewLaunch() {
        TrialChoice.hideForThisLaunch(endsOn: nil)
    }
    private let choice: TrialChoice

    init(choice: TrialChoice = TrialChoice()) {
        self.choice = choice
    }

    /// The banner on `today`; nothing when the day is unknown.
    func state(today: API.CalendarDate?) -> TrialBannerState {
        guard let today else {
            return .hidden
        }
        let state = TrialBannerState(entitlement: entitlement, today: today, stayedFree: stayedFree)
        switch state {
        case .trial where hidden:
            return .hidden
        case .trialEnding where hiddenForLaunchAt != nil && hiddenForLaunchAt == entitlement.trialEndsOn:
            return .hidden
        default:
            return state
        }
    }

    func reload(from provider: (any EntitlementProvider)?) async {
        if let provider {
            entitlement = await provider.current()
        } else {
            entitlement = .free
        }
        stayedFree = choice.hasStayedFree(for: entitlement.trialEndsOn)
        hidden = choice.isHidden(for: entitlement.trialEndsOn)
        hiddenForLaunchAt = TrialChoice.hiddenThisLaunchEndsOn
    }

    /// "Hide" on `today`: remembered against the trial's end date before the last days; in them the
    /// banner is hidden until the next launch only.
    func hide(today: API.CalendarDate?) {
        guard let endsOn = entitlement.trialEndsOn, let today else {
            return
        }
        if TrialBannerState(entitlement: entitlement, today: today, stayedFree: stayedFree).isHideableForGood {
            choice.hide(endsOn: endsOn)
            hidden = true
        } else {
            TrialChoice.hideForThisLaunch(endsOn: endsOn)
            hiddenForLaunchAt = endsOn
        }
    }

    func stayFree() {
        guard let endsOn = entitlement.trialEndsOn else {
            return
        }
        choice.stayFree(endsOn: endsOn)
        stayedFree = true
    }
}
