import SwiftUI

/// Whether a locked paid feature may open the paywall from where it is shown (M4-T22, docs/08:
/// contextual, never at onboarding, never in the logging flow).
enum PaywallAccess: Equatable, Sendable {
    /// The locked state is a button that opens the paywall sheet.
    case allowed
    /// The locked state is a plain line of text: the screen is part of the logging flow (the
    /// rating straight after a brew), where no purchase prompt appears.
    case notInLoggingFlow
}

/// The upgrade entry of a paid feature's locked state (M4-T22): a button that opens the paywall,
/// or, in the logging flow, the same sentence as plain text. The one place a locked feature
/// reaches the paywall; nothing else opens it except the trial banner's "View plans" (docs/08).
///
/// `identifier` tells the entries of one screen apart (`note-upgrade`, `note-editor-upgrade`).
struct UpgradeEntry: View {
    let text: LocalizedStringKey
    let access: PaywallAccess
    let identifier: String
    @Environment(\.subscriptionStore) private var store
    @State private var isShowingPaywall = false

    var body: some View {
        switch access {
        case .allowed:
            Button {
                isShowingPaywall = true
            } label: {
                Label {
                    Text(text)
                        .multilineTextAlignment(.leading)
                } icon: {
                    ThemeGlyph(Theme.Art.iconLock)
                        .accessibilityHidden(true)
                }
                .font(.footnote)
                .foregroundStyle(Theme.accent)
                .frame(maxWidth: .infinity, alignment: .leading)
                .minimumTapTarget()
            }
            .buttonStyle(.plain)
            .accessibilityHint(Text(L10n.upgradeEntryHint))
            .accessibilityIdentifier(identifier)
            .sheet(isPresented: $isShowingPaywall) {
                PaywallSheet(store: store)
            }
        case .notInLoggingFlow:
            Text(text)
                .font(.footnote)
                .secondaryText()
                .frame(maxWidth: .infinity, alignment: .leading)
                .accessibilityIdentifier(identifier)
        }
    }
}
