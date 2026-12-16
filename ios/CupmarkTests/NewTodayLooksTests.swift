import XCTest
@testable import Cupmark

/// What a "New today" card is drawn as (M7-T108, M7-T111): the bag look made from the coffee's own picture, with the
/// front on it or, where no front can be cut, the whole picture where the label is; the stock bag with the whole
/// picture where the look is poor; the bare stock bag only where there is no picture, where it has not loaded and
/// where it cannot be read. A failure is tried again later. Nothing is written anywhere: the looks and the pictures
/// are held in memory. The coffee page draws its bag from the same looks.
@MainActor
final class NewTodayLooksTests: XCTestCase {
    private final class Clock: Sendable {
        private let current = Locked(Date(timeIntervalSince1970: 1_796_600_000))

        var now: Date {
            get { current.value }
            set { current.value = newValue }
        }
    }

    private final class Reader {
        var reads = 0
        var answer: Data?
    }

    private let clock = Clock()

    private func card(image: String?, index: Int = 0) -> NewTodayCard {
        NewTodayCard(id: FakeSyncBackend.id(900 + index), coffeeName: "Coffee", roasterName: "Roaster", imageID: image, artIndex: index)
    }

    private func looks(_ vision: PackageVision = BagLookFixtures.vision(), diagnostics: BagLookDiagnostics = BagLookDiagnostics()) -> NewTodayLooks {
        let clock = clock
        return NewTodayLooks(maker: BagLookFixtures.maker(vision), now: { clock.now }, diagnostics: diagnostics)
    }

    /// Makes the look of `imageID` and shows it at once: the app shows a group of looks after a short pause (M14-T56).
    private func settle(_ looks: NewTodayLooks, _ imageID: String?, read: NewTodayLooks.ReadPicture?) async {
        await looks.load(imageID, read: read)
        looks.flushPending()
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
        await settle(looks, card.imageID, read: read(reader))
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
        await settle(looks, card.imageID, read: read(reader))
        let choice = looks.choice(for: card)
        XCTAssertNil(choice.artName)
        XCTAssertNotNil(choice.look)
        XCTAssertEqual(BagFigureComposition(choice, hasText: false).label, .front, "the package's front is on the bag, with no cream strip")
        XCTAssertNil(looks.photo(for: card), "the front is the picture on the bag: the whole picture is not kept")
        // Made once: the card appearing again asks nothing.
        await settle(looks, card.imageID, read: read(reader))
        XCTAssertEqual(reader.reads, 1)
    }

    /// The owner's phone checks of 2026-12-08: a card whose picture gives colours but no front showed the bag with an
    /// empty cream label, then a bare coloured bag, so the picture was never seen. It is the bag in the package's
    /// colour with the whole picture where the label is (M7-T111).
    func testACardWhoseLookHasNoFrontCarriesTheWholePictureNeverABareOrEmptyLabel() async throws {
        let looks = looks(BagLookFixtures.vision(words: []))
        let reader = Reader()
        reader.answer = try BagLookFixtures.jpeg()
        let card = card(image: "pic")
        await settle(looks, card.imageID, read: read(reader))
        let look = try XCTUnwrap(looks.choice(for: card).look, "the picture gives a look")
        XCTAssertNil(look.label, "no words, no front")
        let photo = try XCTUnwrap(looks.photo(for: card), "the whole picture is kept for the bag")
        let composition = BagFigureComposition(looks.choice(for: card), hasText: false, hasPhoto: true)
        XCTAssertEqual(composition.picture, .tinted, "the bag has the package's colour")
        XCTAssertEqual(composition.label, .picture)
        XCTAssertNotEqual(composition.label, .bare, "the picture is seen")
        XCTAssertNotEqual(composition.label, .colour, "no empty cream label")
        // The picture keeps its shape (the fixture is 600 by 800) and is small enough to hold in memory.
        XCTAssertEqual(Double(photo.width) / Double(photo.height), 0.75, accuracy: 0.01)
        XCTAssertLessThanOrEqual(max(photo.width, photo.height), NewTodayLooks.photoPixelSize)
    }

