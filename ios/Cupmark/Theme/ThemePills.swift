import SwiftUI

// The title pills (M19-T73: moved out of `Theme.swift`, unchanged).

// MARK: - The title pills (M2-T59)

/// Which of the two pill pictures a `TitlePillButtonStyle` has, and the colour of the text and
/// icon on it: cream on the calm dark pill, dark espresso on the bright amber pill.
enum TitlePillKind: Sendable {
    case dark
    case amber

    var artName: String {
        switch self {
        case .dark: return Theme.Art.pillDark
        case .amber: return Theme.Art.pillAmber
        }
    }

    var contentColour: Color {
        switch self {
        case .dark: return Theme.cream
        case .amber: return Theme.espresso
        }
    }
}

/// The numbers that keep a pill's label from clipping, in one place so a test can pin them.
enum TitlePillMetrics {
    /// The label wraps to two lines and then shrinks, so it never clips at the large text sizes.
    static let lineLimit = 2
    static let minimumScaleFactor = 0.6
    /// The least height of a pill (a 44-point target with room for the artwork).
    static let minimumHeight: CGFloat = 56
    /// The icon scales with the text up to this side.
    static let maximumIconSide: CGFloat = 44
}

/// The picture of a pill, drawn behind the label of a `TitlePillButtonStyle`. The 700 by 180 art
/// has round ends, so it is never stretched unevenly: its straight middle (pixels 90 to 610) is
/// scaled by one factor until it covers the button, and a capsule clip cuts the new round ends.
/// The ends of the art are never seen, so they cannot distort at any width or height, and no
/// corner of the picture is transparent. (`resizable(capInsets:)` would stretch the 90 pixel ends
/// to the button's height, which a 56 point pill makes about 3 times too flat.) Decorative and
/// without touches: the picture is larger than the button, and `clipShape` clips only the
/// drawing, not hit-testing (ios/README, "Lesson (macOS runs 1 to 7)").
struct TitlePillArt: View {
    let kind: TitlePillKind

    var body: some View {
        GeometryReader { proxy in
            let scale = max(proxy.size.width / CGFloat(Theme.Art.Pill.middleWidth), proxy.size.height / CGFloat(Theme.Art.Pill.height))
            Image(decorative: kind.artName)
                .resizable()
                .frame(width: CGFloat(Theme.Art.Pill.width) * scale, height: CGFloat(Theme.Art.Pill.height) * scale)
                .position(x: proxy.size.width / 2, y: proxy.size.height / 2)
                .allowsHitTesting(false)
        }
        .clipShape(Capsule())
        .overlay {
            Capsule()
                .strokeBorder(Theme.cream.opacity(0.35), lineWidth: 1)
                .allowsHitTesting(false)
        }
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }
}

/// The label of a title pill: the icon and the text next to it, as one group in the middle of the
/// pill. The text wraps to two lines and then scales down (`TitlePillMetrics`). `detail` is a smaller
/// second line under the title (M14-T3: the bag Add Brew is for): one line that shrinks and then cuts off
/// at its end, in the pill's colour; it is untrusted text, shown verbatim.
struct TitlePillLabel: View {
    let kind: TitlePillKind
    /// One of the one-colour icons, or an SF Symbol, drawn here in the pill's colour (`ThemeIcon`, control family).
    let source: ThemeIcon.Source
    let title: LocalizedStringKey
    var detail: String?

    init(kind: TitlePillKind, icon: Theme.Icon, title: LocalizedStringKey, detail: String? = nil) {
        self.kind = kind
        self.source = .art(icon)
        self.title = title
        self.detail = detail
    }

    init(kind: TitlePillKind, systemImage: String, title: LocalizedStringKey, detail: String? = nil) {
        self.kind = kind
        self.source = .system(systemImage)
        self.title = title
        self.detail = detail
    }

    var body: some View {
        HStack(spacing: 8) {
            ThemeIcon(source, family: .control(.pill))
            VStack(alignment: .leading, spacing: 1) {
                Text(title)
                    .font(.headline)
                    .foregroundStyle(kind.contentColour)
                    .multilineTextAlignment(.leading)
                    .lineLimit(TitlePillMetrics.lineLimit)
                    .minimumScaleFactor(TitlePillMetrics.minimumScaleFactor)
                if let detail {
                    Text(verbatim: detail)
                        .font(.footnote)
                        .foregroundStyle(kind.contentColour)
                        .lineLimit(1)
                        .truncationMode(.tail)
                        .minimumScaleFactor(TitlePillMetrics.minimumScaleFactor)
                }
            }
        }
        // The icon takes the colour of the pill's text (`ThemeIcon`, control family).
        .foregroundStyle(kind.contentColour)
        .frame(maxWidth: .infinity)
    }
}

