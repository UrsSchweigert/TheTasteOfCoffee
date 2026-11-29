import SwiftUI

/// The coffee look (M2-T41, ADR 0032). The only file that names the colour sets of
/// `Assets.xcassets`; the sets are the only place a colour value is written. Screens use the
/// names and modifiers below, never a colour literal or a system colour as a brand tint
/// (`scripts/check-ios-colours.mjs` fails on one).
///
/// The accent colour is also the app's global tint (`AccentColor`, set in the build settings),
/// so buttons, links, sliders, steppers and pickers take it without a modifier. A `Toggle` stays
/// green unless `.tint(Theme.accent)` is applied, so every toggle does.
enum Theme {
    /// Espresso brown in light mode, caramel in dark mode.
    static let accent = Color("AccentColor")
    /// Text and icons on a filled accent button.
    static let onAccent = Color("OnAccent")
    /// Behind forms (cream; dark roast in dark mode).
    static let formBackground = Color("FormBackground")
    /// Behind lists and plain screens.
    static let listBackground = Color("ListBackground")
    /// Rows and cards on those backgrounds.
    static let surface = Color("Surface")
    static let textPrimary = Color("TextPrimary")
    /// Captions, footers and hints. Not the system's `.secondary`, which is a translucent grey
    /// that nearly fails 4.5:1 on cream (ADR 0032, point 3).
    static let textSecondary = Color("TextSecondary")
    /// Background of a swipe action; the system draws its label in white (8.5:1 light, 5.8:1 dark).
    static let swipeAction = Color("SwipeAction")
    /// A second swipe action next to the first, so the two look different.
    static let swipeActionSecondary = Color("SwipeActionSecondary")
    /// A destructive swipe action (Delete Brew) that must not use the destructive role: a clear
    /// red under the white system label (6.5:1 light, 6.0:1 dark).
    static let swipeActionDestructive = Color("SwipeActionDestructive")
    /// Error and failure text and its icon. The system red is 3.0 to 3.4:1 on cream; the
    /// destructive button role keeps the system red.
    static let errorText = Color("ErrorText")
    /// The marker of the user's average on a rating slider, and its number (M2-T48). Teal, so
    /// it differs in hue from the espresso thumb and track; the marker is also a diamond, not
    /// a circle. Drawn beside the track, on the row.
    static let averageMarker = Color("AverageMarker")
    /// The colour the marble image is multiplied with (M2-T55): white in light mode, so the
    /// cream marble shows as it is, and a warm brown in dark mode, which turns it into dark
    /// brown marble with its veins.
    static let marbleTint = Color("MarbleTint")
    /// The scrim over the marble that keeps `TextPrimary` readable on its darkest veins
    /// (docs/design/title-screen-look.md): cream in light mode, dark roast in dark mode.
    static let marbleScrim = Color("MarbleScrim")

    /// How strong the scrim over the marble is, light and dark. With these values `TextPrimary`
    /// on the worst pixel of the marble is 8.6:1 (light) and 8.0:1 (dark);
    /// `scripts/check-ios-colours.mjs` recomputes both from the colour sets.
    static let marbleScrimOpacityLight = 0.6
    static let marbleScrimOpacityDark = 0.1
    /// How much of a pill's crema texture a plate covers: the texture shows, the text stays at
    /// 6.3:1 or better on the worst pixel (also checked by the script).
    static let neutralPlateOpacity = 0.88
    static let accentPlateOpacity = 0.9

    /// A title or large heading: system font, rounded design, heavier weight. A text style, not
    /// a size, so Dynamic Type scales it.
    static func titleFont(_ style: Font.TextStyle = .largeTitle) -> Font {
        .system(style, design: .rounded, weight: .bold)
    }
}

extension View {
    /// A form: the system's grey is hidden and cream (dark roast in dark mode) shows instead.
    /// Add `surfaceRow()` to its rows.
    func formBackground() -> some View {
        scrollContentBackground(.hidden)
            .background(Theme.formBackground, ignoresSafeAreaEdges: .all)
    }

