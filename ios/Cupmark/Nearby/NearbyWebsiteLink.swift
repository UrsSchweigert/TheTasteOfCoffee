import SwiftUI

/// A place's or a roaster's website as a link row (M14-T71): the host as its text, opening in Safari when tapped. Nothing
/// is loaded from the site by the app. The URL is checked to be https by `NearbyRules.httpsWebsite` before it gets here.
struct NearbyWebsiteLink: View {
    let url: URL
    let identifier: String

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
