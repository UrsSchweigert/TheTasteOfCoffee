import SwiftUI

/// A section header of the title screen: the title in the rounded heading font, a thin rule and
/// a trailing view (the bean icon, or the gallery link), on an espresso plate over the marble. The
/// title is the heading for VoiceOver; the rule is decorative. At accessibility text sizes the
/// trailing view moves under the title and the rule is left out. The title is one line at normal
/// text sizes (`singleLine`, the default since M2-T114 for every header; M2-T86 had it opt-in): it shrinks to 70 % before it would wrap, and the rule gives way first; at
/// accessibility sizes it may take two lines. `titleStyle` is `.title2` unless a header asks for less (M2-T88: the three title-screen headers are all `.title3`).
struct ThemeSectionHeader<Trailing: View>: View {
    let title: LocalizedStringKey
    let titleStyle: Font.TextStyle
    let singleLine: Bool
    /// The title only is hidden from VoiceOver (the navigation title says it, M2-T81); a trailing icon stays.
    let hidesTitleFromVoiceOver: Bool
    /// The plate's corner radius; 22 unless a screen asks for another (the title screen's column, M14-T40).
    let cornerRadius: CGFloat
    private let trailing: Trailing
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    init(title: LocalizedStringKey, titleStyle: Font.TextStyle = .title2, singleLine: Bool = true, hidesTitleFromVoiceOver: Bool = false, cornerRadius: CGFloat = 22, @ViewBuilder trailing: () -> Trailing) {
        self.cornerRadius = cornerRadius
        self.title = title
        self.titleStyle = titleStyle
        self.singleLine = singleLine
        self.hidesTitleFromVoiceOver = hidesTitleFromVoiceOver
        self.trailing = trailing()
    }

    var body: some View {
        let stacked = dynamicTypeSize.isAccessibilitySize
        let layout = stacked
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 6))
            : AnyLayout(HStackLayout(spacing: 12))
        layout {
            Text(title)
                .font(Theme.titleFont(titleStyle))
                .foregroundStyle(Theme.cream)
                .lineLimit(singleLine && !stacked ? 1 : 2)
                .minimumScaleFactor(0.7)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityAddTraits(.isHeader)
                .accessibilityHidden(hidesTitleFromVoiceOver)
                // Last, so no wrapper above it can hide the priority from the stack (M2-T88: the title was cut
                // to "Deine Packun..." although the rule beside it was wide).
                .layoutPriority(singleLine ? 1 : 0)
            if !stacked {
                Rectangle()
                    .fill(Theme.cream.opacity(0.5))
                    .frame(height: 1)
                    .accessibilityHidden(true)
                    // The rule gives way first: it gets what is left after the title and the trailing view.
                    .layoutPriority(singleLine ? -1 : 0)
            }
            trailing
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 8)
        .frame(maxWidth: .infinity, alignment: .leading)
        .marblePlate(cornerRadius: cornerRadius)
    }
}

extension ThemeSectionHeader where Trailing == EmptyView {
    init(title: LocalizedStringKey, titleStyle: Font.TextStyle = .title2, singleLine: Bool = true, hidesTitleFromVoiceOver: Bool = false, cornerRadius: CGFloat = 22) {
        self.init(title: title, titleStyle: titleStyle, singleLine: singleLine, hidesTitleFromVoiceOver: hidesTitleFromVoiceOver, cornerRadius: cornerRadius) {
            EmptyView()
        }
    }
}