    /// A plain product shot in which no package is found (M7-T111): the card was the bare stock bag. It is the stock
    /// bag with the whole picture where the label is.
    func testAPoorLookIsTheStockBagWithTheWholePictureAndIsNotMadeAgain() async throws {
        // No package found in the picture (one colour): the maker keeps "no look".
        let looks = looks(BagLookFixtures.vision(maskRect: nil))
        let reader = Reader()
        reader.answer = try BagLookFixtures.uniformJpeg()
        let card = card(image: "pic", index: 1)
        await settle(looks, card.imageID, read: read(reader))
        XCTAssertEqual(looks.choice(for: card).artName, HomeBagArt.names[1])
        XCTAssertNotNil(looks.photo(for: card), "the whole picture is kept for the stock bag")
        let composition = BagFigureComposition(looks.choice(for: card), hasText: false, hasPhoto: looks.photo(for: card) != nil)
        XCTAssertEqual(composition.picture, .art(HomeBagArt.names[1]))
        XCTAssertEqual(composition.label, .picture, "the picture is on the stock bag")
        clock.now = clock.now.addingTimeInterval(10 * NewTodayLooks.retryPause)
        await settle(looks, card.imageID, read: read(reader))
        XCTAssertEqual(reader.reads, 1, "a poor look is remembered")
        XCTAssertNotNil(looks.photo(for: card))
    }

    /// Bytes that are no picture: the bare stock bag, no picture on it, and it is tried again later.
    func testDataThatIsNoPictureIsTheBareStockBag() async throws {
        let looks = looks()
        let reader = Reader()
        reader.answer = Data("not a picture".utf8)
        let card = card(image: "pic", index: 2)
        await settle(looks, card.imageID, read: read(reader))
        XCTAssertEqual(looks.choice(for: card).artName, HomeBagArt.names[2])
        XCTAssertNil(looks.photo(for: card))
        XCTAssertEqual(BagFigureComposition(looks.choice(for: card), hasText: false, hasPhoto: false).label, .plain)
    }

    /// The coffee page (M7-T111) asks by the picture's id and gets the bag of the card: the same look and picture,
    /// with no second read.
    func testTheCoffeePageDrawsTheBagOfTheCard() async throws {
        let looks = looks(BagLookFixtures.vision(words: []))
        let reader = Reader()
        reader.answer = try BagLookFixtures.jpeg()
        let card = card(image: "pic", index: 1)
        await settle(looks, card.imageID, read: read(reader))
        // The page appears: it loads the same id and reads nothing.
        await settle(looks, "pic", read: read(reader))
        XCTAssertEqual(reader.reads, 1)
        let onPage = looks.choice(imageID: "pic", art: card.artName)
        XCTAssertNotNil(onPage.look)
        XCTAssertTrue(looks.photo(imageID: "pic") === looks.photo(for: card))
        XCTAssertEqual(
            BagFigureComposition(onPage, hasText: false, hasPhoto: looks.photo(imageID: "pic") != nil),
            BagFigureComposition(looks.choice(for: card), hasText: false, hasPhoto: looks.photo(for: card) != nil)
        )
        // A coffee without a picture, and a page without looks, is the stock bag it was given.
        XCTAssertEqual(looks.choice(imageID: nil, art: HomeBagArt.names[0]).artName, HomeBagArt.names[0])
        XCTAssertNil(looks.photo(imageID: nil))
    }

    func testTheCoffeePagesStockBagIsTheSameEveryTimeAndItsBagIsBiggerThanACards() {
        let first = CatalogueCoffeeBag.art(forCoffee: FakeSyncBackend.id(901))
        XCTAssertEqual(first, CatalogueCoffeeBag.art(forCoffee: FakeSyncBackend.id(901)))
        XCTAssertTrue(HomeBagArt.names.contains(first))
        XCTAssertTrue(HomeBagArt.names.contains(CatalogueCoffeeBag.art(forCoffee: "")))
        let page = CatalogueCoffeeBag.layout(isAccessibilitySize: false)
        XCTAssertEqual(page.bagHeight, CatalogueCoffeeBag.height, accuracy: 0.5)
        // Bigger than a bag of the Highlight's shelf (M14-T49) on a 393 by 852 pt phone.
        let shelf = HomeShelfBoardLayout(bagsPerBoard: HomeShelfBoardLayout.highlightBagsPerBoard, content: .bags(3), columnWidth: 361, screenHeight: 852)
        XCTAssertGreaterThan(page.bagHeight, shelf.bagHeight)
        XCTAssertEqual(CatalogueCoffeeBag.layout(isAccessibilitySize: true).bagHeight, CatalogueCoffeeBag.heightAtAccessibilitySizes, accuracy: 0.5)
    }

