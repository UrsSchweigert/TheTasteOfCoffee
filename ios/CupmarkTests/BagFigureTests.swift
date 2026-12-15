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

    // MARK: - The whole picture on the bag (M7-T111)

    /// A "New today" card and the coffee page give the coffee's whole picture: it stands where the label is whenever
    /// no front could be cut, on the tinted bag and on the stock bag. A cut front always comes first.
    func testTheWholePictureIsOnABagWithoutAFrontAndTheFrontComesFirst() throws {
        let withFront = try look()
        let colourOnly = try look(words: [])
        XCTAssertEqual(BagFigureComposition(.look(withFront), hasText: false, hasPhoto: true).label, .front)
        let tinted = BagFigureComposition(.look(colourOnly), hasText: false, hasPhoto: true)
        XCTAssertEqual(tinted.picture, .tinted)
        XCTAssertEqual(tinted.label, .picture)
        let stock = BagFigureComposition(.art(HomeBagArt.names[0]), hasText: false, hasPhoto: true)
        XCTAssertEqual(stock.picture, .art(HomeBagArt.names[0]))
        XCTAssertEqual(stock.label, .picture)
        XCTAssertEqual(BagFigureComposition.Label.picture.marker, "picture")
    }

    /// The shelf and the bag screen give no picture and write a name: they draw what they drew before, also if a
    /// picture were given.
    func testTheShelfAndTheBagScreenAreUnchangedByTheWholePicture() throws {
        let withFront = try look()
        let colourOnly = try look(words: [])
        let choices: [BagGraphicChoice] = [.look(withFront), .look(colourOnly), .art(HomeBagArt.names[1])]
        for choice in choices {
            for hasText in [true, false] {
                XCTAssertEqual(
                    BagFigureComposition(choice, hasText: hasText),
                    BagFigureComposition(choice, hasText: hasText, hasPhoto: false),
                    "no picture given: as before"
                )
            }
            let named = BagFigureComposition(choice, hasText: true, hasPhoto: true).label
            XCTAssertNotEqual(named, .picture, "a bag with a name keeps its label for the name")
        }
    }

    /// A bag of a lower shelf of the title screen (M14-T49) carries its name and may have the coffee's whole picture:
    /// a cut front is the photo label (the name on its strip), and without a front the picture stands above the same
    /// strip with the name. Never an empty label, never a picture without the name.
    func testANamedBagWithAPictureShowsThePictureAboveTheName() throws {
        let withFront = try look()
        let colourOnly = try look(words: [])
        XCTAssertEqual(BagFigureComposition(.look(withFront), hasText: true, hasPhoto: true).label, .photo)
        XCTAssertEqual(BagFigureComposition(.look(colourOnly), hasText: true, hasPhoto: true).label, .pictureStrip)
        let stock = BagFigureComposition(.art(HomeBagArt.names[2]), hasText: true, hasPhoto: true)
        XCTAssertEqual(stock.picture, .art(HomeBagArt.names[2]))
        XCTAssertEqual(stock.label, .pictureStrip)
        XCTAssertEqual(BagFigureComposition.Label.pictureStrip.marker, "picture-strip")
        // Without a picture a named bag is what the title shelf draws.
        XCTAssertEqual(BagFigureComposition(.art(HomeBagArt.names[2]), hasText: true).label, .plain)
        XCTAssertEqual(BagFigureComposition(.look(colourOnly), hasText: true).label, .colour)
    }

    /// The picture is shown whole and keeps its shape: a wide one has the box's width, a tall one its height, both
    /// centred; nothing is drawn for a picture or a box without a size.
    func testTheWholePictureIsFittedNotStretchedOrCut() {
        let box = CGSize(width: 100, height: 80)
        let wide = BagFigure.fitted(CGSize(width: 400, height: 200), in: box)
        XCTAssertEqual(wide, CGRect(x: 0, y: 15, width: 100, height: 50))
        let tall = BagFigure.fitted(CGSize(width: 300, height: 600), in: box)
        XCTAssertEqual(tall, CGRect(x: 30, y: 0, width: 40, height: 80))
        let small = BagFigure.fitted(CGSize(width: 10, height: 10), in: box)
        XCTAssertEqual(small, CGRect(x: 10, y: 0, width: 80, height: 80), "a small picture is scaled up, with its shape")
        for fitted in [wide, tall, small] {
            XCTAssertTrue(CGRect(origin: .zero, size: box).contains(fitted), "inside the label")
        }
        XCTAssertEqual(wide.width / wide.height, 2, accuracy: 0.001)
        XCTAssertEqual(tall.width / tall.height, 0.5, accuracy: 0.001)
        // On a look the picture has the front's place; on the stock art it stands inside the art's own label.
        let layout = HomeSceneLayout(bagWidth: 100)
        let onArt = BagFigure.pictureFrame(for: .art(HomeBagArt.names[0]), layout: layout)
        XCTAssertEqual(onArt, CGRect(origin: layout.labelOrigin, size: layout.labelSize))
        XCTAssertTrue(CGRect(x: 0, y: 0, width: layout.bagWidth, height: layout.bagHeight).contains(onArt))
        XCTAssertEqual(BagFigure.fitted(.zero, in: box), .zero)
        XCTAssertEqual(BagFigure.fitted(CGSize(width: 10, height: 10), in: .zero), .zero)
    }

    /// The shelf makes its choice from the look and the bag's art, the bag screen from the look and the bag's id: for
    /// the same bag both are the same choice, and both write the name and the score on the bag (owner, 2026-12-08: the
    /// bag screen's bag looks exactly like the shelf's), so the same composition.
    func testTheShelfAndTheBagScreenComposeTheSameForTheSameLook() throws {
        let id = UUID()
        let withFront = try look()
        let colourOnly = try look(words: [])
        for look in [withFront, colourOnly, nil] {
            let shelf = BagGraphicChoice.choose(look: look, art: HomeBagArt.name(for: id))
            let bagScreen = BagGraphicChoice.choose(look: look, localID: id)
            XCTAssertEqual(BagFigureComposition(shelf, hasText: true), BagFigureComposition(bagScreen, hasText: true))
        }
        XCTAssertEqual(BagFigureComposition(.look(withFront), hasText: true).label, .photo, "the front with the name on the strip under it")
        XCTAssertEqual(BagFigureComposition(.look(colourOnly), hasText: true).label, .colour)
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

    // MARK: - The bag screen's bag is the shelf's bag

    /// The top box of the bag screen draws what the shelf draws for the same bag, name and score included: with a
    /// front, without one, and for the stock art.
    @MainActor
    func testTheBagScreensGraphicIsDrawnExactlyLikeTheShelfBag() throws {
        let layout = HomeSceneLayout(bagWidth: 125)
        func picture(_ view: some View) throws -> PixelImage {
            func draw() throws -> PixelImage {
                let renderer = ImageRenderer(content: view)
                renderer.scale = 2
                return try XCTUnwrap(PixelImage(try XCTUnwrap(renderer.cgImage), width: 250, height: 340))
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
        let choices: [BagGraphicChoice] = [.look(try appLook()), .look(try appLook(words: [])), .art(Theme.Art.bagKraft)]
        for choice in choices {
            for score in ["3.2", nil] {
                let shelf = try picture(BagFigure(choice: choice, layout: layout, title: "Kaffee Crema", score: score))
                let screen = try picture(BagGraphicView(choice: choice, layout: layout, title: "Kaffee Crema", score: score))
                XCTAssertEqual(screen.bytes, shelf.bytes, "the bag screen's bag differs from the shelf's")
                let bare = try picture(BagFigure(choice: choice, layout: layout))
                XCTAssertNotEqual(screen.bytes, bare.bytes, "the name is not written on the bag screen's bag")
            }
        }
        // With a front: the cream strip with the name under it, as on the shelf.
        let withFront = try picture(BagGraphicView(choice: choices[0], layout: layout, title: "Kaffee Crema", score: "3.2"))
        XCTAssertTrue(isCream(withFront.colour(63, 300).0), "no cream strip for the name: \(withFront.colour(63, 300).0)")
    }

    /// The photo button stands on the bag's top leading corner: its round badge is clear of the front's score (top
    /// trailing), of the name's strip and of the label of a bag without a front, on a small and a large phone.
    func testThePhotoButtonCoversNeitherTheNameNorTheScore() {
        for screen in [CGSize(width: 320, height: 568), CGSize(width: 393, height: 852), CGSize(width: 440, height: 956)] {
            let layout = BagPackagePhotoSize.layout(screen: screen)
            let overhang = BagOwnPhotoButton.cornerOverhang
            // The badge: a circle of about 30 points in the middle of the 44 point button.
            let badge = CGRect(x: -overhang, y: -overhang, width: 44, height: 44).insetBy(dx: 7, dy: 7)
            let strip = CGRect(
                x: layout.photoLabelFrame.minX, y: layout.photoLabelFrame.maxY - layout.photoStripHeight,
                width: layout.photoLabelFrame.width, height: layout.photoStripHeight
            )
            let scoreCorner = CGRect(
                x: layout.photoLabelFrame.midX, y: layout.photoLabelFrame.minY,
                width: layout.photoLabelFrame.width / 2, height: layout.photoSize.height / 2
            )
            let name = CGRect(origin: layout.labelOrigin, size: layout.labelSize)
            for (what, area) in [("the name's strip", strip), ("the score on the front", scoreCorner), ("the label's texts", name), ("the colour label", layout.colourLabelFrame)] {
                XCTAssertFalse(badge.intersects(area), "the photo button covers \(what) on \(screen): \(badge) and \(area)")
            }
        }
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

    /// The four places draw `BagFigure`; none draws the look's pictures itself, so they cannot differ again. The lower
    /// shelves of the title screen (Highlight, Community) draw their bags on `HomeShelfBoard` (M14-T49).
    func testEveryPlaceDrawsTheBagWithTheOneView() throws {
        // M19-T73: the carousel's bag face is in `HomeCarouselView+Tiles.swift`, the backdrop's in `ThemeBagBackdrop.swift`.
        let places = ["Home/HomeCarouselView+Tiles.swift", "Shelf/BagGraphic.swift", "Theme/ThemeBagBackdrop.swift", "Home/HomeShelfBoard.swift"]
        for section in ["Shelf/NewTodaySection.swift", "Explore/CommunityShelf.swift"] {
            // The community shelf is pages of the same board (M14-T54).
            let text = try source(section)
            XCTAssertTrue(text.contains("HomeShelfBoard(") || text.contains("HomeShelfPagedBoard("), "\(section) stands its bags on the shelf board")
        }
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
