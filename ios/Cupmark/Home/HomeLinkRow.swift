import SwiftUI

/// A row of the title screen that opens a screen of its own (M14-T20, ADR 0089): "Your Brew Shots" opens the Gallery
/// and "All bags" opens the full list of bags. Drawn by `HomeNavigationRow` like every row that opens a screen
/// (M14-T40; a list row, the caller puts it in the section of its head): the plate, the radius and the chevron are the column's.
struct HomeLinkRow: View {
    let title: LocalizedStringKey
    /// An art icon of the row family, decorative.
    let icon: Theme.Icon
    let identifier: String
    var gap: HomeGap = .item
    let action: () -> Void

    var body: some View {
        HomeNavigationRow(title: title, icon: .art(icon), identifier: identifier, action: action)
            .homeRow(above: gap)
    }
}
