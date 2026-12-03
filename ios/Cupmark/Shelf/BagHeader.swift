import SwiftUI

/// The top of the bag screen and of the confirm screen (M2-T118, M2-T121): the name of the product as the largest
/// text, then the brand and whatever the screen puts under them (the bag's score). A card row of its own, with no
/// section header.
///
/// `photo` stands to the left of the texts and is empty today: the package photo of M2-T129 goes there, without a
/// change to the layout around it.
///
/// The name and the brand are untrusted Open Food Facts text (ADR 0005): `Text(verbatim:)` only. Without them the bean's
/// attribute labels are the name, or "Bean without details" (the rule of `BeanSummaryView`).
struct BagTitleView<Photo: View, Details: View>: View {
    let summary: ShelfBeanSummary
    let vocabulary: VocabularyStore
    let language: VocabularyLanguage
    /// False where the brand has its own row below (the confirm screen).
    var showsBrand = true
    /// The name's accessibility identifier.
    let identifier: String
    @ViewBuilder let photo: Photo
    @ViewBuilder let details: Details

    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            photo
            VStack(alignment: .leading, spacing: 4) {
                title
                    .font(BagTypeScale.name)
                    .foregroundStyle(Theme.textPrimary)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityAddTraits(.isHeader)
                    .accessibilityIdentifier(identifier)
                if showsBrand, summary.name != nil, let brand = summary.brand {
                    Text(verbatim: brand)
                        .secondaryText()
                        .fixedSize(horizontal: false, vertical: true)
                }
                details
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    private var title: Text {
        if let name = summary.name ?? summary.brand {
            return Text(verbatim: name)
        }
        if summary.attributes.isEmpty {
            return Text(L10n.shelfBeanUnnamed)
        }
        let labels = summary.attributes.map { row in
            (try? vocabulary.label(namespace: row.field.namespace, id: row.valueID, language: language)) ?? row.valueID
        }
        return Text(verbatim: ListFormatter.localizedString(byJoining: labels))
    }
}

extension BagTitleView where Photo == EmptyView {
    init(
        summary: ShelfBeanSummary,
        vocabulary: VocabularyStore,
        language: VocabularyLanguage,
        showsBrand: Bool = true,
        identifier: String,
        @ViewBuilder details: () -> Details
    ) {
        self.init(summary: summary, vocabulary: vocabulary, language: language, showsBrand: showsBrand, identifier: identifier, photo: { EmptyView() }, details: details)
    }
}

/// The picture of a `BagActionTile`: an art icon of `Theme.Art` or an SF Symbol.
enum BagActionIcon {
    case art(String)
    case system(String)
}

/// The face of one button of the bag screen's action row (M2-T118): an icon over a short caption (the button's full
/// name is its accessibility label), at least 44 points each way. The one primary action is filled with the accent;
/// the others are outlined; a removal is in the error colour; a switch that is on has a thicker edge (and another
/// icon, so it is not colour alone). A disabled one is dimmed. The caption shrinks before it would wrap; at the
/// accessibility text sizes the icon stands beside it and the buttons stack.
struct BagActionTile: View {
    let icon: BagActionIcon
    let title: LocalizedStringKey
    var isPrimary = false
    var isDestructive = false
    var isSelected = false
    /// Two for a caption of two words that would otherwise shrink far below the others.
    var captionLines = 1
    @Environment(\.isEnabled) private var isEnabled
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        let stacked = dynamicTypeSize.isAccessibilitySize
        let layout = stacked
            ? AnyLayout(HStackLayout(spacing: 12))
            : AnyLayout(VStackLayout(spacing: 4))
        let shape = RoundedRectangle(cornerRadius: 12, style: .continuous)
        return layout {
            picture
            Text(title)
                .font(.caption2.weight(.semibold))
                .lineLimit(stacked ? 3 : captionLines)
                .minimumScaleFactor(0.6)
                .multilineTextAlignment(.center)
        }
        .foregroundStyle(colour)
        .padding(.horizontal, 2)
        .padding(.vertical, 8)
        .frame(maxWidth: .infinity, minHeight: 60, maxHeight: .infinity)
        .background(isPrimary ? Theme.accent : Theme.surface, in: shape)
        .overlay {
            shape.strokeBorder(Theme.accent.opacity(isSelected ? 1 : 0.35), lineWidth: isSelected ? 2 : 1)
        }
        .contentShape(shape)
        .opacity(isEnabled ? 1 : 0.45)
    }

    private var colour: Color {
        if isPrimary {
            return Theme.onAccent
        }
        return isDestructive ? Theme.errorText : Theme.textPrimary
    }

    @ViewBuilder
    private var picture: some View {
        switch icon {
        case .art(let name):
            ThemeGlyph(name)
                .accessibilityHidden(true)
        case .system(let name):
            Image(systemName: name)
                .font(.body.weight(.semibold))
                .frame(minHeight: 22)
                .accessibilityHidden(true)
        }
    }
}

/// The buttons side by side, all as high as the highest; one under the other at the accessibility text sizes.
struct BagActionRow<Content: View>: View {
    @ViewBuilder let content: Content
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        let layout = dynamicTypeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(spacing: 8))
            : AnyLayout(HStackLayout(spacing: 6))
        return layout {
            content
        }
        .fixedSize(horizontal: false, vertical: true)
    }
}
