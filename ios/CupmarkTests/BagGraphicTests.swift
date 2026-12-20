import XCTest
@testable import Cupmark

/// What the top box of the bag screen draws (M2-T177): the look once made, else the stock art of the shelf; the
/// backdrop's source is the same choice, never the photo taken.
final class BagGraphicTests: XCTestCase {
    func testWithoutALookTheStockArtOfTheShelfShows() throws {
        for _ in 0..<12 {
            let id = UUID()
            let choice = BagGraphicChoice.choose(look: nil, localID: id)
            XCTAssertEqual(choice.artName, HomeBagArt.name(for: id), "the same art as the shelf for the same bag")
            XCTAssertTrue(HomeBagArt.names.contains(try XCTUnwrap(choice.artName)))
            XCTAssertTrue(HomeBagArt.names.contains(try XCTUnwrap(choice.artName)), "the backdrop draws the same art of the shelf")
        }
    }

    func testTheArtStaysTheSameForTheSameBag() {
        let id = UUID()
        XCTAssertEqual(BagGraphicChoice.choose(look: nil, localID: id).artName, BagGraphicChoice.choose(look: nil, localID: id).artName)
    }

    func testWithALookTheLookShowsAndNotTheArt() throws {
        let record = try XCTUnwrap(BagLookFixtures.maker(BagLookFixtures.vision()).make(from: try BagLookFixtures.jpeg(), source: "a"))
        let look = try XCTUnwrap(BagLook(record))
        let choice = BagGraphicChoice.choose(look: look, localID: UUID())
        XCTAssertNil(choice.artName)
        guard case .look(let chosen) = choice else {
            return XCTFail("the look is the choice")
        }
        XCTAssertEqual(chosen.bag.width, look.bag.width)
        XCTAssertEqual(chosen.bag.height, look.bag.height)
    }

    /// The bag screen's backdrop takes the same choice as the top box and never the look's photo-derived `backdrop`.
    func testTheBackdropSourceIsTheGraphicChoiceNeverThePhoto() throws {
        let root = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent().appendingPathComponent("Cupmark")
        let screen = try String(contentsOf: root.appendingPathComponent("Shelf/ShelfEntryEditorScreen.swift"), encoding: .utf8)
        XCTAssertTrue(screen.contains(".bagBackdrop(graphicChoice)"), "the backdrop and the top box share one choice")
        XCTAssertFalse(screen.contains(".backdrop"), "the photo-derived backdrop of the look is not used")
        XCTAssertFalse(screen.contains("backdropPicture"))
        let theme = try String(contentsOf: root.appendingPathComponent("Theme/ThemeBagBackdrop.swift"), encoding: .utf8)
        XCTAssertFalse(theme.contains("picture: CGImage"), "the layer takes the choice, no picture of its own")
    }
}