    /// A list.
    func listBackground() -> some View {
        scrollContentBackground(.hidden)
            .background(Theme.listBackground, ignoresSafeAreaEdges: .all)
    }

    /// A plain screen that is not a scroll view (sign-in, onboarding, fallbacks).
    func screenBackground() -> some View {
        background(Theme.listBackground, ignoresSafeAreaEdges: .all)
    }

    /// A row of a form or list on `Surface`.
    func surfaceRow() -> some View {
        listRowBackground(Theme.surface)
    }

    /// Captions, footers, hints and other secondary text.
    func secondaryText() -> some View {
        foregroundStyle(Theme.textSecondary)
    }

    /// Scores, selected marks and other accent-coloured values.
    func accentText() -> some View {
        foregroundStyle(Theme.accent)
    }

    /// A title: rounded and bold on system fonts, in `TextPrimary`.
    func themeTitle(_ style: Font.TextStyle = .largeTitle) -> some View {
        font(Theme.titleFont(style))
            .foregroundStyle(Theme.textPrimary)
    }
}

/// A filled button in the accent colour with `OnAccent` text and icons. The system's
/// `.borderedProminent` always writes white, which on the caramel accent of dark mode is about
/// 2:1; `OnAccent` is the colour ADR 0032 checked at 8.2:1 (light) and 9.5:1 (dark). For a
/// destructive action keep `.borderedProminent` with `role: .destructive`.
struct ProminentButtonStyle: ButtonStyle {
    @Environment(\.isEnabled) private var isEnabled
    @Environment(\.controlSize) private var controlSize

    func makeBody(configuration: Configuration) -> some View {
        let shape = RoundedRectangle(cornerRadius: 10, style: .continuous)
        return configuration.label
            .labelStyle(.titleAndIcon)
            .font(.body.weight(.semibold))
            .multilineTextAlignment(.center)
            .foregroundStyle(Theme.onAccent)
            .padding(.horizontal, 16)
            .padding(.vertical, controlSize == .large ? 14 : 10)
            .frame(minHeight: controlSize == .large ? 50 : 44)
            .background(Theme.accent, in: shape)
            .contentShape(shape)
            .opacity(configuration.isPressed ? 0.7 : (isEnabled ? 1 : 0.5))
    }
}

extension ButtonStyle where Self == ProminentButtonStyle {
    /// `.buttonStyle(.prominent)`.
    static var prominent: ProminentButtonStyle { ProminentButtonStyle() }
}

// MARK: - The marble look (M2-T55, docs/design/title-screen-look.md)

/// The marble page background: the marble image, multiplied with `Theme.marbleTint` and covered
/// by `Theme.marbleScrim`. With Reduce Transparency on, the image is dropped and the plain list
/// colour shows, so nothing busy sits behind text. Decorative: hidden from VoiceOver.
struct MarbleBackground: View {
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.accessibilityReduceTransparency) private var reduceTransparency

    var body: some View {
        Group {
            if reduceTransparency {
                Theme.listBackground
            } else {
                // The overlay is sized by the clear colour (the screen), not by the image.
                // `clipped()` clips only the drawing, not hit-testing: the overflow of the
                // scaled-to-fill image would take touches, so a decorative background takes none.
                Color.clear
                    .overlay {
                        ZStack {
                            Image(decorative: "Marble")
                                .resizable()
                                .scaledToFill()
                            Theme.marbleTint
                                .blendMode(.multiply)
                            Theme.marbleScrim
                                .opacity(colorScheme == .dark ? Theme.marbleScrimOpacityDark : Theme.marbleScrimOpacityLight)
                        }
                        .compositingGroup()
                    }
                    .clipped()
                    .allowsHitTesting(false)
            }
        }
        .accessibilityHidden(true)
    }
}

/// The crema texture under a pill or a bar, covered by a plate of `plate` at `plateOpacity`.
/// With Reduce Transparency on, only the opaque plate.
struct CremaPlate: View {
    let plate: Color
    let plateOpacity: Double
    @Environment(\.accessibilityReduceTransparency) private var reduceTransparency

