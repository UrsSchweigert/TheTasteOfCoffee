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
    /// The space between chips, across and down.
    static let chipSpacing: CGFloat = 8
    /// A chip's text wraps to two lines and then shrinks (the pill rule, `TitlePillMetrics`), so it
    /// never clips at the accessibility text sizes; a chip is never wider than its row.
    static let chipLineLimit = 2
    static let chipMinimumScaleFactor = 0.7
    /// The bean glyph in the header of a form section: grows with the text up to a cap.
    static let headerGlyphBaseSide: CGFloat = 28
    static let maximumHeaderGlyphSide: CGFloat = 44
    static let headerGlyphPadding: CGFloat = 4

    static func headerGlyphSide(scaled: CGFloat) -> CGFloat {
        min(scaled, maximumHeaderGlyphSide)
    }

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

    /// A row of a form that holds only a pill button: no row background and no separator, so the
    /// pill sits on the plain form background.
    func themePillRow() -> some View {
        listRowBackground(Color.clear)
            .listRowSeparator(.hidden)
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

/// The header picture of a screen on the marble: an icon in cream (`ThemeIcon`, plate family) on an opaque espresso plate.
/// Decorative: hidden from VoiceOver, no touches.
struct ThemeBeanBadge: View {
    /// The bean by default, the gear on Settings (M2-T79b).
    var icon: Theme.Icon = .bean

    var body: some View {
        ThemeIcon(.art(icon), family: .plate(.badge))
            .padding(ThemeBlockMetrics.glyphPadding)
            // Opaque espresso, not the translucent plate (M2-T79c): cream on espresso is 13.4:1, on the plate over the
            // lightest marble pixel 8.7:1.
            .background(Theme.espresso, in: RoundedRectangle(cornerRadius: ThemeBlockMetrics.glyphCornerRadius, style: .continuous))
            .accessibilityHidden(true)
    }
}

/// The picture at the top of a `ThemeMessageCard`: an SF Symbol (a few cards keep one, see the design doc) or an art icon
/// (`Theme.Icon`), both drawn by `ThemeIcon` (hero family: 40 pt, `Accent`, 8.2:1 light, 8.4:1 dark on `Surface`).
enum ThemeCardSymbol: Equatable {
    case system(String)
    case art(Theme.Icon)
}

/// A full-screen state as a card on the marble (not configured, no vocabulary, sign in again, the
/// scanner's fallback, a lookup that found nothing): a symbol, a title, a message and the
/// buttons, which are title pills. Scrolls when the text is too large to fit.
struct ThemeMessageCard<Message: View, Actions: View>: View {
    let symbol: ThemeCardSymbol
    let title: LocalizedStringKey
    private let message: Message
    private let actions: Actions
    init(
        systemImage: String,
        title: LocalizedStringKey,
        @ViewBuilder message: () -> Message,
        @ViewBuilder actions: () -> Actions
    ) {
        self.symbol = .system(systemImage)
        self.title = title
        self.message = message()
        self.actions = actions()
    }

    /// The same card with an icon of `Theme.Icon` at the top (M2-T79c).
    init(
        icon: Theme.Icon,
        title: LocalizedStringKey,
        @ViewBuilder message: () -> Message,
        @ViewBuilder actions: () -> Actions
    ) {
        self.init(symbol: .art(icon), title: title, message: message, actions: actions)
    }

    init(
        symbol: ThemeCardSymbol,
        title: LocalizedStringKey,
        @ViewBuilder message: () -> Message,
        @ViewBuilder actions: () -> Actions
    ) {
        self.symbol = symbol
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
            symbolView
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

extension ThemeMessageCard {
    @ViewBuilder
    fileprivate var symbolView: some View {
        switch symbol {
        case .system(let name):
            ThemeIcon(.system(name), family: .hero)
        case .art(let icon):
            ThemeIcon(.art(icon), family: .hero)
        }
    }
}

extension ThemeMessageCard where Actions == EmptyView {
    /// A card with no buttons.
    init(systemImage: String, title: LocalizedStringKey, @ViewBuilder message: () -> Message) {
        self.init(systemImage: systemImage, title: title, message: message) {
            EmptyView()
        }
    }

    /// A card with no buttons and an icon of `Theme.Icon` (M2-T79c).
    init(icon: Theme.Icon, title: LocalizedStringKey, @ViewBuilder message: () -> Message) {
        self.init(icon: icon, title: title, message: message) {
            EmptyView()
        }
    }
}

/// The label of a title pill in a form or on a card: the text, an optional icon picture before it
/// (`ThemeIcon`, control family, in the pill's text colour) and an optional spinner while the action runs.
/// The text wraps to two lines and then shrinks (`TitlePillMetrics`).
/// Not merged with `TitlePillLabel`: that one has a required icon and leading text on the title
/// screen; this one centres its text and has an optional icon and spinner.
struct ThemePillLabel: View {
    let kind: TitlePillKind
    let icon: Theme.Icon?
    /// An SF Symbol for the few pills that keep one (the rating's undo arrow), drawn in the pill's text colour.
    let systemImage: String?
    let title: LocalizedStringKey
    let showsProgress: Bool

    init(kind: TitlePillKind, icon: Theme.Icon? = nil, systemImage: String? = nil, title: LocalizedStringKey, showsProgress: Bool = false) {
        self.kind = kind
        self.icon = icon
        self.systemImage = systemImage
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
                ThemeIcon(.art(icon), family: .control(.pill))
            } else if let systemImage {
                ThemeIcon(.system(systemImage), family: .control(.pill))
            }
            Text(title)
                .font(.headline)
                .foregroundStyle(kind.contentColour)
                .multilineTextAlignment(.center)
                .lineLimit(TitlePillMetrics.lineLimit)
                .minimumScaleFactor(TitlePillMetrics.minimumScaleFactor)
        }
        .frame(maxWidth: .infinity)
        // The icon takes the colour of the pill's text.
        .foregroundStyle(kind.contentColour)
    }
}

/// The header of a section of a form or a list that stays on its plain background: the heading
/// style of the title screen (`ThemeSectionHeader`: rounded title, a rule, on an espresso plate).
/// The system would draw a header in capitals; this one keeps the words as they are.
struct ThemeFormHeader: View {
    let title: LocalizedStringKey
    /// An explanation behind an icon at the header's trailing end (M2-T114).
    var info: InfoSpec?
    /// A second explanation icon beside the first (the inferred numbers of a reference recipe, M2-T116).
    var extraInfo: InfoSpec?
    @Environment(\.sectionTitleStyle) private var screenTitleStyle

    var body: some View {
        ThemeSectionHeader(title: title, titleStyle: BagTypeScale.headerStyle(own: nil, screen: screenTitleStyle)) {
            HeaderInfoButton(spec: info, section: title)
            HeaderInfoButton(spec: extraInfo, section: title)
        }
            .textCase(nil)
            .padding(.vertical, 4)
            .headerFrame()
    }
}

/// The pure part of `ThemeChipFlow`: which chips share a row. A chip wider than the row is cut to
/// the row's width (its text wraps), so every chip fits in some row and none sticks out.
enum ThemeChipFlowRows {
    /// The width a chip is given: its own, at most the row's.
    static func cappedWidth(_ width: CGFloat, available: CGFloat) -> CGFloat {
        min(width, available)
    }

    /// The indices of the chips in each row, in order. A chip starts a new row when it does not fit
    /// next to the one before it; a row holds at least one chip.
    static func rows(widths: [CGFloat], available: CGFloat, spacing: CGFloat) -> [[Int]] {
        var rows: [[Int]] = []
        var current: [Int] = []
        var used: CGFloat = 0
        for (index, width) in widths.enumerated() {
            let capped = cappedWidth(width, available: available)
            let needed = current.isEmpty ? capped : used + spacing + capped
            if !current.isEmpty && needed > available {
                rows.append(current)
                current = [index]
                used = capped
            } else {
                current.append(index)
                used = needed
            }
        }
        if !current.isEmpty {
            rows.append(current)
        }
        return rows
    }
}

/// Lays chips out left to right and wraps them to the next row, so at an accessibility text size
/// they stack instead of running off the screen or hiding in a scroll view.
struct ThemeChipFlow: Layout {
    var spacing: CGFloat = ThemeBlockMetrics.chipSpacing

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let result = arrange(subviews, available: proposal.width ?? .infinity)
        return result.size
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        let result = arrange(subviews, available: bounds.width)
        for (index, subview) in subviews.enumerated() {
            let frame = result.frames[index]
            subview.place(
                at: CGPoint(x: bounds.minX + frame.minX, y: bounds.minY + frame.minY),
                anchor: .topLeading,
                proposal: ProposedViewSize(width: frame.width, height: frame.height)
            )
        }
    }

    private func arrange(_ subviews: Subviews, available: CGFloat) -> (frames: [CGRect], size: CGSize) {
        let widths = subviews.map { $0.sizeThatFits(.unspecified).width }
        let rows = ThemeChipFlowRows.rows(widths: widths, available: available, spacing: spacing)
        var frames = [CGRect](repeating: .zero, count: subviews.count)
        var top: CGFloat = 0
        var widest: CGFloat = 0
        for row in rows {
            var left: CGFloat = 0
            var rowHeight: CGFloat = 0
            for index in row {
                let width = ThemeChipFlowRows.cappedWidth(widths[index], available: available)
                let height = subviews[index].sizeThatFits(ProposedViewSize(width: width, height: nil)).height
                frames[index] = CGRect(x: left, y: top, width: width, height: height)
                left += width + spacing
                rowHeight = max(rowHeight, height)
            }
            widest = max(widest, left - spacing)
            top += rowHeight + spacing
        }
        return (frames, CGSize(width: max(0, widest), height: max(0, top - spacing)))
    }
}