/// A large pill button on the title pill art. At least 56 points high and as wide as it is
/// offered; put a `TitlePillLabel` in it. The whole capsule is the tap area.
struct TitlePillButtonStyle: ButtonStyle {
    let kind: TitlePillKind
    /// The pill takes the height it is offered (M14-T35): for pills that stand together and must be equally high
    /// (`EqualHeightPills`). Off, the pill is as high as its label needs.
    var fillsHeight = false
    @Environment(\.isEnabled) private var isEnabled

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .padding(.horizontal, 16)
            .padding(.vertical, 10)
            .frame(maxWidth: .infinity, minHeight: TitlePillMetrics.minimumHeight, maxHeight: fillsHeight ? .infinity : nil)
            .background {
                TitlePillArt(kind: kind)
            }
            .contentShape(Capsule())
            .opacity(configuration.isPressed ? 0.75 : (isEnabled ? 1 : 0.5))
    }
}

extension ButtonStyle where Self == TitlePillButtonStyle {
    /// `.buttonStyle(.titlePill(.amber))`.
    static func titlePill(_ kind: TitlePillKind) -> TitlePillButtonStyle {
        TitlePillButtonStyle(kind: kind)
    }

    /// `.buttonStyle(.titlePill(.amber, fillsHeight: true))`: inside `EqualHeightPills`.
    static func titlePill(_ kind: TitlePillKind, fillsHeight: Bool) -> TitlePillButtonStyle {
        TitlePillButtonStyle(kind: kind, fillsHeight: fillsHeight)
    }
}

/// Pills that stand together are equally high (M14-T35, owner 2026-12-08: on a small phone Brew Shot was lower than
/// Add Brew with its second line): every pill gets the height of the one that needs the most, side by side in equal
/// widths, or one under the other (`stacked`, at accessibility text sizes). The pills use
/// `.titlePill(kind, fillsHeight: true)`. One pill alone has the whole width and its own height.
struct EqualHeightPills: Layout {
    var stacked = false
    var spacing: CGFloat = 12

    /// The frames of `count` pills in a row or a column of `width`, each `height` high. Pure, so it is tested.
    static func frames(count: Int, width: CGFloat, height: CGFloat, stacked: Bool, spacing: CGFloat) -> [CGRect] {
        guard count > 0 else {
            return []
        }
        if stacked {
            return (0..<count).map { index in
                CGRect(x: 0, y: CGFloat(index) * (height + spacing), width: width, height: height)
            }
        }
        let each = Self.pillWidth(count: count, width: width, stacked: false, spacing: spacing)
        return (0..<count).map { index in
            CGRect(x: CGFloat(index) * (each + spacing), y: 0, width: each, height: height)
        }
    }

    static func pillWidth(count: Int, width: CGFloat, stacked: Bool, spacing: CGFloat) -> CGFloat {
        guard count > 0, !stacked else {
            return width
        }
        return max(0, (width - spacing * CGFloat(count - 1)) / CGFloat(count))
    }

    /// The height every pill gets: the most any of them needs at its width.
    private func commonHeight(_ subviews: Subviews, width: CGFloat) -> CGFloat {
        let each = Self.pillWidth(count: subviews.count, width: width, stacked: stacked, spacing: spacing)
        var height: CGFloat = 0
        for subview in subviews {
            height = max(height, subview.sizeThatFits(ProposedViewSize(width: each, height: nil)).height)
        }
        return height
    }

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        guard !subviews.isEmpty else {
            return .zero
        }
        let width = proposal.width ?? 320
        let height = commonHeight(subviews, width: width)
        let frames = Self.frames(count: subviews.count, width: width, height: height, stacked: stacked, spacing: spacing)
        return CGSize(width: width, height: frames.last?.maxY ?? 0)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        let height = commonHeight(subviews, width: bounds.width)
        let frames = Self.frames(count: subviews.count, width: bounds.width, height: height, stacked: stacked, spacing: spacing)
        for (subview, frame) in zip(subviews, frames) {
            subview.place(
                at: CGPoint(x: bounds.minX + frame.minX, y: bounds.minY + frame.minY),
                anchor: .topLeading,
                proposal: ProposedViewSize(width: frame.width, height: frame.height)
            )
        }
    }
}
