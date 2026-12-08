import SwiftUI

/// The mark of a roaster that comes from CoffeeDB (M7-T107, owner 2026-12-07), shown the way the amber bean marks a local
/// place on the nearby strip (`NearbyTile`): a small glyph in cream on an opaque espresso badge, left of the text.
///
/// The glyph is a drum roaster (M7-T113, owner 2026-12-08): our own one-colour vector drawing in the asset catalogue
/// (`IconRoasterMark`, a template image; drawn for this app, no third-party file), in place of the database symbol it
/// had before. It is not CoffeeDB's own logo or badge: whether and how that may be used is still open (ADR 0072, issue
/// #37). It is decoration: hidden from VoiceOver, so a row's label stays what it was; the credit is the text "Data by
/// coffeeDB" next to each record and "Powered by coffeeDB" on the Sources page.
struct CatalogueSourceMark: View {
    /// The image set of the drum roaster in the asset catalogue.
    static let asset = "IconRoasterMark"

    @ScaledMetric(relativeTo: .footnote) private var side: CGFloat = 20

    var body: some View {
        Image(decorative: CatalogueSourceMark.asset)
            .renderingMode(.template)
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