/// A chip that is a button: the text on `Surface` in a capsule (`themeChip`), a checkmark and a
/// thicker edge while it is the chosen one (so the choice is not colour alone), the selected trait
/// for VoiceOver and at least 44 points high. The text is `TextPrimary`.
struct ThemeChipButton<Content: View>: View {
    let isSelected: Bool
    let action: () -> Void
    private let label: Content

    init(isSelected: Bool, action: @escaping () -> Void, @ViewBuilder label: () -> Content) {
        self.isSelected = isSelected
        self.action = action
        self.label = label()
    }

    var body: some View {
        Button(action: action) {
            HStack(spacing: 6) {
                if isSelected {
                    Image(systemName: "checkmark")
                        .font(.footnote.weight(.bold))
                        .foregroundStyle(Theme.accent)
                        .accessibilityHidden(true)
                }
                label
                    .font(.subheadline)
                    .foregroundStyle(Theme.textPrimary)
                    .multilineTextAlignment(.center)
                    .lineLimit(ThemeBlockMetrics.chipLineLimit)
                    .minimumScaleFactor(ThemeBlockMetrics.chipMinimumScaleFactor)
            }
            .themeChip(isSelected: isSelected)
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(isSelected ? .isSelected : [])
    }
}

/// The header of a form section with the bean glyph picture at its end (the brew form, M2-T56b):
/// `ThemeFormHeader`'s style plus the amber bean, decorative and without touches.
///
/// The one order of a header's end (M2-T120): the glyph, then the info icon at its RIGHT ("Bean ---- glyph (i)").
/// `CollapsibleSectionHeader` has the same order, followed by its chevron.
struct ThemeBeanFormHeader: View {
    let title: LocalizedStringKey
    /// An icon of `Theme.Icon`, drawn in cream (`ThemeIcon`, plate family) on the espresso disc (M14-T42: one tint for
    /// every header disc; it was amber for the bean and statistics, cream for the others).
    var icon: Theme.Icon = .bean
    /// One line at the usual text sizes (M2-T110, every header since M2-T114): the title shrinks before it would wrap.
    var singleLine = true
    /// The title is not read by VoiceOver (the screen's navigation title says it); the icon stays (M2-T115).
    var hidesTitleFromVoiceOver = false
    /// An explanation behind an icon at the header's trailing end (M2-T114).
    var info: InfoSpec?
    /// The title's text style; nil takes the screen's (`bagTypeHierarchy()`), else `.title2`.
    var titleStyle: Font.TextStyle?
    @Environment(\.sectionTitleStyle) private var screenTitleStyle

