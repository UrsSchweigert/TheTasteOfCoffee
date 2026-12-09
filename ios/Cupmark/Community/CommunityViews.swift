import SwiftUI

// The community numbers of a bean where no own rating stands beside them (M4-T24, ADR 0046 point 3): the top of the
// bag screen, "My brews of this coffee" before the first rated brew, and the confirm screen. Every number is the
// server's (`CommunityState`); nothing is computed, stored or queued here.

/// "This coffee, all raters: 3.6 (raters: 12)", the bean's overall and the server's number of raters, one element for
/// VoiceOver ("Community average 3.6 of 5, from 12 raters"), with "Not verified" for a bean a user added. Nothing
/// while the state has no overall.
struct CommunityOverallLine: View {
    let state: CommunityState
    var identifier = "community-overall"
    @Environment(\.locale) private var locale

    var body: some View {
        if let overall = state.overall {
            VStack(alignment: .leading, spacing: 2) {
                Text(verbatim: CommunityText.line(overall, locale: locale))
                    .font(.footnote)
                    .monospacedDigit()
                    .foregroundStyle(Theme.textPrimary)
                    .fixedSize(horizontal: false, vertical: true)
                if state.isUnverified {
                    CommunityUnverifiedLabel()
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(Text(verbatim: CommunityText.spoken(overall, unverified: state.isUnverified, locale: locale)))
            .accessibilityIdentifier(identifier)
        }
    }
}

/// "Not verified": the bean was added by a user and the operator has not checked it yet (ADR 0046 point 3b).
struct CommunityUnverifiedLabel: View {
    var body: some View {
        Label {
            Text(L10n.communityNotVerified)
        } icon: {
            Image(systemName: "questionmark.circle")
                .accessibilityHidden(true)
        }
        .font(.footnote)
        .secondaryText()
        .accessibilityIdentifier("community-not-verified")
    }
}

/// The texts of a community value that are not a row of their own.
enum CommunityText {
    /// "This coffee, all raters: 3.6 (raters: 12)".
    static func line(_ value: CommunityValue, locale: Locale) -> String {
        L10n.coffeeAveragesCommunity(
            mean: value.mean.formatted(StatisticsRules.meanStyle().locale(locale)),
            raters: value.raters.formatted(.number.locale(locale))
        )
    }

    /// "Community average 3.6 of 5, from 12 raters", with ", not verified" for a bean a user added.
    static func spoken(_ value: CommunityValue, unverified: Bool, locale: Locale, bundle: Bundle = .main) -> String {
        let text = CommunitySpoken.text(value, locale: locale, bundle: bundle)
        guard unverified else {
            return text
        }
        return L10n.communityNotVerifiedSpoken(text, bundle: bundle)
    }
}

/// The community section of the confirm screen (M4-T24): the bean's overall and its raters for a user who may read
/// them (or the give-to-get overall of a bean the user rated), "not enough ratings yet" under the minimum of raters and for a
/// coffee the catalogue does not have yet, and the give-to-get teaser as plain text for anyone else: adding a bag is
/// logging, where no purchase prompt appears (docs/08). Nothing while hidden (offline, a failed read).
struct CommunityConfirmSection: View {
    let state: CommunityState

    var body: some View {
        if state != .hidden {
            Section {
                VStack(alignment: .leading, spacing: 6) {
                    Text(L10n.communityHeading)
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(Theme.textPrimary)
                        .accessibilityAddTraits(.isHeader)
                    content
                }
                .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
            }
            .surfaceRow()
        }
    }

    @ViewBuilder
    private var content: some View {
        switch state {
        case .numbers:
            CommunityOverallLine(state: state, identifier: "confirm-community-overall")
        case .notEnoughRatings:
            Text(L10n.coffeeAveragesCommunityNotEnough)
                .font(.footnote)
                .secondaryText()
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityIdentifier("confirm-community-not-enough")
        case .fewRatings(let n):
            Text(verbatim: L10n.communityProgress(seen: String(n), needed: String(CommunityState.minimumRaters)))
                .font(.footnote)
                .secondaryText()
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityIdentifier("confirm-community-not-enough")
        case .locked:
            UpgradeEntry(text: L10n.coffeeAveragesCommunityUpgrade, access: .notInLoggingFlow, identifier: "confirm-community-teaser")
        case .hidden:
            EmptyView()
        }
    }
}

/// One criterion of the bean's community numbers where the user has no own value yet (M4-T24, "My brews of this
/// coffee" before the first rated brew): the label, the mean, and the track with the community's ring at the mean.
/// One element for VoiceOver, "Aroma, Community average 3.6 of 5, from 12 raters".
struct CommunityAverageRowView: View {
    let criterion: Vocabulary.Criterion
    let label: String
    let value: CommunityValue
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @Environment(\.locale) private var locale

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            let layout = dynamicTypeSize.isAccessibilitySize
                ? AnyLayout(VStackLayout(alignment: .leading, spacing: 4))
                : AnyLayout(HStackLayout(spacing: 8))
            layout {
                Text(verbatim: label)
                if !dynamicTypeSize.isAccessibilitySize {
                    Spacer(minLength: 0)
                }
                Text(verbatim: value.mean.formatted(StatisticsRules.meanStyle().locale(locale)))
                    .monospacedDigit()
                    .foregroundStyle(Theme.textPrimary)
            }
            AverageBar(fraction: nil, community: value.mean)
        }
        .frame(minHeight: 44, alignment: .leading)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(verbatim: label))
        .accessibilityValue(Text(verbatim: CommunitySpoken.text(value, locale: locale)))
        .accessibilityIdentifier("community-average-row")
    }
}
