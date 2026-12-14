import SwiftUI

/// The brew drawer (M14-T69, ADR 0032 addendum 2026-12-13): the Add Brew form slides up as a wooden drawer. Its sheet has
/// an outer frame of light birch wood (M14-T79, `Theme.Art.drawerWood`) around a floor of the title screen's dark brown
/// marble (M14-T86, `Theme.Art.marble`, as `MarbleBackground` draws it). The sheet's detent leaves a band at the very top,
/// transparent, through which the title screen shows. Colours, gradients and art names of the drawer live here only.
extension Theme {
    enum Drawer {
        /// The share of the screen the drawer covers at its smaller detent; the band above it is transparent.
        static let detentFraction: CGFloat = 0.9
        /// The corner radius of the drawer's top corners and of its frame.
        static let cornerRadius: CGFloat = 22
        /// The width of the wooden frame at the drawer's edges.
        static let frameWidth: CGFloat = 14
        /// The hairline where the marble floor meets the frame: cream at a low strength on the dark marble, a light line
        /// and not text (an espresso line would vanish on the marble, M14-T86).
        static let edgeHighlight: Double = 0.35

        /// The corner radius of the floor inside the frame: the frame's radius less its width, never below zero.
        static var floorCornerRadius: CGFloat { max(0, cornerRadius - frameWidth) }
    }
}

/// The background of the brew drawer's sheet: the light birch wood as the outer frame, the dark brown marble as the floor
/// inside it, and a light hairline where they meet (M14-T86). Decorative: the form on it has the text, on the plates and
/// cards of the theme, never on the bare marble. With Reduce Transparency the floor is flat espresso (`MarbleBackground`),
/// and the wood frame stays, being an opaque picture.
struct DrawerWoodBackground: View {
    var body: some View {
        ZStack {
            // The frame: the light birch wood, not darkened; against the dark floor it reads as a frame on its own. The
            // overlay is sized by the clear colour (the sheet), not by the picture: a scaled-to-fill picture as a layer of
            // its own would make the stack larger than the sheet and push the frame off the screen.
            Color.clear
                .overlay {
                    Image(decorative: Theme.Art.drawerWood)
                        .resizable()
                        .scaledToFill()
                        .allowsHitTesting(false)
                }
                .clipped()
                .allowsHitTesting(false)
            // The floor: the title screen's marble inside the frame.
            MarbleBackground()
                .clipShape(RoundedRectangle(cornerRadius: Theme.Drawer.floorCornerRadius, style: .continuous))
                .padding(Theme.Drawer.frameWidth)
            // The hairline where the floor meets the frame, on the marble side.
            RoundedRectangle(cornerRadius: Theme.Drawer.floorCornerRadius, style: .continuous)
                .strokeBorder(Theme.cream.opacity(Theme.Drawer.edgeHighlight), lineWidth: 1)
                .padding(Theme.Drawer.frameWidth)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .clipped()
        .ignoresSafeArea()
        .accessibilityHidden(true)
    }
}

extension View {
    /// A form or list on the brew drawer (M14-T69): no background of its own, so the drawer's marble floor shows, and a solid
    /// espresso navigation bar with light text, as the plates have. Pair with `DrawerWoodBackground` as the sheet's
    /// presentation background.
    func drawerScreen() -> some View {
        scrollContentBackground(.hidden)
            .toolbarBackground(Theme.espresso, for: .navigationBar)
            .toolbarBackground(.visible, for: .navigationBar)
            .toolbarColorScheme(.dark, for: .navigationBar)
    }
}

extension ToolbarContent {
    /// A bar button on the drawer's dark bar without the light glass pill that iOS 26 puts behind it: caramel on that
    /// pill cannot be read while the list is scrolled to the top. Before iOS 26 there is no pill, nothing changes.
    @ToolbarContentBuilder
    func drawerBarButton() -> some ToolbarContent {
        #if compiler(>=6.2)
        if #available(iOS 26.0, *) {
            self.sharedBackgroundVisibility(.hidden)
        } else {
            self
        }
        #else
        self
        #endif
    }
}
