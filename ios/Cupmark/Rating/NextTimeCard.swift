import SwiftUI

/// What the "Next time" block of the result card shows (M12-T22, ADR 0083 points b, c and e).
///
/// After a rated brew is saved, a person in the trial or with a subscription sees the dial-in advisor's changes in plain
/// words; a free person sees one line that names the feature and opens the paywall (the rating is saved, so this is not
/// the middle of logging). The block never changes the saved brew and never blocks the next step: the card still closes
/// with a tap, Done or its timer, and no tap is added to the repeat-brew path.
enum NextTimeState: Equatable, Sendable {
    /// No block: nothing to advise, no phrase to show, or the entitlement is not known yet.
    case hidden
    /// The changes in words, in order (paid).
    case changes([String])
    /// The one line that opens the paywall (free).
    case locked

    /// `changes` are the advisor's change ids; `entitlement` is nil until it has been read.
    static func state(
        changes: [String],
        entitlement: Entitlement?,
        phrase: (String) -> String? = { DialInPhrases.phrase(for: $0) }
    ) -> NextTimeState {
        guard let entitlement else { return .hidden }
        let known = changes.filter { phrase($0) != nil }
        guard !known.isEmpty else { return .hidden }
        return entitlement.canAddOrEditPaidContent() ? .changes(known) : .locked
    }
}

/// The block itself, on the result card.
struct NextTimeView: View {
    let state: NextTimeState
    let openPaywall: () -> Void

    var body: some View {
        switch state {
        case .hidden:
            EmptyView()
        case .changes(let ids):
            VStack(alignment: .leading, spacing: 6) {
                // The card's heading: the app's rounded heading font, a heading for VoiceOver and an element of its
                // own, so the lines under it are not read as part of the heading.
                Text(L10n.dialInNextTimeTitle)
                    .themeTitle(.title3)
                    .accessibilityAddTraits(.isHeader)
                    .accessibilityIdentifier("rating-next-time-title")
                VStack(alignment: .leading, spacing: 6) {
                    ForEach(ids, id: \.self) { id in
                        if let phrase = DialInPhrases.phrase(for: id) {
                            Text(verbatim: phrase)
                                .foregroundStyle(Theme.textPrimary)
                        }
                    }
                    Text(L10n.dialInNextTimeNote)
                        .font(.footnote)
                        .secondaryText()
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .accessibilityElement(children: .combine)
                .accessibilityIdentifier("rating-next-time-body")
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("rating-next-time")
        case .locked:
            Button {
                openPaywall()
            } label: {
                Label {
                    Text(L10n.dialInNextTimeLocked)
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
            .accessibilityIdentifier("rating-next-time-locked")
        }
    }
}
