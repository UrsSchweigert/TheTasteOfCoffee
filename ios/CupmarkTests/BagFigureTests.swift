import XCTest
@testable import Cupmark

/// One bag view for every place (M7-T108): the shelf, the top box of the bag screen, its backdrop and a "New today"
/// card draw a bag with `BagFigure`, and what it draws follows from the choice alone. So the same look gives the same
/// composition everywhere, the package front included (the bag screen drew the plain coloured bag before).
final class BagFigureTests: XCTestCase {
    private func look(words: [CGRect] = BagLookFixtures.words) throws -> BagLook {
        let maker = BagLookFixtures.maker(BagLookFixtures.vision(words: words))
        let record = try XCTUnwrap(maker.make(from: try BagLookFixtures.jpeg(), source: "a"))
        return try XCTUnwrap(BagLook(record))
    }

    // MARK: - The composition

    func testALookWithAFrontIsTheTintedBagWithThePhotoLabel() throws {
        let look = try look()
        XCTAssertNotNil(look.label, "the fixture photo gives a front")
        let composition = BagFigureComposition(.look(look))
        XCTAssertEqual(composition.picture, .tinted)
        XCTAssertEqual(composition.label, .photo)
    }

    func testALookWithoutAFrontIsTheTintedBagWithTheColourLabel() throws {
        let look = try look(words: [])
        XCTAssertNil(look.label, "no words, no front")
        let composition = BagFigureComposition(.look(look))
        XCTAssertEqual(composition.picture, .tinted)
        XCTAssertEqual(composition.label, .colour)
    }

    func testNoLookIsTheStockArtWithItsPlainLabel() {
        let id = UUID()
        let composition = BagFigureComposition(BagGraphicChoice.choose(look: nil, localID: id))
        XCTAssertEqual(composition.picture, .art(HomeBagArt.name(for: id)))
        XCTAssertEqual(composition.label, .plain)
    }

    /// The shelf makes its choice from the look and the bag's art, the bag screen from the look and the bag's id: for
    /// the same bag both are the same choice, so the same composition.
    func testTheShelfAndTheBagScreenComposeTheSameForTheSameLook() throws {
        let id = UUID()
        let withFront = try look()
        let colourOnly = try look(words: [])
        for look in [withFront, colourOnly, nil] {
            let shelf = BagGraphicChoice.choose(look: look, art: HomeBagArt.name(for: id))
            let bagScreen = BagGraphicChoice.choose(look: look, localID: id)
            XCTAssertEqual(BagFigureComposition(shelf), BagFigureComposition(bagScreen))
        }
        XCTAssertEqual(BagFigureComposition(.look(withFront)).label, .photo, "the bag screen draws the package front too")
    }

    // MARK: - One view

    private func source(_ path: String) throws -> String {
        let root = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent().appendingPathComponent("Cupmark")
        return try String(contentsOf: root.appendingPathComponent(path), encoding: .utf8)
    }

    /// The four places draw `BagFigure`; none draws the look's pictures itself, so they cannot differ again.
    func testEveryPlaceDrawsTheBagWithTheOneView() throws {
        let places = ["Home/HomeCarouselView.swift", "Shelf/BagGraphic.swift", "Theme/Theme.swift", "Shelf/NewTodaySection.swift"]
        for place in places {
            // The shadow under a shelf bag is not the bag: it stays with the shelf.
            let text = try source(place).replacingOccurrences(of: "Theme.Art.bagShadow", with: "")
            XCTAssertTrue(text.contains("BagFigure(choice:"), "\(place) draws the bag with BagFigure")
            XCTAssertFalse(text.contains("look.bag"), "\(place) draws the look's bag itself")
            XCTAssertFalse(text.contains("look.label"), "\(place) draws the look's label itself")
            XCTAssertFalse(text.contains("Image(decorative: Theme.Art.bag"), "\(place) draws the stock art itself")
        }
        // The cards no longer show the 72 pt picture tile.
        XCTAssertFalse(try source("Shelf/NewTodaySection.swift").contains("CataloguePictureView"), "the card draws no picture tile")
    }

    // MARK: - The numbers away from the shelf

    func testABagOfAGivenWidthHasTheProportionsOfABagOfTheScene() {
        let scene = HomeSceneLayout(width: 361, screenHeight: 852)
        let alone = HomeSceneLayout(bagWidth: scene.bagWidth)
        XCTAssertEqual(alone.bagWidth, scene.bagWidth, accuracy: 0.001)
        XCTAssertEqual(alone.bagHeight, scene.bagHeight, accuracy: 0.001)
        XCTAssertEqual(alone.photoLabelFrame.width, scene.photoLabelFrame.width, accuracy: 0.001)
        XCTAssertEqual(alone.colourLabelFrame.minY, scene.colourLabelFrame.minY, accuracy: 0.001)
        XCTAssertEqual(HomeSceneLayout(bagWidth: 0).bagHeight, 0)
    }

    func testTheBagScreenUsesTheShelfsNumbersForItsScreen() {
        let screen = CGSize(width: 393, height: 852)
        let layout = BagPackagePhotoSize.layout(screen: screen)
        let size = BagPackagePhotoSize.bagSize(screen: screen)
        XCTAssertEqual(layout.bagWidth, size.width, accuracy: 0.001)
        XCTAssertEqual(layout.bagHeight, size.height, accuracy: 0.001)
    }
}