    var body: some View {
        if reduceTransparency {
            plate
        } else {
            // `clipped()` clips only the drawing, not hit-testing. The 512 by 512 texture scaled
            // to fill a 361 by 56 bar is about 361 pt tall, and without `allowsHitTesting(false)`
            // that invisible overflow took every touch above the bar (the photo tiles, the cards).
            Color.clear
                .overlay {
                    ZStack {
                        Image(decorative: "Crema")
                            .resizable()
                            .scaledToFill()
                        plate.opacity(plateOpacity)
                    }
                }
                .clipped()
                .allowsHitTesting(false)
                .accessibilityHidden(true)
        }
    }
}

extension View {
    /// A scrolling screen on the marble (the title screen). Forms and long lists keep
    /// `formBackground()` and `listBackground()`.
    func marbleBackground() -> some View {
        scrollContentBackground(.hidden)
            .background {
                MarbleBackground()
                    .ignoresSafeArea()
            }
    }

    /// A row of a marble list that has no card of its own: no plate, no separator, no insets
    /// beyond `horizontal`.
    func marbleRow(horizontal: CGFloat = 16) -> some View {
        listRowBackground(Color.clear)
            .listRowSeparator(.hidden)
            .listRowInsets(EdgeInsets(top: 6, leading: horizontal, bottom: 6, trailing: horizontal))
    }
}

/// Which of the two pill looks a `CremaPillButtonStyle` has.
enum CremaPillKind: Sendable {
    /// Cream plate in light mode, dark roast in dark mode, `TextPrimary` text.
    case neutral
    /// The accent colour (espresso, caramel in dark mode), `OnAccent` text.
    case accent
}

/// A large pill button on the crema texture (the title screen's "Cup Shot" and "Add Brew"). At
/// least 56 points high and as wide as it is offered; the label wraps, so it grows with Dynamic
/// Type instead of clipping.
struct CremaPillButtonStyle: ButtonStyle {
    let kind: CremaPillKind
    @Environment(\.isEnabled) private var isEnabled

    func makeBody(configuration: Configuration) -> some View {
        let shape = Capsule()
        return configuration.label
            .labelStyle(.titleAndIcon)
            .font(.headline)
            .multilineTextAlignment(.center)
            .foregroundStyle(kind == .accent ? Theme.onAccent : Theme.textPrimary)
            .padding(.horizontal, 20)
            .padding(.vertical, 12)
            .frame(maxWidth: .infinity, minHeight: 56)
            .background {
                CremaPlate(
                    plate: kind == .accent ? Theme.accent : Theme.surface,
                    plateOpacity: kind == .accent ? Theme.accentPlateOpacity : Theme.neutralPlateOpacity
                )
            }
            .clipShape(shape)
            .overlay {
                shape.strokeBorder(Theme.accent, lineWidth: 1)
            }
            .contentShape(shape)
            .opacity(configuration.isPressed ? 0.75 : (isEnabled ? 1 : 0.5))
    }
}

extension ButtonStyle where Self == CremaPillButtonStyle {
    /// `.buttonStyle(.cremaPill(.accent))`.
    static func cremaPill(_ kind: CremaPillKind) -> CremaPillButtonStyle {
        CremaPillButtonStyle(kind: kind)
    }
}

extension View {
    /// A card: a rounded `Surface` plate with a thin accent edge. For content that is not a list
    /// row (a chip, the bottom bar); a list row uses `cardRow()`.
    func themeCard(cornerRadius: CGFloat = 20) -> some View {
        background(Theme.surface, in: RoundedRectangle(cornerRadius: cornerRadius, style: .continuous))
            .overlay {
                RoundedRectangle(cornerRadius: cornerRadius, style: .continuous)
                    .strokeBorder(Theme.accent.opacity(0.35), lineWidth: 1)
            }
    }

    /// A list row that is a card on the marble: `Surface`, no separator. Each card is a section
    /// of its own, so the system rounds it and keeps a gap between the cards.
    func cardRow() -> some View {
        listRowBackground(Theme.surface)
            .listRowSeparator(.hidden)
    }
}

