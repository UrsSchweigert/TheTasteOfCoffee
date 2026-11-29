import SwiftUI

/// Shown when the stage configuration is missing, malformed or outside eu-central-1
/// (M2-T9). The app then calls no backend at all. Read-only; no inputs.
struct NotConfiguredView: View {
    var body: some View {
        // A card on the marble; it scrolls at the largest text sizes instead of cutting off
        // the message (M2-T33, M2-T56a).
        ThemeMessageCard(systemImage: "wrench.and.screwdriver", title: L10n.notConfiguredTitle) {
            Text(L10n.notConfiguredMessage)
        }
        .accessibilityIdentifier("not-configured")
    }
}
