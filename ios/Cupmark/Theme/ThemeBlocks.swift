import SwiftUI

// The shared building blocks of the mockup look beyond the title screen's own (M2-T56a,
// docs/design/title-screen-look.md): a message card for a full-screen state, the bean glyph
// header, a pill label with an optional icon and a progress spinner, the header of a form
// section, a chip and a card panel. Screens use these and never write a second copy of a style.

/// The numbers of the shared blocks, in one place so a test can pin them.
enum ThemeBlockMetrics {
    /// The space inside a card panel.
    static let cardPadding: CGFloat = 20
    /// The space between a full-screen card and the screen's edge.
    static let screenPadding: CGFloat = 20
    /// A full-screen card is at most this wide, so it stays readable on an iPad.
    static let readableWidth: CGFloat = 520
    /// The space between the parts of a message card (symbol, title, message, buttons).
    static let messageSpacing: CGFloat = 16
    /// The bean glyph picture of a header.
    static let glyphBaseSide: CGFloat = 56
    static let maximumGlyphSide: CGFloat = 96
    static let glyphPadding: CGFloat = 12
    static let glyphCornerRadius: CGFloat = 28
    /// A chip is a 44-point target.
    static let chipMinimumHeight: CGFloat = 44
    static let chipHorizontalPadding: CGFloat = 14
    static let chipVerticalPadding: CGFloat = 8
    /// The hairline of a chip, and the thicker one of the chosen chip.
    static let chipEdgeOpacity = 0.35
    static let chipEdgeWidth: CGFloat = 1
    static let chipSelectedEdgeWidth: CGFloat = 2

    /// The glyph grows with the text up to `maximumGlyphSide`.
    static func glyphSide(scaled: CGFloat) -> CGFloat {
        min(scaled, maximumGlyphSide)
    }
}

extension View {
    /// A screen on the marble that is not the title screen (a message, the sign-in, the
    /// onboarding, the scanner's fallback): the marble behind it, and a solid navigation bar, so
    /// no title or back button sits on the veins. Text goes on a card or a `marblePlate()`.
    func marbleScreen() -> some View {
        marbleBackground()
            .toolbarBackground(Theme.listBackground, for: .navigationBar)
            .toolbarBackground(.visible, for: .navigationBar)
    }

    /// A card around content that is not a list row: `themeCard()` with the standard padding.
    func themeCardPanel() -> some View {
        padding(ThemeBlockMetrics.cardPadding)
            .themeCard()
    }

    /// A chip: a capsule on `Surface` with an accent hairline, at least 44 points high; the
    /// chosen one has a thicker edge (so the choice is not shown by colour alone, a caller adds
    /// its own selected trait or checkmark). The caller sets the text colour (`TextPrimary`).
    func themeChip(isSelected: Bool = false) -> some View {
        padding(.horizontal, ThemeBlockMetrics.chipHorizontalPadding)
            .padding(.vertical, ThemeBlockMetrics.chipVerticalPadding)
            .frame(minHeight: ThemeBlockMetrics.chipMinimumHeight)
            .background(Theme.surface, in: Capsule())
            .overlay {
                Capsule()
                    .strokeBorder(
                        Theme.accent.opacity(isSelected ? 1 : ThemeBlockMetrics.chipEdgeOpacity),
                        lineWidth: isSelected ? ThemeBlockMetrics.chipSelectedEdgeWidth : ThemeBlockMetrics.chipEdgeWidth
                    )
            }
            .contentShape(Capsule())
    }
}

/// The header picture of a screen on the marble: the bean glyph on an espresso plate. Decorative:
/// hidden from VoiceOver, no touches.
struct ThemeBeanBadge: View {
    @ScaledMetric(relativeTo: .title) private var scaledSide: CGFloat = 56

    var body: some View {
        let side = ThemeBlockMetrics.glyphSide(scaled: scaledSide)
        Image(decorative: Theme.Art.iconBeanAmber)
            .resizable()
            .scaledToFit()
            .frame(width: side, height: side)
            .allowsHitTesting(false)
            .padding(ThemeBlockMetrics.glyphPadding)
            .marblePlate(cornerRadius: ThemeBlockMetrics.glyphCornerRadius)
            .accessibilityHidden(true)
    }
}

