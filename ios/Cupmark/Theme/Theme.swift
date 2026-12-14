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
    /// Colour behind forms; since M2-T79 only the plain tone of placeholders and the pairings of the
    /// contrast checks (the marble is behind every screen).
    static let formBackground = Color("FormBackground")
    /// The solid navigation bar of a marble screen (the bottom bars use `.regularMaterial`).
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
    /// The marker of the user's average on a rating criterion's row of beans, and its number (M2-T48). Teal, so
    /// it differs in hue from the espresso beans; the marker is also a thin upright bar, not the
    /// community's ring. Drawn on the row of beans (M2-T140).
    static let averageMarker = Color("AverageMarker")
    /// Cream (`#F3E3C8`, the same in light and dark mode): text and icons on the dark marble art
    /// of the title screen and on the calm dark pill, and the title bar's text. The marble is dark in
    /// both appearances, so this does not follow the appearance (M2-T59).
    static let cream = Color("Cream")
    /// Dark espresso (`#2A1810`, the same in both appearances): text on the amber pill and on the
    /// bag labels, and the opaque plate and title bar that cream text sits on (M2-T59).
    static let espresso = Color("Espresso")
    /// The one teal (`#008287`, the same in both appearances, M14-T62): for loading or waiting states only, never
    /// decoration. It marks a bag whose look is still being made (the ghost outline and shimmer). A non-text graphic:
    /// 3:1 or more on espresso and on cream (`scripts/check-ios-colours.mjs`, `ThemeColourTests`).
    static let busy = Color("Busy")
    /// The rating beans, the one amber that is not the main action's pill (M14-T42): light `#94560F` (5.66:1 on
    /// `Surface`), dark `#E8942A` (6.71:1). Amber means the score, the main action and the app's own mark, nothing else.
    static let amber = Color("Amber")
    /// How much espresso lies over the blurred bag graphic behind a bag's screen (`BagBackdrop`, M2-T177): a fixed
    /// amount, whatever the bag's colours. `scripts/check-ios-colours.mjs` recomputes the plates' cream text over
    /// the lightest pixel a bag can have (white) under it.
    static let bagBackdropDimOpacity = 0.45
    /// How much black a see-through card lays over what is behind it (M7-T130), and the strength of its light edge.
    /// `scripts/check-ios-colours.mjs` recomputes the dark appearance's text colours on it over a white bag.
    static let seeThroughCardOpacity = 0.62
    static let seeThroughCardEdgeOpacity = 0.28
    static var seeThroughCard: Color {
        Color.black.opacity(seeThroughCardOpacity)
    }
    static var seeThroughCardEdge: Color {
        cream.opacity(seeThroughCardEdgeOpacity)
    }

    /// `cream`'s own components, as numbers (M2-T156): the tests of the bag's label compare a pixel with them. A
    /// test checks them against the colour set.
    static let creamComponents = PackageRGB(r: creamShare(243), g: creamShare(227), b: creamShare(200))

    /// The note over the system camera (M2-T166): cream on an almost opaque espresso plate, as on the title screen's
    /// plates, whatever the camera shows behind it. UIKit, since the camera's overlay is.
    static var cameraNotePlate: UIColor {
        UIColor(espresso).withAlphaComponent(0.9)
    }

    static var cameraNoteText: UIColor {
        UIColor(cream)
    }

    private static func creamShare(_ byte: Double) -> Double {
        byte / 255
    }

    /// A colour taken from the photo of a bag's package (M2-T156), for the shelf bag's label. A graphic, never text.
    static func packageColour(_ colour: PackageRGB) -> Color {
        Color(red: colour.r, green: colour.g, blue: colour.b)
    }

    /// How much of the marble shows through a plate that carries cream text on it: the plate is
    /// `espresso` at this opacity over the marble art, and fully opaque with Reduce Transparency.
    /// With it, cream text on the lightest pixel of the marble is above 7:1;
    /// `scripts/check-ios-colours.mjs` recomputes it from the committed picture.
    static let marblePlateOpacity = 0.75

    /// The soft shadow under a nearby tile's cream text (M14-T65, the lead's choice of 2026-12-12): two stacked shadows,
    /// black at `nearbyTextShadowNearOpacity` with `nearbyTextShadowNearRadius`, and at `nearbyTextShadowFarOpacity` with
    /// `nearbyTextShadowFarRadius`. There is no plate: legibility on a bright photo relies on this shadow.
    static let nearbyTextShadowNearOpacity = 0.6
    static let nearbyTextShadowNearRadius: CGFloat = 3
    static let nearbyTextShadowFarOpacity = 0.35
    static let nearbyTextShadowFarRadius: CGFloat = 8

    /// The reference band on a bar (M2-T92, ADR 0050): `textSecondary` at this opacity, a lower-key colour than
    /// the accent bar, over the bar's track on `Surface`. It is a graphic, not text; its edge and median tick are
    /// `textSecondary` itself (7:1 or more on `Surface`, the pairing the script already checks).
    static let referenceBandOpacity = 0.28
    /// The same band with Reduce Transparency or Increase Contrast: more solid.
    static let referenceBandStrongOpacity = 0.5

    /// One swatch of the roast scale (M2-T92): its colour comes from the bundled data file
    /// (`contracts/reference/taste.v1.json`, `roast_scale`), as 0 to 1 components. Here, not in the view,
    /// because colours are made in the theme only (`scripts/check-ios-colours.mjs`). A graphic, never text.
    static func swatch(red: Double, green: Double, blue: Double) -> Color {
        Color(red: red, green: green, blue: blue)
    }

    /// A title or large heading: system font, rounded design, heavier weight. A text style, not
    /// a size, so Dynamic Type scales it.
    static func titleFont(_ style: Font.TextStyle = .largeTitle) -> Font {
        .system(style, design: .rounded, weight: .bold)
    }
}

