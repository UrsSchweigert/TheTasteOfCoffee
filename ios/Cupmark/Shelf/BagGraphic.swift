import SwiftUI

/// The bag graphic left of the name in the top box of a stored bag's screen (M2-T177, owner 2026-12-07), at the size
/// of a bag on the shelf. It looks exactly like the bag on the shelf (owner, 2026-12-08): the same view (`BagFigure`,
/// M7-T108) with the same name and score on it, so with a look the package's front with the score at its top and the
/// name on the cream strip under it, without a front the cream label with the name and the score, and without a look
/// the stock art with the name and the score on its label. Never the photo taken. Decorative for VoiceOver: the name
/// and the score beside it say what it is.
struct BagGraphicView: View {
    let choice: BagGraphicChoice
    /// The shelf's numbers for the screen the bag is on (`BagPackagePhotoSize.layout`).
    let layout: HomeSceneLayout
    /// The name the shelf writes on this bag.
    let title: String
    /// The score the shelf writes on this bag (`HomeBagScore.text`); nil without a rated brew.
    let score: String?
    /// The whole picture of a catalogue bag with no front (M7-T161), drawn where the label is; nil otherwise.
    var photo: CGImage? = nil
    /// The pop-in of the bag's look (M14-T60): the ghost while it is made, the arrival when it is ready.
    var popIn: BagPopInSource = .still

    var body: some View {
        if layout.bagWidth > 0, layout.bagHeight > 0 {
            BagFigure(choice: choice, layout: layout, title: title, score: score, photo: photo, popIn: popIn)
                .accessibilityElement(children: .ignore)
                .accessibilityHidden(true)
                .accessibilityIdentifier("shelf-entry-bag-graphic")
        }
    }
}
