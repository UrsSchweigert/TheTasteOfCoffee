import XCTest
@testable import Cupmark

/// The bag screen's writes and its ending, moved out of `ShelfEntryEditorScreen` unchanged (M19-T72): a table of
/// recorded inputs against the stored bag and its queue, and what the screen tells its caller when it ends.
@MainActor
final class ShelfEntryEditorSavesTests: XCTestCase {
    private func calendar() throws -> Calendar {
        try StoreFixtures.calendar("Europe/Berlin")
    }

    private func date(_ day: String) throws -> Date {
        try XCTUnwrap(ShelfDates.date(of: try StoreFixtures.day(day), calendar: try calendar()))
    }

    private func editor(_ entry: StoredShelfEntry, _ store: AccountStore) throws -> ShelfEntryEditorModel {
        let now = try XCTUnwrap(ISO8601DateFormatter().date(from: "2026-11-25T10:00:00Z"))
        return ShelfEntryEditorModel(mode: .edit(entry.localID), store: store, now: { now }, calendar: try calendar())
    }

    private func queue(_ store: AccountStore) throws -> [String] {
        try store.outboxOperations().map { operation in "\(operation.actionRaw) \(operation.resourceRaw)" }
    }

    func testEachRecordedInputIsWrittenAsItIsMadeAndQueuesOneUpdate() throws {
        let size = try StoreFixtures.last(Vocabulary.BagSize.self)
        let band = try StoreFixtures.first(Vocabulary.PriceBand.self)
        // The day of the purchase, the roast day (nil: none), the bag size, the price band and whether it is finished.
        let table: [(purchase: String, roast: String?, size: Vocabulary.BagSize?, band: Vocabulary.PriceBand?, finished: Bool)] = [
            ("2026-11-22", nil, nil, nil, false),
            ("2026-11-20", "2026-11-15", size, nil, false),
            ("2026-11-24", "2026-11-01", nil, band, true),
            ("2026-11-25", "2026-11-25", size, band, true),
        ]
        for row in table {
            let store = try AccountStore.inMemory()
            let entry = try StoreFixtures.syncedShelfEntry(in: store)
            let model = try editor(entry, store)

            model.setPurchaseDate(try date(row.purchase))
            if let roast = row.roast {
                model.setHasRoastDate(true)
                model.setRoastDate(try date(roast))
            } else {
                model.setHasRoastDate(false)
            }
            model.setBagSize(row.size)
            model.setPriceBand(row.band)
            if model.canSetFinished {
                model.setFinished(row.finished)
            }

            XCTAssertEqual(entry.purchaseDate, try StoreFixtures.day(row.purchase), "\(row)")
            XCTAssertEqual(entry.roastDate, try row.roast.map { try StoreFixtures.day($0) }, "\(row)")
            XCTAssertEqual(entry.bagSize, row.size, "\(row)")
            XCTAssertEqual(entry.priceBand, row.band, "\(row)")
            if model.canSetFinished {
                XCTAssertEqual(entry.finished, row.finished, "\(row)")
            }
            XCTAssertEqual(entry.syncState, .pendingUpdate, "\(row)")
            XCTAssertEqual(try queue(store), ["update shelf_entry"], "changes in a row stay one operation: \(row)")
            XCTAssertFalse(model.canSave, "a stored bag has no Save")
            XCTAssertNil(model.failure)
        }
    }

    func testTheEndOfTheScreenTellsItsCaller() {
        let id = UUID()
        XCTAssertEqual(ShelfEntryEditorFinish.afterSave(id, isEmbedded: false), ShelfEntryEditorFinish(reported: id, dismisses: true))
        XCTAssertEqual(ShelfEntryEditorFinish.afterSave(id, isEmbedded: true), ShelfEntryEditorFinish(reported: id, dismisses: false), "the add flow closes itself")
        XCTAssertEqual(ShelfEntryEditorFinish.afterDelete, ShelfEntryEditorFinish(reported: nil, dismisses: true))
    }
}