extension View {
    /// A row of a form or list on `Surface`.
    func surfaceRow() -> some View {
        listRowBackground(CardRowBackground())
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

/// A small capsule button for the secondary actions of a list row ("Learn more", "Add to shelf" on a roaster page's coffee
/// row). It is only as wide as its label and the capsule is about 28 pt high, which is all the height it takes in the
/// layout. Its hit area is 44 pt high: 9 pt of padding above and below inside the content shape, taken back from the
/// layout with the same negative padding, so the touch area reaches past the capsule but, with the 8 pt between two
/// buttons, never into the other one. `filled` is the accent capsule, otherwise an outline in the accent colour.
struct CompactActionButtonStyle: ButtonStyle {
    var filled = false
    /// Hit area above and below the capsule: 28 + 2 x 9 = 46 pt, at least 44.
    static let hitInset: CGFloat = 9
    @Environment(\.isEnabled) private var isEnabled

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.footnote.weight(.semibold))
            .multilineTextAlignment(.center)
            .foregroundStyle(filled ? Theme.onAccent : Theme.accent)
            .padding(.horizontal, 12)
            .padding(.vertical, 6)
            .background {
                if filled {
                    Capsule().fill(Theme.accent)
                } else {
                    Capsule().strokeBorder(Theme.accent, lineWidth: 1)
                }
            }
            .padding(.vertical, CompactActionButtonStyle.hitInset)
            .contentShape(Rectangle())
            .padding(.vertical, -CompactActionButtonStyle.hitInset)
            .opacity(configuration.isPressed ? 0.7 : (isEnabled ? 1 : 0.5))
    }
}

extension ButtonStyle where Self == CompactActionButtonStyle {
    /// `.buttonStyle(.compactAction)`: the outlined small capsule.
    static var compactAction: CompactActionButtonStyle { CompactActionButtonStyle() }
    /// `.buttonStyle(.compactActionFilled)`: the filled small capsule.
    static var compactActionFilled: CompactActionButtonStyle { CompactActionButtonStyle(filled: true) }
}

// MARK: - The marble look (M2-T55, reworked in M2-T59; docs/design/title-screen-look.md)

/// The page background of the title screen: the dark marble art (`Theme.Art.marble`), as it is
/// (no tint, no scrim), in both appearances. With Reduce Transparency on, the picture is dropped
/// and the flat `Theme.espresso` shows, so nothing busy sits behind text. Decorative: hidden from
/// VoiceOver, and it takes no touches.
struct MarbleBackground: View {
    @Environment(\.accessibilityReduceTransparency) private var reduceTransparency

