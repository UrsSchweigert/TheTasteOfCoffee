import SwiftUI

// The marble look and its plates (M19-T73: moved out of `Theme.swift`, unchanged).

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
