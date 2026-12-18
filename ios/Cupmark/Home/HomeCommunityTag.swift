import SwiftUI

/// The tag under one bag of the shelf scene, ready to draw: the server's bean id, what the tag shows, the bag's name for
/// VoiceOver and whether its panel is open.
struct HomeBagTag: Equatable {
    let beanID: String
    let tag: ShelfCommunityTag
    /// The bag's title as the shelf shows it (the person's own name first). Spoken only, never sent.
    let title: String
    let isOpen: Bool
}

/// The sizes of the tag row.
enum HomeCommunityTagMetrics {
    /// The room between the shelf board and the tag.
    static let gap: CGFloat = 4
    /// The row's height at the default text size: two lines of the tag and the 44 point touch target.
    static let baseHeight: CGFloat = 44
    /// Corner radius of the label (part of the shelf scene).
    static let cornerRadius: CGFloat = 4
    static let padding: CGFloat = 4

    /// The row's height for the text size: it scales with Dynamic Type, and at the accessibility sizes has room for more
    /// lines.
    static func height(scaledBase: CGFloat, isAccessibilitySize: Bool) -> CGFloat {
        isAccessibilitySize ? scaledBase * 2 : scaledBase
    }

    /// The text of the tag for the numbers, "4.2 (23)".
    static func valueText(overall: Double, raters: Int, locale: Locale) -> String {
        L10n.homeCommunityTagValue(
            overall.formatted(StatisticsRules.meanStyle().locale(locale)),
            raters.formatted(.number.locale(locale))
        )
    }
}

/// The small label under a bag: a cream label with espresso text and the group glyph, like a price label on a shop
/// shelf. With numbers it is a button that unfolds the panel; "Not enough raters yet" and "Rate it to see" are plain text.
/// The label is as wide as the bag; its touch area reaches over the reserved height of the row (at least 44 points).
struct HomeCommunityTagView: View {
    let item: HomeBagTag
    let height: CGFloat
    let onTap: (String) -> Void
    @Environment(\.locale) private var locale
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        switch item.tag {
        case .numbers(let numbers):
            Button {
                onTap(item.beanID)
            } label: {
                label(text: HomeCommunityTagMetrics.valueText(overall: numbers.overall, raters: numbers.raters, locale: locale))
            }
            .buttonStyle(.plain)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(Text(verbatim: spoken(numbers)))
            .accessibilityValue(Text(item.isOpen ? L10n.shelfSectionExpanded : L10n.shelfSectionCollapsed))
            .accessibilityHint(Text(L10n.homeCommunityTagHint))
            .accessibilityAddTraits(.isButton)
            .accessibilityIdentifier("home-community-tag")
        case .notEnough:
            label(text: L10n.homeCommunityTagNotEnough)
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(Text(verbatim: L10n.homeCommunityTagSpokenNotEnough(item.title)))
                .accessibilityIdentifier("home-community-tag-not-enough")
        case .locked:
            label(text: L10n.homeCommunityTagLocked)
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(Text(verbatim: L10n.homeCommunityTagSpokenLocked(item.title)))
                .accessibilityIdentifier("home-community-tag-locked")
        }
    }

    private func spoken(_ numbers: ShelfCommunityTag.Numbers) -> String {
        let score = numbers.overall.formatted(StatisticsRules.meanStyle().locale(locale))
        return L10n.homeCommunityTagSpoken(
            item.title,
            AccessibilityValue.ofScale(score, maximum: Vocabulary.Ranges.scale.maximum, locale: locale),
            numbers.raters.formatted(.number.locale(locale))
        )
    }

    private func label(text: String) -> some View {
        labelContent(Text(verbatim: text))
    }

    private func label(text: LocalizedStringKey) -> some View {
        labelContent(Text(text))
    }

    private func labelContent(_ text: Text) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 3) {
            ThemeIcon(.art(.group), family: .inline(.caption2))
            text
                .font(.caption2.weight(.semibold))
                .multilineTextAlignment(.leading)
                .lineLimit(dynamicTypeSize.isAccessibilitySize ? nil : 2)
                .minimumScaleFactor(0.8)
                .fixedSize(horizontal: false, vertical: true)
        }
        .foregroundStyle(Theme.espresso)
        .frame(maxWidth: .infinity)
        .padding(HomeCommunityTagMetrics.padding)
        .background(Theme.cream, in: RoundedRectangle(cornerRadius: HomeCommunityTagMetrics.cornerRadius, style: .continuous))
        .frame(maxWidth: .infinity, minHeight: height, maxHeight: height, alignment: .top)
        .contentShape(Rectangle())
    }
}