    var body: some View {
        Group {
            if reduceTransparency {
                Theme.espresso
            } else {
                // The overlay is sized by the clear colour (the screen), not by the image.
                // `clipped()` clips only the drawing, not hit-testing: the overflow of the
                // scaled-to-fill image would take touches, so a decorative background takes none.
                Color.clear
                    .overlay {
                        Image(decorative: Theme.Art.marble)
                            .resizable()
                            .scaledToFill()
                            .allowsHitTesting(false)
                    }
                    .clipped()
                    .allowsHitTesting(false)
            }
        }
        .accessibilityHidden(true)
    }
}

/// An espresso plate behind cream text that sits on the marble (the section headers, the page
/// dots): `Theme.espresso` at `Theme.marblePlateOpacity`, opaque with Reduce Transparency.
private struct MarblePlate: ViewModifier {
    let cornerRadius: CGFloat
    @Environment(\.accessibilityReduceTransparency) private var reduceTransparency

    func body(content: Content) -> some View {
        content.background(
            Theme.espresso.opacity(reduceTransparency ? 1 : Theme.marblePlateOpacity),
            in: RoundedRectangle(cornerRadius: cornerRadius, style: .continuous)
        )
    }
}

/// The silhouette of a bag whose look is being made (M14-T60, reworked in M14-T63): a dark base with a teal tint, a teal
/// shimmer and a teal glow round the bag's shape. Teal means loading or waiting only (ADR 0032 amendment). The numbers
/// are here; the views only use them.
extension Theme {
    /// The teal tint over the silhouette's dark base (`busy` at this strength). The base is `espresso`, opaque, so the
    /// stock bag's printed label is hidden under it.
    static let ghostTintOpacity = 0.4
    /// The shimmer band's brightest `busy` (clear at both ends).
    static let ghostShimmerOpacity = 0.55
    /// The glow round the silhouette: `busy` breathing between the low and the high opacity; the resting opacity is
    /// used under Reduce Motion (a still glow).
    static let ghostGlowLowOpacity = 0.35
    static let ghostGlowHighOpacity = 0.85
    static let ghostGlowRestingOpacity = 0.6
    /// The grain over the tint (M14-T64): `busy` at this strength, shown through the grain's own speckle, so the grain is
    /// lighter than the tint where it lies.
    static let ghostGrainOpacity = 0.25
    /// The grain drifts sideways by this much, one way in `ghostGrainDriftDuration` (it goes back and forth). Not under
    /// Reduce Motion.
    static let ghostGrainDrift: CGFloat = 24
    static let ghostGrainDriftDuration: TimeInterval = 4

    /// The dark teal tint over the silhouette's base.
    static var ghostTint: Color {
        busy.opacity(ghostTintOpacity)
    }

    /// The grain's colour; its speckle is the image's alpha (`Theme.Art.ghostGrain`).
    static var ghostGrainColour: Color {
        busy.opacity(ghostGrainOpacity)
    }

    /// The glow's colour; its opacity is the breathing (`ghostGlow...Opacity`).
    static var ghostGlow: Color {
        busy
    }
}

/// The shimmer band of a bag's silhouette (M14-T60): `Theme.busy`, clear at both ends. Here, not in the bag view, because
/// colours and gradients are named in the theme only (`scripts/check-ios-colours.mjs`). Decorative.
struct GhostShimmerBand: View {
    var body: some View {
        Rectangle()
            .fill(LinearGradient(colors: [.clear, Theme.busy.opacity(Theme.ghostShimmerOpacity), .clear], startPoint: .leading, endPoint: .trailing))
    }
}

/// A placeholder card of a title-screen section that is still loading (M14-T76): a `Surface` card in the final size of the
/// section, with a `Theme.busy` shimmer sweeping across it once every `period` seconds. With `sweeps` false (Reduce
/// Motion) it stays still. Loading only, never decoration (ADR 0032 amendment); no text, no touches, not read by VoiceOver.
struct SkeletonCard: View {
    let cornerRadius: CGFloat
    /// The shimmer moves (not under Reduce Motion).
    let sweeps: Bool
    /// One sweep across the card, in seconds.
    let period: TimeInterval
    /// Where the sweep is now: -1 at the left edge, 1 at the right.
    @State private var sweep: CGFloat = -1

