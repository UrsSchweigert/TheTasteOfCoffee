import SwiftUI
import XCTest
@testable import Cupmark

/// One bag view for every place (M7-T108): the shelf, the top box of the bag screen, its backdrop and a "New today"
/// card draw a bag with `BagFigure`, and what it draws follows from the choice alone. So the same look gives the same
/// composition everywhere, the package front included (the bag screen drew the plain coloured bag before). Where no
/// name is written on the bag (the bag screen, a card) no empty cream label is drawn (follow-up of 2026-12-08).
final class BagFigureTests: XCTestCase {
    private func look(words: [CGRect] = BagLookFixtures.words) throws -> BagLook {
        let maker = BagLookFixtures.maker(BagLookFixtures.vision(words: words))
        let record = try XCTUnwrap(maker.make(from: try BagLookFixtures.jpeg(), source: "a"))
        return try XCTUnwrap(BagLook(record))
    }

    // MARK: - The composition

    func testOnTheShelfALookWithAFrontIsTheTintedBagWithThePhotoLabel() throws {
        let look = try look()
        XCTAssertNotNil(look.label, "the fixture photo gives a front")
        let composition = BagFigureComposition(.look(look), hasText: true)
        XCTAssertEqual(composition.picture, .tinted)
        XCTAssertEqual(composition.label, .photo)
    }

    func testOnTheShelfALookWithoutAFrontIsTheTintedBagWithTheColourLabel() throws {
        let look = try look(words: [])
        XCTAssertNil(look.label, "no words, no front")
        let composition = BagFigureComposition(.look(look), hasText: true)
        XCTAssertEqual(composition.picture, .tinted)
        XCTAssertEqual(composition.label, .colour)
    }

    func testNoLookIsTheStockArtWithItsPlainLabel() {
        let id = UUID()
        for hasText in [true, false] {
            let composition = BagFigureComposition(BagGraphicChoice.choose(look: nil, localID: id), hasText: hasText)
            XCTAssertEqual(composition.picture, .art(HomeBagArt.name(for: id)))
            XCTAssertEqual(composition.label, .plain)
        }
    }

    /// The owner's phone check of 2026-12-08: a "New today" card and the bag screen showed a bag with an empty cream
    /// label. A bag drawn without a name and a score has no paper for them: the front alone, or no label.
    func testABagWithoutTextsNeverHasAnEmptyCreamLabel() throws {
        let withFront = try look()
        let colourOnly = try look(words: [])
        XCTAssertEqual(BagFigureComposition(.look(withFront), hasText: false).label, .front, "the front alone, no cream strip")
        XCTAssertEqual(BagFigureComposition(.look(colourOnly), hasText: false).label, .bare, "no front: no label, not an empty one")
        for look in [withFront, colourOnly] {
            let label = BagFigureComposition(.look(look), hasText: false).label
            XCTAssertNotEqual(label, .colour, "the cream plate is paper for the name")
            XCTAssertNotEqual(label, .photo, "the cream strip is paper for the name")
        }
    }

    /// The shelf makes its choice from the look and the bag's art, the bag screen from the look and the bag's id: for
    /// the same bag both are the same choice, so the same picture, and the same front where there is one.
    func testTheShelfAndTheBagScreenChooseTheSameForTheSameLook() throws {
        let id = UUID()
        let withFront = try look()
        let colourOnly = try look(words: [])
        for look in [withFront, colourOnly, nil] {
            let shelf = BagGraphicChoice.choose(look: look, art: HomeBagArt.name(for: id))
            let bagScreen = BagGraphicChoice.choose(look: look, localID: id)
            for hasText in [true, false] {
                XCTAssertEqual(BagFigureComposition(shelf, hasText: hasText), BagFigureComposition(bagScreen, hasText: hasText))
            }
            XCTAssertEqual(BagFigureComposition(shelf, hasText: true).picture, BagFigureComposition(bagScreen, hasText: false).picture)
        }
        XCTAssertEqual(BagFigureComposition(.look(withFront), hasText: false).label, .front, "the bag screen draws the package front too")
    }

    // MARK: - What is drawn (the pixels)

    /// The look of a made-up package, made with the app's own bag art: dark blue, so the black art with its printed
    /// label; `light` gives the cream art, which has none.
    @MainActor
    private func appLook(words: [CGRect] = BagLookFixtures.words, light: Bool = false) throws -> BagLook {
        let maker = BagLookMaker.app(vision: BagLookFixtures.vision(words: words))
        let colour = light ? PackageRGB(r: 0.9, g: 0.8, b: 0.5) : BagLookFixtures.blue
        let record = try XCTUnwrap(maker.make(from: try BagLookFixtures.jpeg(colour: colour), source: "a"))
        return try XCTUnwrap(BagLook(record))
    }

