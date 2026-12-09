import SwiftUI

/// A row of the title screen that opens a screen of its own (M14-T20, ADR 0085): "Your Brew Shots" opens the Gallery
/// and "All bags" opens the full list of bags. A card with the icon, the title and a chevron; one button of at least
/// 44 points, so the whole row is the target. It reads as a link ("button" trait) with its title as the label.
struct HomeLinkRowSection: View {
    let title: LocalizedStringKey
    /// An art icon, decorative.
    let icon: String
    let identifier: String
    let accessibilityLabel: LocalizedStringKey
    let action: () -> Void

    var body: some View {
        Section {
            Button(action: action) {
                HStack(spacing: 12) {
                    Image(decorative: icon)
                        .resizable()
                        .scaledToFit()
                        .frame(width: 28, height: 28)
                        .allowsHitTesting(false)
                    Text(title)
                        .font(Theme.titleFont(.headline))
                        .foregroundStyle(Theme.textPrimary)
                        .multilineTextAlignment(.leading)
                        .fixedSize(horizontal: false, vertical: true)
                    Spacer(minLength: 0)
                    Image(systemName: "chevron.right")
                        .font(.body.weight(.semibold))
                        .foregroundStyle(Theme.accent)
                        .accessibilityHidden(true)
                }
                .padding(.horizontal, 14)
                .padding(.vertical, 8)
                .frame(maxWidth: .infinity, alignment: .leading)
                .minimumTapTarget()
                .themeCard(cornerRadius: 16)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel(Text(accessibilityLabel))
            .accessibilityAddTraits(.isLink)
            .accessibilityIdentifier(identifier)
            .marbleRow(horizontal: 16)
        }
    }
}
