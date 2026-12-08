import XCTest
@testable import Cupmark

/// What a "New today" card is drawn as (M7-T108): the bag look made from the coffee's own picture, the stock bag where
/// there is no picture, where it has not loaded, and where the look is poor; a failure is tried again later. Nothing is
/// written anywhere: the looks are held in memory.
@MainActor
final class NewTodayLooksTests: XCTestCase {
    private final class Clock: @unchecked Sendable {
        var now = Date(timeIntervalSince1970: 1_796_600_000)
    }

    private final class Reader {
        var reads = 0
        var answer: Data?
    }

    private let clock = Clock()

    private func card(image: String?, index: Int = 0) -> NewTodayCard {
        NewTodayCard(id: FakeSyncBackend.id(900 + index), coffeeName: "Coffee", roasterName: "Roaster", imageID: image, artIndex: index)
    }

    private func looks(_ vision: PackageVision = BagLookFixtures.vision()) -> NewTodayLooks {
        let clock = clock
        return NewTodayLooks(maker: BagLookFixtures.maker(vision), now: { clock.now })
    }

    private func read(_ reader: Reader) -> NewTodayLooks.ReadPicture {
        { _ in
            reader.reads += 1
            return reader.answer
        }
    }

    func testACardWithoutAPictureIsTheStockBagAndAsksNothing() async {
        let looks = looks()
        let reader = Reader()
        let card = card(image: nil, index: 1)
        await looks.load(card.imageID, read: read(reader))
        XCTAssertEqual(reader.reads, 0)
        XCTAssertEqual(looks.choice(for: card).artName, HomeBagArt.names[1])
    }

    func testAPictureThatHasNotLoadedYetIsTheStockBagNotAPlaceholder() {
        let looks = looks()
        let card = card(image: "pic", index: 2)
        let choice = looks.choice(for: card)
        XCTAssertEqual(choice.artName, HomeBagArt.names[2], "the stock bag while the picture loads")
        XCTAssertEqual(BagFigureComposition(choice, hasText: false).label, .plain)
    }

    func testACardWithAPictureIsDrawnWithTheLookOnceItIsMade() async throws {
        let looks = looks()
        let reader = Reader()
        reader.answer = try BagLookFixtures.jpeg()
        let card = card(image: "pic")
        await looks.load(card.imageID, read: read(reader))
        let choice = looks.choice(for: card)
        XCTAssertNil(choice.artName)
        XCTAssertNotNil(choice.look)
        XCTAssertEqual(BagFigureComposition(choice, hasText: false).label, .front, "the package's front is on the bag, with no cream strip")
        // Made once: the card appearing again asks nothing.
        await looks.load(card.imageID, read: read(reader))
        XCTAssertEqual(reader.reads, 1)
    }

    /// The owner's phone check of 2026-12-08: a card whose picture gives colours but no front showed the bag with an
    /// empty cream label. It is the bag in the package's colour with no label.
    func testACardWhoseLookHasNoFrontIsDrawnWithoutALabelNeverAnEmptyOne() async throws {
        let looks = looks(BagLookFixtures.vision(words: []))
        let reader = Reader()
        reader.answer = try BagLookFixtures.jpeg()
        let card = card(image: "pic")
        await looks.load(card.imageID, read: read(reader))
        let look = try XCTUnwrap(looks.choice(for: card).look, "the picture gives a look")
        XCTAssertNil(look.label, "no words, no front")
        let label = BagFigureComposition(looks.choice(for: card), hasText: false).label
        XCTAssertEqual(label, .bare)
        XCTAssertNotEqual(label, .colour, "no empty cream label")
    }

    func testAPoorLookIsTheStockBagAndIsNotMadeAgain() async throws {
        // No package found in the picture: the maker keeps "no look".
        let looks = looks(BagLookFixtures.vision(maskRect: nil))
        let reader = Reader()
        reader.answer = try BagLookFixtures.jpeg()
        let card = card(image: "pic", index: 1)
        await looks.load(card.imageID, read: read(reader))
        XCTAssertEqual(looks.choice(for: card).artName, HomeBagArt.names[1])
        clock.now = clock.now.addingTimeInterval(10 * NewTodayLooks.retryPause)
        await looks.load(card.imageID, read: read(reader))
        XCTAssertEqual(reader.reads, 1, "a poor look is remembered")
    }

    func testAPictureThatDidNotLoadIsTriedAgainAfterThePause() async throws {
        let looks = looks()
        let reader = Reader()
        let card = card(image: "pic")
        // Pictures are off: nothing comes.
        await looks.load(card.imageID, read: read(reader))
        XCTAssertEqual(reader.reads, 1)
        XCTAssertNotNil(looks.choice(for: card).artName, "the stock bag after a failure")
        // The card appears again at once: no second request.
        await looks.load(card.imageID, read: read(reader))
        XCTAssertEqual(reader.reads, 1)
        // The pause is over and pictures are on.
        clock.now = clock.now.addingTimeInterval(NewTodayLooks.retryPause + 1)
        reader.answer = try BagLookFixtures.jpeg()
        await looks.load(card.imageID, read: read(reader))
        XCTAssertEqual(reader.reads, 2)
        XCTAssertNotNil(looks.choice(for: card).look, "the look arrives after the retry")
    }

    func testWorkThatCouldNotRunIsTriedAgainAfterThePause() async throws {
        let looks = looks(BagLookFixtures.vision(maskFails: true))
        let reader = Reader()
        reader.answer = try BagLookFixtures.jpeg()
        let card = card(image: "pic")
        await looks.load(card.imageID, read: read(reader))
        XCTAssertNotNil(looks.choice(for: card).artName)
        await looks.load(card.imageID, read: read(reader))
        XCTAssertEqual(reader.reads, 1)
        clock.now = clock.now.addingTimeInterval(NewTodayLooks.retryPause + 1)
        await looks.load(card.imageID, read: read(reader))
        XCTAssertEqual(reader.reads, 2, "not remembered as poor: the work never ran")
    }

    func testWithoutAReaderNothingIsAskedAndTheCardIsTheStockBag() async {
        let looks = looks()
        let card = card(image: "pic")
        await looks.load(card.imageID, read: nil)
        XCTAssertNotNil(looks.choice(for: card).artName)
    }

    func testTwoCardsWithTheSamePictureShareOneLook() async throws {
        let looks = looks()
        let reader = Reader()
        reader.answer = try BagLookFixtures.jpeg()
        await looks.load("pic", read: read(reader))
        XCTAssertNotNil(looks.choice(for: card(image: "pic", index: 0)).look)
        XCTAssertNotNil(looks.choice(for: card(image: "pic", index: 1)).look)
        XCTAssertEqual(looks.looks.count, 1)
    }

    /// The session holds the looks in memory and gives the same set every time.
    func testTheSessionHoldsOneSetOfCardLooks() {
        let session = CatalogueSession()
        let first = session.cardLooks(maker: BagLookFixtures.maker(BagLookFixtures.vision()))
        let second = session.cardLooks(maker: BagLookFixtures.maker(BagLookFixtures.vision()))
        XCTAssertTrue(first === second)
    }
}
