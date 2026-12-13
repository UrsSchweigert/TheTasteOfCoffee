import SwiftUI

/// The value of a number row of the brew form as a pill (M14-T46): a rounded plate around the value with small up and
/// down chevrons, as the Method picker shows its value, so the tap target that opens the number sheet is visible. The
/// colours are theme tokens; the pill is decoration of the row's own action, so VoiceOver reads the value only.
struct BrewValuePill<Content: View>: View {
    @ViewBuilder let content: () -> Content

    private static var cornerRadius: CGFloat { 10 }

    var body: some View {
        HStack(spacing: 6) {
            content()
            Image(systemName: "chevron.up.chevron.down")
                .font(.footnote.weight(.semibold))
                .foregroundStyle(Theme.textSecondary)
                .accessibilityHidden(true)
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 6)
        .background(
            RoundedRectangle(cornerRadius: Self.cornerRadius, style: .continuous)
                .fill(Theme.textSecondary.opacity(Theme.referenceBandOpacity / 2))
        )
        .overlay(
            RoundedRectangle(cornerRadius: Self.cornerRadius, style: .continuous)
                .strokeBorder(Theme.textSecondary, lineWidth: 1)
        )
        .accessibilityIdentifier("brew-number-pill")
    }
}