    var body: some View {
        ThemeSectionHeader(title: title, titleStyle: BagTypeScale.headerStyle(own: titleStyle, screen: screenTitleStyle), singleLine: singleLine, hidesTitleFromVoiceOver: hidesTitleFromVoiceOver) {
            // One row of their own, so the order also holds when the header stacks at the accessibility sizes.
            HStack(spacing: 12) {
                ThemeIcon(.art(icon), family: .plate(.disc))
                    // A disc of opaque espresso of its own: cream on it is 13.4:1 (`scripts/check-ios-colours.mjs`).
                    .padding(ThemeBlockMetrics.headerGlyphPadding)
                    .background(Theme.espresso, in: Circle())
                    .accessibilityHidden(true)
                // The icon is in the header plate (M2-T116), to the right of the glyph (M2-T120).
                HeaderInfoButton(spec: info, section: title)
            }
        }
        .textCase(nil)
        .padding(.vertical, 4)
        .headerFrame()
    }
}

/// The leading icon of a row on a `Surface` card (M2-T79b): `ThemeIcon`'s row family, caramel (`Accent`), 24 pt in a
/// 28 pt slot (M14-T42). Decorative, no touches.
struct ThemeRowIcon: View {
    let icon: Theme.Icon

    var body: some View {
        ThemeIcon(.art(icon), family: .row)
    }
}

/// A function icon of `Theme.Icon` (M2-T80: share, trash, warning, lock, star, clock and the others) in the place of an
/// SF Symbol, in a line of text or a control: `ThemeIcon`'s inline family. It takes the colour of the `foregroundStyle`
/// of the line or control it sits in, so the pairings are the ones of the text there. Decorative and without touches:
/// the control around it has the accessibility label. Its side grows with Dynamic Type up to twice its base size.
struct ThemeGlyph: View {
    let icon: Theme.Icon
    let style: Font.TextStyle

    init(_ icon: Theme.Icon, relativeTo style: Font.TextStyle = .body) {
        self.icon = icon
        self.style = style
    }

    var body: some View {
        ThemeIcon(.art(icon), family: .inline(style))
    }
}