    func testAPictureThatDidNotLoadIsTriedAgainAfterThePause() async throws {
        let looks = looks()
        let reader = Reader()
        let card = card(image: "pic")
        // Pictures are off: nothing comes.
        await settle(looks, card.imageID, read: read(reader))
        XCTAssertEqual(reader.reads, 1)
        XCTAssertNotNil(looks.choice(for: card).artName, "the stock bag after a failure")
        // The card appears again at once: no second request.
        await settle(looks, card.imageID, read: read(reader))
        XCTAssertEqual(reader.reads, 1)
        // The pause is over and pictures are on.
        clock.now = clock.now.addingTimeInterval(NewTodayLooks.retryPause + 1)
        reader.answer = try BagLookFixtures.jpeg()
        await settle(looks, card.imageID, read: read(reader))
        XCTAssertEqual(reader.reads, 2)
        XCTAssertNotNil(looks.choice(for: card).look, "the look arrives after the retry")
    }

    private func candidate(image: String?, index: Int) -> NewTodayCard {
        var item = card(image: image, index: index)
        item.lookUnchecked = true
        return item
    }

    /// M7-T146: every card is shown at once; a candidate whose look is still pending stays shown.
    func testAPendingCardStaysShown() {
        let looks = looks()
        let cards = [card(image: "a", index: 0), candidate(image: "b", index: 1), candidate(image: "c", index: 2)]
        XCTAssertEqual(looks.visible(cards).map(\.id), cards.map(\.id))
    }

    /// A candidate whose look settled as poor, or whose picture failed, is dropped; the flagged card is not.
    func testASettledBadCandidateIsDroppedAndTheNextIsShown() async throws {
        let looks = looks()
        let reader = Reader()
        reader.answer = Data([1, 2, 3])
        let flagged = card(image: "flagged", index: 0)
        let bad = candidate(image: "bad", index: 1)
        let next = candidate(image: "next", index: 2)
        await settle(looks, bad.imageID, read: read(reader))
        XCTAssertEqual(looks.visible([flagged, bad, next]).map(\.id), [flagged.id, next.id])
        reader.answer = try BagLookFixtures.jpeg()
        await settle(looks, next.imageID, read: read(reader))
        XCTAssertEqual(looks.visible([flagged, bad, next]).map(\.id), [flagged.id, next.id])
        reader.answer = nil
        await settle(looks, "gone", read: read(reader))
        XCTAssertEqual(looks.visible([candidate(image: "gone", index: 0)]).count, 0, "a failed picture drops the candidate")
    }

    /// All candidates settled as unusable: nothing is left, the section hides like an empty one.
    func testWhenEveryCandidateIsUnusableNothingIsShown() async {
        let looks = looks()
        let reader = Reader()
        reader.answer = Data([1, 2, 3])
        let cards = (0..<3).map { candidate(image: "poor\($0)", index: $0) }
        for item in cards {
            await settle(looks, item.imageID, read: read(reader))
        }
        XCTAssertTrue(looks.visible(cards).isEmpty)
        XCTAssertTrue(looks.visible([candidate(image: nil, index: 0)]).isEmpty, "a candidate with no picture cannot give a look")
    }

    func testASettledLookIsAnnouncedOnce() async throws {
        let looks = looks()
        var results: [String] = []
        looks.onSettled = { id, good in results.append("\(id):\(good)") }
        let reader = Reader()
        reader.answer = try BagLookFixtures.jpeg()
        await settle(looks, "good", read: read(reader))
        await settle(looks, "good", read: read(reader))
        // Data that is no picture: the work could not run, so nothing is reported (M7-T149).
        reader.answer = Data([1, 2, 3])
        await settle(looks, "broken", read: read(reader))
        XCTAssertEqual(results, ["good:true"])
    }

    /// M7-T149: only a look the maker made and found poor is reported as poor. A picture that did not load, or a
    /// maker that could not run, is held back and tried again, but the server is not told the package is poor.
    func testAPictureThatDidNotLoadIsNotReportedAsPoor() async throws {
        let looks = looks()
        var results: [String] = []
        looks.onSettled = { id, good in results.append("\(id):\(good)") }
        let reader = Reader()
        await settle(looks, "unloaded", read: read(reader))
        XCTAssertEqual(reader.reads, 1)
        XCTAssertEqual(results, [])
    }

