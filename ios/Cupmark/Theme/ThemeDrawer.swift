import SwiftUI

/// The brew drawer (M14-T69, ADR 0032 addendum 2026-12-13): the Add Brew form slides up as a wooden drawer. Its sheet has
/// a background of light birch wood (M14-T79) (`Theme.Art.drawerWood`) in a wooden frame. The sheet's detent leaves a band at the very
/// top, transparent, through which the title screen shows. Colours, gradients and art names of the drawer live here only.
extension Theme {
    enum Drawer {
        /// The share of the screen the drawer covers at its smaller detent; the band above it is transparent.
        static let detentFraction: CGFloat = 0.9
        /// The corner radius of the drawer's top corners and of its frame.
        static let cornerRadius: CGFloat = 22
        /// The width of the wooden frame at the drawer's edges.
        static let frameWidth: CGFloat = 14
        /// How much the frame is darkened over the wood, so the frame reads as a second piece of wood.
        static let frameShade: Double = 0.35
        /// The hairline where the panel meets the frame: espresso at a low strength, a shadow line and not text. On the
        /// light wood a cream highlight would not show.
        static let edgeHighlight: Double = 0.30
    }
}

/// The background of the brew drawer's sheet: the light birch wood, its frame and the edge line. Decorative: the
/// form on it has the text, on the plates of the theme. The picture is opaque, so Reduce Transparency changes nothing here.
struct DrawerWoodBackground: View {
    var body: some View {
        ZStack {
            // The panel: the light birch wood, filling the drawer.
            Image(decorative: Theme.Art.drawerWood)
                .resizable()
                .scaledToFill()
            // The frame: the same wood in a band along the edges, darkened, so it reads as a second piece of wood.
            Image(decorative: Theme.Art.drawerWood)
                .resizable()
                .scaledToFill()
                .overlay(Theme.espresso.opacity(Theme.Drawer.frameShade))
                .mask {
                    RoundedRectangle(cornerRadius: Theme.Drawer.cornerRadius, style: .continuous)
                        .strokeBorder(Color.black, lineWidth: Theme.Drawer.frameWidth)
                }
            // The hairline where the panel meets the frame.
            RoundedRectangle(cornerRadius: Theme.Drawer.cornerRadius, style: .continuous)
                .inset(by: Theme.Drawer.frameWidth)
                .strokeBorder(Theme.espresso.opacity(Theme.Drawer.edgeHighlight), lineWidth: 1)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .clipped()
        .ignoresSafeArea()
        .accessibilityHidden(true)
    }
}

extension View {
    /// A form or list on the brew drawer (M14-T69): no background of its own, so the drawer's wood shows, and a solid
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
