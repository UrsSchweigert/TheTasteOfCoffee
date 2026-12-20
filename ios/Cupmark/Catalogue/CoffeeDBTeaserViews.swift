import SwiftUI

/// A locked teaser as one line that opens the paywall: the globe's line and the line under the Apple results of "More
/// Artisans" (ADR 0093 point 6). Made of the app's own text only. VoiceOver reads it as one button; the tap target is at
/// least 44 pt; the text follows Dynamic Type.
///
/// It is shown on the title screen and its pushed pages only, never in onboarding or the add flow (docs/08: no paid door in
/// the logging flow). Identifiers: `teaser-roasters`, `teaser-artisans`.
struct CoffeeDBTeaserLine: View {
    let teaser: CoffeeDBTeaserModel
    @Environment(\.subscriptionStore) private var store
    @State private var isShowingPaywall = false

    var body: some View {
        Button {
            isShowingPaywall = true
        } label: {
            Label {
                Text(verbatim: teaser.line)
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
        .accessibilityLabel(Text(verbatim: teaser.line))
        .accessibilityHint(Text(L10n.upgradeEntryHint))
        .accessibilityIdentifier(teaser.identifier)
        .sheet(isPresented: $isShowingPaywall) {
            PaywallSheet(store: store, teaser: teaser.line)
        }
    }
}

/// The card that stands in place of "Highlight of the day" for a free or expired person after a 403 (ADR 0093 point 6):
/// the stock bag art and one line, opening the paywall. No coffee, roaster or picture of CoffeeDB is in it. Identifier:
/// `teaser-highlight`.
struct CoffeeDBHighlightTeaserCard: View {
    let teaser = CoffeeDBTeaserModel(kind: .highlight)
    @Environment(\.subscriptionStore) private var store
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @State private var isShowingPaywall = false

    var body: some View {
        Button {
            isShowingPaywall = true
        } label: {
            HStack(alignment: .center, spacing: 12) {
                Image(decorative: Theme.Art.bagKraft)
                    .resizable()
                    .scaledToFit()
                    .frame(height: dynamicTypeSize.isAccessibilitySize ? 56 : 72)
                Text(verbatim: teaser.line)
                    .font(.subheadline)
                    .foregroundStyle(Theme.textPrimary)
                    .multilineTextAlignment(.leading)
                    .frame(maxWidth: .infinity, alignment: .leading)
                ThemeGlyph(Theme.Icon.lock)
                    .accessibilityHidden(true)
            }
            .padding(HomeColumn.contentPadding)
            .frame(maxWidth: .infinity, alignment: .leading)
            .homeRowPlate()
            .homeColumnMarker(teaser.identifier)
            .contentShape(Rectangle())
            .minimumTapTarget()
        }
        .buttonStyle(.plain)
        .accessibilityLabel(Text(verbatim: teaser.line))
        .accessibilityHint(Text(L10n.upgradeEntryHint))
        .accessibilityIdentifier(teaser.identifier)
        .sheet(isPresented: $isShowingPaywall) {
            PaywallSheet(store: store, teaser: teaser.line)
        }
    }
}