    /// M7-T154: bytes that are no picture are work that could not run: not reported, not counted as poor.
    func testWorkThatCouldNotRunIsNotReportedAsPoor() async throws {
        let looks = looks()
        var results: [String] = []
        looks.onSettled = { id, good in results.append("\(id):\(good)") }
        let reader = Reader()
        reader.answer = Data("no picture".utf8)
        await settle(looks, "failed", read: read(reader))
        XCTAssertEqual(results, [])
        XCTAssertNil(looks.verdict("failed"))
    }

    func testAPackageTheMakerFindsNoLookInIsReportedAsPoor() async throws {
        // No package in the picture (one colour): the maker makes no look, which is a poor one.
        let looks = looks(BagLookFixtures.vision(maskRect: nil))
        var results: [String] = []
        looks.onSettled = { id, good in results.append("\(id):\(good)") }
        let reader = Reader()
        reader.answer = try BagLookFixtures.uniformJpeg()
        await settle(looks, "poor", read: read(reader))
        XCTAssertEqual(results, ["poor:false"])
    }

    /// A load cancelled while the picture is read (the card's row went off screen, or the Home was covered and the bag's
    /// task restarted) is no failure: the card appearing again asks at once, not after the pause (owner, 2026-12-10:
    /// the Highlight bags stayed plain after the Home came back).
    func testACancelledLoadIsAskedAgainAtOnceNotAfterThePause() async throws {
        let looks = looks()
        let card = card(image: "pic")
        let waiting = Task { @MainActor in
            await looks.load(card.imageID) { _ in
                // Like the picture loader: nil when the wait is cancelled.
                try? await Task.sleep(for: .seconds(30))
                return nil
            }
        }
        try await Task.sleep(for: .milliseconds(50))
        waiting.cancel()
        await waiting.value
        let reader = Reader()
        reader.answer = try BagLookFixtures.jpeg()
        await settle(looks, card.imageID, read: read(reader))
        XCTAssertEqual(reader.reads, 1, "asked again at once, not held back by the pause")
        XCTAssertNotNil(looks.choice(for: card).look, "the look arrives at the next appearance")
    }

    func testWorkThatCouldNotRunIsTriedAgainAfterThePause() async throws {
        let looks = looks()
        let reader = Reader()
        reader.answer = Data("no picture".utf8)
        let card = card(image: "pic")
        await settle(looks, card.imageID, read: read(reader))
        XCTAssertNotNil(looks.choice(for: card).artName)
        await settle(looks, card.imageID, read: read(reader))
        XCTAssertEqual(reader.reads, 1)
        clock.now = clock.now.addingTimeInterval(NewTodayLooks.retryPause + 1)
        await settle(looks, card.imageID, read: read(reader))
        XCTAssertEqual(reader.reads, 2, "not remembered as poor: the work never ran")
    }

    /// M7-T154 (owner 2026-12-11): a failed outline request is no outline. The picture gets the fallback look, drawn, and
    /// counts as poor: reported poor, hidden from the Highlight, and remembered.
    func testAFailedOutlineRequestGivesTheFallbackLookAndCountsPoor() async throws {
        let diagnostics = BagLookDiagnostics()
        let looks = looks(BagLookFixtures.vision(maskFails: true), diagnostics: diagnostics)
        var results: [String] = []
        looks.onSettled = { id, good in results.append("\(id):\(good)") }
        let reader = Reader()
        reader.answer = try BagLookFixtures.whiteBackgroundJpeg()
        let card = card(image: "white", index: 0)
        await settle(looks, card.imageID, read: read(reader))
        XCTAssertEqual(looks.choice(for: card).look?.isFallback, true)
        XCTAssertEqual(looks.verdict("white"), false)
        XCTAssertEqual(results, ["white:false"])
        XCTAssertTrue(looks.visible([card]).isEmpty)
        XCTAssertEqual(diagnostics.fallbackLooks, 1)
        XCTAssertEqual(diagnostics.couldNotRun, 0)
        guard case .visionError? = diagnostics.lastStage else {
            return XCTFail("the outline error is the last stage")
        }
        await settle(looks, card.imageID, read: read(reader))
        XCTAssertEqual(reader.reads, 1)
    }

