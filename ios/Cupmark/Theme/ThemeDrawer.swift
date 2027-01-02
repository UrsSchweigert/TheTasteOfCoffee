import SwiftUI

/// The brew drawer (M14-T69, ADR 0032 addendum 2026-12-20): the Add Brew form slides up as a sheet that opens to the top of
/// the screen (one `.large` detent) on the title screen's dark brown marble (`MarbleBackground`, flat espresso with Reduce
/// Transparency), edge to edge, without a frame or a hairline. The sheet's presentation lives in `BrewSheet`.
extension View {
    /// A form or list on the brew drawer (M14-T69): no background of its own, so the drawer's marble shows, and a solid
    /// espresso navigation bar with light text, as the plates have. Pair with `MarbleBackground` as the sheet's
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

/// The title of the drawer's bar: one line at its own width, small enough to stand between the bar's buttons on a small
/// phone with the German words, so it is not cut.
struct DrawerTitle: View {
    let title: LocalizedStringKey

    var body: some View {
        Text(title)
            .font(.subheadline.weight(.semibold))
            .lineLimit(1)
            .fixedSize()
            // As a bar title of the system, it does not grow without end.
            .dynamicTypeSize(...DynamicTypeSize.large)
            .accessibilityAddTraits(.isHeader)
    }
}
