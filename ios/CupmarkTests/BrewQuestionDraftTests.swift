import XCTest
@testable import Cupmark

/// The typed question's field logic (M15-T48, ADR 0109): the limit, the counter in code points, one line, nothing kept.
@MainActor
final class BrewQuestionDraftTests: XCTestCase {
    func testTheTextStopsAtThreeHundredCodePoints() {
        let draft = BrewQuestionDraft()
        draft.replace(with: String(repeating: "a", count: 299))
        XCTAssertEqual(draft.count, 299)
        XCTAssertFalse(draft.isAtLimit)
        draft.replace(with: String(repeating: "a", count: 301))
        XCTAssertEqual(draft.count, 300)
        XCTAssertTrue(draft.isAtLimit)
        XCTAssertTrue(draft.isNearLimit)
        draft.replace(with: String(repeating: "a", count: 500))
        XCTAssertEqual(draft.text.unicodeScalars.count, 300, "the 301st character is not accepted")
    }

    func testTheCounterCountsCodePointsNotCharacters() {
        let draft = BrewQuestionDraft()
        // One grapheme, two code points (an e and a combining accent), and a family emoji of seven code points.
        draft.replace(with: "e\u{301}")
        XCTAssertEqual(draft.count, 2)
        draft.replace(with: "\u{1F468}\u{200D}\u{1F469}\u{200D}\u{1F467}\u{200D}\u{1F466}")
        XCTAssertEqual(draft.count, 7)
        XCTAssertEqual(draft.text.count, 1)
        // The limit cuts at a code point, so a 300 count never exceeds the contract's 300.
        draft.replace(with: String(repeating: "\u{1F600}", count: 400))
        XCTAssertEqual(draft.count, 300)
        XCTAssertNotNil(draft.take())
    }

    func testAnEditTheLimitCutsAwayStillRedrawsTheField() {
        let draft = BrewQuestionDraft()
        draft.replace(with: String(repeating: "a", count: 300))
        let before = draft.revision
        draft.replace(with: String(repeating: "a", count: 301))
        XCTAssertGreaterThan(draft.revision, before, "the text did not change, but the field must show it again")
        draft.replace(with: String(repeating: "a", count: 300))
        XCTAssertEqual(draft.revision, before + 1, "an edit that is kept as it is needs no redraw")
    }

    func testOneLineOnly() {
        let draft = BrewQuestionDraft()
        draft.replace(with: "two\nlines\tand\u{2028}more \u{202E}bidi")
        XCTAssertEqual(draft.text, "two lines and more bidi", "line breaks and tabs become a space, the bidi control is dropped")
    }

    func testTheButtonIsOffWhileTheFieldIsEmptyOrOnlySpaces() {
        let draft = BrewQuestionDraft()
        XCTAssertTrue(draft.isEmpty)
        draft.replace(with: "   ")
        XCTAssertTrue(draft.isEmpty)
        XCTAssertNil(draft.take())
        draft.replace(with: " Finer? ")
        XCTAssertFalse(draft.isEmpty)
        XCTAssertEqual(draft.take(), "Finer?")
    }

    func testClearEmptiesTheFieldForAStepChangeOrClose() {
        let draft = BrewQuestionDraft()
        draft.replace(with: "Is the water too hot?")
        draft.clear()
        XCTAssertEqual(draft.text, "")
        XCTAssertEqual(draft.count, 0)
        XCTAssertNil(draft.take())
    }

    func testNearTheLimitTheCounterIsSpoken() {
        let draft = BrewQuestionDraft()
        draft.replace(with: String(repeating: "a", count: 279))
        XCTAssertFalse(draft.isNearLimit)
        draft.replace(with: String(repeating: "a", count: 280))
        XCTAssertTrue(draft.isNearLimit)
    }

    func testTheCountsAreTheContractsLimit() {
        XCTAssertEqual(BrewQuestionDraft.maximumLength, 300)
        let emoji = String(repeating: "\u{1F600}", count: 300)
        XCTAssertNotNil(BrewGuideQuestionText.usable(emoji), "300 code points fit")
        XCTAssertNil(BrewGuideQuestionText.usable(emoji + "a"))
        // 200 family emoji are 200 graphemes but far over 300 code points.
        XCTAssertNil(BrewGuideQuestionText.usable(String(repeating: "\u{1F468}\u{200D}\u{1F469}", count: 200)))
    }

    /// What the server's `questionIsValid` refuses (format characters but the joiner, private use, unassigned): the phone
    /// drops it as well, so a question that the field shows is one the server takes.
    func testWhatTheServerRefusesIsDroppedAndTheRestStays() {
        let draft = BrewQuestionDraft()
        let refused: [(String, String)] = [
            ("England flag", "\u{1F3F4}\u{E0067}\u{E0062}\u{E0065}\u{E006E}\u{E0067}\u{E007F}"),
            ("soft hyphen", "\u{00AD}"), ("zero-width space", "\u{200B}"), ("LRM", "\u{200E}"), ("RLM", "\u{200F}"),
            ("ALM", "\u{061C}"), ("BOM", "\u{FEFF}"), ("word joiner", "\u{2060}"), ("private use", "\u{E000}"),
            ("unassigned", "\u{0378}"),
        ]
        for (name, text) in refused {
            draft.replace(with: "ab" + text + "cd")
            XCTAssertFalse(draft.text.unicodeScalars.contains { $0.value == text.unicodeScalars.last?.value }, name)
            XCTAssertNil(BrewGuideQuestionText.usable("ab" + text + "cd"), name)
        }
        draft.replace(with: "ab\u{E000}\u{200B}cd")
        XCTAssertEqual(draft.text, "abcd")
        // The black flag stays (it is not a format character), the joiner of an emoji sequence stays, accents stay.
        let family = "\u{1F468}\u{200D}\u{1F469}\u{200D}\u{1F467}"
        draft.replace(with: family + " caf\u{E9} e\u{301} \u{4E2D}")
        XCTAssertEqual(draft.text, family + " caf\u{E9} e\u{301} \u{4E2D}")
        XCTAssertNotNil(BrewGuideQuestionText.usable(draft.text))
    }

    func testTheCounterIsAnnouncedFrom280Characters() {
        XCTAssertFalse(BrewQuestionDraft.announces(count: 0))
        XCTAssertFalse(BrewQuestionDraft.announces(count: 279))
        XCTAssertTrue(BrewQuestionDraft.announces(count: 280))
        XCTAssertFalse(BrewQuestionDraft.announces(count: 281))
        XCTAssertTrue(BrewQuestionDraft.announces(count: 290))
        XCTAssertTrue(BrewQuestionDraft.announces(count: 300))
    }
}
