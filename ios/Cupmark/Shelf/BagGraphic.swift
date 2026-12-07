import SwiftUI

/// What the top box of the bag screen draws for a stored bag (M2-T177, owner 2026-12-07): the bag graphic the shelf
/// draws for the same bag, never the photo taken. The generated look (M2-T156) once it exists, else the stock art
/// (kraft, black or cream, from the bag's local id).
enum BagGraphicChoice {
    case look(CGImage)
    case art(String)

    static func choose(look: BagLook?, localID: UUID) -> BagGraphicChoice {
        if let look {
            return .look(look.bag)
        }
        return .art(HomeBagArt.name(for: localID))
    }

    /// The stock art of the bag; nil where the look is drawn.
    var artName: String? {
        if case .art(let name) = self {
            return name
        }
        return nil
    }
}

/// The bag graphic left of the name, at most the size of a bag on the shelf. Decorative for VoiceOver: the name beside
/// it says what it is. The name, score and maker are not drawn on it.
struct BagGraphicView: View {
    let choice: BagGraphicChoice
    let size: CGSize

    var body: some View {
        if size.width > 0, size.height > 0 {
            picture
                .resizable()
                .scaledToFit()
                .frame(width: size.width, height: size.height)
                .accessibilityHidden(true)
                .accessibilityIdentifier("shelf-entry-bag-graphic")
        }
    }

    private var picture: Image {
        switch choice {
        case .look(let image):
            Image(decorative: image, scale: 1)
        case .art(let name):
            Image(decorative: name)
        }
    }
}