    /// M7-T154: three tries that could not run hide the card for the session, with no report to the server; a fourth
    /// appearance asks nothing. The card is hidden on the Highlight and on the shelf alike.
    func testThreeTriesThatCannotRunHideTheCardWithoutAReport() async {
        let diagnostics = BagLookDiagnostics()
        let looks = looks(diagnostics: diagnostics)
        var results: [String] = []
        looks.onSettled = { id, good in results.append("\(id):\(good)") }
        let reader = Reader()
        reader.answer = Data("no picture".utf8)
        let card = card(image: "broken", index: 0)
        for _ in 0..<3 {
            await settle(looks, card.imageID, read: read(reader))
            clock.now = clock.now.addingTimeInterval(NewTodayLooks.retryPause + 1)
        }
        XCTAssertEqual(reader.reads, 3)
        XCTAssertEqual(diagnostics.couldNotRun, 3)
        XCTAssertTrue(looks.visible([card]).isEmpty, "hidden on this phone for the session")
        XCTAssertTrue(looks.isSettled(card.imageID))
        XCTAssertNil(looks.verdict("broken"), "a failure says nothing about the package")
        XCTAssertEqual(results, [], "not reported")
        await settle(looks, card.imageID, read: read(reader))
        XCTAssertEqual(reader.reads, 3, "given up for the session")
    }

    /// M7-T154 (owner 2026-12-11): a look is good only with a photo label. A colours-only look is drawn where it was,
    /// but it is poor: reported poor, the Highlight card hidden.
    func testAColoursOnlyLookIsDrawnButPoorAndHidden() async throws {
        let looks = looks(BagLookFixtures.vision(words: []))
        var results: [String] = []
        looks.onSettled = { id, good in results.append("\(id):\(good)") }
        let reader = Reader()
        reader.answer = try BagLookFixtures.jpeg()
        let card = card(image: "colours", index: 0)
        await settle(looks, card.imageID, read: read(reader))
        XCTAssertNotNil(looks.choice(for: card).look, "still drawn")
        XCTAssertNil(looks.choice(for: card).look?.label)
        XCTAssertEqual(looks.verdict("colours"), false)
        XCTAssertEqual(results, ["colours:false"])
        var candidate = card
        candidate.lookUnchecked = true
        XCTAssertTrue(looks.visible([candidate]).isEmpty)
    }

    /// M7-T154: an outline and a photo label make a good look: reported good, the Highlight card shown.
    func testALookWithALabelIsGood() async throws {
        let diagnostics = BagLookDiagnostics()
        let looks = looks(diagnostics: diagnostics)
        var results: [String] = []
        looks.onSettled = { id, good in results.append("\(id):\(good)") }
        let reader = Reader()
        reader.answer = try BagLookFixtures.jpeg()
        var card = card(image: "good", index: 0)
        card.lookUnchecked = true
        await settle(looks, card.imageID, read: read(reader))
        XCTAssertEqual(looks.verdict("good"), true)
        XCTAssertEqual(results, ["good:true"])
        XCTAssertEqual(looks.visible([card]).map(\.id), [card.id])
        XCTAssertEqual(diagnostics.cleanLooks, 1)
        XCTAssertEqual(diagnostics.picturesRead, 1)
    }

    /// M7-T154: the counters of the diagnostic row follow the pictures: reads, clean, poor and could-not-run, and the
    /// last stage that went wrong.
    func testTheCountersFollowThePictures() async throws {
        let diagnostics = BagLookDiagnostics()
        let looks = looks(diagnostics: diagnostics)
        let plain = self.looks(BagLookFixtures.vision(maskRect: nil), diagnostics: diagnostics)
        let reader = Reader()
        reader.answer = try BagLookFixtures.jpeg()
        await settle(looks, "clean", read: read(reader))
        reader.answer = try BagLookFixtures.uniformJpeg()
        await settle(plain, "uniform", read: read(reader))
        reader.answer = Data("no picture".utf8)
        await settle(looks, "broken", read: read(reader))
        reader.answer = nil
        await settle(looks, "missing", read: read(reader))
        XCTAssertEqual(diagnostics.picturesRead, 3)
        XCTAssertEqual(diagnostics.picturesNotRead, 1)
        XCTAssertEqual(diagnostics.cleanLooks, 1)
        XCTAssertEqual(diagnostics.poorLooks, 1)
        XCTAssertEqual(diagnostics.fallbackLooks, 0)
        XCTAssertEqual(diagnostics.couldNotRun, 1)
        XCTAssertEqual(diagnostics.lastStage, .decode)
    }

