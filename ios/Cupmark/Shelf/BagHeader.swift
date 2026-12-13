import SwiftUI
import UIKit

/// The top of the bag screen and of the confirm screen (M2-T118, M2-T121): the name of the product as the largest
/// text, then the brand and whatever the screen puts under them (the bag's score). A card row of its own, with no
/// section header.
///
/// `photo` stands to the left of the texts: on the bag screen the package photo of M2-T129 (`BagPackagePhotoView`),
/// empty on the confirm screen, whose picture is in its "Bean" section.
///
/// The name and the brand are untrusted CoffeeDB or Open Food Facts text (ADR 0005, ADR 0053 point 3): `Text(verbatim:)` only. Without them the bean's
/// attribute labels are the name, or "Bean without details" (the rule of `BeanSummaryView`).
///
/// A bag with the person's own name or maker (M2-T128, ADR 0058) shows those, and the catalogue's stay below them.
/// Where `onEdit` is set (the stored bag's screen) a pencil next to the name opens the two fields. While a bag without a
/// catalogue name is added, the title asks for the name instead of listing the details.
struct BagTitleView<Photo: View, Details: View>: View {
    let summary: ShelfBeanSummary
    let vocabulary: VocabularyStore
    let language: VocabularyLanguage
    /// False where the brand has its own row below (the confirm screen).
    var showsBrand = true
    /// True while a bag that needs a name has none yet (M2-T128).
    var isAwaitingName = false
    /// Opens the own name and maker; nil shows no button.
    var onEdit: (@MainActor () -> Void)? = nil
    /// VoiceOver's actions on the name to turn to the neighbouring bag (M2-T144); nil offers none.
    var onPrevious: (@MainActor () -> Void)? = nil
    var onNext: (@MainActor () -> Void)? = nil
    /// The name's accessibility identifier.
    let identifier: String
    @ViewBuilder let photo: Photo
    @ViewBuilder let details: Details
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        // The photo (M2-T129) stands left of the texts; at the accessibility text sizes above them, so the name keeps
        // the whole width.
        let layout = dynamicTypeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 12))
            : AnyLayout(HStackLayout(alignment: .top, spacing: 12))
        return layout {
            photo
            VStack(alignment: .leading, spacing: 4) {
                HStack(alignment: .top, spacing: 4) {
                    (isAwaitingName ? Text(L10n.bagNamePlaceholderTitle) : summary.nameText(vocabulary: vocabulary, language: language))
                        .font(BagTypeScale.name)
                        .foregroundStyle(Theme.textPrimary)
                        // A long name wraps to two lines and shrinks to fit them before it would be cut (M14-T75).
                        .lineLimit(BagTypeScale.nameLineLimit)
                        .minimumScaleFactor(BagTypeScale.nameMinimumScale)
                        .accessibilityAddTraits(.isHeader)
                        .accessibilityActions {
                            if let onPrevious {
                                Button {
                                    onPrevious()
                                } label: {
                                    Text(L10n.bagPrevious)
                                }
                            }
                            if let onNext {
                                Button {
                                    onNext()
                                } label: {
                                    Text(L10n.bagNext)
                                }
                            }
                        }
                        .accessibilityIdentifier(identifier)
                        .frame(maxWidth: .infinity, alignment: .leading)
                    if let onEdit {
                        Button {
                            onEdit()
                        } label: {
                            Image(systemName: "pencil")
                                .font(.body.weight(.semibold))
                                .foregroundStyle(Theme.accent)
                                .minimumTapTarget()
                        }
                        // Its own tap: the score below it in the same row has its own.
                        .buttonStyle(.borderless)
                        .accessibilityLabel(Text(L10n.bagNameEdit))
                        .accessibilityIdentifier("shelf-entry-edit-name")
                    }
                }
                if showsBrand, let maker = summary.makerLine {
                    Text(verbatim: maker)
                        .secondaryText()
                        .fixedSize(horizontal: false, vertical: true)
                        .accessibilityIdentifier("bag-maker")
                }
                // What the own texts stand in front of stays visible.
                if summary.ownName != nil, let name = summary.name {
                    catalogueLine(L10n.bagNameCatalogue(name), identifier: "bag-catalogue-name")
                }
                if summary.ownMaker != nil, let catalogueMaker = summary.catalogueMaker {
                    catalogueLine(L10n.bagMakerCatalogue(catalogueMaker), identifier: "bag-catalogue-maker")
                }
                details
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    private func catalogueLine(_ text: String, identifier: String) -> some View {
        Text(verbatim: text)
            .font(.footnote)
            .secondaryText()
            .fixedSize(horizontal: false, vertical: true)
            .accessibilityIdentifier(identifier)
    }
}

extension BagTitleView where Photo == EmptyView {
    init(
        summary: ShelfBeanSummary,
        vocabulary: VocabularyStore,
        language: VocabularyLanguage,
        showsBrand: Bool = true,
        isAwaitingName: Bool = false,
        onEdit: (@MainActor () -> Void)? = nil,
        identifier: String,
        @ViewBuilder details: () -> Details
    ) {
        self.init(summary: summary, vocabulary: vocabulary, language: language, showsBrand: showsBrand, isAwaitingName: isAwaitingName, onEdit: onEdit, identifier: identifier, photo: { EmptyView() }, details: details)
    }
}

extension ShelfBeanSummary {
    /// How a bag's bean is named on its screen: the own name of the bag, else the product name or brand, else the attribute labels, else "Bean
    /// without details". Untrusted Open Food Facts text stays verbatim (ADR 0005).
    func nameText(vocabulary: VocabularyStore, language: VocabularyLanguage) -> Text {
        if let named = title {
            return Text(verbatim: named)
        }
        if attributes.isEmpty {
            return Text(L10n.shelfBeanUnnamed)
        }
        let labels = attributes.map { row in
            (try? vocabulary.label(namespace: row.field.namespace, id: row.valueID, language: language)) ?? row.valueID
        }
        return Text(verbatim: ListFormatter.localizedString(byJoining: labels))
    }
}

/// The picture of a `BagActionTile`: an art icon of `Theme.Icon` or an SF Symbol,
/// drawn by `ThemeIcon`'s control family in the tile's content colour.
enum BagActionIcon {
    case art(Theme.Icon)
    case system(String)
}

/// The one size of every caption of the action row (M2-T130): the largest size, up to the text style's own, at which
/// the longest caption fits its button on one line. All buttons are equally wide, so it is the size the longest needs.
/// Pure, so the tests check it with the real captions at the width of the smallest phone.
enum BagCaptionSize {
    static let tileSpacing: CGFloat = 6
    /// The inset of a caption from each side of its button.
    static let textInset: CGFloat = 2
    /// Not smaller than this, whatever the captions are.
    static let minimum: CGFloat = 7
    private static let step: CGFloat = 0.25
    /// Room kept free, so a rounding difference between measuring and drawing never cuts a caption.
    private static let slack: CGFloat = 1

    /// The caption style's size (`caption2`) at a Dynamic Type size.
    static func base(for dynamicTypeSize: DynamicTypeSize) -> CGFloat {
        let traits = UITraitCollection(preferredContentSizeCategory: UIContentSizeCategory(dynamicTypeSize))
        return UIFont.preferredFont(forTextStyle: .caption2, compatibleWith: traits).pointSize
    }

    static func textWidth(rowWidth: CGFloat, buttons: Int) -> CGFloat {
        guard buttons > 0 else {
            return 0
        }
        return (rowWidth - tileSpacing * CGFloat(buttons - 1)) / CGFloat(buttons) - 2 * textInset
    }

    /// The drawn width of a caption (semibold, as the tile draws it).
    static func width(of caption: String, size: CGFloat) -> CGFloat {
        (caption as NSString).size(withAttributes: [.font: UIFont.systemFont(ofSize: size, weight: .semibold)]).width
    }

    /// `base` while nothing is measured yet (`textWidth` not positive).
    static func common(captions: [String], textWidth: CGFloat, base: CGFloat) -> CGFloat {
        guard textWidth > 0 else {
            return base
        }
        var size = base
        while size - step >= minimum, captions.contains(where: { width(of: $0, size: size) > textWidth - slack }) {
            size -= step
        }
        return size
    }
}

private struct BagCaptionSizeKey: EnvironmentKey {
    static let defaultValue: CGFloat = 11
}

extension EnvironmentValues {
    /// The caption size of the action row around a `BagActionTile`.
    var bagCaptionSize: CGFloat {
        get { self[BagCaptionSizeKey.self] }
        set { self[BagCaptionSizeKey.self] = newValue }
    }
}

/// The face of one button of the bag screen's action row (M2-T118): an icon over a short caption (the button's full
/// name is its accessibility label), at least 44 points each way. The one primary action is filled with the accent;
/// the others are outlined; a removal is in the error colour; a switch that is on has a thicker edge (and another
/// icon, so it is not colour alone). A disabled one is dimmed, and so is one that is off but still takes the tap
/// that says why (`isOff`, M2-T147). The caption has the row's one size (M2-T130); at the
/// accessibility text sizes the icon stands beside it and the buttons stack.
struct BagActionTile: View {
    let icon: BagActionIcon
    let title: String
    var isPrimary = false
    var isDestructive = false
    var isSelected = false
    var isOff = false
    @Environment(\.isEnabled) private var isEnabled
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @Environment(\.bagCaptionSize) private var captionSize

    var body: some View {
        let stacked = dynamicTypeSize.isAccessibilitySize
        let layout = stacked
            ? AnyLayout(HStackLayout(spacing: 12))
            : AnyLayout(VStackLayout(spacing: 4))
        let shape = RoundedRectangle(cornerRadius: 12, style: .continuous)
        return layout {
            picture
            Text(verbatim: title)
                .font(.system(size: captionSize, weight: .semibold))
                .lineLimit(stacked ? 3 : 1)
                .allowsTightening(true)
                .multilineTextAlignment(.center)
        }
        .foregroundStyle(colour)
        .padding(.horizontal, BagCaptionSize.textInset)
        .padding(.vertical, 8)
        .frame(maxWidth: .infinity, minHeight: 60, maxHeight: .infinity)
        .background(isPrimary ? Theme.accent : Theme.surface, in: shape)
        .overlay {
            shape.strokeBorder(Theme.accent.opacity(isSelected ? 1 : 0.35), lineWidth: isSelected ? 2 : 1)
        }
        .contentShape(shape)
        .opacity(isEnabled && !isOff ? 1 : 0.45)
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
        case .art(let icon):
            ThemeIcon(.art(icon), family: .control(.tile))
        case .system(let name):
            ThemeIcon(.system(name), family: .control(.tile))
        }
    }
}

/// The buttons side by side, all as high as the highest and with captions of one size (M2-T130, `BagCaptionSize`);
/// one under the other at the accessibility text sizes, where the captions have the text style's own size and wrap.
struct BagActionRow<Content: View>: View {
    /// The captions of the buttons in the row.
    let captions: [String]
    @ViewBuilder let content: Content
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @State private var width: CGFloat = 0

    var body: some View {
        let stacked = dynamicTypeSize.isAccessibilitySize
        let layout = dynamicTypeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(spacing: 8))
            : AnyLayout(HStackLayout(spacing: BagCaptionSize.tileSpacing))
        let base = BagCaptionSize.base(for: dynamicTypeSize)
        let size = stacked ? base : BagCaptionSize.common(
            captions: captions,
            textWidth: BagCaptionSize.textWidth(rowWidth: width, buttons: captions.count),
            base: base
        )
        return layout {
            content
        }
        .environment(\.bagCaptionSize, size)
        .fixedSize(horizontal: false, vertical: true)
        .frame(maxWidth: .infinity)
        .onGeometryChange(for: CGFloat.self) { proxy in
            proxy.size.width
        } action: { measured in
            width = measured
        }
    }
}
