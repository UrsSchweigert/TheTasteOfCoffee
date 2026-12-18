import SwiftUI

/// A place's or a roaster's website as a link row (M14-T71): the host as its text, opening in Safari when tapped. Nothing
/// is loaded from the site by the app. The URL is checked to be https by `NearbyRules.httpsWebsite` before it gets here.
struct NearbyWebsiteLink: View {
    let url: URL
    let identifier: String
    /// The row's source tile is to the left of the texts: the link starts where the text column starts.
    var alignsWithText = true
    @ScaledMetric(relativeTo: .footnote) private var tileSide = CatalogueRowSource.tileSide
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    /// The space between a row's tile and its texts (`CataloguePickRecordRow` and the Apple Maps row use it).
    static let tileGap: CGFloat = 8

    /// The leading space: the tile's width (as `ThemeIcon` scales it, at most 1.6 times) and the gap. None at the
    /// accessibility sizes, where the link may use the full width.
    private var leadingInset: CGFloat {
        guard alignsWithText, !dynamicTypeSize.isAccessibilitySize else {
            return 0
        }
        return min(tileSide, CatalogueRowSource.tileSide * 1.6) + Self.tileGap
    }

    var body: some View {
        let host = NearbyRules.websiteHost(url) ?? url.absoluteString
        Link(destination: url) {
            Label {
                Text(verbatim: host)
            } icon: {
                Image(systemName: "globe")
                    .accessibilityHidden(true)
            }
            .font(.footnote)
            .accentText()
            .multilineTextAlignment(.leading)
            .frame(maxWidth: .infinity, alignment: .leading)
            .minimumTapTarget()
        }
        .buttonStyle(.borderless)
        .accessibilityLabel(Text(L10n.nearbyWebsiteLabel))
        .accessibilityValue(Text(verbatim: host))
        .accessibilityHint(Text(L10n.nearbyWebsiteHint))
        .accessibilityIdentifier(identifier)
        .padding(.leading, leadingInset)
    }
}

/// The "Apple Maps" attribution of an Apple place, at the trailing edge of its row (M14-T72): where a CoffeeDB row has its
/// "Data by coffeeDB" credit. A tap opens the place in Apple Maps.
struct NearbyAppleCredit: View {
    let action: @MainActor () -> Void
    let identifier: String

    var body: some View {
        Button {
            action()
        } label: {
            Text(verbatim: L10n.nearMeSourceApple())
                .font(.footnote)
                .accentText()
                .lineLimit(1)
                .fixedSize()
                .padding(.horizontal, 4)
                .minimumTapTarget()
        }
        .buttonStyle(.borderless)
        .accessibilityLabel(Text(verbatim: L10n.nearMeSourceApple()))
        .accessibilityHint(Text(L10n.nearMeAppleCreditHint))
        .accessibilityIdentifier(identifier)
    }
}