    /// The figure drawn at the art's size, so a place is named in pixels of the 250 by 340 art. Drawn until two
    /// drawings in a row are the same: once, on a loaded Mac, the first drawing of a test process came without the
    /// front.
    @MainActor
    private func drawn(_ choice: BagGraphicChoice, title: String? = nil, score: String? = nil) throws -> PixelImage {
        let scene = HomeSceneLayout.Scene.self
        let layout = HomeSceneLayout(bagWidth: 125)
        func draw() throws -> PixelImage {
            let renderer = ImageRenderer(content: BagFigure(choice: choice, layout: layout, title: title, score: score))
            renderer.scale = 2
            let image = try XCTUnwrap(renderer.cgImage)
            return try XCTUnwrap(PixelImage(image, width: Int(scene.bagWidth), height: Int(scene.bagHeight)))
        }
        var last = try draw()
        for _ in 0..<4 {
            let next = try draw()
            if next.bytes == last.bytes {
                return next
            }
            last = next
        }
        return last
    }

    private func isCream(_ colour: PackageRGB) -> Bool {
        colour.distance(Theme.creamComponents) < 0.08
    }

    /// The owner's "bag with an EMPTY cream label": a look without a front, drawn without texts, has no cream
    /// anywhere on its label area; the printed label of the black art has the colour of the bag's body.
    @MainActor
    func testALookWithoutAFrontAndWithoutTextsDrawsNoCreamLabel() throws {
        let look = try appLook(words: [])
        XCTAssertNil(look.label)
        XCTAssertTrue(look.hasPrintedLabel, "the black art has a printed label")
        let picture = try drawn(.look(look))
        for place in [(143, 210), (70, 150), (215, 290), (143, 126), (143, 296)] {
            let colour = picture.colour(place.0, place.1).0
            XCTAssertFalse(isCream(colour), "cream at \(place): \(colour)")
            XCTAssertLessThan(colour.distance(look.body), 0.12, "not the bag's own colour at \(place): \(colour)")
        }
        // On the shelf the same look has its cream label, with the name on it.
        let shelf = try drawn(.look(look), title: "Name", score: "3.2")
        XCTAssertTrue(isCream(shelf.colour(70, 150).0), "the shelf bag keeps its cream label: \(shelf.colour(70, 150).0)")
    }

    /// A light package uses the cream art, which has no printed label: nothing is laid on the bag.
    @MainActor
    func testALightLookWithoutAFrontHasNoPrintedLabelToCover() throws {
        let look = try appLook(words: [], light: true)
        XCTAssertFalse(look.hasPrintedLabel)
        XCTAssertEqual(BagFigureComposition(.look(look), hasText: false).label, .bare)
    }

    /// A look with a front, drawn without texts: the front, and no cream strip under it. On the shelf the strip is
    /// there, for the name.
    @MainActor
    func testALookWithAFrontAndWithoutTextsDrawsTheFrontAndNoCreamStrip() throws {
        let look = try appLook()
        XCTAssertNotNil(look.label)
        let picture = try drawn(.look(look))
        // Where the shelf has its strip (pixels 246 to 312), and over the whole of the art's printed label.
        for place in [(63, 290), (143, 279), (220, 296), (143, 210), (70, 126)] {
            XCTAssertFalse(isCream(picture.colour(place.0, place.1).0), "cream at \(place): \(picture.colour(place.0, place.1).0)")
        }
        // The front has the made-up package's red band; the bare bag has not.
        let band = (0..<340).contains { y in
            let colour = picture.colour(143, y).0
            return colour.r > 0.55 && colour.g < 0.35 && colour.b < 0.35
        }
        XCTAssertTrue(band, "the package's front is not on the bag")
        let shelf = try drawn(.look(look), title: "Name", score: "3.2")
        XCTAssertTrue(isCream(shelf.colour(63, 300).0), "the shelf bag keeps its cream strip: \(shelf.colour(63, 300).0)")
    }

    // MARK: - The numbers of the front alone

    func testTheFrontAloneCoversTheArtsLabelAndKeepsThePhotosShape() {
        let scene = HomeSceneLayout.Scene.self
        let layout = HomeSceneLayout(bagWidth: CGFloat(scene.bagWidth))
        let front = layout.frontLabelFrame
        XCTAssertTrue(front.insetBy(dx: -0.01, dy: -0.01).contains(layout.colourLabelFrame), "the art's printed label would show beside the front")
        let name = CGRect(origin: layout.labelOrigin, size: layout.labelSize)
        XCTAssertTrue(front.contains(name))
        XCTAssertEqual(front.width / front.height, HomeSceneLayout.photoLabelAspect, accuracy: 0.02, "the front would be cut")
        XCTAssertTrue(CGRect(x: 0, y: 0, width: layout.bagWidth, height: layout.bagHeight).contains(front))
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