    func testWithoutAReaderNothingIsAskedAndTheCardIsTheStockBag() async {
        let looks = looks()
        let card = card(image: "pic")
        await settle(looks, card.imageID, read: nil)
        XCTAssertNotNil(looks.choice(for: card).artName)
    }

    func testTwoCardsWithTheSamePictureShareOneLook() async throws {
        let looks = looks()
        let reader = Reader()
        reader.answer = try BagLookFixtures.jpeg()
        await settle(looks, "pic", read: read(reader))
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

    /// M7-T149: a prepared Highlight card (not a candidate) whose look settles as poor leaves the shelf on this phone;
    /// one that is still pending, or whose picture did not load, stays.
    func testAPreparedCardWhoseLookIsPoorLeavesTheShelf() async throws {
        let looks = looks(BagLookFixtures.vision(maskRect: nil))
        let reader = Reader()
        reader.answer = try BagLookFixtures.uniformJpeg()
        let poorCard = card(image: "poor", index: 0)
        let pending = card(image: "pending", index: 1)
        XCTAssertEqual(looks.visible([poorCard, pending]).count, 2, "nothing is settled yet")
        await settle(looks, poorCard.imageID, read: read(reader))
        XCTAssertEqual(looks.visible([poorCard, pending]).map(\.id), [pending.id])
    }

    func testAPreparedCardWhosePictureDidNotLoadStaysOnTheShelf() async {
        let looks = looks(BagLookFixtures.vision(maskRect: nil))
        let failed = card(image: "failed", index: 0)
        await settle(looks, failed.imageID, read: { _ in nil })
        XCTAssertEqual(looks.visible([failed]).map(\.id), [failed.id], "a failed read is not a poor look")
    }

    func testAPreparedCardWithAGoodLookStaysOnTheShelf() async throws {
        let looks = looks()
        let reader = Reader()
        reader.answer = try BagLookFixtures.jpeg()
        let good = card(image: "good", index: 0)
        await settle(looks, good.imageID, read: read(reader))
        XCTAssertEqual(looks.visible([good]).map(\.id), [good.id])
    }

    /// When every card is poor nothing is visible, so the section hides as an empty one (no crash, no empty board).
    func testWhenEveryPreparedCardIsPoorNothingIsVisible() async throws {
        let looks = looks(BagLookFixtures.vision(maskRect: nil))
        let reader = Reader()
        reader.answer = try BagLookFixtures.uniformJpeg()
        let first = card(image: "a", index: 0)
        let second = card(image: "b", index: 1)
        await settle(looks, first.imageID, read: read(reader))
        await settle(looks, second.imageID, read: read(reader))
        XCTAssertTrue(looks.visible([first, second]).isEmpty)
    }

    /// M7-T152: a picture with no outline gets the fallback look. It is drawn on the card (the picture is the label, so
    /// no whole picture is kept), but it is a poor one: reported as poor, hidden from the Highlight, and not made again.
    func testAFallbackLookIsDrawnButCountsAsPoor() async throws {
        let looks = looks(BagLookFixtures.vision(maskRect: nil))
        var results: [String] = []
        looks.onSettled = { id, good in results.append("\(id):\(good)") }
        let reader = Reader()
        reader.answer = try BagLookFixtures.whiteBackgroundJpeg()
        let card = card(image: "white", index: 0)
        await settle(looks, card.imageID, read: read(reader))
        XCTAssertEqual(looks.choice(for: card).look?.isFallback, true, "drawn with its label and colour")
        XCTAssertNil(looks.photo(for: card), "the picture is already the label")
        XCTAssertEqual(looks.verdict("white"), false)
        XCTAssertEqual(results, ["white:false"])
        XCTAssertTrue(looks.isSettled("white"))
        XCTAssertTrue(looks.visible([card]).isEmpty, "the Highlight hides a poor card")
        await settle(looks, card.imageID, read: read(reader))
        XCTAssertEqual(reader.reads, 1, "a fallback is remembered, not made again")
    }
}
