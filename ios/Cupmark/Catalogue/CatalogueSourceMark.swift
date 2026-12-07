import SwiftUI

/// The mark of a roaster that comes from CoffeeDB (M7-T107, owner 2026-12-07), shown the way the amber bean marks a local
/// place on the nearby strip (`NearbyTile`): a small glyph in cream on an opaque espresso badge, left of the text.
///
/// It is a neutral SF Symbol (`cylinder.split.1x2`, a data store), not CoffeeDB's own logo: whether and how that logo may
/// be used is still open (ADR 0072, issue #37), and no third-party logo file is bundled. It is decoration: hidden from
/// VoiceOver, so a row's label stays what it was and the credit link says where the data comes from.
struct CatalogueSourceMark: View {
    @ScaledMetric(relativeTo: .footnote) private var side: CGFloat = 20

    var body: some View {
        Image(systemName: "cylinder.split.1x2")
            .resizable()
            .scaledToFit()
            .foregroundStyle(Theme.cream)
            .frame(width: min(side, 40), height: min(side, 40))
            .padding(6)
            .background(Theme.espresso, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
            .accessibilityHidden(true)
            .allowsHitTesting(false)
    }
}
