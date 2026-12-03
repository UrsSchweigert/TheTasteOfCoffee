import SwiftUI
import XCTest
@testable import Cupmark

/// The bag screen's fine tuning (M2-T130): one caption size for the whole action row, checked with the real English and
/// German captions at the width of the smallest phone, and the bag's own last brew for "Information".
@MainActor
final class BagPolishTests: XCTestCase {
    private static let captionKeys = [
        "shelf.entry.action.brew", "shelf.entry.action.repeat", "shelf.entry.finished", "shelf.entry.action.remove",
    ]

    /// The row on a 375-point screen (iPhone SE): the window less the form's margins (16 each) and the row's insets
    /// (8 each), and less the lock reason's icon (44 and 4) on a bag with brews. `SmallPhoneLayoutUITests` checks on
    /// the simulator that the row is no narrower than this.
    private static let rowWidths: [CGFloat] = [375 - 32 - 16, 375 - 32 - 16 - 48]

    private static let sizes: [DynamicTypeSize] = [.xSmall, .small, .medium, .large, .xLarge, .xxLarge, .xxxLarge]

    private func captions(_ language: String) throws -> [String] {
        let app = Bundle(for: AccountStore.self)
        let path = try XCTUnwrap(app.path(forResource: language, ofType: "lproj"), "no \(language) strings in the app")
        let bundle = try XCTUnwrap(Bundle(path: path))
        return try BagPolishTests.captionKeys.map { key in
            let text = bundle.localizedString(forKey: key, value: "?", table: nil)
            XCTAssertNotEqual(text, "?", "\(language): \(key) is missing")
            return try XCTUnwrap(text == "?" ? nil : text)
        }
    }

    /// The row's one size is the smallest any caption needs on its own, and at it every caption fits its button.
    func testEveryCaptionHasTheSmallestSizeAnyOfThemNeedsInBothLanguagesOnTheSmallPhone() throws {
        for language in ["en", "de"] {
            let captions = try captions(language)
            for rowWidth in BagPolishTests.rowWidths {
                for size in BagPolishTests.sizes {
                    let base = BagCaptionSize.base(for: size)
                    let textWidth = BagCaptionSize.textWidth(rowWidth: rowWidth, buttons: captions.count)
                    let common = BagCaptionSize.common(captions: captions, textWidth: textWidth, base: base)
                    let own = captions.map { BagCaptionSize.common(captions: [$0], textWidth: textWidth, base: base) }
                    XCTAssertEqual(common, own.min(), "\(language) \(rowWidth) \(size): not the longest caption's size")
                    XCTAssertLessThanOrEqual(common, base)
                    for caption in captions {
                        XCTAssertLessThanOrEqual(
                            BagCaptionSize.width(of: caption, size: common), textWidth,
                            "\(language) \(rowWidth) \(size): \(caption) is cut at \(common) points"
                        )
                    }
                    if size == .large {
                        let text = "caption size \(language), row \(rowWidth): \(common) of \(base); alone \(own)"
                        XCTContext.runActivity(named: text) { _ in }
                        print(text)
                        XCTAssertGreaterThanOrEqual(common, 8, "\(language) \(rowWidth): too small to read")
                    }
                }
            }
        }
    }

    func testAnUnmeasuredOrWideRowKeepsTheTextStylesSize() throws {
        let captions = try captions("de")
        XCTAssertEqual(BagCaptionSize.common(captions: captions, textWidth: 0, base: 11), 11)
        XCTAssertEqual(BagCaptionSize.common(captions: captions, textWidth: 500, base: 11), 11)
        XCTAssertEqual(BagCaptionSize.common(captions: ["Aufgebraucht"], textWidth: 5, base: 11), BagCaptionSize.minimum)
    }

    // MARK: - The last brew

    private func editor(_ entry: StoredShelfEntry, _ store: AccountStore) -> ShelfEntryEditorModel {
        ShelfEntryEditorModel(mode: .edit(entry.localID), store: store)
    }

    /// The bag's own newest brew, never another bag's; it follows a new brew and a removal.
    func testInformationShowsTheBagsOwnNewestBrew() throws {
        let store = try AccountStore.inMemory()
        let bean = StoredBean(try StoreFixtures.bean())
        try store.addBean(bean, syncState: .synced)
        let entry = StoredShelfEntry(try StoreFixtures.shelfEntryInput(), serverID: FakeSyncBackend.id(300))
        let other = StoredShelfEntry(try StoreFixtures.shelfEntryInput(), serverID: FakeSyncBackend.id(301))
        try store.addShelfEntry(entry, bean: bean, syncState: .synced)
        try store.addShelfEntry(other, bean: bean, syncState: .synced)
        let older = try StoredBrew(try StoreFixtures.brewInput(brewedAt: "2026-11-24T08:30:00.000Z"), serverID: FakeSyncBackend.id(310))
        try store.addBrew(older, shelfEntry: entry, syncState: .synced)

        let model = editor(entry, store)
        XCTAssertEqual(model.lastBrew?.id, older.localID)
        XCTAssertEqual(model.lastBrew?.brewedAt, older.brewedAt)
        XCTAssertEqual(model.lastBrew?.summary, BrewSummary(BrewDraft(older)))
        XCTAssertNil(editor(other, store).lastBrew, "a bag without brews shows none, not another bag's")

        let newer = try StoredBrew(try StoreFixtures.brewInput(brewedAt: "2026-11-25T08:30:00.000Z", rated: false), serverID: FakeSyncBackend.id(311))
        try store.addBrew(newer, shelfEntry: entry, syncState: .synced)
        model.refresh()
        XCTAssertEqual(model.lastBrew?.id, newer.localID, "the newest, rated or not")

        try store.markDeleted(newer)
        model.refresh()
        XCTAssertEqual(model.lastBrew?.id, older.localID, "a removed brew does not count")
    }
}
