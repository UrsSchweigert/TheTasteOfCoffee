import SwiftUI

/// The bag at the top of the coffee page (M7-T111, owner 2026-12-08): the same bag as a "New today" card
/// (`BagFigure` with the session's `NewTodayLooks`), bigger. The coffee's picture is always on it once it is read:
/// the front cut from it as the label, else the whole picture where the label is (on the bag in the package's colour,
/// or on the stock bag where the picture gives no look). The stock bag alone stands while the picture loads, for a
/// coffee without a picture and when the picture cannot be read. It replaces the plain picture the page had.
///
/// Memory only, like the cards (ADR 0072): the look and the picture live in the session and are written nowhere.
/// Decoration: hidden from VoiceOver, never a tap target; the coffee's name under it is what is read.
struct CatalogueCoffeeBag: View {
    static let height: CGFloat = 200
    static let heightAtAccessibilitySizes: CGFloat = 140

    let imageID: String?
    /// The stock bag shown until the picture gives a look.
    let art: String
    let pictures: CataloguePictureLoader?
    let looks: NewTodayLooks?
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    /// A stock bag for a coffee, the same one every time the page opens: by the bytes of its id.
    static func art(forCoffee coffeeID: String) -> String {
        let sum = coffeeID.utf8.reduce(0) { total, byte in total + Int(byte) }
        return HomeBagArt.names[sum % HomeBagArt.names.count]
    }

    /// The bag's size on the page: `height` high (less at accessibility text sizes), with a shelf bag's proportions.
    static func layout(isAccessibilitySize: Bool) -> HomeSceneLayout {
        let scene = HomeSceneLayout.Scene.self
        let bagHeight = isAccessibilitySize ? heightAtAccessibilitySizes : height
        return HomeSceneLayout(bagWidth: bagHeight * CGFloat(scene.tileWidth / scene.tileHeight))
    }

    private var choice: BagGraphicChoice {
        looks?.choice(imageID: imageID, art: art) ?? .art(art)
    }

    private var photo: CGImage? {
        looks?.photo(imageID: imageID)
    }

    var body: some View {
        BagFigure(
            choice: choice,
            layout: CatalogueCoffeeBag.layout(isAccessibilitySize: dynamicTypeSize.isAccessibilitySize),
            photo: photo,
            popIn: looks?.popIn(imageID: imageID, read: pictureReader, marker: "catalogue-coffee-page-bag") ?? .still
        )
            .padding(.vertical, 8)
            .accessibilityElement(children: .ignore)
            .accessibilityHidden(true)
            .allowsHitTesting(false)
            .overlay(alignment: .topTrailing) {
                // UI tests only: which label the page's bag is drawn with.
                BagFigureMarker(choice: choice, hasPhoto: photo != nil, prefix: "catalogue-coffee-page-bag")
            }
            // Made when the page appears; a card that was on screen has made it already, so nothing is read twice.
            .task(id: imageID) {
                await looks?.load(imageID, read: pictureReader)
            }
    }

    private var pictureReader: NewTodayLooks.ReadPicture? {
        guard let pictures else {
            return nil
        }
        return { imageID in
            await pictures.data(for: imageID)
        }
    }
}
