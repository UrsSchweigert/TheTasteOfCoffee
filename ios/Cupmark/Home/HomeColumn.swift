import SwiftUI

/// The title screen's one column (M14-T40, `docs/design/home-element-system.md`): every head, row, card, pill and
/// first tile starts `inset` points from the screen's edge and ends the same distance from the other edge, with one
/// corner radius. The list's own side margin is 0 on this screen; every row places itself with `inset` (a tile strip
/// with 0, and its own content margin of `inset`). The spacing tokens are fixed; heights and icons grow with the text.
enum HomeColumn {
    /// From the screen's safe-area edge to the outer edge of every head, row, card, pill and first tile.
    static let inset: CGFloat = 16
    /// From an element's outer edge to its content: head text, row icon, card content.
    static let contentPadding: CGFloat = 16
    /// Every plate, row, card and tile (the title pills are capsules, the gear a circle).
    static let cornerRadius: CGFloat = 16
    /// Between a head and its content, and between two rows of one block.
    static let itemGap: CGFloat = 8
    /// Above a head, and above a block that has none.
    static let blockGap: CGFloat = 24
    /// Between tiles.
    static let tileGap: CGFloat = 8
    /// The least height of a navigation row; scaled with `.body` where it is used.
    static let rowMinHeight: CGFloat = 52

    /// The width of one of `count` tiles that share a column of `columnWidth` exactly.
    static func tileWidth(columnWidth: CGFloat, count: Int = 3) -> CGFloat {
        guard count > 0 else {
            return max(columnWidth, 0)
        }
        let gaps = tileGap * CGFloat(count - 1)
        return max((columnWidth - gaps) / CGFloat(count), 0)
    }
}

/// A section head of the title screen (kind A): the plate of `ThemeSectionHeader` at the column's radius, one
/// accessibility element (so its frame is its plate) with the heading trait. Never tappable.
struct HomeSectionHead<Trailing: View>: View {
    let title: LocalizedStringKey
    let identifier: String
    private let trailing: Trailing

    init(title: LocalizedStringKey, identifier: String, @ViewBuilder trailing: () -> Trailing) {
        self.title = title
        self.identifier = identifier
        self.trailing = trailing()
    }

    var body: some View {
        ThemeSectionHeader(title: title, titleStyle: .title3, singleLine: true, cornerRadius: HomeColumn.cornerRadius) {
            trailing
        }
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isHeader)
        .accessibilityIdentifier(identifier)
        .homeColumnMarker(identifier)
    }
}

extension HomeSectionHead where Trailing == EmptyView {
    init(title: LocalizedStringKey, identifier: String) {
        self.init(title: title, identifier: identifier) {
            EmptyView()
        }
    }
}

/// The icon of a navigation row: a one-colour art icon or an SF Symbol, in the accent colour, 24 pt scaled.
enum HomeRowIcon {
    case art(String)
    case symbol(String)
}

/// The inside of a navigation row (kind B): icon, title, an optional value and the amber chevron. No plate; the
/// caller draws it (`homeRowPlate`) because a row with a second target puts one plate around two parts.
struct HomeRowContent: View {
    let title: LocalizedStringKey
    let icon: HomeRowIcon
    var value: String?
    var showsChevron = true
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @ScaledMetric(relativeTo: .body) private var minHeight: CGFloat = HomeColumn.rowMinHeight
    @ScaledMetric(relativeTo: .body) private var iconSide: CGFloat = 24

    var body: some View {
        let large = dynamicTypeSize.isAccessibilitySize
        HStack(alignment: .center, spacing: 12) {
            iconView
            titleText(large: large)
                .frame(maxWidth: .infinity, alignment: .leading)
            if let value {
                Text(verbatim: value)
                    .font(.body)
                    .foregroundStyle(Theme.textSecondary)
                    .monospacedDigit()
            }
            if showsChevron {
                Image(systemName: "chevron.right")
                    .font(.body.weight(.semibold))
                    .foregroundStyle(Theme.accent)
                    .accessibilityHidden(true)
            }
        }
        .padding(.horizontal, HomeColumn.contentPadding)
        .padding(.vertical, 10)
        .frame(minHeight: minHeight)
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    /// One line where it fits, shrunk to 85 % where that makes it fit, then a second line (no limit at accessibility sizes).
    @ViewBuilder
    private func titleText(large: Bool) -> some View {
        if large {
            styled(Text(title))
        } else {
            ViewThatFits(in: .horizontal) {
                styled(Text(title)).lineLimit(1)
                styled(Text(title)).lineLimit(1).minimumScaleFactor(0.85)
                styled(Text(title)).fixedSize(horizontal: false, vertical: true)
            }
        }
    }

    private func styled(_ text: Text) -> some View {
        text
            .font(.headline)
            .foregroundStyle(Theme.textPrimary)
            .multilineTextAlignment(.leading)
            .fixedSize(horizontal: false, vertical: true)
    }

    @ViewBuilder
    private var iconView: some View {
        let side = min(iconSide, 44)
        switch icon {
        case .art(let name):
            Image(decorative: name)
                .renderingMode(.template)
                .resizable()
                .scaledToFit()
                .frame(width: side, height: side)
                .foregroundStyle(Theme.accent)
                .allowsHitTesting(false)
        case .symbol(let name):
            Image(systemName: name)
                .font(.body)
                .foregroundStyle(Theme.accent)
                .frame(width: side, height: side)
                .accessibilityHidden(true)
        }
    }
}

/// One navigation row (kind B): a button that opens a screen, as wide as the column, with the plate, the radius
/// and the chevron every row has. Its label is its visible title; a value (the count of sync issues) is its
/// accessibility value. The whole row is the target.
struct HomeNavigationRow: View {
    let title: LocalizedStringKey
    let icon: HomeRowIcon
    var value: String?
    let identifier: String
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HomeRowContent(title: title, icon: icon, value: value)
                .homeRowPlate()
                .homeColumnMarker(identifier)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(Text(title))
        .accessibilityValue(value ?? "")
        .accessibilityIdentifier(identifier)
    }
}

extension View {
    /// The plate of a row, a card or a tile of the title screen: `Surface` with the accent hairline, at the column's radius.
    func homeRowPlate() -> some View {
        themeCard(cornerRadius: HomeColumn.cornerRadius)
    }
}

extension View {
    /// UI tests only (a Debug build's UI-test launch): an element named `<identifier>-plate` with exactly this view's
    /// frame. A list row holding one element is reported with the whole cell's frame (the window's width), so the
    /// column's edges cannot be read from the row's own element; the marker is the plate. It takes no touches and
    /// does not exist in a Release build.
    @ViewBuilder
    func homeColumnMarker(_ identifier: String, edgeOnly: Bool = false) -> some View {
        #if DEBUG
        if ProcessInfo.processInfo.arguments.contains(UITestLaunch.argument), edgeOnly {
            // Only the top hairline of a view that cannot take an element behind it (the stacked pills): the width is
            // the view's, the height 1 pt, so the pills keep the hit point of their centres.
            overlay(alignment: .top) {
                Color.clear
                    .frame(height: 1)
                    .allowsHitTesting(false)
                    .accessibilityElement()
                    .accessibilityIdentifier("\(identifier)-plate")
            }
        } else if ProcessInfo.processInfo.arguments.contains(UITestLaunch.argument) {
            // Behind, not over, the view: an element on top would take the hit point away from it (`isHittable`).
            background {
                Color.clear
                    .allowsHitTesting(false)
                    .accessibilityElement()
                    .accessibilityIdentifier("\(identifier)-plate")
            }
        } else {
            self
        }
        #else
        self
        #endif
    }
}
