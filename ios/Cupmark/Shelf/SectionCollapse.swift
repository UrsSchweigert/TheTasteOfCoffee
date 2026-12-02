import SwiftUI

/// Whether one collapsible group of the title screen is open (M2-T82). Collapsed when the screen is
/// made, so every launch of the title screen starts calm. The state lives in a `@State` of the screen:
/// it is not stored and not synced.
struct SectionCollapse: Equatable {
    private(set) var isExpanded = false

    /// A group that is open when the screen is made (the characteristics of the description form, M2-T114).
    init(isExpanded: Bool = false) {
        self.isExpanded = isExpanded
    }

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
    }
}
