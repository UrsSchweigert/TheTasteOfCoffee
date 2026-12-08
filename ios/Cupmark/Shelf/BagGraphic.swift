import SwiftUI

/// The bag graphic left of the name in the top box of a stored bag's screen (M2-T177, owner 2026-12-07), at the size
/// of a bag on the shelf: the bag as the shelf draws it (`BagFigure`, M7-T108: the look, else the stock art), without
/// the name and the score, which stand beside it, and so without the paper they are written on: a look with a front
/// shows the front alone, one without a front the bag in the package's colour with no label (never an empty cream
/// label; owner's phone check, 2026-12-08). Never the photo taken. Decorative for VoiceOver: the name beside it says
/// what it is.
struct BagGraphicView: View {
    let choice: BagGraphicChoice
    /// The shelf's numbers for the screen the bag is on (`BagPackagePhotoSize.layout`).
    let layout: HomeSceneLayout

    var body: some View {
        if layout.bagWidth > 0, layout.bagHeight > 0 {
            BagFigure(choice: choice, layout: layout)
                .accessibilityElement(children: .ignore)
                .accessibilityHidden(true)
                .accessibilityIdentifier("shelf-entry-bag-graphic")
        }
    }
}