/// A full-screen state as a card on the marble (not configured, no vocabulary, sign in again, the
/// scanner's fallback, a lookup that found nothing): a symbol, a title, a message and the
/// buttons, which are title pills. Scrolls when the text is too large to fit.
struct ThemeMessageCard<Message: View, Actions: View>: View {
    let systemImage: String
    let title: LocalizedStringKey
    private let message: Message
    private let actions: Actions

    init(
        systemImage: String,
        title: LocalizedStringKey,
        @ViewBuilder message: () -> Message,
        @ViewBuilder actions: () -> Actions
    ) {
        self.systemImage = systemImage
        self.title = title
        self.message = message()
        self.actions = actions()
    }

    var body: some View {
        FitsOrScrolls {
            card
        }
        // Fills the screen whether the card fits or scrolls, so the marble is behind all of it and
        // a bar added with `safeAreaInset` stays at the bottom.
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .marbleScreen()
    }

    private var card: some View {
        VStack(spacing: ThemeBlockMetrics.messageSpacing) {
            Image(systemName: systemImage)
                .font(.largeTitle)
                .foregroundStyle(Theme.accent)
                .accessibilityHidden(true)
            Text(title)
                .font(Theme.titleFont(.title2))
                .foregroundStyle(Theme.textPrimary)
                .multilineTextAlignment(.center)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityAddTraits(.isHeader)
            message
                .font(.body)
                .foregroundStyle(Theme.textSecondary)
                .multilineTextAlignment(.center)
                .fixedSize(horizontal: false, vertical: true)
            actions
        }
        .padding(ThemeBlockMetrics.cardPadding)
        .frame(maxWidth: ThemeBlockMetrics.readableWidth)
        .themeCard()
        .padding(ThemeBlockMetrics.screenPadding)
        .frame(maxWidth: .infinity)
    }
}

extension ThemeMessageCard where Actions == EmptyView {
    /// A card with no buttons.
    init(systemImage: String, title: LocalizedStringKey, @ViewBuilder message: () -> Message) {
        self.init(systemImage: systemImage, title: title, message: message) {
            EmptyView()
        }
    }
}

/// The label of a title pill in a form or on a card: the text, an optional icon picture before it
/// (`Theme.Art`, drawn in the pill's text colour) and an optional spinner while the action runs.
/// The text wraps to two lines and then shrinks (`TitlePillMetrics`).
/// Not merged with `TitlePillLabel`: that one has a required icon and leading text on the title
/// screen; this one centres its text and has an optional icon and spinner.
struct ThemePillLabel: View {
    let kind: TitlePillKind
    let icon: String?
    let title: LocalizedStringKey
    let showsProgress: Bool
    @ScaledMetric(relativeTo: .headline) private var scaledIcon: CGFloat = 30

    init(kind: TitlePillKind, icon: String? = nil, title: LocalizedStringKey, showsProgress: Bool = false) {
        self.kind = kind
        self.icon = icon
        self.title = title
        self.showsProgress = showsProgress
    }

    var body: some View {
        HStack(spacing: 8) {
            if showsProgress {
                ProgressView()
                    .tint(kind.contentColour)
                    .accessibilityHidden(true)
            }
            if let icon {
                let side = TitlePillMetrics.iconSide(scaled: scaledIcon)
                Image(decorative: icon)
                    .renderingMode(.template)
                    .resizable()
                    .scaledToFit()
                    .frame(width: side, height: side)
                    .foregroundStyle(kind.contentColour)
                    .allowsHitTesting(false)
            }
            Text(title)
                .font(.headline)
                .foregroundStyle(kind.contentColour)
                .multilineTextAlignment(.center)
                .lineLimit(TitlePillMetrics.lineLimit)
                .minimumScaleFactor(TitlePillMetrics.minimumScaleFactor)
        }
        .frame(maxWidth: .infinity)
    }
}

/// The header of a section of a form or a list that stays on its plain background: the heading
/// style of the title screen (`ThemeSectionHeader`: rounded title, a rule, on an espresso plate).
/// The system would draw a header in capitals; this one keeps the words as they are.
struct ThemeFormHeader: View {
    let title: LocalizedStringKey

    var body: some View {
        ThemeSectionHeader(title: title)
            .textCase(nil)
            .padding(.vertical, 4)
    }
}
