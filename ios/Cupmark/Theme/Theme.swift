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
    /// The white card behind a product photo that could not be cut out: the photos are on white.
    static let pictureCard = Color.white
    /// Dark espresso (`#2A1810`, the same in both appearances): text on the amber pill and on the
    /// bag labels, and the opaque plate and title bar that cream text sits on (M2-T59).
    static let espresso = Color("Espresso")
    /// The one teal (`#008287`, the same in both appearances, M14-T62): for loading or waiting states only, never
    /// decoration. It marks a bag whose look is still being made (the ghost outline and shimmer). A non-text graphic:
    /// 3:1 or more on espresso and on cream (`scripts/check-ios-colours.mjs`, `ThemeColourTests`).
    static let busy = Color("Busy")
    /// The rating beans, the one amber that is not the main action's pill (M14-T42): light `#94560F` (5.66:1 on
    /// `Surface`), dark `#E8942A` (6.71:1). Amber means the score, the main action and the app's own mark, and the countries on the screen on the country map (drawn on its dark plate, `Theme.espresso`).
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