    var body: some View {
        GeometryReader { proxy in
            ZStack {
                Rectangle().fill(Theme.surface)
                if sweeps {
                    GhostShimmerBand()
                        .frame(width: proxy.size.width * 0.4, height: proxy.size.height * 1.6)
                        .rotationEffect(.degrees(20))
                        .offset(x: sweep * proxy.size.width * 0.8)
                }
            }
            .clipShape(RoundedRectangle(cornerRadius: cornerRadius, style: .continuous))
            .overlay {
                RoundedRectangle(cornerRadius: cornerRadius, style: .continuous)
                    .strokeBorder(Theme.accent.opacity(0.35), lineWidth: 1)
            }
        }
        .onAppear {
            guard sweeps else {
                return
            }
            withAnimation(.linear(duration: period).repeatForever(autoreverses: false)) {
                sweep = 1
            }
        }
    }
}

/// The grain of a bag's silhouette while its look is made (M14-T64): a tile of speckles in `Theme.ghostGrainColour` over
/// the tint, so the silhouette looks alive. It drifts sideways slowly and goes back and forth; with `drifts` false (Reduce
/// Motion) it stays still. The tile is drawn one drift wider than the bag and centred, so it covers the bag at every
/// point of the drift. Here, not in the bag view, because colours are named in the theme only. Decorative.
struct GhostGrain: View {
    let width: CGFloat
    let height: CGFloat
    /// The grain drifts (not under Reduce Motion).
    let drifts: Bool
    /// Where the drift is now: 0 at its start, `Theme.ghostGrainDrift` at its end.
    @State private var drift: CGFloat = 0

    var body: some View {
        let extra = Theme.ghostGrainDrift
        Image(decorative: Theme.Art.ghostGrain)
            .resizable(resizingMode: .tile)
            .renderingMode(.template)
            .foregroundStyle(Theme.ghostGrainColour)
            .frame(width: width + extra, height: height)
            .offset(x: drift - extra / 2)
            .allowsHitTesting(false)
            .onAppear {
                guard drifts else {
                    return
                }
                withAnimation(.linear(duration: Theme.ghostGrainDriftDuration).repeatForever(autoreverses: true)) {
                    drift = extra
                }
            }
    }
}

/// The soft shadow under a nearby tile's cream text (M14-T65, `nearbyTextShadow()`): two stacked shadows on the text only. Here, not in the tile, because colours are named in the theme only (`scripts/check-ios-colours.mjs`).
struct NearbyTextShadow: ViewModifier {
    func body(content: Content) -> some View {
        content
            .shadow(color: .black.opacity(Theme.nearbyTextShadowNearOpacity), radius: Theme.nearbyTextShadowNearRadius)
            .shadow(color: .black.opacity(Theme.nearbyTextShadowFarOpacity), radius: Theme.nearbyTextShadowFarRadius)
    }
}

extension View {
    /// The marble behind a scrolling or plain view. Since M2-T79 (ADR 0042) every screen is on the
    /// marble through `marbleScreen()`, which adds the solid navigation bar to this.
    func marbleBackground() -> some View {
        scrollContentBackground(.hidden)
            .background {
                MarbleBackground()
                    .ignoresSafeArea()
            }
    }

    /// A row of a marble list that has no card of its own: no plate, no separator, no insets
    /// beyond `horizontal`.
    func marbleRow(horizontal: CGFloat = 16, top: CGFloat = 6, bottom: CGFloat = 6) -> some View {
        listRowBackground(Color.clear)
            .listRowSeparator(.hidden)
            .listRowInsets(EdgeInsets(top: top, leading: horizontal, bottom: bottom, trailing: horizontal))
    }

    /// A plate for cream text that sits on the marble.
    func marblePlate(cornerRadius: CGFloat = 22) -> some View {
        modifier(MarblePlate(cornerRadius: cornerRadius))
    }

    /// The soft shadow under a nearby tile's cream text, over the roast photo (M14-T65).
    func nearbyTextShadow() -> some View {
        modifier(NearbyTextShadow())
    }