/// The bean glyph of the section headers: an accent bean with its crease. Decorative.
struct BeanGlyph: View {
    var body: some View {
        ZStack {
            Ellipse()
                .fill(Theme.accent)
                .aspectRatio(0.72, contentMode: .fit)
            BeanCrease()
                .stroke(Theme.surface, lineWidth: 2)
                .aspectRatio(0.72, contentMode: .fit)
        }
        .rotationEffect(.degrees(35))
        .accessibilityHidden(true)
    }
}

/// The S-shaped crease down the middle of a bean.
struct BeanCrease: Shape {
    func path(in rect: CGRect) -> Path {
        var path = Path()
        path.move(to: CGPoint(x: rect.midX, y: rect.minY + rect.height * 0.08))
        path.addCurve(
            to: CGPoint(x: rect.midX, y: rect.maxY - rect.height * 0.08),
            control1: CGPoint(x: rect.minX + rect.width * 0.1, y: rect.height * 0.35),
            control2: CGPoint(x: rect.maxX - rect.width * 0.1, y: rect.height * 0.65)
        )
        return path
    }
}

/// A section header of the title screen: the title in the rounded heading font, a thin rule and
/// the bean glyph. The title is the heading for VoiceOver; rule and glyph are decorative.
struct ThemeSectionHeader: View {
    let title: LocalizedStringKey

    var body: some View {
        HStack(spacing: 12) {
            Text(title)
                .font(Theme.titleFont(.title2))
                .foregroundStyle(Theme.textPrimary)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityAddTraits(.isHeader)
            Rectangle()
                .fill(Theme.textPrimary.opacity(0.5))
                .frame(height: 1)
                .accessibilityHidden(true)
            BeanGlyph()
                .frame(width: 28, height: 28)
        }
    }
}

/// A bag on the shelf carousel: a folded-top silhouette. Decorative.
struct BagShape: Shape {
    func path(in rect: CGRect) -> Path {
        var path = Path()
        let fold = rect.height * 0.12
        path.addRoundedRect(
            in: CGRect(x: rect.minX, y: rect.minY + fold, width: rect.width, height: rect.height - fold),
            cornerSize: CGSize(width: 14, height: 14)
        )
        path.addRoundedRect(
            in: CGRect(x: rect.minX + rect.width * 0.08, y: rect.minY, width: rect.width * 0.84, height: fold * 1.8),
            cornerSize: CGSize(width: 5, height: 5)
        )
        return path
    }
}

/// The bottom bar of the title screen: two destinations on one crema plate with a rule between
/// them. Side by side normally, stacked at accessibility text sizes.
struct ThemeBottomBar<Leading: View, Trailing: View>: View {
    private let leading: Leading
    private let trailing: Trailing
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    init(@ViewBuilder leading: () -> Leading, @ViewBuilder trailing: () -> Trailing) {
        self.leading = leading()
        self.trailing = trailing()
    }

    var body: some View {
        let layout = dynamicTypeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(spacing: 0))
            : AnyLayout(HStackLayout(spacing: 0))
        layout {
            leading
                .frame(maxWidth: .infinity)
            Rectangle()
                .fill(Theme.textPrimary.opacity(0.5))
                .frame(width: dynamicTypeSize.isAccessibilitySize ? nil : 1, height: dynamicTypeSize.isAccessibilitySize ? 1 : 28)
                .accessibilityHidden(true)
            trailing
                .frame(maxWidth: .infinity)
        }
        .background {
            CremaPlate(plate: Theme.surface, plateOpacity: Theme.neutralPlateOpacity)
        }
        .clipShape(RoundedRectangle(cornerRadius: 28, style: .continuous))
        .contentShape(RoundedRectangle(cornerRadius: 28, style: .continuous))
        .overlay {
            RoundedRectangle(cornerRadius: 28, style: .continuous)
                .strokeBorder(Theme.accent, lineWidth: 1)
        }
    }
}
