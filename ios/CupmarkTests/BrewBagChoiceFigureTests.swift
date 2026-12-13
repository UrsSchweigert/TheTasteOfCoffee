import XCTest
@testable import Cupmark

/// The bag choice of the brew form draws the bags as the shelf does (M14-T67): a bag with a look in memory is the
/// labelled look, a bag without one is the shelf's stock art for its id, and the label is the one of the look.
final class BrewBagChoiceFigureTests: XCTestCase {
    func testABagWithALookIsDrawnWithTheLookNotTheStockArt() throws {
        let record = try XCTUnwrap(BagLookFixtures.maker(BagLookFixtures.vision()).make(from: try BagLookFixtures.jpeg(), source: "choice"))
        let look = try XCTUnwrap(BagLook(record))
        let choice = BrewBagChoiceFigure.choice(for: UUID(), look: look)
        XCTAssertNil(choice.artName, "the look is drawn, not the stock art")
        XCTAssertNotNil(choice.look)
    }

    func testABagWithoutALookIsTheShelfsStockArtForItsId() {
        for _ in 0..<12 {
            let id = UUID()
            let choice = BrewBagChoiceFigure.choice(for: id, look: nil)
            XCTAssertEqual(choice.artName, HomeBagArt.name(for: id), "the same stock bag as on the shelf")
        }
    }

    func testTheLabelOfALookWithAFrontAndAScoreIsThePhotoLabelAsOnTheShelf() throws {
        let record = try XCTUnwrap(BagLookFixtures.maker(BagLookFixtures.vision()).make(from: try BagLookFixtures.jpeg(), source: "label"))
        let look = try XCTUnwrap(BagLook(record))
        let choice = BrewBagChoiceFigure.choice(for: UUID(), look: look)
        let withText = BagFigureComposition(choice, hasText: true)
        let shelf = BagFigureComposition(BagGraphicChoice.choose(look: look, localID: UUID()), hasText: true)
        XCTAssertEqual(withText, shelf, "the card and the shelf draw the same layers for the same look")
        if look.label != nil {
            XCTAssertEqual(withText.label, .photo)
        }
    }

    /// The choice screen reads its figure from the library (`library.look(of:)`, `photo(of:)`, `popIn(of:)`) and draws it
    /// with `BagGraphicView`, not with a plain image (M14-T67). Pinned in the source, as the bag screen's backdrop is.
    func testTheCardsDrawTheShelfsBagFromTheLibrary() throws {
        let root = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent().appendingPathComponent("Cupmark")
        let screen = try String(contentsOf: root.appendingPathComponent("Brew/BrewBagChoiceScreen.swift"), encoding: .utf8)
        XCTAssertTrue(screen.contains("BagGraphicView("), "the card draws the shelf's bag")
        XCTAssertTrue(screen.contains("library.look(of: row.id)"))
        XCTAssertTrue(screen.contains("library.photo(of: row.id)"))
        XCTAssertTrue(screen.contains("library.popIn(of: row.id"))
        XCTAssertTrue(screen.contains("refresh(choices.map(\\.id)"), "a bag without a look is made, as on the shelf")
        XCTAssertFalse(screen.contains("Image(decorative: HomeBagArt"), "no plain stock image on the cards")
    }
}