    /// The letter above a group in an A to Z list (M19-T16): cream on a plate of opaque `Espresso`, not the see-through
    /// marble plate, so the contrast is the same on any pixel behind it (about 13:1 light and dark,
    /// `scripts/ios-colours.test.mjs`, `ThemeColourTests`). The caller sets the font.
    func letterRowPlate() -> some View {
        foregroundStyle(Theme.cream)
            .textCase(nil)
            .padding(.horizontal, 12)
            .padding(.vertical, 2)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Theme.espresso, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
    }

    /// A note, a footer or a plain header of a form or list section (M2-T79): small cream text on a
    /// marble plate, never `TextSecondary` on the bare marble. For the text inside a `Section`'s
    /// `header:` or `footer:` closure.
    func sectionNotePlate() -> some View {
        font(.footnote)
            .foregroundStyle(Theme.cream)
            .textCase(nil)
            .padding(.horizontal, 12)
            .padding(.vertical, 8)
            .frame(maxWidth: .infinity, alignment: .leading)
            .marblePlate(cornerRadius: 12)
    }
}

// MARK: - The bag screen's backdrop (M2-T145)

/// When the layer behind a bag's screen is drawn at all. (Until M2-T177 the layer was a flat tint in the bag's shelf
/// colour, `BagTint`; the colours and their strengths went with M2-T196.)
enum BagBackdropRule {
    /// With Reduce Transparency or Increase Contrast there is no layer: the screen is as plain as every other.
    static func isShown(reduceTransparency: Bool, increasedContrast: Bool) -> Bool {
        !reduceTransparency && !increasedContrast
    }
}

/// What lies between the screen background and the content of a bag's screen: a soft blur of the bag graphic as it sits
/// on the shelf (M2-T177, owner 2026-12-07): the generated look once it exists, else the stock art, dimmed by a fixed
/// amount (`Theme.bagBackdropDimOpacity`) so cream text keeps its contrast on any bag. Never the photo taken. With Reduce Transparency or Increase Contrast there is
/// nothing. Decorative: hidden from VoiceOver, and it takes no touches.
private struct BagBackdrop: ViewModifier {
    let choice: BagGraphicChoice?
    @Environment(\.accessibilityReduceTransparency) private var reduceTransparency
    @Environment(\.colorSchemeContrast) private var contrast

    /// The blur and the dimming of the layer, in one place for the audits.
    static let blurRadius: CGFloat = 40
    static let dimOpacity = Theme.bagBackdropDimOpacity
    static let zoom: CGFloat = 2.4

    func body(content: Content) -> some View {
        content.background {
            if let choice, BagBackdropRule.isShown(reduceTransparency: reduceTransparency, increasedContrast: contrast == .increased) {
                ZStack {
                    picture(of: choice)
                        // Only the middle of the bag, which is all package, so no see-through edge of the cut-out shows.
                        .scaleEffect(BagBackdrop.zoom)
                        .blur(radius: BagBackdrop.blurRadius, opaque: false)
                    Theme.espresso.opacity(BagBackdrop.dimOpacity)
                }
                .ignoresSafeArea()
                .clipped()
                .allowsHitTesting(false)
                .accessibilityHidden(true)
            }
        }
    }

    /// The bag as the shelf draws it, label included (`BagFigure`, M7-T108), stretched to the screen, so the colours
    /// stay where they are on the bag.
    private func picture(of choice: BagGraphicChoice) -> some View {
        GeometryReader { proxy in
            let layout = HomeSceneLayout(bagWidth: proxy.size.width)
            if layout.bagHeight > 0 {
                BagFigure(choice: choice, layout: layout)
                    .scaleEffect(x: 1, y: proxy.size.height / layout.bagHeight, anchor: .top)
                    .frame(width: proxy.size.width, height: proxy.size.height, alignment: .top)
            }
        }
        .allowsHitTesting(false)
    }
}

extension View {
    /// The layer of a bag behind this screen (M2-T145, M2-T156, M2-T177). Put it before `marbleScreen()`, so it lies
    /// between the marble and the content; nil adds none.
    func bagBackdrop(_ choice: BagGraphicChoice?) -> some View {
        modifier(BagBackdrop(choice: choice))
    }
}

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
