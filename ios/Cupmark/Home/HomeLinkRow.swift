import SwiftUI

/// A row of the title screen that opens a screen of its own (M14-T20, ADR 0089): "Your Brew Shots" opens the Gallery
/// and "All bags" opens the full list of bags. Drawn by `HomeNavigationRow` like every row that opens a screen
/// (M14-T40): the plate, the radius and the chevron are the column's.
struct HomeLinkRowSection: View {
    let title: LocalizedStringKey
    /// An art icon, decorative.
    let icon: String
    let identifier: String
    let action: () -> Void

    var body: some View {
        Section {
            HomeNavigationRow(title: title, icon: .art(icon), identifier: identifier, action: action)
                .marbleRow(horizontal: HomeColumn.inset)
        }
    }
}
