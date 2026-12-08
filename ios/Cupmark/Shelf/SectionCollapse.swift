import SwiftUI

/// Whether one collapsible group of the title screen is open (M2-T82). Collapsed when the screen is
/// made, so every launch of the title screen starts calm. The state lives in a `@State` of the screen:
/// it is not stored and not synced.
struct SectionCollapse: Equatable {
    private(set) var isExpanded = false

    mutating func toggle() {
        isExpanded.toggle()
    }

    /// Opens the group (a screen that must show what it scrolls to).
    mutating func expand() {
        isExpanded = true
    }
}

/// The header of a collapsible group on the title screen (M2-T82): the usual `ThemeSectionHeader` plate
/// as one button of at least 44 points, with a chevron in the accent colour (it points down while the
/// group is open and right while it is closed). VoiceOver reads the title, the button trait, and the value
/// "Expanded" or "Collapsed". The chevron is a template symbol named with an explicit colour (M2-T81: no
/// implicit tint); the art set has no chevron.
struct CollapsibleSectionHeader: View {
    let title: LocalizedStringKey
    /// The title's text style: `.title3`, the one size of all title-screen headers (M2-T88).
    var titleStyle: Font.TextStyle = .title3
    let isExpanded: Bool
    /// An art icon shown before the chevron, or nil.
    var icon: String?
    /// An explanation icon in the header plate, right of the art icon and before the chevron (M2-T116, M2-T120). It is not inside the header's button
    /// (a button in a button does not take its own tap in a list row): it is drawn over a gap the button leaves.
    var info: InfoSpec?
    let identifier: String
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            ThemeSectionHeader(title: title, titleStyle: titleStyle, singleLine: true) {
                HStack(spacing: 8) {
                    if let icon {
                        Image(decorative: icon)
                            .resizable()
                            .scaledToFit()
                            .frame(width: 28, height: 28)
                            .allowsHitTesting(false)
                    }
                    if info != nil {
                        // The gap for the info icon, which is placed on it by `overlayPreferenceValue` below.
                        Color.clear
                            .frame(width: 44, height: 44)
                            .anchorPreference(key: InfoSlotKey.self, value: .bounds) { $0 }
                            .accessibilityHidden(true)
                    }
                    Image(systemName: "chevron.down")
                        .font(.body.weight(.semibold))
                        .foregroundStyle(Theme.accent)
                        .rotationEffect(.degrees(isExpanded ? 0 : -90))
                        .accessibilityHidden(true)
                }
            }
            .minimumTapTarget()
        }
        .buttonStyle(.plain)
        .accessibilityValue(Text(isExpanded ? L10n.shelfSectionExpanded : L10n.shelfSectionCollapsed))
        .accessibilityHint(Text(L10n.shelfSectionHint))
        .accessibilityAddTraits(.isHeader)
        .accessibilityIdentifier(identifier)
        .overlayPreferenceValue(InfoSlotKey.self) { anchor in
            GeometryReader { proxy in
                if let anchor, let info {
                    let slot = proxy[anchor]
                    InfoButton(info.text, identifier: info.identifier, subject: title, more: info.more)
                        .frame(width: slot.width, height: slot.height)
                        .position(x: slot.midX, y: slot.midY)
                }
            }
        }
    }
}

/// Where the info icon of a collapsible header goes (`CollapsibleSectionHeader`).
private struct InfoSlotKey: PreferenceKey {
    static var defaultValue: Anchor<CGRect>?
    static func reduce(value: inout Anchor<CGRect>?, nextValue: () -> Anchor<CGRect>?) {
        value = value ?? nextValue()
    }
}

/// The sub-header "Finished" inside "Your bags" (M2-T173): a lighter, indented row on a `Surface` card (not the marble
/// plate of a section header), so it reads as a part of the bags above it. One button of at least 44 points; VoiceOver
/// reads the title and the count together, the button trait and the value "Expanded" or "Collapsed". Colours: `TextPrimary`
/// and `Accent` on `Surface`, `TextSecondary` for the count, all pairings of ADR 0032 (no new pairing).
struct FinishedSubheader: View {
    let count: Int
    let isExpanded: Bool
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: 8) {
                Image(systemName: "chevron.down")
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(Theme.accent)
                    .rotationEffect(.degrees(isExpanded ? 0 : -90))
                    .accessibilityHidden(true)
                Text(L10n.shelfFinishedHeader)
                    .font(Theme.titleFont(.headline))
                    .foregroundStyle(Theme.textPrimary)
                Text(verbatim: String(count))
                    .font(.subheadline)
                    .foregroundStyle(Theme.textSecondary)
                Spacer(minLength: 0)
            }
            .padding(.leading, 16)
            .frame(maxWidth: .infinity, alignment: .leading)
            .minimumTapTarget()
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
        .accessibilityValue(Text(isExpanded ? L10n.shelfSectionExpanded : L10n.shelfSectionCollapsed))
        .accessibilityHint(Text(L10n.shelfSectionHint))
        .accessibilityAddTraits(.isHeader)
        .accessibilityIdentifier("shelf-finished-header")
    }
}

/// The header of a group nested inside a card of the bag screen (M2-T182: "Details" with the bars inside "My brews"):
/// a lighter row on the card itself (not the marble plate of a section header), so it reads as a part of the group
/// around it. One button of at least 44 points; VoiceOver reads the title, the button trait and the value "Expanded"
/// or "Collapsed". Colours: `TextPrimary` and `Accent` on `Surface` (no new pairing).
struct NestedGroupHeader: View {
    let title: LocalizedStringKey
    let isExpanded: Bool
    let identifier: String
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: 8) {
                Text(title)
                    .font(Theme.titleFont(.headline))
                    .foregroundStyle(Theme.textPrimary)
                    .multilineTextAlignment(.leading)
                Spacer(minLength: 0)
                Image(systemName: "chevron.down")
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(Theme.accent)
                    .rotationEffect(.degrees(isExpanded ? 0 : -90))
                    .accessibilityHidden(true)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .minimumTapTarget()
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
        .accessibilityValue(Text(isExpanded ? L10n.shelfSectionExpanded : L10n.shelfSectionCollapsed))
        .accessibilityHint(Text(L10n.shelfSectionHint))
        .accessibilityAddTraits(.isHeader)
        .accessibilityIdentifier(identifier)
    }
}
